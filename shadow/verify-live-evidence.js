'use strict';

// Experimental, not connected to promotion.

const fs = require('node:fs');
const { rpc } = require('@stellar/stellar-sdk');
const { verifyIncludedObservation } = require('./live-evidence');

async function main() {
  const [url, network, publicKeyPath, transactionHash, envelopePath, expectedPath] = process.argv.slice(2);
  if (!url || !network || !publicKeyPath || !transactionHash || !envelopePath || !expectedPath) {
    throw new Error('Usage: node verify-live-evidence.js <rpc-url> <network-passphrase> <trusted-ed25519-public.pem> <tx-hash> <signed-observation.json> <expected-identities.json>');
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  const result = await verifyIncludedObservation(server, network, fs.readFileSync(publicKeyPath),
    JSON.parse(fs.readFileSync(envelopePath, 'utf8')), JSON.parse(fs.readFileSync(expectedPath, 'utf8')), transactionHash);
  console.log(JSON.stringify(result));
}

main().catch(error => { console.error('Live evidence verification failed:', error.message); process.exitCode = 1; });
