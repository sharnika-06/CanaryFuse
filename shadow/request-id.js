'use strict';

// Experimental, not connected to promotion.

const { createHash } = require('node:crypto');

function requestHash(id) {
  if (typeof id !== 'string' || !id || id.length > 128) throw new Error('Invalid request ID');
  return createHash('sha256').update('canaryfuse-request/v1\0', 'utf8').update(id, 'utf8').digest('hex');
}
module.exports = { requestHash };
