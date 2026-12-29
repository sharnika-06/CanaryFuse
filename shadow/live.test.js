'use strict';

// Experimental, not connected to promotion.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { Keypair, StrKey, Account, Address, Contract, TransactionBuilder, Networks, nativeToScVal, contract } = require('@stellar/stellar-sdk');
const { compare, snapshotSchema } = require('./live');
const { submitObservedPayment } = require('./observed-wallet');
const { verifyPolicy } = require('./verify-policy');
const { comparePolicy } = require('./policy-live');
const { createHash, generateKeyPairSync } = require('node:crypto');
const { verifyIncludedRequest } = require('./ledger-provenance');
const { signObservation, verifyIncludedObservation } = require('./live-evidence');
const { requestHash } = require('./request-id');
const { scanDirectCalls } = require('./ledger-scan');
const { auditIncludedCoverage } = require('./audit-included-coverage');

function guardSpec(fields = ['bot_paused', 'bot_used', 'epoch', 'fleet_paused', 'ledger', 'limits', 'new_recipient_blocked', 'recipient', 'recipient_blocked']) {
  const entries = ['PaymentSnapshot', 'Limits', 'EpochState', 'RecipientState'].map(name => ({
    type: 'scSpecEntryUdtStructV0', value: { name: Buffer.from(name), fields: (name === 'PaymentSnapshot' ? fields : ['value']).map(field => ({
      name: Buffer.from(field), type: { toXDR: () => field }
    })) }
  }));
  return { entries, getFunc: () => ({ inputs: [{ name: Buffer.from('snapshot'), type: { type: 'scSpecTypeUdt', udt: { name: Buffer.from('PaymentSnapshot') } } }] }) };
}

test('compares both contracts on the same RPC snapshot and flags a wider candidate', async (t) => {
  const original = contract.Spec.fromWasm;
  contract.Spec.fromWasm = () => guardSpec();
  t.after(() => { contract.Spec.fromWasm = original; });
  const baseline = StrKey.encodeContract(Buffer.alloc(32, 1));
  const candidate = StrKey.encodeContract(Buffer.alloc(32, 2));
  const bot = Keypair.random().publicKey();
  const recipient = Keypair.random().publicKey();
  const snapshot = { ledger: 100, epoch: { used: 20n }, bot_used: 10n, new_recipient_blocked: false };
  const calls = [];
  const server = { async getContractWasmByContractId(id) { return Buffer.from(id); }, async queryContract(contract, method, args) {
    calls.push({ contract, method, args });
    if (method === 'get_snapshot') return { isReadCall: true, result: { isOk: () => true, unwrap: () => snapshot } };
    assert.equal(args.snapshot, snapshot);
    assert.equal(args.amount, 12n);
    return { isReadCall: true, result: contract === baseline ? 5 : 0 };
  } };
  const result = await compare(server, baseline, candidate, { id: '1', bot, recipient, amount: '12' });
  assert.deepEqual(result, { id: '1', snapshot_ledger: 100, baseline_code: 5, candidate_code: 0, regression: true, advisory: true });
  assert.equal(calls.length, 3);
  assert.equal(calls[0].args.bot, bot);
  assert.equal(calls[2].contract, candidate);
  await assert.rejects(compare(server, baseline, candidate, { id: '2', bot, recipient, amount: '1e9' }), /Invalid request/);
  await assert.rejects(compare({ ...server, queryContract: async () => ({ isReadCall: false, result: snapshot }) }, baseline, candidate,
    { id: '3', bot, recipient, amount: '1' }), /non-read-only/);
});

test('rejects legacy guard snapshot schemas', () => {
  assert.doesNotThrow(() => snapshotSchema(guardSpec()));
  assert.throws(() => snapshotSchema(guardSpec(['bot_paused', 'epoch', 'fleet_paused', 'ledger', 'limits', 'recipient', 'recipient_blocked'])), /Incompatible PaymentSnapshot/);
});

