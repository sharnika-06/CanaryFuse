// Signs an offline replay report, not a live shadow attestation.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const [baselineArg, candidateArg, requestsArg, outputArg, keyArg] = process.argv.slice(2);
if (!baselineArg || !candidateArg || !requestsArg || !outputArg || !keyArg) {
  console.error('Usage: node scripts/record_shadow_run.js <baseline.wasm> <candidate.wasm> <requests.json> <new-report.json> <ed25519-private-key.pem>');
  process.exit(2);
}
const root = path.resolve(__dirname, '..');
const baseline = path.resolve(baselineArg);
const candidate = path.resolve(candidateArg);
const requests = path.resolve(requestsArg);
const key = crypto.createPrivateKey(fs.readFileSync(path.resolve(keyArg)));
if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 private key is required');
const inputs = [baseline, candidate, requests, path.join(root, 'contracts', 'Cargo.lock'),
  path.join(root, 'contracts', 'bot_wallet', 'tests', 'shadow_replay.rs')];
const sha = data => crypto.createHash('sha256').update(data).digest('hex');
const hashes = () => inputs.map(file => sha(fs.readFileSync(file)));
const before = hashes();
const result = spawnSync('cargo', ['test', '-p', 'canary_bot_wallet', '--test', 'shadow_replay', '--locked', '--', '--ignored', '--nocapture'], {
  cwd: path.join(root, 'contracts'), env: { ...process.env, CANARY_BASELINE_WASM: baseline, CANARY_CANDIDATE_WASM: candidate, CANARY_REQUESTS: requests },
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32'
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error || result.status !== 0) throw new Error('Replay failed; no report was written');
if (JSON.stringify(before) !== JSON.stringify(hashes())) throw new Error('An input changed during replay; no report was written');
const report = { schema: 'canaryfuse-shadow-run/v1', scope: 'offline-fresh-state-replay',
  baseline_sha256: before[0], candidate_sha256: before[1], requests_sha256: before[2],
  cargo_lock_sha256: before[3], runner_sha256: before[4],
  stdout_sha256: sha(result.stdout || ''), stderr_sha256: sha(result.stderr || ''), result: 'passed' };
const payload = Buffer.from(JSON.stringify(report), 'utf8');
const envelope = { schema: 'canaryfuse-signed-run/v1', payload: payload.toString('base64'),
  signature: crypto.sign(null, payload, key).toString('base64') };
fs.writeFileSync(path.resolve(outputArg), JSON.stringify(envelope, null, 2) + '\n', { flag: 'wx' });
console.log('Signed offline replay report written:', path.resolve(outputArg));
