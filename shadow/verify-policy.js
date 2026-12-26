'use strict';

// Experimental, not connected to promotion.

const crypto = require('node:crypto');
const { rpc, StrKey } = require('@stellar/stellar-sdk');

// Advisory RPC check only: policy code can change after this call.
async function verifyPolicy(server, policy, expectedHash) {
  if (!StrKey.isValidContract(policy || '') || typeof expectedHash !== 'string' || !/^[0-9a-f]{64}$/.test(expectedHash)) {
    throw new Error('Expected a contract address and lowercase SHA-256 hash');
  }
  const wasm = await server.getContractWasmByContractId(policy);
  const actual = crypto.createHash('sha256').update(wasm).digest('hex');
  if (actual !== expectedHash) throw new Error('Deployed policy executable does not match the expected hash');
  return { policy, wasm_sha256: actual, advisory: true };
}

async function main() {
  const [url, policy, hash] = process.argv.slice(2);
  if (!url || !policy || !hash) throw new Error('Usage: node verify-policy.js <rpc-url> <policy-contract> <wasm-sha256>');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  console.log(JSON.stringify(await verifyPolicy(server, policy, hash)));
}

if (require.main === module) main().catch(error => { console.error('Policy verification failed:', error.message); process.exitCode = 1; });
module.exports = { verifyPolicy };
