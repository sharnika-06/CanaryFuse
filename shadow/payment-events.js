'use strict';

// Experimental, not connected to promotion.

const { rpc, StrKey, nativeToScVal, scValToNative } = require('@stellar/stellar-sdk');

// This is an inventory of committed transfers from a trusted RPC, not an attempt feed.
async function scanWalletEvents(server, wallet, first, last, kind) {
  if (!StrKey.isValidContract(wallet || '') || !Number.isSafeInteger(first) || !Number.isSafeInteger(last) ||
      first < 1 || last < first || last - first > 1000) throw new Error('Invalid wallet or ledger range');
  const symbol = name => nativeToScVal(name, { type: 'symbol' }).toXdr('base64');
  const filters = [{ type: 'contract', contractIds: [wallet], topics: [[symbol('canary'), symbol(kind), '*']] }];
  const result = events => ({ scope: kind === 'payment' ? 'committed-wallet-payment-events' : 'committed-wallet-request-events',
    wallet, first_ledger: first, last_ledger: last, trusted_rpc_required: true, advisory: true, events });
  const events = [];
  const ids = new Set();
  const cursors = new Set();
  let cursor;
  let previousLedger = first;
  for (let pages = 0; pages < 10000; pages++) {
    const page = await server.getEvents(cursor ? { filters, cursor, limit: 200 } : { filters, startLedger: first, endLedger: last + 1, limit: 200 });
    if (!page || !Array.isArray(page.events) || !Number.isSafeInteger(page.oldestLedger) ||
        !Number.isSafeInteger(page.latestLedger) || page.oldestLedger > first || page.latestLedger < last) {
      throw new Error('Requested ledger range is not retained or complete');
    }
    if (!page.events.length) return result(events);
    for (const entry of page.events) {
      if (!Number.isSafeInteger(entry.ledger) || entry.ledger < previousLedger || !entry.id || ids.has(entry.id)) throw new Error('Invalid or duplicate event order');
      previousLedger = entry.ledger;
      if (entry.ledger > last) return result(events);
      ids.add(entry.id);
      if (entry.type !== 'contract' || entry.contractId?.contractId() !== wallet || !/^[0-9a-f]{64}$/.test(entry.txHash || '') ||
          !Array.isArray(entry.topic) || entry.topic.length !== 3 ||
          entry.topic[0].toXdr('base64') !== symbol('canary') || entry.topic[1].toXdr('base64') !== symbol(kind)) throw new Error('Invalid wallet event');
      const request = scValToNative(entry.topic[2]);
      const data = scValToNative(entry.value);
      if (!(request instanceof Uint8Array) || request.length !== 32 || !data ||
          !(StrKey.isValidEd25519PublicKey(data.recipient || '') || StrKey.isValidContract(data.recipient || '')) ||
          (kind === 'payment' && !StrKey.isValidContract(data.asset || '')) || typeof data.amount !== 'bigint' || data.amount <= 0n) throw new Error('Invalid payment event data');
      const item = { event_id: entry.id, transaction_hash: entry.txHash, ledger: entry.ledger,
        request_hash: Buffer.from(request).toString('hex'), recipient: data.recipient, amount: data.amount.toString() };
      if (kind === 'payment') item.asset = data.asset;
      events.push(item);
    }
    if (typeof page.cursor !== 'string' || !page.cursor || cursors.has(page.cursor)) throw new Error('RPC cursor did not advance');
    cursors.add(page.cursor);
    cursor = page.cursor;
  }
  throw new Error('Page limit exceeded');
}

const scanPaymentEvents = (server, wallet, first, last) => scanWalletEvents(server, wallet, first, last, 'payment');
const scanRequestEvents = (server, wallet, first, last) => scanWalletEvents(server, wallet, first, last, 'request');

async function main() {
  const [url, network, wallet, first, last, kind = 'payment'] = process.argv.slice(2);
  if (!url || !network || !wallet || !/^[0-9]+$/.test(first || '') || !/^[0-9]+$/.test(last || ''))
    throw new Error('Usage: node payment-events.js <rpc-url> <network-passphrase> <wallet> <first-ledger> <last-ledger> [payment|request]');
  if (!['payment', 'request'].includes(kind)) throw new Error('Invalid event kind');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  if ((await server.getNetwork()).passphrase !== network) throw new Error('RPC network mismatch');
  console.log(JSON.stringify(await scanWalletEvents(server, wallet, Number(first), Number(last), kind)));
}

if (require.main === module) main().catch(error => { console.error('Payment event scan failed:', error.message); process.exitCode = 1; });
module.exports = { scanPaymentEvents, scanRequestEvents };
