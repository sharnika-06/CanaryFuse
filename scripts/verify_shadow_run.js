const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const [reportArg, keyArg, baselineArg, candidateArg, requestsArg] = process.argv.slice(2);
if (!reportArg || !keyArg || !baselineArg || !candidateArg || !requestsArg) {
  console.error('Usage: node scripts/verify_shadow_run.js <report.json> <trusted-ed25519-public-key.pem> <baseline.wasm> <candidate.wasm> <requests.json>');
  process.exit(2);
}
const root = path.resolve(__dirname, '..');
const envelope = JSON.parse(fs.readFileSync(reportArg, 'utf8'));
const key = crypto.createPublicKey(fs.readFileSync(keyArg));
if (key.asymmetricKeyType !== 'ed25519' || envelope.schema !== 'canaryfuse-signed-run/v1' ||
    typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') throw new Error('Invalid evidence envelope');
const payload = Buffer.from(envelope.payload, 'base64');
if (!crypto.verify(null, payload, key, Buffer.from(envelope.signature, 'base64'))) throw new Error('Evidence signature is invalid');
const report = JSON.parse(payload.toString('utf8'));
if (report.schema !== 'canaryfuse-shadow-run/v1' || report.scope !== 'offline-fresh-state-replay' || report.result !== 'passed') throw new Error('Unexpected report scope or result');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (report.baseline_sha256 !== sha(baselineArg) || report.candidate_sha256 !== sha(candidateArg) ||
    report.requests_sha256 !== sha(requestsArg) || report.cargo_lock_sha256 !== sha(path.join(root, 'contracts', 'Cargo.lock')) ||
    report.runner_sha256 !== sha(path.join(root, 'contracts', 'bot_wallet', 'tests', 'shadow_replay.rs'))) {
  throw new Error('Evidence does not match the supplied artifacts and replay runner');
}
console.log('Signature and artifact checksums verified for offline fresh-state replay; this does not prove live shadowing.');
console.log('Signed payload SHA-256:', crypto.createHash('sha256').update(payload).digest('hex'));
