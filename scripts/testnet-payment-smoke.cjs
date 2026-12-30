'use strict';

// Disposable testnet-only smoke test. The policy fixture is not a production policy.
// Requires: npm ci in shadow/, built workspace WASMs, and the testnet-policy WASM.
// Run explicitly: node scripts/testnet-payment-smoke.cjs --run-testnet
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { Asset, Contract, Keypair, Networks, Operation, TransactionBuilder, rpc, contract, xdr, nativeToScVal, scValToNative } = require('../shadow/node_modules/@stellar/stellar-sdk');

const root = path.resolve(__dirname, '..');
const rpcUrl = 'https://soroban-testnet.stellar.org';
const server = new rpc.Server(rpcUrl);
const wasmDir = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release');
const policyWasm = path.join(root, 'scripts', 'testnet-policy', 'target', 'wasm32v1-none', 'release', 'canary_testnet_policy.wasm');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(hash) {
  for (let i = 0; i < 60; i++) {
    const result = await server.getTransaction(hash);
    if (result.status === 'SUCCESS') return result;
    if (result.status !== 'NOT_FOUND') throw new Error(`Transaction ${hash} failed: ${result.status}`);
    await wait(2000);
  }
  throw new Error(`Transaction ${hash} is still unconfirmed; inspect it before retrying`);
}

async function submit(key, operation) {
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(operation).setTimeout(180).build();
  const simulation = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error(`Simulation failed: ${simulation.error}`);
  let signed;
  if (BigInt(simulation.minResourceFee) + 100000n <= 4294967295n) {
    signed = rpc.assembleTransaction(tx, simulation).build();
    signed.sign(key);
  } else {
    const envelope = tx.toEnvelope();
    envelope.value.tx.ext = xdr.TransactionExt.sorobanData(simulation.transactionData.build());
    envelope.value.tx.fee = 100;
    const inner = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);
    inner.sign(key);
    signed = TransactionBuilder.buildFeeBumpTransaction(key, '100', inner, Networks.TESTNET);
    signed.sign(key);
  }
  const response = await server.sendTransaction(signed);
  if (response.status !== 'PENDING') throw new Error(`Transaction rejected: ${response.status}`);
  return waitFor(response.hash);
}

async function deploy(key, wasmPath) {
  const wasm = fs.readFileSync(wasmPath);
  const hash = crypto.createHash('sha256').update(wasm).digest();
  await submit(key, Operation.uploadContractWasm({ wasm }));
  const signer = contract.basicNodeSigner(key, Networks.TESTNET);
  const prepared = await contract.Client.deploy(null, { rpcUrl, networkPassphrase: Networks.TESTNET,
    publicKey: key.publicKey(), ...signer, wasmHash: hash });
  const client = (await prepared.signAndSend()).result;
  return { client, id: client.options.contractId, hash };
}

async function send(client, method, args, force = false) {
  const tx = await client[method](args);
  const sent = await tx.signAndSend({ force });
  if (sent.getTransactionResponse?.status !== 'SUCCESS') {
    throw new Error(`${method} failed: ${sent.getTransactionResponse?.status || 'unknown status'}`);
  }
  return sent;
}

async function read(client, method, args) {
  const result = await server.queryContract(client.options.contractId, method, args);
  if (!result.isReadCall) throw new Error(`${method} was not read-only`);
  return result.result;
}

async function balance(key, token, address) {
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(token).call('balance', nativeToScVal(address, { type: 'address' }))).setTimeout(60).build();
  const result = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(result)) throw new Error(`Balance simulation failed: ${result.error}`);
  return BigInt(scValToNative(result.result.retval));
}

