'use strict';

const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const path = require('node:path');
const { Asset, Contract, Keypair, Networks, contract, nativeToScVal } = require('../shadow/node_modules/@stellar/stellar-sdk');
const { server, rpcUrl, wasmDir, policyWasm, wait, submit, deploy, send, read, balance } = require('./testnet-payment-smoke.cjs');

const wasm = name => path.join(wasmDir, 'canary_' + name + '.wasm');
const stricter = path.join(__dirname, 'testnet-policy/target/stricter/wasm32v1-none/release/canary_testnet_policy.wasm');
const digest = bytes => crypto.createHash('sha256').update(bytes).digest();

async function asRole(id, key) {
  return contract.Client.from({ contractId: id, rpcUrl, networkPassphrase: Networks.TESTNET,
    publicKey: key.publicKey(), ...contract.basicNodeSigner(key, Networks.TESTNET) });
}

async function confirmed(client, method, args, force = false) {
  const tx = await send(client, method, args, force);
  const hash = tx.sendTransactionResponse.hash;
  console.log(JSON.stringify({ method, hash, ledger: tx.getTransactionResponse.ledger }));
  return hash;
}

async function waitForLedger(target) {
  let lastNotice = 0;
  for (;;) {
    const { sequence } = await server.getLatestLedger();
    if (sequence >= target) return;
    if (Date.now() - lastNotice > 60000) {
      console.log(JSON.stringify({ current: sequence, target }));
      lastNotice = Date.now();
    }
    await wait(5000);
  }
}

