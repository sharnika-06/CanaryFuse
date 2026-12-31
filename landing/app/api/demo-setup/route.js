import path from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Address, Asset, Contract, Keypair, Networks, Operation, StrKey, TransactionBuilder, nativeToScVal, rpc, scValToNative } from '@stellar/stellar-sdk';
import * as smoke from '../../../lib/demo-testnet.js';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';
// Jobs live only in the local server process. They contain a disposable testnet
// deployer key and are discarded after funding or on server restart.
const jobs = globalThis.__canaryDemoJobs ||= new Map();
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const addr = value => nativeToScVal(value, { type: 'address' });

async function prepare(account) {
  if (!StrKey.isValidEd25519PublicKey(account || '')) throw new Error('Connect a valid Stellar testnet account.');
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network.');
  await server.getAccount(account); // The user must have a funded testnet account.
  for (const [key, job] of jobs) if (job.expires < Date.now()) jobs.delete(key);
  if (jobs.size >= 4) throw new Error('Too many pending demo setups. Try again later.');
  const owner = Keypair.random();
  const verifier = Keypair.random();
  await smoke.server.fundAddress(owner.publicKey());
  const guard = await smoke.deploy(owner, path.join(smoke.wasmDir, 'canary_guard.wasm'));
  const policy = await smoke.deploy(owner, smoke.policyWasm);
  const manager = await smoke.deploy(owner, path.join(smoke.wasmDir, 'canary_upgrade_manager.wasm'));
  const router = await smoke.deploy(owner, path.join(smoke.wasmDir, 'canary_rulebook.wasm'));
  await smoke.send(guard.client, 'initialize', { owner: owner.publicKey(), alarm: account, limits: {
    fleet_budget: 500n, bot_cap: 50n, recipient_cap: 20n, recipient_fleet_budget: 100n, epoch_ledgers: 1000, warmup_ledgers: 10 } });
  await smoke.send(manager.client, 'initialize', { owner: owner.publicKey(), rollback: owner.publicKey(), verifier: verifier.publicKey(), suite: Buffer.alloc(32, 7), last_known_good: policy.hash });
  await smoke.send(manager.client, 'bind_target', { target: router.id, initial_policy: policy.id });
  // Upload without deploying: the user's transaction both deploys and calls the
  // authenticated constructor atomically, so there is no uninitialized wallet.
  const wasm = readFileSync(path.join(smoke.wasmDir, 'canary_bot_wallet.wasm'));
  const walletHash = createHash('sha256').update(wasm).digest();
  await smoke.submit(owner, Operation.uploadContractWasm({ wasm }));
  const token = Asset.native().contractId(Networks.TESTNET);
  const source = await server.getAccount(account);
  const op = Operation.createCustomContract({ address: new Address(account), wasmHash: walletHash,
    salt: randomBytes(32), constructorArgs: [addr(account), addr(guard.id), addr(token), addr(router.id)] });
  const tx = new TransactionBuilder(source, { fee: '100000', networkPassphrase: Networks.TESTNET }).addOperation(op).setTimeout(900).build();
  const simulation = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation) || !simulation.result?.retval) throw new Error(`Wallet deployment simulation failed: ${simulation.error || 'missing result'}`);
  const wallet = scValToNative(simulation.result.retval);
  if (!StrKey.isValidContract(wallet)) throw new Error('Wallet deployment returned an invalid address.');
  const prepared = rpc.assembleTransaction(tx, simulation).build();
  const job = randomBytes(32).toString('hex');
  const expectedHash = Buffer.from(prepared.hash()).toString('hex');
  jobs.set(job, { owner, manager: manager.client, guard: guard.id, wallet, token, walletHash, expectedHash, expires: Date.now() + 30 * 60 * 1000, busy: false });
  return { job, guard: guard.id, wallet, token, xdr: prepared.toXDR(), fee: prepared.fee };
}

async function fund(jobId, hash) {
  const job = jobs.get(jobId);
  if (!job || job.expires < Date.now()) { jobs.delete(jobId); throw new Error('Setup expired; start again.'); }
  if (job.busy) throw new Error('Setup is already being completed.');
  if (hash !== job.expectedHash) throw new Error('Deployment transaction does not match this setup.');
  job.busy = true;
  try {
    const result = await server.getTransaction(hash);
    if (result.status !== 'SUCCESS') { job.busy = false; throw new Error(`Wallet deployment is not confirmed: ${result.status}.`); }
    await smoke.send(job.manager, 'register_wallet', { wallet: job.wallet, hash: job.walletHash });
    await smoke.submit(job.owner, new Contract(job.token).call('transfer', addr(job.owner.publicKey()), addr(job.wallet), nativeToScVal(100n, { type: 'i128' })));
    jobs.delete(jobId);
    return { guard: job.guard, wallet: job.wallet, token: job.token };
  } catch (error) {
    // Registration may have succeeded even if a later response was lost. Avoid
    // blindly retrying state-changing operations with an uncertain outcome.
    if (job.busy) jobs.delete(jobId);
    throw new Error(`Setup completion could not be confirmed: ${error.message}. Check testnet transactions before retrying.`);
  }
}

export async function POST(request) {
  try {
    const body = await request.json();
    if (body.operation === 'prepare') return Response.json(await prepare(body.account));
    if (body.operation === 'fund') return Response.json(await fund(body.job, body.hash));
    return Response.json({ error: 'Unsupported operation.' }, { status: 400 });
  } catch (error) {
    console.error('Demo setup failed:', error.message);
    return Response.json({ error: error.message || 'Demo setup failed.' }, { status: 400 });
  }
}
