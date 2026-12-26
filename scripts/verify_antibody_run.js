const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const [reportArg, keyArg, guardArg, managerArg] = process.argv.slice(2);
if (!reportArg || !keyArg || !guardArg || !managerArg) {
  console.error('Usage: node scripts/verify_antibody_run.js <report.json> <trusted-ed25519-public-key.pem> <guard.wasm> <manager.wasm>');
  process.exit(2);
}
const root = path.resolve(__dirname, '..');
const envelope = JSON.parse(fs.readFileSync(reportArg, 'utf8'));
const key = crypto.createPublicKey(fs.readFileSync(keyArg));
if (key.asymmetricKeyType !== 'ed25519' || envelope.schema !== 'canaryfuse-signed-run/v1' ||
    typeof envelope.payload !== 'string' || typeof envelope.signature !== 'string') throw new Error('Invalid evidence envelope');
const payload = Buffer.from(envelope.payload, 'base64');
const signature = Buffer.from(envelope.signature, 'base64');
if (!crypto.verify(null, payload, key, signature)) throw new Error('Evidence signature is invalid');
const report = JSON.parse(payload.toString('utf8'));
if (report.schema !== 'canaryfuse-antibody-run/v1' || report.scope !== 'local-guard-and-manager-replay' || report.result !== 'passed') throw new Error('Unexpected report scope or result');
const sha = file => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const manifestPath = path.join(root, 'antibodies', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!Array.isArray(manifest.vectors) || !manifest.vectors.length ||
    manifest.vectors.some(name => typeof name !== 'string' || !/^[A-Za-z0-9_-]+\.json$/.test(name)) ||
    new Set(manifest.vectors).size !== manifest.vectors.length || !Array.isArray(report.vectors) ||
    report.vectors.length !== manifest.vectors.length) throw new Error('Invalid vector manifest');
const matches = report.guard_sha256 === sha(guardArg) && report.manager_sha256 === sha(managerArg) &&
  report.manifest_sha256 === sha(manifestPath) &&
  report.cargo_lock_sha256 === sha(path.join(root, 'contracts', 'Cargo.lock')) &&
  report.runner_sha256 === sha(path.join(root, 'contracts', 'bot_wallet', 'tests', 'antibody_replay.rs')) &&
  manifest.vectors.every((name, i) => report.vectors[i].name === name && report.vectors[i].sha256 === sha(path.join(root, 'antibodies', name)));
if (!matches) throw new Error('Evidence does not match the supplied artifacts and current suite');
console.log('Signature and artifact checksums verified. This authenticates a verifier assertion, not proof of execution.');
console.log('Signed payload SHA-256:', crypto.createHash('sha256').update(payload).digest('hex'));