test('rejects incompatible nested types and executable drift', async (t) => {
  const original = contract.Spec.fromWasm;
  t.after(() => { contract.Spec.fromWasm = original; });
  const baseline = StrKey.encodeContract(Buffer.alloc(32, 1));
  const candidate = StrKey.encodeContract(Buffer.alloc(32, 2));
  const request = { id: 'x', bot: Keypair.random().publicKey(), recipient: Keypair.random().publicKey(), amount: '1' };
  const altered = guardSpec();
  altered.entries.find(e => e.value.name.toString() === 'Limits').value.fields[0].type.toXDR = () => 'different';
  contract.Spec.fromWasm = wasm => wasm.toString() === candidate ? altered : guardSpec();
  let queried = false;
  const server = { getContractWasmByContractId: async id => Buffer.from(id), queryContract: async () => { queried = true; } };
  await assert.rejects(compare(server, baseline, candidate, request), /Incompatible snapshot schemas/);
  assert.equal(queried, false);

  contract.Spec.fromWasm = () => guardSpec();
  let reads = 0;
  const drift = {
    async getContractWasmByContractId(id) { return Buffer.from(++reads > 2 ? id + '-changed' : id); },
    async queryContract(_id, method) { return method === 'get_snapshot'
      ? { isReadCall: true, result: { isOk: () => true, unwrap: () => ({ ledger: 1, bot_used: 0n, new_recipient_blocked: false }) } }
      : { isReadCall: true, result: 0 }; }
  };
  await assert.rejects(compare(drift, baseline, candidate, request), /executable changed/);
});

test('compares deployed policy WASM to the verifier expected hash', async () => {
  const policy = StrKey.encodeContract(Buffer.alloc(32, 7));
  const wasm = Buffer.from('candidate wasm');
  const hash = createHash('sha256').update(wasm).digest('hex');
  const server = { async getContractWasmByContractId(address) { assert.equal(address, policy); return wasm; } };
  assert.deepEqual(await verifyPolicy(server, policy, hash), { policy, wasm_sha256: hash, advisory: true });
  await assert.rejects(verifyPolicy(server, policy, '0'.repeat(64)), /does not match/);
  await assert.rejects(verifyPolicy(server, policy, 'INVALID'), /lowercase/);
  await assert.rejects(verifyPolicy({ getContractWasmByContractId: async () => { throw new Error('RPC unavailable'); } }, policy, hash), /RPC unavailable/);
});

test('uses one simulated policy comparison and rejects observer drift', async () => {
  const observer = StrKey.encodeContract(Buffer.alloc(32, 10));
  const router = StrKey.encodeContract(Buffer.alloc(32, 11));
  const baseline = StrKey.encodeContract(Buffer.alloc(32, 12));
  const candidate = StrKey.encodeContract(Buffer.alloc(32, 13));
  const observerWasm = Buffer.from('observer');
  const observerHash = createHash('sha256').update(observerWasm).digest('hex');
  const routerHash = '12'.repeat(32);
  const candidateHash = '13'.repeat(32);
  const request = { id: 'policy-1', bot: Keypair.random().publicKey(), recipient: Keypair.random().publicKey(), amount: '10' };
  let invocations = 0;
  const server = {
    async getContractWasmByContractId(id) { assert.equal(id, observer); return observerWasm; },
    async queryContract(id, method, args) {
      assert.equal(id, observer);
      assert.equal(method, 'compare');
      assert.equal(args.amount, 10n);
      assert.equal(Buffer.from(args.candidate_hash).toString('hex'), candidateHash);
      invocations++;
      const observation = { ledger: 123, router, baseline, baseline_hash: Buffer.alloc(32, 12), candidate,
        candidate_hash: Buffer.from(candidateHash, 'hex'), baseline_allow: false, candidate_allow: true };
      return { isReadCall: true, result: { isOk: () => true, unwrap: () => observation } };
    }
  };
  const result = await comparePolicy(server, observer, observerHash, router, routerHash, candidate, candidateHash, request);
  assert.equal(result.baseline_policy, baseline);
  assert.equal(result.candidate_hash, candidateHash);
  assert.equal(result.ledger, 123);
  assert.equal(result.regression, true);
  assert.equal(invocations, 1);
  await assert.rejects(comparePolicy(server, observer, '0'.repeat(64), router, routerHash, candidate, candidateHash, request), /hash mismatch/);
  let reads = 0;
  const changed = { ...server, async getContractWasmByContractId() { return ++reads === 1 ? observerWasm : Buffer.from('changed'); } };
  await assert.rejects(comparePolicy(changed, observer, observerHash, router, routerHash, candidate, candidateHash, request), /changed during comparison/);
});

