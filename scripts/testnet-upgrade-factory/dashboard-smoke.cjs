'use strict';
// Disposable testnet accounts only. No secret keys are written to disk.
const { Keypair, Networks, TransactionBuilder, rpc } = require('../../shadow/node_modules/@stellar/stellar-sdk');
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
async function post(body) {
  const res = await fetch('http://127.0.0.1:3000/api/upgrade-demo', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const result = await res.json();
  if (!res.ok) throw new Error(result.error || `HTTP ${res.status}`);
  return result;
}
async function main() {
  if (process.argv[2] !== '--run-testnet') throw new Error('Pass --run-testnet');
  if ((await server.getNetwork()).passphrase !== Networks.TESTNET) throw new Error('Unexpected network');
  const owner = Keypair.random(), recipient = Keypair.random();
  await Promise.all([server.fundAddress(owner.publicKey()), server.fundAddress(recipient.publicKey())]);
  const prepared = await post({ operation: 'prepare', account: owner.publicKey(), recipient: recipient.publicKey() });
  const tx = TransactionBuilder.fromXdr(prepared.xdr, Networks.TESTNET);
  tx.sign(owner);
  const submitted = await server.sendTransaction(tx);
  if (submitted.status !== 'PENDING') throw new Error(`Submission: ${submitted.status}`);
  let result;
  for (let i = 0; i < 60; i++) {
    await wait(2000);
    result = await server.getTransaction(submitted.hash);
    if (result.status !== 'NOT_FOUND') break;
  }
  if (result?.status !== 'SUCCESS') throw new Error(`Deployment: ${result?.status}`);
  const confirmed = await post({ operation: 'confirm', job: prepared.job, hash: submitted.hash });
  if (confirmed.wallet !== prepared.wallet || confirmed.manager !== prepared.manager) throw new Error('Confirmed addresses differ');
  console.log(JSON.stringify({ status: 'setup confirmed', hash: submitted.hash, manager: confirmed.manager, wallet: confirmed.wallet, ledger: result.ledger }));
  async function step() {
    const preparedStep = await post({ operation: 'prepare-step', job: prepared.job });
    const signed = TransactionBuilder.fromXdr(preparedStep.xdr, Networks.TESTNET); signed.sign(owner);
    const sent = await server.sendTransaction(signed);
    if (sent.status !== 'PENDING' || sent.hash !== preparedStep.hash) throw new Error(`Step submission failed: ${sent.status}`);
    let transaction;
    for (let i = 0; i < 60; i++) { await wait(2000); transaction = await server.getTransaction(sent.hash); if (transaction.status !== 'NOT_FOUND') break; }
    if (transaction?.status !== 'SUCCESS') throw new Error(`Step ${preparedStep.method}: ${transaction?.status}`);
    const state = await post({ operation: 'confirm-step', job: prepared.job, hash: sent.hash });
    console.log(JSON.stringify({ method: preparedStep.method, hash: sent.hash, ledger: transaction.ledger, stage: state.stage }));
    return state;
  }
  await step(); // configure evidence
  let state = await step(); // propose
  if (!state.executeAfter) throw new Error('Missing timelock');
  if (process.argv[3] === '--early-check') {
    try { await post({ operation: 'prepare-step', job: prepared.job }); }
    catch (error) {
      if (!error.message.includes('Timelock has not elapsed')) throw error;
      console.log('Early request registration correctly rejected'); return;
    }
    throw new Error('Early request registration unexpectedly accepted');
  }
  console.log(JSON.stringify({ status: 'waiting for timelock', current: state.ledger, target: state.executeAfter }));
  while ((await server.getLatestLedger()).sequence < state.executeAfter) await wait(10000);
  state = await step(); // register a fresh request for the observer
  state = await post({ operation: 'verify', job: prepared.job });
  if (state.stage !== 'attested') throw new Error('Promotion evidence not attested');
  await step(); // promote
  await step(); // set rollback suite
  state = await post({ operation: 'verify', job: prepared.job });
  if (state.stage !== 'rollback_attested') throw new Error('Rollback not attested');
  state = await step(); // rollback
  if (state.stage !== 'rolled_back') throw new Error('Rollback did not complete');
  console.log('Full dashboard upgrade flow passed');
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
