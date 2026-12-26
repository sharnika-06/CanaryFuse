'use strict';

// Experimental, not connected to promotion.

const { rpc, StrKey, TransactionBuilder, inspectTransaction } = require('@stellar/stellar-sdk');

// Enumerates only top-level wallet calls in retained ledger history from a trusted RPC.
async function scanDirectCalls(server, network, wallet, first, last) {
  if (!StrKey.isValidContract(wallet || '') || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) ||
      first < 1 || last < first || last - first > 1000) throw new Error('Invalid wallet or ledger range');
  const requests = [];
  let cursor;
  let previousLedger = first;
  let previousOrder = 0;
  let pages = 0;
  while (true) {
    if (++pages > 10000) throw new Error('Page limit exceeded');
    const page = await server.getTransactions(cursor ? { pagination: { cursor, limit: 200 } } : { startLedger: first, pagination: { limit: 200 } });
    if (!page || !Array.isArray(page.transactions) || !Number.isSafeInteger(page.oldestLedger) ||
        !Number.isSafeInteger(page.latestLedger) || page.oldestLedger > first || page.latestLedger < last) {
      throw new Error('Requested ledger range is not retained or complete');
    }
    if (!page.transactions.length) break;
    let beyond = false;
    for (const entry of page.transactions) {
      if (!Number.isSafeInteger(entry.ledger) || !Number.isSafeInteger(entry.applicationOrder) || entry.applicationOrder < 1 ||
          entry.ledger < previousLedger || (entry.ledger === previousLedger && entry.applicationOrder <= previousOrder)) {
        throw new Error('RPC transaction order is invalid');
      }
      if (entry.ledger !== previousLedger) previousOrder = 0;
      previousLedger = entry.ledger;
      previousOrder = entry.applicationOrder;
      if (entry.ledger > last) { beyond = true; break; }
      if (!['SUCCESS', 'FAILED'].includes(entry.status) || !entry.envelopeXdr || !/^[0-9a-f]{64}$/.test(entry.txHash || '')) throw new Error('Invalid transaction record');
      const tx = TransactionBuilder.fromXdr(entry.envelopeXdr, network);
      if (Buffer.from(tx.hash()).toString('hex') !== entry.txHash) throw new Error('Transaction hash or network mismatch');
      const inspected = inspectTransaction(tx);
      const body = inspected.inner || inspected;
      for (const op of body.operations) {
        const invocation = op.invocation;
        if (invocation?.type === 'unreadable') throw new Error('Unrecognized invocation prevents a complete direct-call scan');
        if (invocation?.type !== 'execute' || invocation.args.source !== wallet || invocation.args.function !== 'send_payment') continue;
        const args = invocation.args.args;
        if (!Array.isArray(args) || args.length !== 3 || typeof args[0] !== 'string' || typeof args[1] !== 'bigint' ||
            !(args[2] instanceof Uint8Array) || args[2].length !== 32) throw new Error('Unsupported wallet invocation format');
        requests.push({ transaction_hash: entry.txHash, ledger: entry.ledger, application_order: entry.applicationOrder,
          status: entry.status, recipient: args[0], amount: args[1].toString(), request_hash: Buffer.from(args[2]).toString('hex') });
      }
    }
    if (beyond) break;
    if (typeof page.cursor !== 'string' || !page.cursor || page.cursor === cursor) throw new Error('RPC cursor did not advance');
    cursor = page.cursor;
  }
  return { scope: 'included-top-level-wallet-invocations', wallet, first_ledger: first, last_ledger: last,
    trusted_rpc_required: true, advisory: true, requests };
}

async function main() {
  const [url, network, wallet, firstArg, lastArg] = process.argv.slice(2);
  if (!url || !network || !wallet || !firstArg || !lastArg || !/^[0-9]+$/.test(firstArg) || !/^[0-9]+$/.test(lastArg)) {
    throw new Error('Usage: node ledger-scan.js <rpc-url> <network-passphrase> <wallet> <first-ledger> <last-ledger>');
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  if ((await server.getNetwork()).passphrase !== network) throw new Error('RPC network mismatch');
  console.log(JSON.stringify(await scanDirectCalls(server, network, wallet, Number(firstArg), Number(lastArg))));
}

if (require.main === module) main().catch(error => { console.error('Ledger scan failed:', error.message); process.exitCode = 1; });
module.exports = { scanDirectCalls };
