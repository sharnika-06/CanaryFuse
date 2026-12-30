'use strict';

// Disposable testnet-only policy assertion smoke test. The policy fixture is not a production policy.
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

async function send(client, method, args) {
  const tx = await client[method](args);
  const sent = await tx.signAndSend({ force: true });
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
  if (process.argv.length !== 3 || process.argv[2] !== '--run-testnet') throw new Error('Pass --run-testnet');
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network');
  const key = Keypair.random();
  await server.fundAddress(key.publicKey());
  const observer = await deploy(key, path.join(wasmDir, 'canary_policy_observer.wasm'));
  const sandbox = await deploy(key, path.join(wasmDir, 'canary_policy_observer.wasm'));
  const policy = await deploy(key, policyWasm);
  const args = { sandbox: sandbox.id, sandbox_hash: sandbox.hash, candidate: policy.id, candidate_hash: policy.hash,
    bot: key.publicKey(), recipient: key.publicKey(), amount: 5n, expected: true };
  await send(observer.client, 'assert_candidate', args);
  await send(observer.client, 'assert_candidate', { ...args, amount: 51n, expected: false });
  const mismatch = await observer.client.assert_candidate({ ...args, amount: 51n, expected: true });
  const result = mismatch.result;
  if (!result || typeof result.isErr !== 'function' || !result.isErr() ||
      !String(mismatch.simulation?.error || '').includes('Contract, #17')) throw new Error('Incorrect policy assertion was not rejected');
  console.log(JSON.stringify({ network:'testnet', observer: observer.id, sandbox: sandbox.id, policy: policy.id,
    allowed_assertion:'confirmed', denied_assertion:'confirmed', incorrect_assertion:'rejected', scope:'policy cases only' }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
