'use strict';

// Experimental, not connected to promotion.

const readline = require('node:readline');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { rpc, StrKey } = require('@stellar/stellar-sdk');
const { validateRequest } = require('./live');

async function comparePolicy(server, observer, observerHash, router, routerHash, candidate, expectedHash, request) {
  if (!StrKey.isValidContract(observer || '') || !StrKey.isValidContract(router || '') || !StrKey.isValidContract(candidate || '') ||
      typeof observerHash !== 'string' || !/^[0-9a-f]{64}$/.test(observerHash) ||
      typeof routerHash !== 'string' || !/^[0-9a-f]{64}$/.test(routerHash) ||
      typeof expectedHash !== 'string' || !/^[0-9a-f]{64}$/.test(expectedHash)) throw new Error('Invalid observer, router, candidate or hash');
  const amount = validateRequest(request);
  const observerDigest = async () => crypto.createHash('sha256').update(await server.getContractWasmByContractId(observer)).digest('hex');
  if (await observerDigest() !== observerHash) throw new Error('Observer executable hash mismatch');
  const args = { router, router_hash: Buffer.from(routerHash, 'hex'), candidate,
    candidate_hash: Buffer.from(expectedHash, 'hex'), bot: request.bot, recipient: request.recipient, amount };
  const call = await server.queryContract(observer, 'compare', args);
  if (await observerDigest() !== observerHash) throw new Error('Observer executable changed during comparison');
  if (!call.isReadCall || !call.result || typeof call.result.isOk !== 'function' || !call.result.isOk()) throw new Error('Invalid or non-read-only comparison');
  const result = call.result.unwrap();
  if (!result || result.router !== router || result.candidate !== candidate || !StrKey.isValidContract(result.baseline || '') ||
      !Number.isSafeInteger(result.ledger) || typeof result.baseline_allow !== 'boolean' || typeof result.candidate_allow !== 'boolean' ||
      !(result.baseline_hash instanceof Uint8Array) || result.baseline_hash.length !== 32 ||
      !(result.candidate_hash instanceof Uint8Array) || Buffer.from(result.candidate_hash).toString('hex') !== expectedHash) throw new Error('Invalid comparison result');
  return { id: request.id, ledger: result.ledger, observer, observer_hash: observerHash, router, router_hash: routerHash, baseline_policy: result.baseline,
    baseline_hash: Buffer.from(result.baseline_hash).toString('hex'), candidate_policy: candidate, candidate_hash: expectedHash,
    baseline_allow: result.baseline_allow, candidate_allow: result.candidate_allow,
    regression: !result.baseline_allow && result.candidate_allow, advisory: true };
}

async function run() {
  const { STELLAR_RPC_URL: url, CANARY_RULEBOOK_CONTRACT: router,
    CANARY_RULEBOOK_HASH: routerHash, CANARY_POLICY_OBSERVER: observer, CANARY_OBSERVER_HASH: observerHash,
    CANARY_CANDIDATE_POLICY: candidate, CANARY_CANDIDATE_HASH: hash } = process.env;
  if (!url || !router || !routerHash || !observer || !observerHash || !candidate || !hash) throw new Error('Set RPC URL, observer, rulebook and candidate addresses and hashes');
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) throw new Error('RPC must use HTTPS, except on loopback');
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  const privateKey = process.env.CANARY_EVIDENCE_PRIVATE_KEY ? fs.readFileSync(process.env.CANARY_EVIDENCE_PRIVATE_KEY) : null;
  const network = privateKey ? (await server.getNetwork()).passphrase : null;
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;
    if (line.length > 8192) throw new Error('Request exceeds size limit');
    const request = JSON.parse(line);
    const result = await comparePolicy(server, observer, observerHash, router, routerHash, candidate, hash, request);
    const output = privateKey ? require('./live-evidence').signObservation(request, result, network, privateKey) : result;
    process.stdout.write(JSON.stringify(output) + '\n');
  }
}

if (require.main === module) run().catch(error => { console.error('Policy observer stopped:', error.message); process.exitCode = 1; });
module.exports = { comparePolicy };
