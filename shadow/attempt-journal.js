'use strict';

// Experimental, not connected to promotion.

const crypto = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { validateRequest } = require('./live');
const { requestHash } = require('./request-id');
const { submitObservedPayment } = require('./observed-wallet');

function verifyAttempt(envelope, network, publicKey) {
  const key = crypto.createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || !envelope || envelope.schema !== 'canaryfuse-signed-attempt/v1' ||
      typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') throw new Error('Invalid attempt envelope');
  const payload = Buffer.from(envelope.payload, 'base64');
  if (!crypto.verify(null, payload, key, Buffer.from(envelope.signature, 'base64'))) throw new Error('Attempt signature is invalid');
  const record = JSON.parse(payload.toString('utf8'));
  if (!network || record.schema !== 'canaryfuse-attempt/v1' || record.network_passphrase !== network) throw new Error('Invalid attempt network or schema');
  validateRequest(record.request);
  if (record.request_hash !== requestHash(record.request.id)) throw new Error('Attempt request hash mismatch');
  return record;
}

// Exclusive per-request files avoid concurrent appends and are flushed before submission.
async function recordAttempt(directory, network, privateKey, request) {
  validateRequest(request);
  const key = crypto.createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ed25519' || typeof network !== 'string' || !network) throw new Error('Invalid attempt network or key');
  const hash = requestHash(request.id);
  const payload = Buffer.from(JSON.stringify({ schema: 'canaryfuse-attempt/v1', network_passphrase: network, request, request_hash: hash }));
  const envelope = { schema: 'canaryfuse-signed-attempt/v1', payload: payload.toString('base64'), signature: crypto.sign(null, payload, key).toString('base64') };
  const file = await fs.open(path.join(directory, `${hash}.json`), 'wx', 0o600);
  try {
    await file.writeFile(JSON.stringify(envelope) + '\n');
    await file.sync();
  } finally {
    await file.close();
  }
  return hash;
}

async function submitRecordedPayment(options) {
  const { journalDir, network, privateKey, ...payment } = options;
  if (typeof journalDir !== 'string' || !journalDir || typeof payment.register !== 'function') throw new Error('Invalid journal directory or registration callback');
  return submitObservedPayment({ ...payment, recordAttempt: request => recordAttempt(journalDir, network, privateKey, request) });
}

module.exports = { recordAttempt, verifyAttempt, submitRecordedPayment };