async function main() {
  if (process.argv.length !== 3 || process.argv[2] !== '--run-testnet') throw new Error('Pass --run-testnet to run the disposable testnet smoke test');
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network');
  for (const file of [policyWasm, ...['canary_guard.wasm', 'canary_upgrade_manager.wasm', 'canary_rulebook.wasm', 'canary_bot_wallet.wasm'].map(f => path.join(wasmDir, f))]) {
    if (!fs.existsSync(file)) throw new Error(`Missing WASM: ${file}`);
  }
  const owner = Keypair.random();
  const verifier = Keypair.random();
  const recipient = Keypair.random();
  await server.fundAddress(owner.publicKey());
  await server.fundAddress(recipient.publicKey());
  const guard = await deploy(owner, path.join(wasmDir, 'canary_guard.wasm'));
  const policy = await deploy(owner, policyWasm);
  const manager = await deploy(owner, path.join(wasmDir, 'canary_upgrade_manager.wasm'));
  const router = await deploy(owner, path.join(wasmDir, 'canary_rulebook.wasm'));
  const wallet = await deploy(owner, path.join(wasmDir, 'canary_bot_wallet.wasm'));
  const zeroSuite = Buffer.alloc(32, 7);
  await send(guard.client, 'initialize', { owner: owner.publicKey(), alarm: owner.publicKey(), limits: {
    fleet_budget: 500n, bot_cap: 50n, recipient_cap: 20n, recipient_fleet_budget: 100n, epoch_ledgers: 1000, warmup_ledgers: 10 } });
  await send(manager.client, 'initialize', { owner: owner.publicKey(), rollback: owner.publicKey(), verifier: verifier.publicKey(), suite: zeroSuite, last_known_good: policy.hash });
  await send(manager.client, 'bind_target', { target: router.id, initial_policy: policy.id });
  const token = Asset.native().contractId(Networks.TESTNET);
  await send(wallet.client, 'initialize', { owner: owner.publicKey(), guard: guard.id, asset: token, rulebook: router.id });
  await send(manager.client, 'register_wallet', { wallet: wallet.id, hash: wallet.hash });
  const addr = a => nativeToScVal(a, { type: 'address' });
  await submit(owner, new Contract(token).call('transfer', addr(owner.publicKey()), addr(wallet.id), nativeToScVal(100n, { type: 'i128' })));
  const beforeWallet = await balance(owner, token, wallet.id);
  const beforeRecipient = await balance(owner, token, recipient.publicKey());
  const requestId = crypto.randomBytes(32);
  await send(wallet.client, 'register_request', { recipient: recipient.publicKey(), amount: 10n, request_id: requestId });
  const request = await read(wallet.client, 'get_request', { request_id: requestId });
  if (!request) throw new Error('Registered request missing');
  for (let i = 0; i < 30; i++) {
    if ((await server.getLatestLedger()).sequence > request.registered_at) break;
    await wait(2000);
    if (i === 29) throw new Error('No later ledger arrived');
  }
  await send(wallet.client, 'send_payment', { recipient: recipient.publicKey(), amount: 10n, request_id: requestId });
  const afterWallet = await balance(owner, token, wallet.id);
  const afterRecipient = await balance(owner, token, recipient.publicKey());
  const state = await read(guard.client, 'get_epoch_state', {});
  const completed = await read(wallet.client, 'get_request', { request_id: requestId });
  if (beforeWallet - afterWallet !== 10n || afterRecipient - beforeRecipient !== 10n || state.used !== 10n || !completed?.consumed) throw new Error('Payment balances, guard usage, or request state did not match');
  // Test the proposal boundary against the existing policy; do not perform an upgrade.
  await send(wallet.client, 'retire_through', { sequence: 1n });
  await send(manager.client, 'propose', { candidate: policy.hash, policy: policy.id, timelock_ledgers: 360 });
  const proposal = await read(manager.client, 'get_proposal', { candidate: policy.hash });
  if (!proposal || proposal.policy !== policy.id) throw new Error('Upgrade proposal was not bound to the expected policy');
  let earlyRejected = false;
  try {
    const simulated = await manager.client.execute({ candidate: policy.hash });
    const result = simulated.result;
    if (result && typeof result.isErr === 'function' && result.isErr()) {
      const detail = String(simulated.simulation?.error || '');
      if (!detail.includes('Contract, #4')) throw new Error(`Unexpected upgrade rejection: ${detail}`);
      earlyRejected = true;
    }
  }
  catch (error) {
    const detail = String(error.message || error);
    if (!detail.includes('Contract, #4') && !detail.includes('TimelockNotElapsed')) throw error;
    earlyRejected = true;
  }
  if (!earlyRejected) throw new Error('Early upgrade simulation unexpectedly succeeded');
  console.log(JSON.stringify({ network: 'testnet', guard: guard.id, manager: manager.id, rulebook: router.id, wallet: wallet.id,
    token, recipient: recipient.publicKey(), amount: '10', guard_used: state.used.toString(),
    result: 'payment verified', early_upgrade_rejected: true }));
}

module.exports = { server, rpcUrl, wasmDir, policyWasm, wait, submit, deploy, send, read, balance };
if (require.main === module) main().catch(error => { console.error(error.message); process.exitCode = 1; });
