const { Keypair, Networks, rpc, TransactionBuilder } = require('../landing/node_modules/@stellar/stellar-sdk');
(async () => {
  const key = Keypair.random();
  const server = new rpc.Server('https://soroban-testnet.stellar.org');
  await server.fundAddress(key.publicKey());
  const post = async (url, body) => { const response = await fetch('http://127.0.0.1:3000' + url, { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) }); const result = await response.json(); if (!response.ok) throw new Error(result.error); return result; };
  console.log('Preparing disposable testnet setup');
  const setup = await post('/api/demo-setup', {operation:'prepare', account:key.publicKey()});
  const tx = TransactionBuilder.fromXdr(setup.xdr, Networks.TESTNET); tx.sign(key);
  const sent = await post('/api/transaction', {operation:'submit', xdr:tx.toXDR()});
  for (let i=0; i<60; i++) { const result = await server.getTransaction(sent.hash); if (result.status === 'SUCCESS') break; if (result.status !== 'NOT_FOUND') throw new Error('deployment: '+result.status); if(i===59) throw new Error('deployment timeout'); await new Promise(r=>setTimeout(r,2000)); }
  const done = await post('/api/demo-setup', {operation:'fund',job:setup.job,hash:sent.hash});
  console.log('Verified deployment and test funding:', JSON.stringify(done));
  const requestHash = require('node:crypto').randomBytes(32).toString('hex');
  async function runPayment(operation) {
    const prepared = await post('/api/transaction', {operation,account:key.publicKey(),contract:done.wallet,recipient:key.publicKey(),amount:'10',requestHash});
    const next = TransactionBuilder.fromXdr(prepared.xdr, Networks.TESTNET); next.sign(key);
    const submitted = await post('/api/transaction', {operation:'submit',xdr:next.toXDR()});
    for (let i=0; i<60; i++) { const result=await server.getTransaction(submitted.hash); if(result.status === 'SUCCESS') return result.ledger; if(result.status !== 'NOT_FOUND') throw new Error(operation+': '+result.status); await new Promise(r=>setTimeout(r,2000)); }
    throw new Error(operation+' confirmation timeout');
  }
  const registeredAt = await runPayment('register');
  while ((await server.getLatestLedger()).sequence <= registeredAt) await new Promise(r=>setTimeout(r,2000));
  const paidAt = await runPayment('pay');
  console.log(`Registration and payment confirmed on ledgers ${registeredAt} and ${paidAt}`);
})().catch(error => { console.error(error.message); process.exitCode=1; });
