# CanaryFuse — Quick Status

**Snapshot:** 2026-12-20  
**State:** MVP scaffold; not yet verified as a deployed, end-to-end safety system.

## In place

- Soroban Guard, bot-wallet, and upgrade-manager contract implementations.
- Upgrade Manager stores a target address, enforces both gates and non-zero timelock, invokes the target's authorized `upgrade` entry point, removes executed proposals, and rolls back only to the prior last-known-good hash.
- Testnet deployment script now builds, provisions CLI-keystore identities, deploys/initializes Guard, Upgrade Manager, and three wallets, funds wallets, records public IDs, and runs a smoke payment; it is written but not yet run against Testnet.
- `bash -n scripts/deploy_testnet.sh` passes; live execution is unavailable because the Stellar CLI is not installed here.
- Five JSON attack vectors with a Rust Soroban replay harness against Guard and Upgrade Manager sources.
- Local dashboard with live Testnet integration code and an explicit mock fallback.
- A local file watcher that refreshes both status snapshots after source/config edits.
- Fifteen Soroban Guard tests cover budgets, warm-up, bounded alarm pauses/cooldown, new-recipient blocking, events, and authorization. Test binaries compile, but Windows Application Control blocks execution; per-bot cap denial persists its pause.
- Wallet payments now require owner auth, check Guard, and transfer through an immutable SEP-41/SAC token address. Direct custom-account auth is rejected; four SAC/payment tests compile, but Windows Application Control blocks their execution.
- Guard requires positive warm-up duration, caps epochs at 10,000 ledgers and alarm pauses at 360, enforces cooldown, and emits payment/pause/loosening/limit events.
- Dashboard now has a Testnet RPC read path for Guard limits/epochs/pauses and SEP-41/SAC wallet balances, plus four Testnet actions using local Stellar CLI aliases. The expected upgrade rejection ends during simulation; ten burst sources are explicitly simulated across three deployed wallets.
- Dashboard mock behavior is now opt-in via `?mock=1`; the server binds to loopback, protects POSTs by Origin, and displays pending/success/failure results and explorer links when hashes are available.
- Added active fleet/bot pause getters and expiry assertions. SDK 17.5.0 requires Node.js 22.12+; CI now installs Node 22 and dashboard dependencies.
- `npm ci`, JavaScript syntax checks, Testnet RPC connectivity, and browser mock flows pass; live RPC contract calls and transactions remain unverified without a deployment manifest/CLI.
- PR #1 runs the CI workflow. Run 1 passed formatting, Clippy, antibodies (3), and wallet tests (4), then failed five Guard event assertions because later reads cleared the last-invocation event list; the assertions are corrected. Run 2 passed formatting and CLI installation but the Wasm build found missing `overflow-checks = true`; adding the setting per Stellar docs. CI builds before tests and denies all-target Clippy warnings.
- `graphify update .` re-extracted 3 of 33 scanned code files; no topology change was detected. Its fail-closed check retained 52 nodes from four files absent from the scan corpus; documentation semantic updates remain pending.
- Detailed implementation inventory and remaining work in [STATUS.md](STATUS.md).

## Main gaps

- Guard test behavior remains unverified until the corrected CI run; local test execution is blocked by Windows Application Control (`os error 4551`). The first CI run reported 10 passed and 5 failed Guard tests; the failures were test assertion order, not contract behavior.
- The antibody replay harness passed all 3 tests in the first CI run. It includes expected decisions/state, a paused-bot follow-up, an alarm-key upgrade attempt, and a deliberately vulnerable Guard control; local execution remains blocked by Windows Application Control (`os error 4551`).
- Replays test checked-out source contracts, not arbitrary candidate WASM.
- Upgrade Manager tests compile but the first CI run stopped before that suite; local execution is blocked by Windows Application Control (`os error 4551`). The test target is a hash-recording double, so a live WASM switch is not verified. A production target must authorize the Manager and call `update_current_contract_wasm`.
- Dashboard Testnet reads/actions and pause getters are written but not verified against a deployment. The live manifest and Stellar CLI are unavailable locally.
- Shadow mode is a placeholder; the dashboard polls current state but does not ingest contract event history.
- No testnet deployment, native SAC/USDC transfer, or end-to-end upgrade/rollback has been verified.
- The new deployment script has not been run against the Stellar CLI/Testnet; Guard is currently not an upgrade-enabled target, so manager initialization does not itself verify live upgrade execution.
- The watcher refreshes change metadata; feature completion still needs an evidence-based status edit.

## Priorities

1. Run Guard, wallet SAC, and Upgrade Manager tests in CI.
2. Run the antibody replay harness in CI/on a host that permits test binaries; extend it to candidate WASM and cryptographic attestations.
3. Wire a production target to the Manager and verify live upgrade/rollback and payment flows.
4. Deploy the updated contracts to Testnet and verify dashboard RPC reads, four actions, and explorer links.

<!-- CANARYFUSE_STATUS_WATCH_START -->
### Automatic change snapshot
- Last code edit: 2026-12-20T17:14:14.080Z
- Latest changed files: `contracts/guard/src/lib.rs` (modified), `.github/workflows/ci.yml` (modified), `dashboard/package.json` (modified), `dashboard/package-lock.json` (added), `dashboard/server.js` (modified), `dashboard/public/app.js` (modified), `dashboard/public/index.html` (modified), `dashboard/public/styles.css` (modified)
- Source/config files monitored: 29
- Refreshed: 2026-12-20T17:14:14.080Z
<!-- CANARYFUSE_STATUS_WATCH_END -->