async function main() {
  assert.deepEqual(process.argv.slice(2), ['--run-testnet']);
  assert.equal((await server.getNetwork()).passphrase, Networks.TESTNET);
  const owner = Keypair.random();
  const verifier = Keypair.random();
  const rollback = Keypair.random();
  const recipient = Keypair.random();
  for (const key of [owner, verifier, rollback, recipient]) await server.fundAddress(key.publicKey());
  const guard = await deploy(owner, wasm('guard'));
  const initial = await deploy(owner, policyWasm);
  const candidate = await deploy(owner, stricter);
  assert.notDeepEqual(initial.hash, candidate.hash);
  const manager = await deploy(owner, wasm('upgrade_manager'));
  const router = await deploy(owner, wasm('rulebook'));
  const wallet = await deploy(owner, wasm('bot_wallet'));
  const observer = await deploy(verifier, wasm('policy_observer'));
  const sandbox = await deploy(owner, wasm('policy_observer'));
  const verify = await asRole(manager.id, verifier);
  const restore = await asRole(manager.id, rollback);
  const token = Asset.native().contractId(Networks.TESTNET);
  const cases = [10n, 11n].map(amount => ({ bot: wallet.id, recipient: recipient.publicKey(), amount, expected: amount === 10n }));
  const args = { candidate: candidate.hash, observer: observer.id, observer_hash: observer.hash,
    sandbox: sandbox.id, sandbox_hash: sandbox.hash, cases };
  const encoded = manager.client.spec.funcArgsToScVals('check_antibodies', args);
  const suite = digest(encoded.at(-1).toXDR());
  console.log(JSON.stringify({ manager: manager.id, router: router.id, wallet: wallet.id, guard: guard.id,
    initial: initial.id, candidate: candidate.id, observer: observer.id, sandbox: sandbox.id }));
  await confirmed(guard.client, 'initialize', { owner: owner.publicKey(), alarm: owner.publicKey(), limits: {
    fleet_budget: 500n, bot_cap: 50n, recipient_cap: 40n, recipient_fleet_budget: 100n, epoch_ledgers: 10000, warmup_ledgers: 10 } });
  await confirmed(manager.client, 'initialize', { owner: owner.publicKey(), rollback: rollback.publicKey(),
    verifier: verifier.publicKey(), suite, last_known_good: initial.hash });
  await confirmed(manager.client, 'bind_target', { target: router.id, initial_policy: initial.id });
  await confirmed(wallet.client, 'initialize', { owner: owner.publicKey(), guard: guard.id, asset: token, rulebook: router.id });
  await confirmed(manager.client, 'register_wallet', { wallet: wallet.id, hash: wallet.hash });
  await confirmed(manager.client, 'set_evidence_hashes', { observer_hashes: [observer.hash], sandbox_hash: sandbox.hash });
  const addr = a => nativeToScVal(a, { type: 'address' });
  await submit(owner, new Contract(token).call('transfer', addr(owner.publicKey()), addr(wallet.id), nativeToScVal(100n, { type: 'i128' })));
  await confirmed(manager.client, 'propose', { candidate: candidate.hash, policy: candidate.id, timelock_ledgers: 360 });
  const proposal = await read(manager.client, 'get_proposal', { candidate: candidate.hash });
  assert.equal(proposal.policy, candidate.id);
  assert.equal(proposal.execute_after - proposal.proposed_at, 360);
  await waitForLedger(proposal.execute_after);
  const registration = async amount => {
    const payment = { recipient: recipient.publicKey(), amount, request_id: crypto.randomBytes(32) };
    await confirmed(wallet.client, 'register_request', payment);
    const request = await read(wallet.client, 'get_request', { request_id: payment.request_id });
    await waitForLedger(request.registered_at + 1);
    return payment;
  };
  const payment = await registration(10n);
  await confirmed(observer.client, 'begin_run', { controller: verifier.publicKey(), sandbox: sandbox.id,
    sandbox_hash: sandbox.hash, wallet: wallet.id, wallet_hash: wallet.hash, router: router.id,
    router_hash: router.hash, candidate: candidate.id, candidate_hash: candidate.hash });
  const observation = await confirmed(observer.client, 'record_next', {});
  const checked = await confirmed(verify, 'check_evidence_now', { ...args, evidence: [
    { wallet: wallet.id, observer: observer.id, observer_hash: observer.hash, sandbox_hash: sandbox.hash }
  ] }, true);
  await confirmed(verify, 'attest', { candidate: candidate.hash, target: router.id, policy: candidate.id,
    suite, antibody_evidence: Buffer.from(checked, 'hex'), shadow_evidence: Buffer.from(observation, 'hex') });
  await confirmed(manager.client, 'execute', { candidate: candidate.hash });
  assert.equal(await read(router.client, 'policy', {}), candidate.id);
  assert.equal(await read(manager.client, 'get_proposal', { candidate: candidate.hash }), null);
  const verifyPayment = async (request, expectedPolicy) => {
    assert.equal(await read(router.client, 'policy', {}), expectedPolicy);
    const before = await balance(owner, token, wallet.id);
    const received = await balance(owner, token, recipient.publicKey());
    const usage = (await read(guard.client, 'get_epoch_state', {})).used;
    await confirmed(wallet.client, 'send_payment', request);
    assert.equal(await balance(owner, token, wallet.id), before - request.amount);
    assert.equal(await balance(owner, token, recipient.publicKey()), received + request.amount);
    assert.equal((await read(guard.client, 'get_epoch_state', {})).used, usage + request.amount);
    assert.equal((await read(wallet.client, 'get_request', { request_id: request.request_id })).consumed, true);
  };
  await verifyPayment(payment, candidate.id);
  const second = await registration(11n);
  const denial = await wallet.client.send_payment(second);
  assert.match(denial.simulation.error, /Contract, #3\)/);
  const oldCases = cases.map(item => ({ ...item, expected: true }));
  const oldSuite = digest(manager.client.spec.funcArgsToScVals('check_antibodies', { ...args, cases: oldCases }).at(-1).toXDR());
  await confirmed(manager.client, 'set_suite', { suite: oldSuite });
  const oldCheck = await confirmed(observer.client, 'assert_suite', { sandbox: sandbox.id, sandbox_hash: sandbox.hash,
    candidate: initial.id, candidate_hash: initial.hash, suite: oldSuite, cases: oldCases }, true);
  await confirmed(verify, 'attest_rollback', { target: router.id, policy: initial.id, hash: initial.hash,
    suite: oldSuite, evidence: Buffer.from(oldCheck, 'hex') });
  await confirmed(restore, 'rollback', {});
  assert.equal(await read(manager.client, 'get_rollback_attestation', {}), null);
  await verifyPayment(second, initial.id);
  console.log('Promotion, rollback and both payments verified');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
