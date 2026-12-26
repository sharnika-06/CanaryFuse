// The verifier signs a local run report; the signature authenticates the signer, not execution.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawnSync } = require('node:child_process');

const [guardArg, managerArg, outputArg, keyArg] = process.argv.slice(2);
if (!guardArg || !managerArg || !outputArg || !keyArg) {
  console.error('Usage: node scripts/record_antibody_run.js <guard.wasm> <manager.wasm> <new-report.json> <ed25519-private-key.pem>');
  process.exit(2);
}
const root = path.resolve(__dirname, '..');
const guard = path.resolve(guardArg);
const manager = path.resolve(managerArg);
const key = crypto.createPrivateKey(fs.readFileSync(path.resolve(keyArg)));
if (key.asymmetricKeyType !== 'ed25519') throw new Error('An Ed25519 private key is required');
const manifestPath = path.join(root, 'antibodies', 'manifest.json');
const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
if (!Array.isArray(manifest.vectors) || !manifest.vectors.length ||
    manifest.vectors.some(name => typeof name !== 'string' || !/^[A-Za-z0-9_-]+\.json$/.test(name)) ||
    new Set(manifest.vectors).size !== manifest.vectors.length) throw new Error('Invalid vector manifest');
const inputs = [guard, manager, manifestPath,
  ...manifest.vectors.map(name => path.join(root, 'antibodies', name)),
  path.join(root, 'contracts', 'Cargo.lock'),
  path.join(root, 'contracts', 'bot_wallet', 'tests', 'antibody_replay.rs')];
const sha = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const hashes = () => inputs.map(file => sha(fs.readFileSync(file)));
const before = hashes();
const result = spawnSync('cargo', ['test', '-p', 'canary_bot_wallet', '--test', 'antibody_replay', '--locked', '--', '--ignored', '--nocapture'], {
  cwd: path.join(root, 'contracts'), env: { ...process.env, CANARY_CANDIDATE_WASM: guard, CANARY_MANAGER_WASM: manager },
  encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, shell: process.platform === 'win32'
});
if (result.stdout) process.stdout.write(result.stdout);
if (result.stderr) process.stderr.write(result.stderr);
if (result.error || result.status !== 0) throw new Error('Replay failed; no report was written');
if (JSON.stringify(before) !== JSON.stringify(hashes())) throw new Error('An input changed during replay; no report was written');
const report = {
  schema: 'canaryfuse-antibody-run/v1', scope: 'local-guard-and-manager-replay',
  guard_sha256: before[0], manager_sha256: before[1], manifest_sha256: before[2],
  vectors: manifest.vectors.map((name, i) => ({ name, sha256: before[i + 3] })),
  cargo_lock_sha256: before[before.length - 2], runner_sha256: before[before.length - 1],
  stdout_sha256: sha(result.stdout || ''), stderr_sha256: sha(result.stderr || ''),
  result: 'passed'
};
const payload = Buffer.from(JSON.stringify(report), 'utf8');
const envelope = { schema: 'canaryfuse-signed-run/v1', payload: payload.toString('base64'),
  signature: crypto.sign(null, payload, key).toString('base64') };
fs.writeFileSync(path.resolve(outputArg), JSON.stringify(envelope, null, 2) + '\n', { flag: 'wx' });
console.log('Signed replay report written:', path.resolve(outputArg));
