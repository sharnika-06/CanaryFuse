'use strict';

// Experimental, not connected to promotion.

const { randomUUID } = require('node:crypto');
const { requestHash } = require('./request-id');

// Opt-in adapter for an agent that already submits wallet payments. The observer
// is advisory: its failure is reported but never changes payment authorization.
async function submitObservedPayment({ wallet, recipient, amount, observe, submit, onObserverError, recordAttempt, register }) {
  if (typeof wallet !== 'string' || !wallet || typeof recipient !== 'string' || !recipient ||
      typeof amount !== 'string' || !/^[1-9][0-9]{0,38}$/.test(amount) || BigInt(amount) > (1n << 127n) - 1n ||
      typeof observe !== 'function' || typeof submit !== 'function' || typeof onObserverError !== 'function' ||
      (recordAttempt !== undefined && typeof recordAttempt !== 'function') || (register !== undefined && typeof register !== 'function')) {
    throw new Error('Invalid observed payment');
  }
  const request = { id: randomUUID(), bot: wallet, recipient, amount };
  if (recordAttempt) await recordAttempt(request);
  if (register) await register({ recipient, amount, request_id: request.id, request_hash: requestHash(request.id) });
  const report = error => {
    try { onObserverError(error, request); } catch (_) { /* advisory reporting must not block payment */ }
  };
  try {
    Promise.resolve(observe(request)).catch(report);
  } catch (error) {
    report(error);
  }
  return submit({ recipient, amount, request_id: request.id, request_hash: requestHash(request.id) });
}

module.exports = { submitObservedPayment };
