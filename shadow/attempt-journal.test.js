'use strict';

// Experimental, not connected to promotion.

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { generateKeyPairSync } = require('node:crypto');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { Keypair, StrKey, Networks } = require('@stellar/stellar-sdk');
const { recordAttempt, verifyAttempt, submitRecordedPayment } = require('./attempt-journal');
const { signObservation } = require('./live-evidence');
const { auditAttemptCoverage } = require('./audit-attempt-coverage');

test('journals signed requests before submission and retains rejected attempts', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'canary-attempt-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const keys = generateKeyPairSync('ed25519');
  const privateKey = keys.privateKey.export({ type: 'pkcs8', format: 'pem' });
  const publicKey = keys.publicKey.export({ type: 'spki', format: 'pem' });
  const wallet = StrKey.encodeContract(Buffer.alloc(32, 8));
  const recipient = Keypair.random().publicKey();
  let seen;
  const options = { journalDir: directory, network: Networks.TESTNET, privateKey, wallet, recipient, amount: '10',
    register: async payment => { assert.ok(await fs.readFile(path.join(directory, `${payment.request_hash}.json`), 'utf8')); },
    observe: request => { seen = request; }, onObserverError: () => {},
    submit: async payment => {
      const file = JSON.parse(await fs.readFile(path.join(directory, `${payment.request_hash}.json`), 'utf8'));
      assert.deepEqual(verifyAttempt(file, Networks.TESTNET, publicKey).request, seen);
      throw new Error('rejected before inclusion');
    } };
  await assert.rejects(submitRecordedPayment(options), /rejected before inclusion/);
  const files = await fs.readdir(directory);
  assert.equal(files.length, 1);
  const envelope = JSON.parse(await fs.readFile(path.join(directory, files[0]), 'utf8'));
  const record = verifyAttempt(envelope, Networks.TESTNET, publicKey);
  const identities = { observer: wallet, observer_hash: '1'.repeat(64), router: wallet, router_hash: '2'.repeat(64),
    baseline_policy: wallet, baseline_hash: '3'.repeat(64), candidate_policy: wallet, candidate_hash: '4'.repeat(64) };
  const observation = { id: record.request.id, ledger: 10, ...identities, baseline_allow: true, candidate_allow: true, regression: false, advisory: true };
  const signed = signObservation(record.request, observation, Networks.TESTNET, privateKey);
  const audit = (attempts, observations) => auditAttemptCoverage(attempts, observations, Networks.TESTNET, publicKey, publicKey, identities);
  assert.equal(audit([envelope], [signed]).count, 1);
  assert.throws(() => audit([envelope], []), /Evidence count/);
  const mismatch = signObservation({ ...record.request, amount: '11' }, observation, Networks.TESTNET, privateKey);
  assert.throws(() => audit([envelope], [mismatch]), /does not match/);
  assert.throws(() => audit([envelope, envelope], [signed, signed]), /Duplicate observation/);
  await assert.rejects(recordAttempt(directory, Networks.TESTNET, privateKey, record.request), /EEXIST/);
  assert.throws(() => verifyAttempt({ ...envelope, payload: Buffer.from('{}').toString('base64') }, Networks.TESTNET, publicKey), /signature/);
  assert.throws(() => verifyAttempt(envelope, Networks.PUBLIC, publicKey), /network/);
  let submitted = false;
  await assert.rejects(submitRecordedPayment({ ...options, journalDir: path.join(directory, 'missing'), submit: () => { submitted = true; } }), /ENOENT/);
  assert.equal(submitted, false);
});
