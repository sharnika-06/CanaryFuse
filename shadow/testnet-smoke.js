'use strict';

// Experimental, not connected to promotion.

// Creates a disposable account and contracts on TESTNET only. Never prints the secret.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Keypair, Networks, Operation, TransactionBuilder, rpc, contract, xdr } = require('@stellar/stellar-sdk');
const { compare } = require('./live');

async function main() {
  if (process.argv[2] !== '--run-testnet' || !process.argv[3]) {
    throw new Error('Usage: node testnet-smoke.js --run-testnet <guard.wasm>');
  }
  const wasm = fs.readFileSync(process.argv[3]);
  const url = 'https://soroban-testnet.stellar.org';
  const server = new rpc.Server(url);
  const network = await server.getNetwork();
  if (network.passphrase !== Networks.TESTNET) throw new Error('Unexpected network');
  const key = Keypair.random();
  const publicKey = key.publicKey();
  await server.fundAddress(publicKey);
  const account = await server.getAccount(publicKey);
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.uploadContractWasm({ wasm })).setTimeout(180).build();
  const simulation = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(simulation)) throw new Error(`WASM upload simulation failed: ${simulation.error || 'unknown error'}`);
  const resourceFee = BigInt(simulation.minResourceFee);
  console.log(`WASM upload simulation: ${wasm.length} bytes, resource fee ${resourceFee} stroops`);
  let prepared;
  if (resourceFee + 100000n <= 4294967295n) {
    prepared = rpc.assembleTransaction(tx, simulation).build();
    prepared.sign(key);
  } else {
    // CAP-66 permits a fee-bump envelope to carry Soroban fees above uint32.
    // The disposable testnet source pays the full simulated resource fee.
    const envelope = tx.toEnvelope();
    envelope.value.tx.ext = xdr.TransactionExt.sorobanData(simulation.transactionData.build());
    envelope.value.tx.fee = 100;
    const inner = TransactionBuilder.fromXdr(envelope, Networks.TESTNET);
    inner.sign(key);
    prepared = TransactionBuilder.buildFeeBumpTransaction(key, '100', inner, Networks.TESTNET);
    prepared.sign(key);
  }
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== 'PENDING') throw new Error(`WASM upload rejected: ${sent.status}`);
  let result;
  for (let i = 0; i < 45; i++) {
    await new Promise(resolve => setTimeout(resolve, 2000));
    result = await server.getTransaction(sent.hash);
    if (result.status !== 'NOT_FOUND') break;
  }
  if (!result || result.status !== 'SUCCESS') throw new Error(`WASM upload failed: ${result?.status}`);
  const wasmHash = crypto.createHash('sha256').update(wasm).digest();
  const signer = contract.basicNodeSigner(key, Networks.TESTNET);
  const options = { rpcUrl: url, networkPassphrase: Networks.TESTNET, publicKey, ...signer, wasmHash };
  const ids = [];
  for (let i = 0; i < 2; i++) {
    const deployment = await contract.Client.deploy(null, options);
    const deployed = await deployment.signAndSend();
    const client = deployed.result;
    ids.push(client.options.contractId);
    const init = await client.initialize({ owner: publicKey, alarm: publicKey, limits: {
      fleet_budget: 500n, bot_cap: 50n, recipient_cap: 20n, recipient_fleet_budget: 100n,
      epoch_ledgers: 1000, warmup_ledgers: 10
    } });
    await init.signAndSend();
  }
  const request = { id: 'testnet-smoke', bot: publicKey, recipient: Keypair.random().publicKey(), amount: '5' };
  const comparison = await compare(server, ids[0], ids[1], request);
  if (comparison.baseline_code !== 0 || comparison.candidate_code !== 0) throw new Error('Unexpected comparison result');
  const overCap = await compare(server, ids[0], ids[1], { ...request, id: 'testnet-overcap', amount: '51' });
  if (overCap.baseline_code !== 4 || overCap.candidate_code !== 4) throw new Error('Unexpected over-cap comparison');
  console.log(JSON.stringify({ network: 'testnet', baseline: ids[0], candidate: ids[1], comparison, overCap }));
}

main().catch(error => { console.error('Testnet smoke failed:', error.message); process.exitCode = 1; });
