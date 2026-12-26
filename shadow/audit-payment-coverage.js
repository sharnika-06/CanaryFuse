'use strict';

// Experimental, not connected to promotion.

const fs = require('node:fs');
const { rpc } = require('@stellar/stellar-sdk');
const { scanPaymentEvents } = require('./payment-events');
const { verifyObservation } = require('./live-evidence');
const { verifyPolicy } = require('./verify-policy');
const { requestHash } = require('./request-id');

// Covers committed events only, assuming a trusted RPC and the expected wallet code throughout the range.
async function auditPaymentCoverage(server, network, wallet, walletHash, first, last, publicKey, identities, records) {
  if (!Array.isArray(records)) throw new Error('Evidence must be an array');
  if ((await server.getNetwork()).passphrase !== network) throw new Error('RPC network mismatch');
  await verifyPolicy(server, wallet, walletHash);
  const scan = await scanPaymentEvents(server, wallet, first, last);
  const byEvent = new Map();
  for (const record of records) {
    if (!record || typeof record.event_id !== 'string' || !record.event_id || byEvent.has(record.event_id)) throw new Error('Invalid or duplicate evidence event');
    byEvent.set(record.event_id, record.envelope);
  }
  if (byEvent.size !== scan.events.length) throw new Error('Evidence count does not match committed payments');
  const requestHashes = new Set();
  const matched = [];
  for (const event of scan.events) {
    if (requestHashes.has(event.request_hash)) throw new Error('Duplicate request ID hash in ledger range');
    requestHashes.add(event.request_hash);
    if (!byEvent.has(event.event_id)) throw new Error('Missing evidence for committed payment');
    const verified = verifyObservation(network, publicKey, byEvent.get(event.event_id), identities);
    const { request, observation } = verified;
    if (request.bot !== wallet || requestHash(request.id) !== event.request_hash ||
        request.recipient !== event.recipient || request.amount !== event.amount) throw new Error('Observation does not match payment event');
    if (observation.ledger >= event.ledger) throw new Error('Observation must precede the payment ledger');
    matched.push({ event_id: event.event_id, transaction_hash: event.transaction_hash, ledger: event.ledger,
      observation_ledger: observation.ledger, observation_sha256: verified.observation_sha256, regression: observation.regression });
  }
  await verifyPolicy(server, wallet, walletHash);
  return { scope: 'trusted-rpc-committed-wallet-payment-events-only', wallet, wallet_hash: walletHash,
    first_ledger: first, last_ledger: last, count: matched.length,
    regressions: matched.filter(item => item.regression).length, observations: matched, advisory: true };
}

async function main() {
  const [url, network, wallet, hash, first, last, keyPath, identitiesPath, recordsPath] = process.argv.slice(2);
  if (!url || !network || !wallet || !hash || !/^[0-9]+$/.test(first || '') || !/^[0-9]+$/.test(last || '') || !keyPath || !identitiesPath || !recordsPath)
    throw new Error('Usage: node audit-payment-coverage.js <rpc-url> <network-passphrase> <wallet> <wallet-wasm-sha256> <first-ledger> <last-ledger> <trusted-ed25519-public.pem> <expected-identities.json> <records.json>');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  console.log(JSON.stringify(await auditPaymentCoverage(server, network, wallet, hash, Number(first), Number(last), fs.readFileSync(keyPath),
    JSON.parse(fs.readFileSync(identitiesPath, 'utf8')), JSON.parse(fs.readFileSync(recordsPath, 'utf8')))));
}

if (require.main === module) main().catch(error => { console.error('Payment coverage audit failed:', error.message); process.exitCode = 1; });
module.exports = { auditPaymentCoverage };
