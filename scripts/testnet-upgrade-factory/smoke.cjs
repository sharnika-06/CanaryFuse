'use strict';

// Disposable testnet-only factory verification; no secret key is persisted.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Asset, Keypair, Networks, Operation, contract } = require('../../shadow/node_modules/@stellar/stellar-sdk');
const { server, rpcUrl, wasmDir, policyWasm, submit, deploy, send, read } = require('../testnet-payment-smoke.cjs');

async function main() {
  if (process.argv[2] !== '--run-testnet') throw new Error('Pass --run-testnet to use disposable testnet accounts.');
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network.');
  const owner = Keypair.random();
  const verifier = Keypair.random();
  await server.fundAddress(owner.publicKey());
  const guard = await deploy(owner, path.join(wasmDir, 'canary_guard.wasm'));
  const policy = await deploy(owner, policyWasm);
  const factory = await deploy(owner, path.join(wasmDir, 'canary_testnet_upgrade_factory.wasm'));
  const upload = async name => {
    const wasm = fs.readFileSync(path.join(wasmDir, `canary_${name}.wasm`));
    await submit(owner, Operation.uploadContractWasm({ wasm }));
    return crypto.createHash('sha256').update(wasm).digest();
  };
  const managerHash = await upload('upgrade_manager');
  const routerHash = await upload('rulebook');
  const walletHash = await upload('bot_wallet');
  await send(guard.client, 'initialize', { owner: owner.publicKey(), alarm: owner.publicKey(), limits: {
    fleet_budget: 500n, bot_cap: 50n, recipient_cap: 20n, recipient_fleet_budget: 100n, epoch_ledgers: 1000, warmup_ledgers: 10,
  } });
  const created = await send(factory.client, 'create', { config: {
    owner: owner.publicKey(), verifier: verifier.publicKey(), guard: guard.id,
    asset: Asset.native().contractId(Networks.TESTNET), initial_policy: policy.id, initial_policy_hash: policy.hash,
    suite: Buffer.alloc(32, 7), manager_hash: managerHash, router_hash: routerHash, wallet_hash: walletHash,
    manager_salt: crypto.randomBytes(32), router_salt: crypto.randomBytes(32), wallet_salt: crypto.randomBytes(32),
  } });
  const result = created.result;
  const client = id => contract.Client.from({ contractId: id, rpcUrl, networkPassphrase: Networks.TESTNET });
  const manager = await client(result.manager);
  const router = await client(result.router);
  const wallet = await client(result.wallet);
  if (await read(manager, 'get_target', {}) !== result.router || await read(router, 'policy', {}) !== policy.id ||
      await read(wallet, 'get_rulebook', {}) !== result.router || !(await read(manager, 'get_wallets', {})).some(entry => entry.wallet === result.wallet)) {
    throw new Error('Atomic factory produced mismatched bindings.');
  }
  console.log(JSON.stringify({ manager: result.manager, router: result.router, wallet: result.wallet, transaction: created.sendTransactionResponse.hash }));
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
