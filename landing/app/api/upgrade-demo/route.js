import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { Asset, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, contract, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import * as smoke from '../../../lib/demo-testnet.js';

// Only a disposable testnet fixture. Keys never leave server memory. Restarting
// the server destroys verifier access and makes this fixture unsuitable for use.
export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
const jobs = globalThis.__canaryUpgradeDemoJobs ||= new Map();
const limits = globalThis.__canaryUpgradeDemoLimits ||= { preparing: 0 };
const wasm = name => path.join(smoke.wasmDir, `canary_${name}.wasm`);
const stricter = path.resolve(process.cwd(), '..', 'scripts/testnet-policy/target/stricter/wasm32v1-none/release/canary_testnet_policy.wasm');
const hash = bytes => createHash('sha256').update(bytes).digest();
const asAddress = address => nativeToScVal(address, { type: 'address' });

async function upload(key, file) {
  const bytes = readFileSync(file);
  await smoke.submit(key, Operation.uploadContractWasm({ wasm: bytes }));
  return hash(bytes);
}

async function prepare(account, recipient) {
  if (!StrKey.isValidEd25519PublicKey(account || '') || !StrKey.isValidEd25519PublicKey(recipient || '')) throw new Error('Provide valid testnet wallet and recipient public addresses.');
  const required = [smoke.policyWasm, stricter, ...['guard', 'testnet_upgrade_factory', 'policy_observer', 'upgrade_manager', 'rulebook', 'bot_wallet'].map(wasm)];
  if (required.some(file => !existsSync(file))) throw new Error('Build the testnet demo contract WASMs before starting.');
  try { contract.Spec.fromWasm(readFileSync(wasm('bot_wallet'))).getFunc('__constructor'); }
  catch { throw new Error('Build the wallet WASM with the atomic-init feature before starting.'); }
  if ((await smoke.server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network.');
  await Promise.all([smoke.server.getAccount(account), smoke.server.getAccount(recipient)]);
  for (const [id, value] of jobs) if (value.expires < Date.now() || ['rolled_back', 'verification_failed'].includes(value.stage)) jobs.delete(id);
  if (jobs.size + limits.preparing >= 4) throw new Error('Too many pending demo setups.');
  limits.preparing++;
  try {
  const deployer = Keypair.random(), verifier = Keypair.random();
  await Promise.all([smoke.server.fundAddress(deployer.publicKey()), smoke.server.fundAddress(verifier.publicKey())]);
  const guard = await smoke.deploy(deployer, wasm('guard'));
  const initial = await smoke.deploy(deployer, smoke.policyWasm);
  const candidate = await smoke.deploy(deployer, stricter);
  if (initial.hash.equals(candidate.hash)) throw new Error('Demo policies must have different executable hashes.');
  const factory = await smoke.deploy(deployer, wasm('testnet_upgrade_factory'));
  const observer = await smoke.deploy(verifier, wasm('policy_observer'));
  const sandbox = await smoke.deploy(deployer, wasm('policy_observer'));
  const managerHash = await upload(deployer, wasm('upgrade_manager'));
  const routerHash = await upload(deployer, wasm('rulebook'));
  const walletHash = await upload(deployer, wasm('bot_wallet'));
  await smoke.send(guard.client, 'initialize', { owner: deployer.publicKey(), alarm: account, limits: {
    fleet_budget: 500n, bot_cap: 50n, recipient_cap: 40n, recipient_fleet_budget: 100n, epoch_ledgers: 10000, warmup_ledgers: 10,
  } });
  const token = Asset.native().contractId(Networks.TESTNET);
  const config = { owner: account, verifier: verifier.publicKey(), guard: guard.id, asset: token,
    initial_policy: initial.id, initial_policy_hash: initial.hash, suite: Buffer.alloc(32, 7),
    manager_hash: managerHash, router_hash: routerHash, wallet_hash: walletHash,
    manager_salt: randomBytes(32), router_salt: randomBytes(32), wallet_salt: randomBytes(32) };
  const makeTx = async () => {
    const source = await smoke.server.getAccount(account);
    const args = factory.client.spec.funcArgsToScVals('create', { config });
    const tx = new TransactionBuilder(source, { fee: '100000', networkPassphrase: Networks.TESTNET })
      .addOperation(new Contract(factory.id).call('create', ...args)).setTimeout(900).build();
    const result = await smoke.server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(result) || !result.result?.retval) throw new Error(`Factory simulation failed: ${result.error || 'missing result'}`);
    return { tx, simulation: result, fleet: scValToNative(result.result.retval) };
  };
  const first = await makeTx();
  if (!StrKey.isValidContract(first.fleet.wallet || '')) throw new Error('Factory returned an invalid wallet.');
  const cases = [10n, 11n].map(amount => ({ bot: first.fleet.wallet, recipient, amount, expected: amount === 10n }));
  const spec = await contract.Spec.fromWasm(readFileSync(wasm('upgrade_manager')));
  const suiteArgs = { candidate: candidate.hash, observer: observer.id, observer_hash: observer.hash, sandbox: sandbox.id, sandbox_hash: sandbox.hash, cases };
  config.suite = hash(spec.funcArgsToScVals('check_antibodies', suiteArgs).at(-1).toXDR());
  const second = await makeTx();
  if (JSON.stringify(first.fleet) !== JSON.stringify(second.fleet)) throw new Error('Factory addresses changed while preparing the suite.');
  const tx = rpc.assembleTransaction(second.tx, second.simulation).build();
  const job = randomBytes(32).toString('hex');
  jobs.set(job, { deployer, verifier, account, recipient, guard, initial, candidate, observer, sandbox,
    token, walletHash, routerHash, suite: config.suite, cases, fleet: second.fleet,
    expectedHash: Buffer.from(tx.hash()).toString('hex'), expires: Date.now() + 2 * 60 * 60 * 1000, funded: false, stage: 'deployment' });
  // Do not keep disposable signing keys in memory beyond the demo's lifetime.
  const expiry = setTimeout(() => jobs.delete(job), 2 * 60 * 60 * 1000);
  expiry.unref?.();
  return { job, xdr: tx.toXDR(), fee: tx.fee, ...second.fleet, guard: guard.id, candidate: candidate.id,
    candidateHash: candidate.hash.toString('hex'), verifier: verifier.publicKey(), token };
  } finally { limits.preparing--; }
}

async function confirm(jobId, transactionHash) {
  const job = jobs.get(jobId);
  if (!job || job.expires < Date.now()) throw new Error('Demo setup expired or the server restarted. Start a new testnet demo.');
  if (transactionHash !== job.expectedHash) throw new Error('Deployment transaction does not match this setup.');
  const tx = await smoke.server.getTransaction(transactionHash);
  if (tx.status !== 'SUCCESS') throw new Error(`Deployment is not confirmed: ${tx.status}.`);
  if (!job.funded) {
    if (job.funding) throw new Error('Funding is already in progress.');
    job.funding = true;
    try {
      await smoke.submit(job.deployer, new Contract(job.token).call('transfer', asAddress(job.deployer.publicKey()), asAddress(job.fleet.wallet), nativeToScVal(100n, { type: 'i128' })));
      job.funded = true;
      job.stage = 'created';
    } catch (error) { jobs.delete(jobId); throw new Error(`Could not confirm demo funding: ${error.message}. Do not retry without checking the transaction.`); }
    finally { job.funding = false; }
  }
  return { job: jobId, ...job.fleet, guard: job.guard.id, candidate: job.candidate.id,
    candidateHash: job.candidate.hash.toString('hex'), verifier: job.verifier.publicKey(), token: job.token,
    notice: 'Disposable testnet fixture. Evidence and upgrade approvals have not yet been prepared.' };
}

function getJob(id) {
  const job = jobs.get(id);
  if (!job || job.expires < Date.now()) { jobs.delete(id); throw new Error('Demo setup expired or the server restarted. Start a new testnet demo.'); }
  if (!job.funded) throw new Error('Confirm the wallet deployment and funding first.');
  return job;
}

async function signedClient(id, key) {
  return contract.Client.from({ contractId: id, rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: Networks.TESTNET,
    publicKey: key.publicKey(), ...contract.basicNodeSigner(key, Networks.TESTNET) });
}

async function prepareStep(jobId) {
  const job = getJob(jobId);
  if (job.busy) throw new Error('Verifier is running. Wait for it to finish.');
  if (job.pending) return { xdr: job.pending.xdr, fee: job.pending.fee, hash: job.pending.hash, method: job.pending.method, stage: job.stage };
  if (job.preparing) throw new Error('A transaction is already being prepared.');
  job.preparing = true;
  try {
  let target = job.fleet.manager, method, args, next;
  const managerSpec = await contract.Spec.fromWasm(readFileSync(wasm('upgrade_manager')));
  let spec = managerSpec;
  if (job.stage === 'created') {
    method = 'set_evidence_hashes'; args = { observer_hashes: [job.observer.hash], sandbox_hash: job.sandbox.hash }; next = 'configured';
  } else if (job.stage === 'configured') {
    method = 'propose'; args = { candidate: job.candidate.hash, policy: job.candidate.id, timelock_ledgers: 360 }; next = 'proposed';
  } else if (job.stage === 'proposed') {
    const proposal = await smoke.server.queryContract(job.fleet.manager, 'get_proposal', { candidate: job.candidate.hash });
    const ledger = await smoke.server.getLatestLedger();
    if (!proposal.result || ledger.sequence < proposal.result.execute_after) throw new Error(`Timelock has not elapsed. Current ledger ${ledger.sequence}; required ${proposal.result?.execute_after ?? 'unknown'}.`);
    target = job.fleet.wallet; method = 'register_request';
    job.requestId = randomBytes(32);
    args = { recipient: job.recipient, amount: 10n, request_id: job.requestId }; next = 'registered';
    spec = await contract.Spec.fromWasm(readFileSync(wasm('bot_wallet')));
  } else if (job.stage === 'attested') {
    method = 'execute'; args = { candidate: job.candidate.hash }; next = 'promoted';
  } else if (job.stage === 'promoted') {
    const cases = job.cases.map(item => ({ ...item, expected: true }));
    const evidenceArgs = { candidate: job.candidate.hash, observer: job.observer.id, observer_hash: job.observer.hash,
      sandbox: job.sandbox.id, sandbox_hash: job.sandbox.hash, cases };
    job.rollbackSuite = hash(managerSpec.funcArgsToScVals('check_antibodies', evidenceArgs).at(-1).toXDR());
    method = 'set_suite'; args = { suite: job.rollbackSuite }; next = 'rollback_suite';
  } else if (job.stage === 'rollback_attested') {
    method = 'rollback'; args = {}; next = 'rolled_back';
  } else throw new Error('No owner transaction is available at this stage.');
  const source = await smoke.server.getAccount(job.account);
  const tx = new TransactionBuilder(source, { fee: '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(target).call(method, ...spec.funcArgsToScVals(method, args))).setTimeout(900).build();
  const simulation = await smoke.server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error(`Simulation failed: ${simulation.error || 'unknown error'}`);
  const prepared = rpc.assembleTransaction(tx, simulation).build();
  job.pending = { hash: Buffer.from(prepared.hash()).toString('hex'), next, method, xdr: prepared.toXDR(), fee: prepared.fee };
  return { xdr: prepared.toXDR(), fee: prepared.fee, hash: job.pending.hash, method, stage: job.stage };
  } finally { job.preparing = false; }
}

async function confirmStep(jobId, transactionHash) {
  const job = getJob(jobId);
  if (!job.pending && job.lastConfirmed === transactionHash) return status(jobId);
  if (!job.pending || transactionHash !== job.pending.hash) throw new Error('Transaction does not match the pending setup step.');
  const pending = job.pending;
  const result = await smoke.server.getTransaction(transactionHash);
  if (result.status !== 'SUCCESS') {
    if (result.status === 'FAILED' && job.pending?.hash === transactionHash) job.pending = null;
    throw new Error(`Transaction status: ${result.status}. Check before retrying.`);
  }
  if (pending.next === 'promoted' || pending.next === 'rolled_back') {
    const expected = pending.next === 'promoted' ? job.candidate.id : job.initial.id;
    const active = await smoke.server.queryContract(job.fleet.router, 'policy', {});
    if (active.result !== expected) throw new Error(`The confirmed transaction did not leave the expected policy active. Check ${transactionHash} before retrying.`);
  }
  if (job.pending?.hash !== transactionHash) {
    if (job.lastConfirmed === transactionHash) return status(jobId);
    throw new Error('The pending setup step changed while confirming.');
  }
  job.stage = pending.next; job.lastConfirmed = transactionHash; job.pending = null;
  return status(jobId);
}

async function status(jobId) {
  const job = getJob(jobId);
  const latest = await smoke.server.getLatestLedger();
  const proposal = await smoke.server.queryContract(job.fleet.manager, 'get_proposal', { candidate: job.candidate.hash });
  return { stage: job.stage, pending: job.pending ? { hash: job.pending.hash, method: job.pending.method } : null, ledger: latest.sequence, executeAfter: proposal.result?.execute_after ?? null,
    manager: job.fleet.manager, router: job.fleet.router, wallet: job.fleet.wallet, guard: job.guard.id,
    candidate: job.candidate.id, candidateHash: job.candidate.hash.toString('hex'), verifier: job.verifier.publicKey(), recipient: job.recipient, evidence: job.evidence || null };
}

async function verify(jobId) {
  const job = getJob(jobId);
  if (job.busy) throw new Error('Verifier is already running.');
  if (!['registered', 'rollback_suite'].includes(job.stage)) throw new Error('The verifier cannot run at this stage.');
  job.busy = true;
  try {
    const verifier = await signedClient(job.fleet.manager, job.verifier);
    if (job.stage === 'registered') {
      const proposal = await smoke.server.queryContract(job.fleet.manager, 'get_proposal', { candidate: job.candidate.hash });
      const ledger = await smoke.server.getLatestLedger();
      if (!proposal.result || ledger.sequence < proposal.result.execute_after) throw new Error(`Timelock has not elapsed. Current ledger ${ledger.sequence}; required ${proposal.result?.execute_after ?? 'unknown'}.`);
      const started = await smoke.send(job.observer.client, 'begin_run', { controller: job.verifier.publicKey(), sandbox: job.sandbox.id,
        sandbox_hash: job.sandbox.hash, wallet: job.fleet.wallet, wallet_hash: job.walletHash, router: job.fleet.router,
        router_hash: job.routerHash, candidate: job.candidate.id, candidate_hash: job.candidate.hash });
      let observation;
      try { observation = await smoke.send(job.observer.client, 'record_next', {}); }
      catch (error) {
        if (/Error\(Contract,\s*#16\)/.test(error.message || '')) throw new Error('The observer rejected the request as late. Start a new demo and run the verifier promptly after registering.');
        throw error;
      }
      const checked = await smoke.send(verifier, 'check_evidence_now', { candidate: job.candidate.hash, observer: job.observer.id,
        observer_hash: job.observer.hash, sandbox: job.sandbox.id, sandbox_hash: job.sandbox.hash, cases: job.cases,
        evidence: [{ wallet: job.fleet.wallet, observer: job.observer.id, observer_hash: job.observer.hash, sandbox_hash: job.sandbox.hash }] }, true);
      const attested = await smoke.send(verifier, 'attest', { candidate: job.candidate.hash, target: job.fleet.router, policy: job.candidate.id,
        suite: job.suite, antibody_evidence: Buffer.from(checked.sendTransactionResponse.hash, 'hex'), shadow_evidence: Buffer.from(observation.sendTransactionResponse.hash, 'hex') });
      job.evidence = { started: started.sendTransactionResponse.hash, observed: observation.sendTransactionResponse.hash,
        checked: checked.sendTransactionResponse.hash, attested: attested.sendTransactionResponse.hash };
      job.stage = 'attested';
    } else {
      const oldCases = job.cases.map(item => ({ ...item, expected: true }));
      const checked = await smoke.send(job.observer.client, 'assert_suite', { sandbox: job.sandbox.id, sandbox_hash: job.sandbox.hash,
        candidate: job.initial.id, candidate_hash: job.initial.hash, suite: job.rollbackSuite, cases: oldCases }, true);
      const attested = await smoke.send(verifier, 'attest_rollback', { target: job.fleet.router, policy: job.initial.id, hash: job.initial.hash,
        suite: job.rollbackSuite, evidence: Buffer.from(checked.sendTransactionResponse.hash, 'hex') });
      job.evidence = { ...job.evidence, rollbackChecked: checked.sendTransactionResponse.hash, rollbackAttested: attested.sendTransactionResponse.hash };
      job.stage = 'rollback_attested';
    }
    return status(jobId);
  } catch (error) {
    // A verifier transaction may have committed even if its response was lost.
    // Do not retry a partially completed sequence without inspection.
    if (!String(error.message).startsWith('Timelock has not elapsed.')) job.stage = 'verification_failed';
    throw error;
  } finally { job.busy = false; }
}

export async function POST(request) {
  try {
    if (process.env.NODE_ENV === 'production' && process.env.NEXT_PUBLIC_ENABLE_EXPERIMENTAL_UPGRADE_DEMO !== 'true') {
      return Response.json({ error: 'The experimental testnet upgrade demo is disabled.' }, { status: 404 });
    }
    const body = await request.json();
    if (body.operation === 'prepare') return Response.json(await prepare(body.account, body.recipient));
    if (body.operation === 'confirm') return Response.json(await confirm(body.job, body.hash));
    if (body.operation === 'prepare-step') return Response.json(await prepareStep(body.job));
    if (body.operation === 'confirm-step') return Response.json(await confirmStep(body.job, body.hash));
    if (body.operation === 'status') return Response.json(await status(body.job));
    if (body.operation === 'verify') return Response.json(await verify(body.job));
    throw new Error('Unsupported operation.');
  } catch (error) {
    console.error('Upgrade demo setup failed:', error.message);
    return Response.json({ error: error.message || 'Upgrade demo setup failed.' }, { status: 400 });
  }
}
