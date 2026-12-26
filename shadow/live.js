'use strict';

// Experimental, not connected to promotion.

const readline = require('node:readline');
const { rpc, StrKey } = require('@stellar/stellar-sdk');

function address(value) {
  return typeof value === 'string' && (StrKey.isValidEd25519PublicKey(value) || StrKey.isValidContract(value));
}

function validateRequest(request) {
  if (!request || typeof request.id !== 'string' || !request.id || request.id.length > 128 ||
      !address(request.bot) || !address(request.recipient) || typeof request.amount !== 'string' ||
      !/^[1-9][0-9]{0,38}$/.test(request.amount)) throw new Error('Invalid request');
  const amount = BigInt(request.amount);
  if (amount > (1n << 127n) - 1n) throw new Error('Amount exceeds i128');
  return amount;
}

async function compare(server, baseline, candidate, request) {
  const amount = validateRequest(request);
  const snapshotCall = await server.queryContract(baseline, 'get_snapshot', { bot: request.bot, recipient: request.recipient });
  if (!snapshotCall.isReadCall || !snapshotCall.result || typeof snapshotCall.result.isOk !== 'function' || !snapshotCall.result.isOk()) throw new Error('Invalid or non-read-only snapshot');
  const snapshot = snapshotCall.result.unwrap();
  if (!snapshot || !Number.isSafeInteger(snapshot.ledger)) throw new Error('Invalid snapshot ledger');
  const args = { snapshot, amount };
  const baselineCall = await server.queryContract(baseline, 'shadow_decision', args);
  const candidateCall = await server.queryContract(candidate, 'shadow_decision', args);
  if (!baselineCall.isReadCall || !candidateCall.isReadCall ||
      !Number.isInteger(baselineCall.result) || baselineCall.result < 0 ||
      !Number.isInteger(candidateCall.result) || candidateCall.result < 0) throw new Error('Invalid or non-read-only decision');
  return { id: request.id, snapshot_ledger: snapshot.ledger, baseline_code: baselineCall.result,
    candidate_code: candidateCall.result, regression: baselineCall.result !== 0 && candidateCall.result === 0,
    advisory: true };
}

async function run() {
  const { STELLAR_RPC_URL: url, CANARY_BASELINE_CONTRACT: baseline, CANARY_CANDIDATE_CONTRACT: candidate } = process.env;
  if (!url || !StrKey.isValidContract(baseline || '') || !StrKey.isValidContract(candidate || '')) {
    throw new Error('Set STELLAR_RPC_URL, CANARY_BASELINE_CONTRACT and CANARY_CANDIDATE_CONTRACT');
  }
  const parsed = new URL(url);
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(parsed.hostname))) {
    throw new Error('RPC must use HTTPS, except on loopback');
  }
  const server = new rpc.Server(url, { allowHttp: parsed.protocol === 'http:' });
  const input = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of input) {
    if (!line.trim()) continue;
    if (line.length > 8192) throw new Error('Request exceeds size limit');
    const result = await compare(server, baseline, candidate, JSON.parse(line));
    process.stdout.write(JSON.stringify(result) + '\n');
  }
}

if (require.main === module) run().catch(error => { console.error('Shadow observer stopped:', error.message); process.exitCode = 1; });
module.exports = { compare, validateRequest };