test('observes every attempted payment before submission, including failed submissions', async () => {
  const events = [];
  const options = { wallet: 'wallet', recipient: 'recipient', amount: '5',
    observe: async request => events.push(['observed', request]),
    submit: async payment => { events.push(['submitted', payment]); throw new Error('rejected'); },
    onObserverError: error => { throw error; } };
  await assert.rejects(submitObservedPayment(options), /rejected/);
  assert.equal(events[0][0], 'observed');
  assert.equal(events[0][1].bot, 'wallet');
  assert.equal(events[0][1].amount, '5');
  assert.equal(events[1][0], 'submitted');
  assert.equal(events[1][1].request_id, events[0][1].id);
  assert.equal(events[1][1].request_hash, requestHash(events[0][1].id));
  let submitted = false;
  let reported = false;
  const result = await submitObservedPayment({ ...options,
    observe: async () => { throw new Error('observer unavailable'); },
    submit: async () => { submitted = true; return 'sent'; },
    onObserverError: () => { reported = true; } });
  assert.equal(result, 'sent');
  assert.ok(submitted && reported);
});

test('matches an included wallet transaction and refuses incorrect provenance', async () => {
  const sender = Keypair.random();
  const wallet = StrKey.encodeContract(Buffer.alloc(32, 42));
  const recipient = Keypair.random().publicKey();
  const request = { id: 'observed-1', bot: wallet, recipient, amount: '17' };
  const tx = new TransactionBuilder(new Account(sender.publicKey(), '0'), { fee: '100', networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(wallet).call('send_payment', new Address(recipient).toScVal(), nativeToScVal(17n, { type: 'i128' }), nativeToScVal(Buffer.from(requestHash(request.id), 'hex'), { type: 'bytes' })))
    .setTimeout(30).build();
  const hash = Buffer.from(tx.hash()).toString('hex');
  const server = { async getTransaction(requested) { assert.equal(requested, hash); return { status: 'FAILED', ledger: 123, envelopeXdr: tx.toEnvelope() }; } };
  assert.deepEqual(await verifyIncludedRequest(server, Networks.TESTNET, hash, request), {
    id: 'observed-1', transaction_hash: hash, ledger: 123, status: 'FAILED',
    scope: 'included-top-level-wallet-invocation', advisory: true
  });
  await assert.rejects(verifyIncludedRequest(server, Networks.PUBLIC, hash, request), /network mismatch/);
  await assert.rejects(verifyIncludedRequest(server, Networks.TESTNET, hash, { ...request, amount: '18' }), /does not match/);
  await assert.rejects(verifyIncludedRequest(server, Networks.TESTNET, hash, { ...request, id: 'other' }), /does not match/);
  await assert.rejects(verifyIncludedRequest({ getTransaction: async () => ({ status: 'NOT_FOUND' }) }, Networks.TESTNET, hash, request), /not available/);
  const bump = TransactionBuilder.buildFeeBumpTransaction(sender, '100', tx, Networks.TESTNET);
  const bumpHash = Buffer.from(bump.hash()).toString('hex');
  const bumpServer = { async getTransaction() { return { status: 'SUCCESS', ledger: 124, envelopeXdr: bump.toEnvelope() }; } };
  assert.equal((await verifyIncludedRequest(bumpServer, Networks.TESTNET, bumpHash, request)).status, 'SUCCESS');

  const pages = [
    { transactions: [{ status: 'FAILED', ledger: 123, applicationOrder: 1, txHash: hash, envelopeXdr: tx.toEnvelope() }], oldestLedger: 100, latestLedger: 130, cursor: 'next' },
    { transactions: [{ status: 'SUCCESS', ledger: 124, applicationOrder: 1, txHash: bumpHash, envelopeXdr: bump.toEnvelope() }], oldestLedger: 100, latestLedger: 130, cursor: 'last' },
    { transactions: [], oldestLedger: 100, latestLedger: 130, cursor: 'last' }
  ];
  let page = 0;
  const scan = await scanDirectCalls({ getTransactions: async () => pages[page++] }, Networks.TESTNET, wallet, 123, 124);
  assert.equal(scan.requests.length, 2);
  assert.equal(scan.requests[0].request_hash, requestHash(request.id));
  assert.equal(scan.requests[0].status, 'FAILED');
  assert.equal(scan.requests[1].status, 'SUCCESS');
  await assert.rejects(scanDirectCalls({ getTransactions: async () => ({ transactions: [], oldestLedger: 124, latestLedger: 130 }) }, Networks.TESTNET, wallet, 123, 124), /not retained/);

  const keys = generateKeyPairSync('ed25519');
  const privatePem = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicPem = keys.publicKey.export({ type: 'spki', format: 'pem' });
  const identities = { observer: wallet, observer_hash: '1'.repeat(64), router: wallet, router_hash: '2'.repeat(64),
    baseline_policy: wallet, baseline_hash: '3'.repeat(64), candidate_policy: wallet, candidate_hash: '4'.repeat(64) };
  const observation = { id: request.id, ledger: 122, ...identities, baseline_allow: true, candidate_allow: true, regression: false, advisory: true };
  const signed = signObservation(request, observation, Networks.TESTNET, privatePem);
  const networkServer = { ...server, getNetwork: async () => ({ passphrase: Networks.TESTNET }) };
  const evidence = await verifyIncludedObservation(networkServer, Networks.TESTNET, publicPem, signed, identities, hash);
  assert.equal(evidence.transaction_status, 'FAILED');
  assert.equal(evidence.observation_ledger, 122);
  const changed = { ...signed, payload: Buffer.from('{}').toString('base64') };
  await assert.rejects(verifyIncludedObservation(networkServer, Networks.TESTNET, publicPem, changed, identities, hash), /signature/);
  await assert.rejects(verifyIncludedObservation(networkServer, Networks.TESTNET, publicPem, signed, { ...identities, router_hash: '0'.repeat(64) }, hash), /Unexpected router_hash/);
  const late = signObservation(request, { ...observation, ledger: 123 }, Networks.TESTNET, privatePem);
  await assert.rejects(verifyIncludedObservation(networkServer, Networks.TESTNET, publicPem, late, identities, hash), /must precede/);
  const auditServer = { ...networkServer, getTransactions: async query => query.startLedger ? pages[0] : pages[2] };
  const records = [{ transaction_hash: hash, envelope: signed }];
  const audit = await auditIncludedCoverage(auditServer, Networks.TESTNET, wallet, 123, 123, publicPem, identities, records);
  assert.equal(audit.count, 1);
  assert.equal(audit.observations[0].transaction_status, 'FAILED');
  await assert.rejects(auditIncludedCoverage(auditServer, Networks.TESTNET, wallet, 123, 123, publicPem, identities, []), /Evidence count/);
  await assert.rejects(auditIncludedCoverage(auditServer, Networks.TESTNET, wallet, 123, 123, publicPem, identities, [records[0], records[0]]), /duplicate/);
});
