'use strict';

// Experimental, not connected to promotion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { Address, Contract, Networks, StrKey, nativeToScVal, xdr } = require('@stellar/stellar-sdk');
const { scanPaymentEvents, scanRequestEvents } = require('./payment-events');
const { auditPaymentCoverage } = require('./audit-payment-coverage');
const { signObservation } = require('./live-evidence');
const { requestHash } = require('./request-id');

const wallet = StrKey.encodeContract(Buffer.alloc(32, 1));
const asset = StrKey.encodeContract(Buffer.alloc(32, 2));
const recipient = StrKey.encodeEd25519PublicKey(Buffer.alloc(32, 3));
const sym = text => nativeToScVal(text, { type: 'symbol' });
const event = id => ({ id, ledger: 10, type: 'contract', contractId: new Contract(wallet), txHash: 'a'.repeat(64),
  topic: [sym('canary'), sym('payment'), nativeToScVal(Buffer.alloc(32, 4), { type: 'bytes' })],
  value: xdr.ScVal.scvMap([['amount', nativeToScVal(5n, { type: 'i128' })],
    ['asset', new Address(asset).toScVal()], ['recipient', new Address(recipient).toScVal()]]
    .map(([key, val]) => new xdr.ScMapEntry({ key: sym(key), val }))) });
const page = (events, cursor = 'next') => ({ events, cursor, oldestLedger: 1, latestLedger: 20 });

test('scans committed events across pages without collapsing repeated request IDs', async () => {
  const calls = [];
  const server = { getEvents: async args => { calls.push(args); return calls.length === 1 ? page([event('1')]) : calls.length === 2 ? page([event('2')], 'next2') : page([]); } };
  const result = await scanPaymentEvents(server, wallet, 10, 11);
  assert.equal(result.events.length, 2);
  assert.equal(result.events[0].request_hash, '04'.repeat(32));
  assert.equal(result.events[0].amount, '5');
  assert.equal(result.events[0].recipient, recipient);
  assert.equal(calls[0].endLedger, 12);
  assert.equal(calls[1].cursor, 'next');
  assert.equal(calls[1].startLedger, undefined);
});

test('rejects missing retention, repeated pages and invalid event data', async () => {
  await assert.rejects(scanPaymentEvents({ getEvents: async () => ({ ...page([]), oldestLedger: 11 }) }, wallet, 10, 11), /not retained/);
  await assert.rejects(scanPaymentEvents({ getEvents: async () => page([event('1')]) }, wallet, 10, 11), /duplicate/);
  const invalid = event('1'); invalid.topic[2] = nativeToScVal(Buffer.alloc(1), { type: 'bytes' });
  await assert.rejects(scanPaymentEvents({ getEvents: async () => page([invalid]) }, wallet, 10, 11), /event data/);
});

test('scans owner-registered requests even without a payment event', async () => {
  const registered = event('registered');
  registered.topic[1] = sym('request');
  registered.value = xdr.ScVal.scvMap([['amount', nativeToScVal(5n, { type: 'i128' })], ['recipient', new Address(recipient).toScVal()]]
    .map(([key, val]) => new xdr.ScMapEntry({ key: sym(key), val })));
  const result = await scanRequestEvents({ getEvents: async args => args.cursor ? page([]) : page([registered]) }, wallet, 10, 10);
  assert.equal(result.scope, 'committed-wallet-request-events');
  assert.equal(result.events[0].recipient, recipient);
  assert.equal(result.events[0].amount, '5');
});

test('reconciles signed observations with committed events and rejects incomplete or replayed coverage', async () => {
  const keys = generateKeyPairSync('ed25519');
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
  const request = { id: 'request-1', bot: wallet, recipient, amount: '5' };
  const identities = { observer: wallet, observer_hash: '1'.repeat(64), router: wallet, router_hash: '2'.repeat(64),
    baseline_policy: wallet, baseline_hash: '3'.repeat(64), candidate_policy: wallet, candidate_hash: '4'.repeat(64) };
  const observation = { id: request.id, ledger: 9, ...identities, baseline_allow: true, candidate_allow: true, regression: false, advisory: true };
  const envelope = signObservation(request, observation, Networks.TESTNET, privateKey);
  const payment = event('1');
  payment.topic[2] = nativeToScVal(Buffer.from(requestHash(request.id), 'hex'), { type: 'bytes' });
  const wasm = Buffer.from('wallet wasm');
  const hash = createHash('sha256').update(wasm).digest('hex');
  let events = [payment];
  const server = { getNetwork: async () => ({ passphrase: Networks.TESTNET }), getContractWasmByContractId: async () => wasm,
    getEvents: async args => args.cursor ? page([]) : page(events) };
  const audit = records => auditPaymentCoverage(server, Networks.TESTNET, wallet, hash, 10, 10, publicKey, identities, records);
  const records = [{ event_id: '1', envelope }];
  assert.equal((await audit(records)).count, 1);
  await assert.rejects(audit([]), /Evidence count/);
  await assert.rejects(audit([{ event_id: 'missing', envelope }]), /Missing evidence/);
  const wrongRequest = { ...request, amount: '6' };
  await assert.rejects(audit([{ event_id: '1', envelope: signObservation(wrongRequest, observation, Networks.TESTNET, privateKey) }]), /does not match/);
  await assert.rejects(audit([{ event_id: '1', envelope: signObservation(request, { ...observation, ledger: 10 }, Networks.TESTNET, privateKey) }]), /must precede/);
  const changed = { ...envelope, payload: Buffer.from('{}').toString('base64') };
  await assert.rejects(audit([{ event_id: '1', envelope: changed }]), /signature/);
  events = [payment, { ...payment, id: '2' }];
  await assert.rejects(audit([...records, { event_id: '2', envelope }]), /Duplicate request ID/);
});
