'use strict';

// Experimental, not connected to promotion.

const fs = require('node:fs');
const { verifyAttempt } = require('./attempt-journal');
const { verifyObservation } = require('./live-evidence');

// Reconciles supplied records, not requests omitted from the supplied journal.
function auditAttemptCoverage(attempts, observations, network, attemptKey, observerKey, identities) {
  if (!Array.isArray(attempts) || !Array.isArray(observations)) throw new Error('Attempts and observations must be arrays');
  const byId = new Map();
  for (const envelope of observations) {
    const result = verifyObservation(network, observerKey, envelope, identities);
    if (byId.has(result.request.id)) throw new Error('Duplicate observation request ID');
    byId.set(result.request.id, result);
  }
  if (byId.size !== attempts.length) throw new Error('Evidence count does not match supplied attempts');
  const seen = new Set();
  const matched = [];
  for (const envelope of attempts) {
    const { request } = verifyAttempt(envelope, network, attemptKey);
    if (seen.has(request.id)) throw new Error('Duplicate attempt request ID');
    seen.add(request.id);
    const found = byId.get(request.id);
    if (!found) throw new Error('Missing observation for attempt');
    if (['bot', 'recipient', 'amount'].some(field => request[field] !== found.request[field])) throw new Error('Observation does not match attempt');
    matched.push({ request_id: request.id, observation_sha256: found.observation_sha256, regression: found.observation.regression });
  }
  return { scope: 'supplied-signed-attempts-only', count: matched.length,
    regressions: matched.filter(item => item.regression).length, observations: matched, advisory: true };
}

function main() {
  const [network, attemptKeyPath, observerKeyPath, identitiesPath, attemptsPath, observationsPath] = process.argv.slice(2);
  if (!network || !attemptKeyPath || !observerKeyPath || !identitiesPath || !attemptsPath || !observationsPath)
    throw new Error('Usage: node audit-attempt-coverage.js <network-passphrase> <attempt-public.pem> <observer-public.pem> <expected-identities.json> <attempts.json> <observations.json>');
  const json = file => JSON.parse(fs.readFileSync(file, 'utf8'));
  console.log(JSON.stringify(auditAttemptCoverage(json(attemptsPath), json(observationsPath), network,
    fs.readFileSync(attemptKeyPath), fs.readFileSync(observerKeyPath), json(identitiesPath))));
}

if (require.main === module) try { main(); } catch (error) { console.error('Attempt coverage audit failed:', error.message); process.exitCode = 1; }
module.exports = { auditAttemptCoverage };
