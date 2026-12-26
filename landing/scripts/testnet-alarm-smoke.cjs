'use strict';

// Disposable testnet account only; never prints its secret key.
const fs = require('node:fs');
const crypto = require('node:crypto');
const { Keypair, Networks, Operation, TransactionBuilder, rpc, contract, xdr, StrKey } = require('@stellar/stellar-sdk');

async function main() {
  if (process.argv[2] !== '--run-testnet' || !process.argv[3]) throw new Error('Usage: node scripts/testnet-alarm-smoke.cjs --run-testnet <guard.wasm>');
  const userAlarm = process.argv[4];
  if (userAlarm && !StrKey.isValidEd25519PublicKey(userAlarm)) throw new Error('Alarm address must be a Stellar public key');
  const wasm = fs.readFileSync(process.argv[3]);
  const server = new rpc.Server('https://soroban-testnet.stellar.org');
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network');
  const key = Keypair.random();
  await server.fundAddress(key.publicKey());
  const account = await server.getAccount(key.publicKey());
  const tx = new TransactionBuilder(account, { fee: '100000', networkPassphrase: Networks.TESTNET }).addOperation(Operation.uploadContractWasm({ wasm })).setTimeout(180).build();
  const sim = await server.simulateTransaction(tx);
  if (!rpc.Api.isSimulationSuccess(sim)) throw new Error(`Upload simulation failed: ${sim.error}`);
  let upload;
  if (BigInt(sim.minResourceFee) + 100000n <= 4294967295n) { upload = rpc.assembleTransaction(tx, sim).build(); upload.sign(key); }
  else {
    const envelope = tx.toEnvelope(); envelope.value.tx.ext = xdr.TransactionExt.sorobanData(sim.transactionData.build()); envelope.value.tx.fee = 100;
    const inner = TransactionBuilder.fromXdr(envelope, Networks.TESTNET); inner.sign(key);
    upload = TransactionBuilder.buildFeeBumpTransaction(key, '100', inner, Networks.TESTNET); upload.sign(key);
  }
  const sent = await server.sendTransaction(upload);
  if (sent.status !== 'PENDING') throw new Error(`Upload rejected: ${sent.status}`);
  let result;
  for (let i = 0; i < 45; i++) { await new Promise(r => setTimeout(r, 2000)); result = await server.getTransaction(sent.hash); if (result.status !== 'NOT_FOUND') break; }
  if (result?.status !== 'SUCCESS') throw new Error(`Upload failed: ${result?.status}`);
  const signer = contract.basicNodeSigner(key, Networks.TESTNET);
  const deployed = await contract.Client.deploy(null, { rpcUrl: 'https://soroban-testnet.stellar.org', networkPassphrase: Networks.TESTNET,
    publicKey: key.publicKey(), ...signer, wasmHash: crypto.createHash('sha256').update(wasm).digest() });
  const guard = (await deployed.signAndSend()).result;
  const initialized = await guard.initialize({ owner: key.publicKey(), alarm: userAlarm || key.publicKey(), limits: {
    fleet_budget: 500n, bot_cap: 50n, recipient_cap: 20n, recipient_fleet_budget: 100n, epoch_ledgers: 1000, warmup_ledgers: 10 } });
  await initialized.signAndSend();
  if (userAlarm) {
    console.log(JSON.stringify({ network: 'testnet', guard: guard.options.contractId, alarm: userAlarm, note: 'Disposable guard; owner key is not retained.' }));
    return;
  }
  const response = await fetch('http://127.0.0.1:3000/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ operation: 'pause', account: key.publicKey(), contract: guard.options.contractId, duration: 10 }) });
  const prepared = await response.json();
  if (!response.ok) throw new Error(`Dashboard preparation failed: ${prepared.error}`);
  const signed = TransactionBuilder.fromXdr(prepared.xdr, Networks.TESTNET); signed.sign(key);
  const submitted = await fetch('http://127.0.0.1:3000/api/transaction', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ operation: 'submit', xdr: signed.toXDR() }) });
  const submission = await submitted.json();
  if (!submitted.ok) throw new Error(`Dashboard submission failed: ${submission.error}`);
  for (let i = 0; i < 45; i++) { await new Promise(r => setTimeout(r, 2000)); result = await server.getTransaction(submission.hash); if (result.status !== 'NOT_FOUND') break; }
  if (result?.status !== 'SUCCESS') throw new Error(`Pause failed: ${result?.status} (${submission.hash})`);
  const preview = await server.queryContract(guard.options.contractId, 'get_snapshot', { bot: key.publicKey(), recipient: Keypair.random().publicKey() });
  if (!preview.result?.isOk?.() || !preview.result.unwrap().fleet_paused) throw new Error('Fleet pause was not reflected in guard state');
  console.log(JSON.stringify({ network: 'testnet', guard: guard.options.contractId, pause_transaction: submission.hash, ledger: result.ledger, fleet_paused: true }));
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
