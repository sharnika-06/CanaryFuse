import path from 'node:path';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { Networks, Operation, TransactionBuilder, contract, rpc, xdr } from '@stellar/stellar-sdk';

export const server = new rpc.Server('https://soroban-testnet.stellar.org');
const root = path.resolve(process.cwd(), '..');
export const wasmDir = path.join(root, 'contracts', 'target', 'wasm32v1-none', 'release');
export const policyWasm = path.join(root, 'scripts', 'testnet-policy', 'target', 'wasm32v1-none', 'release', 'canary_testnet_policy.wasm');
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
export async function submit(key, operation) {
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET }).addOperation(operation).setTimeout(180).build();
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
export async function deploy(key, wasmPath) {
  const wasm = readFileSync(wasmPath);
  const hash = createHash('sha256').update(wasm).digest();
  await submit(key, Operation.uploadContractWasm({ wasm }));
  const signer = contract.basicNodeSigner(key, Networks.TESTNET);
  const prepared = await contract.Client.deploy(null, { rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: Networks.TESTNET, publicKey: key.publicKey(), ...signer, wasmHash: hash });
  const client = (await prepared.signAndSend()).result;
  return { client, id: client.options.contractId, hash };
}
export async function send(client, method, args, force = false) {
  const tx = await client[method](args);
  const sent = await tx.signAndSend({ force });
  if (sent.getTransactionResponse?.status !== 'SUCCESS') throw new Error(`${method} failed: ${sent.getTransactionResponse?.status || 'unknown status'}`);
  return sent;
}
