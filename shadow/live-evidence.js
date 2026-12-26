'use strict';

// Experimental, not connected to promotion.

const crypto = require('node:crypto');
const { validateRequest } = require('./live');
const { verifyIncludedRequest } = require('./ledger-provenance');

function signObservation(request, observation, networkPassphrase, privateKey) {
  validateRequest(request);
  const key = crypto.createPrivateKey(privateKey);
  if (key.asymmetricKeyType !== 'ed25519' || typeof networkPassphrase !== 'string' || !networkPassphrase ||
      !observation || observation.id !== request.id || observation.advisory !== true || !Number.isSafeInteger(observation.ledger)) {
    throw new Error('Invalid observation, network or signing key');
  }
  const payload = Buffer.from(JSON.stringify({ schema: 'canaryfuse-policy-observation/v1',
    scope: 'single-advisory-simulation', network_passphrase: networkPassphrase, request, observation }), 'utf8');
  return { schema: 'canaryfuse-signed-observation/v1', payload: payload.toString('base64'),
    signature: crypto.sign(null, payload, key).toString('base64') };
}

function verifyObservation(networkPassphrase, publicKey, envelope, expected) {
  const key = crypto.createPublicKey(publicKey);
  if (key.asymmetricKeyType !== 'ed25519' || !envelope || envelope.schema !== 'canaryfuse-signed-observation/v1' ||
      typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') throw new Error('Invalid observation envelope');
  const payload = Buffer.from(envelope.payload, 'base64');
  if (!crypto.verify(null, payload, key, Buffer.from(envelope.signature, 'base64'))) throw new Error('Observation signature is invalid');
  const record = JSON.parse(payload.toString('utf8'));
  const o = record.observation;
  if (record.schema !== 'canaryfuse-policy-observation/v1' || record.scope !== 'single-advisory-simulation' ||
      record.network_passphrase !== networkPassphrase || !o || o.id !== record.request?.id || o.advisory !== true ||
      !Number.isSafeInteger(o.ledger) || o.ledger <= 0 || typeof o.baseline_allow !== 'boolean' || typeof o.candidate_allow !== 'boolean' ||
      o.regression !== (!o.baseline_allow && o.candidate_allow)) throw new Error('Invalid signed observation');
  for (const field of ['observer', 'observer_hash', 'router', 'router_hash', 'baseline_policy', 'baseline_hash', 'candidate_policy', 'candidate_hash']) {
    if (!expected || typeof expected[field] !== 'string' || expected[field] !== o[field]) throw new Error(`Unexpected ${field}`);
  }
  validateRequest(record.request);
  return { request: record.request, observation: o, observation_sha256: crypto.createHash('sha256').update(payload).digest('hex') };
}

async function verifyIncludedObservation(server, networkPassphrase, publicKey, envelope, expected, transactionHash) {
  const verified = verifyObservation(networkPassphrase, publicKey, envelope, expected);
  const o = verified.observation;
  if ((await server.getNetwork()).passphrase !== networkPassphrase) throw new Error('RPC network mismatch');
  const inclusion = await verifyIncludedRequest(server, networkPassphrase, transactionHash, verified.request);
  if (o.ledger >= inclusion.ledger) throw new Error('Observation must precede the included transaction ledger');
  return { observation_sha256: verified.observation_sha256,
    transaction_hash: transactionHash, observation_ledger: o.ledger, inclusion_ledger: inclusion.ledger,
    transaction_status: inclusion.status, regression: o.regression,
    scope: 'single-signed-observation-and-included-top-level-invocation', advisory: true };
}

module.exports = { signObservation, verifyObservation, verifyIncludedObservation };
