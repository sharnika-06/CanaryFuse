'use strict';

// Experimental, not connected to promotion.

const fs = require('node:fs');
const { rpc } = require('@stellar/stellar-sdk');
const { scanDirectCalls } = require('./ledger-scan');
const { verifyIncludedObservation } = require('./live-evidence');

// Bounded reconciliation only. This is not proof of all requests or live execution.
async function auditIncludedCoverage(server, network, wallet, first, last, publicKey, identities, records) {
  if (!Array.isArray(records)) throw new Error('Evidence must be an array');
  if ((await server.getNetwork()).passphrase !== network) throw new Error('RPC network mismatch');
  const scan = await scanDirectCalls(server, network, wallet, first, last);
  const byTransaction = new Map();
  for (const record of records) {
    if (!record || typeof record.transaction_hash !== 'string' || byTransaction.has(record.transaction_hash)) throw new Error('Invalid or duplicate evidence transaction');
    byTransaction.set(record.transaction_hash, record.envelope);
  }
  if (byTransaction.size !== scan.requests.length) throw new Error('Evidence count does not match included direct invocations');
  const requestHashes = new Set();
  const matched = [];
  for (const transaction of scan.requests) {
    if (requestHashes.has(transaction.request_hash)) throw new Error('Duplicate request ID hash in ledger range');
    requestHashes.add(transaction.request_hash);
    if (!byTransaction.has(transaction.transaction_hash)) throw new Error('Missing evidence for included direct invocation');
    const verified = await verifyIncludedObservation(server, network, publicKey,
      byTransaction.get(transaction.transaction_hash), identities, transaction.transaction_hash);
    if (verified.inclusion_ledger !== transaction.ledger || verified.transaction_status !== transaction.status) throw new Error('RPC transaction records disagree');
    matched.push(verified);
  }
  return { scope: 'trusted-rpc-included-top-level-wallet-invocations-only', wallet,
    first_ledger: first, last_ledger: last, count: matched.length,
    regressions: matched.filter(item => item.regression).length, observations: matched, advisory: true };
}

async function main() {
  const [url, network, wallet, firstArg, lastArg, keyPath, identitiesPath, recordsPath] = process.argv.slice(2);
  if (!url || !network || !wallet || !/^[0-9]+$/.test(firstArg || '') || !/^[0-9]+$/.test(lastArg || '') ||
      !keyPath || !identitiesPath || !recordsPath) throw new Error('Usage: node audit-included-coverage.js <rpc-url> <network-passphrase> <wallet> <first-ledger> <last-ledger> <trusted-ed25519-public.pem> <expected-identities.json> <records.json>');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  const result = await auditIncludedCoverage(server, network, wallet, Number(firstArg), Number(lastArg),
    fs.readFileSync(keyPath), JSON.parse(fs.readFileSync(identitiesPath, 'utf8')), JSON.parse(fs.readFileSync(recordsPath, 'utf8')));
  console.log(JSON.stringify(result));
}

if (require.main === module) main().catch(error => { console.error('Included coverage audit failed:', error.message); process.exitCode = 1; });
module.exports = { auditIncludedCoverage };
