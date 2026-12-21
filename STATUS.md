# CanaryFuse Status

Status snapshot: 2026-12-20

This document describes the state of the repository at the time of this snapshot. It distinguishes working implementations from scaffolded, simulated, partially implemented, documented, or not-yet-verified functionality.

## Executive Summary

CanaryFuse is an MVP scaffold for a shared Soroban safety layer. The repository contains:

- A Rust Soroban workspace with three contract crates.
- A basic Guard contract implementation for fleet budgets, per-bot caps, recipient warm-up, and pause behavior.
- A bot-wallet contract with owner-gated Guard checks and a configured SEP-41 token transfer path.
- An Upgrade Manager that gates, timelocks, and dispatches upgrades to a configured target contract.
- Five machine-asserted antibody vectors wired into a Rust Soroban test crate for Guard and Upgrade Manager source replay.
- A local Node.js dashboard with a Testnet RPC read path and Testnet transaction actions, plus an explicit simulated mode at `?mock=1`.
- Deployment and shadow-mode shell-script entry points.

The repository does **not** currently contain a complete, tested, deployed, or end-to-end production safety system. The first GitHub Actions run executed antibody (3) and wallet (4) tests successfully, then failed five Guard event assertions because each read events after a later call. Those assertions are reordered. The second run passed formatting and CLI installation but the Soroban build found missing `overflow-checks = true`; the documented profile setting is now added, and another CI run is pending. Local test execution and Clippy remain blocked by Windows Application Control. Dashboard RPC and action flows are written but not verified against a deployment; the Testnet manifest and Stellar CLI are unavailable here. The replay runner tests checked-out Rust sources rather than arbitrary candidate WASM.

## Completed

### Status Documentation Automation

- Added [scripts/watch_status.js](scripts/watch_status.js), a dependency-free Node.js watcher for source and configuration edits.
- The watcher debounces file events, ignores generated/build/vendor directories, and refreshes marked snapshot sections in both status files.
- The automatic snapshot records changed paths, an inventory count, and refresh time; it does not infer feature completion or rewrite detailed progress.
- Added [MIN_STATUS.md](MIN_STATUS.md) as the concise project summary.
- Added repository instructions requiring both status summaries to be updated alongside code changes.
- Added startup guidance to the README.
- Verified the watcher script parses with `node --check`.

### Continuous Integration

- Added [.github/workflows/ci.yml](.github/workflows/ci.yml) for pushes and pull requests.
- Installs stable Rust with the Stellar-documented `wasm32v1-none` target and Stellar CLI action `stellar/stellar-cli@v30.1.0`.
- Caches Cargo dependencies/build output and runs `cargo fmt --all -- --check`, builds Soroban contracts, runs all-target Clippy with warnings denied, workspace tests, and JavaScript syntax checks. The action `stellar/stellar-cli@v30.1.0` is present in Stellar's current CLI install documentation.
- Run 1 passed formatting and Clippy (with two `unnecessary_map_or` warnings), then failed 5 of 15 Guard tests because test event assertions followed later invocations. They now check events immediately after publication, and both Clippy warnings are fixed with `is_some_and`.
- Run 2 passed formatting and installed Stellar CLI 30.1.0, but `stellar contract build` correctly rejected the missing release overflow-check setting. Added `[profile.release] overflow-checks = true` as required by Stellar docs; next CI run pending. Local test execution and Clippy remain blocked by Windows Application Control, and Stellar CLI is unavailable locally.
- Latest Graphify `update` scanned 33 files and re-extracted 3 changed code files. It found no topology changes, so the 321-node/492-edge graph outputs were left untouched. Its fail-closed check retained 52 nodes from four existing files no longer in the scan corpus; documentation semantic updates remain pending.

### Repository and Documentation

- Added a root [README.md](README.md) describing:
  - The problem and threat model.
  - The shared-budget Guard design.
  - Tighten-only alarm-key authority.
  - Recipient warm-up and fleet recipient budgets.
  - Upgrade, shadow, timelock, antibody, and rollback concepts.
  - Roles and authority boundaries.
  - A 3-minute demo flow.
  - Architecture and Stellar/Soroban design notes.
  - Honest limitations and roadmap items.
- Added [Cargo.toml](contracts/Cargo.toml) as a three-member Rust workspace.
- Configured the Soroban SDK dependency to pinned version `22.0.7`.
- Added MIT license coverage as documented in the README.
- Added `.gitignore` entries for:
  - Rust build output.
  - `node_modules`.
  - Build distribution output.
  - Stellar local state.
  - Graphify output.
  - Log files.
- Added repository-level Copilot instructions.
- Added [.mcp.json](.mcp.json) for the Stellar Docs MCP server, exposing documentation search and filesystem query tools but not feedback submission.
- This implementation remains uncommitted; the current worktree contains modified and untracked files.
- Confirmed the current branch is `publish-canaryfuse`.
- Confirmed the latest repository commit is `a0f3ec3` (`Build CanaryFuse MVP scaffold`).

### Guard Contract

The implementation is in [contracts/guard/src/lib.rs](contracts/guard/src/lib.rs).

#### Initialization

- Supports one-time contract initialization.
- Requires owner authorization.
- Stores:
  - Owner address.
  - Alarm address.
  - Limits.
  - Initial epoch state.
- Prevents re-initialization by checking for an existing owner key.
- Rejects invalid initialization limits.
- Validates that configured amounts are positive.
- Applies maximum hard-coded limits for:
  - Fleet budget.
  - Per-bot cap.
  - Per-recipient cap.
  - Fleet new-recipient budget.
- Requires `warmup_ledgers > 0` and caps `epoch_ledgers` at 10,000 in both initialization and owner limit updates.
- Extends instance storage TTL after initialization.

#### Payment Enforcement

- Exposes `check_and_record(bot, recipient, amount)`.
- Requires authorization from the bot address.
- Rejects non-positive payment amounts.
- Tracks the fleet epoch using:
  - Ledger sequence.
  - Configured epoch ledger length.
- Rejects payments that exceed the remaining fleet epoch budget.
- When a payment exceeds the per-bot payment cap, records a bot pause with an expiry based on warm-up ledgers and returns successful `false`; callers must reject the payment without turning that decision into a failed invocation.
- Tracks:
  - Fleet epoch usage.
  - Fleet new-recipient usage.
  - Recipient first-seen ledger.
  - Recipient cumulative warm-up usage.
- Rejects recipient totals above the per-recipient warm-up cap.
- Rejects warm-up payments above the fleet-wide fresh-recipient budget.
- Supports alarm-key `block_new_recipients(duration_ledgers)`. It auto-expires and rejects only recipients not previously recorded; existing recipients remain available.
- Emits payment events for accepted payments and explicit bot-cap denials. Error-returning payment denials do not retain events because failed invocations roll back.
- Records successful state changes to instance or persistent storage.
- Extends instance storage TTL after successful operations.
- Extends recipient storage TTL after successful writes.

#### Pause and Authorization

- Stores an independent fleet pause.
- Stores per-bot persistent pauses.
- Supports fleet-pause checks during payment authorization.
- Supports bot-pause checks during payment authorization.
- Supports alarm-key authorization for tightening.
- Bounds alarm tightening durations to 1–360 ledgers.
- Stores and enforces a global alarm cooldown of twice the last tightening duration. Owner loosening does not clear the cooldown.
- Supports owner authorization for loosening.
- Owner can loosen fleet/bot pauses and lift the new-recipient block; the alarm key cannot call these paths.
- Supports owner-only limit updates.
- Revalidates limits during `set_limits`.
- Emits pause, loosening, initialization, and limit-change events using the Soroban SDK 22 `env.events().publish` API.
- Adds saturating arithmetic for ledger and amount calculations.
- Exposes limit and epoch-state getters.

#### Contract Storage

- Uses Soroban instance storage for:
  - Roles.
  - Limits.
  - Epoch state.
  - Fleet pause.
  - New-recipient pause.
  - Alarm cooldown.
- Uses Soroban persistent storage for:
  - Recipient state.
  - Bot pauses.
- Defines typed contract storage keys and typed contract data structures.

#### Guard Unit Tests

- Fifteen Soroban SDK tests cover initialization/re-initialization, invalid limits, positive warm-up length, the epoch ceiling, payment accounting, per-bot cap denial/pause persistence, fleet epoch rollover, recipient burst/split/budget cases, pause expiry, alarm duration/cooldown behavior, new-recipient blocking, owner/alarm authorization, and event payloads.
- `cargo test --workspace --no-run` compiles all test binaries. `cargo test -p canary_guard` is blocked before test execution by Windows Application Control (`os error 4551`); runtime assertions have not been observed on this host.
- Event tests follow Stellar's [events example](https://developers.stellar.org/docs/build/smart-contracts/example-contracts/events) and [event testing guide](https://developers.stellar.org/docs/build/guides/testing/test-contract-events). The current docs' `#[contractevent]` example is for Protocol 23; this workspace pins Soroban SDK 22.0.7 and uses the SDK 22 `env.events().publish` API.

### Bot Wallet Contract

The implementation is in [contracts/bot_wallet/src/lib.rs](contracts/bot_wallet/src/lib.rs).

- Provides a `BotWalletContract` Soroban contract crate.
- Stores owner, bot, Guard, and configured token contract addresses.
- Uses one-time initialization with owner authorization and immutable Guard/token configuration.
- Sets the current contract address as the bot identity.
- Provides `send_payment(recipient, amount)`.
- Requires a positive payment amount.
- Requires owner authorization at the payment entry point.
- Authorizes the exact `Guard.check_and_record(wallet, recipient, amount)` subcall through `authorize_as_current_contract`.
- Returns `false` and skips token movement when Guard denies a payment.
- After Guard approves, authorizes and executes exactly one `transfer(wallet, recipient, amount)` against the configured SEP-41 token contract.
- Maps Guard and token-call failures to `InvalidPayment`; failed Soroban invocations roll back their state changes atomically.
- Provides a custom `__check_auth` entry point that rejects externally signed wallet-account actions. This prevents an owner-signed direct token transfer from bypassing the payment entry point.
- Added four wallet tests: direct transfer auth-context rejection, direct SAC transfer without wallet authorization, over-cap denial without token movement, and approved SAC transfer with Guard-state accounting.
- `cargo test --workspace --no-run` compiles the wallet source and its four tests. All four passed in the first GitHub Actions run; local execution is blocked by Windows Application Control (`os error 4551`).
- Local token tests use the SDK's registered SAC fixture. Testnet execution with a configured native-asset SAC or USDC contract address remains unverified.
- The exact authorization sequence and evidence are documented in [docs/AUTH_FLOW.md](docs/AUTH_FLOW.md).

### Upgrade Manager Contract

The implementation is in [contracts/upgrade_manager/src/lib.rs](contracts/upgrade_manager/src/lib.rs).

- Initialization stores the owner, rollback key, target contract address, current WASM hash, and initial last-known-good hash.
- Requires owner authorization for initialization and proposal submission.
- Provides `propose(candidate, antibodies_passed, shadow_passed, timelock_ledgers)`.
- Rejects proposals unless antibody success is true.
- Rejects proposals unless shadow success is true.
- Rejects `timelock_ledgers == 0`.
- Records the candidate hash, proposal ledger, earliest execution ledger, and gate results.
- Provides `execute(candidate)`.
- Requires owner authorization for execution.
- Rejects unknown proposals.
- Rejects execution before the timelock expires.
- Rechecks antibody and shadow success flags during execution.
- Authorizes and invokes only the configured target's `upgrade(wasm_hash)` entry point after all checks pass.
- On success, removes the proposal, records the new current hash, and retains the previously active hash as `last_known_good`; a repeat execution returns `UnknownProposal`.
- `rollback()` requires the rollback key, has no caller-supplied hash, and invokes the target with only the recorded `last_known_good` hash.
- Exposes getters for the current and last-known-good hashes.
- Added tests for antibody/shadow gate failures, zero timelock, early execution, repeated execution, incorrect execution/rollback keys, and rollback to the recorded prior hash.
- The target must be initialized/configured to authorize the Manager, and its own upgrade entry point must call `update_current_contract_wasm`. [docs/UPGRADE_FLOW.md](docs/UPGRADE_FLOW.md) documents this target-side requirement and the exact authorization path.
- Stellar's upgrade guide and sub-contract authorization guide were consulted through the Stellar Docs MCP; the pinned Soroban SDK 22.0.7 exposes `Deployer::update_current_contract_wasm`.
- The tests compile, but Windows Application Control blocks the test executable before assertions. The test target records received hashes; an actual on-ledger WASM switch and target-specific migration remain unverified.

### Antibody Suite

Replay vectors exist in [antibodies/](antibodies/), with structured expected decisions and state assertions.
The harness's three replay tests passed in the first GitHub Actions run. Local execution remains blocked because Windows Application Control blocks the generated test executable.

The five completed vector definitions cover:

1. Ten-bot burst to one fresh recipient.
2. Five small split payments to a fresh recipient.
3. Many different fresh recipients.
4. Refund/payment above the per-bot cap.
5. Alarm-key attempt to execute an upgrade.

Additional completed items:

- A machine-readable manifest in [antibodies/manifest.json](antibodies/manifest.json).
- A declared v1 manifest schema.
- Stable attack IDs and names.
- JSON payment scenarios for the four payment-attack vectors.
- Expected-result descriptions for all vectors.
- Machine-readable per-payment expected outcomes and Guard accounting assertions.
- A Rust test crate at [contracts/tests/antibodies/](contracts/tests/antibodies/) that reads each vector from the manifest and verifies manifest coverage against JSON files in `antibodies/`.
- Implemented Soroban replay paths for the four payment vectors against `canary_guard::GuardContract`, including a follow-up check that a bot pause persists after a per-bot cap denial.
- An alarm-key `execute` attempt against a valid, ready Upgrade Manager proposal; success or a changed last-known-good hash fails the test.
- A deliberately vulnerable per-payment-only Guard test double; the split-payment vector must fail the same expected-result comparator against it.
- A shell runner that calls the real Cargo test target and returns its pass/fail status.
- A bot simulator in [scripts/bot_simulator.js](scripts/bot_simulator.js) for `reject` and `burst` scenarios.
- The runner is source-level and does not load an arbitrary candidate WASM.

The encoded payment expectations are concrete: vector 001 allows one $20 payment and rejects the other nine at the cumulative recipient cap; vector 002 allows four $5 payments and rejects the fifth; vector 003 allows five $20 fresh-recipient payments and rejects the sixth at the $100 fleet fresh-recipient budget; vector 004 records the cap denial and requires the bot's next call to return `BotPaused`. Vector 005 requires the alarm-key execution to be rejected while the last-known-good hash stays unchanged.

### Shadow Script

- Added [scripts/shadow_run.sh](scripts/shadow_run.sh).
- Accepts a candidate WASM hash argument.
- Rejects missing candidate arguments.
- Prints that the mode is advisory and cannot authorize spending.

### Deployment Script

- Added [scripts/deploy_testnet.sh](scripts/deploy_testnet.sh).
- Rewritten to build the Soroban WASM artifacts, create or reuse and Friendbot-fund owner/alarm/rollback testnet identities, and store newly generated identities in the Stellar CLI OS secure store.
- Uploads each WASM once, deploys and initializes Guard and Upgrade Manager, and deploys/initializes three bot wallets.
- Defaults to the testnet native XLM SAC, transfers a configurable token balance into each bot wallet, and executes a smoke payment through the first wallet.
- Writes contract IDs and public identity addresses (no secret key material) to `deployments/testnet.json` after initialization and wallet funding.
- Supports non-secret settings from an optional `.env`; `.env` is ignored by Git and unknown settings are rejected. [.env.example](.env.example) contains safe defaults.
- Uses the current Stellar CLI upload/deploy-by-WASM-hash, `keys generate --secure-store --fund`, `keys fund`, `contract id asset`, and typed contract invocation syntax documented by Stellar.
- Written but not run against Testnet in this environment; the CLI/network deployment and smoke transfer remain unverified.

### Local Dashboard

- Added a Node HTTP server in [dashboard/server.js](dashboard/server.js) using `@stellar/stellar-sdk` 17.5.0 (Node.js 22.12+).
- Added [dashboard/package-lock.json](dashboard/package-lock.json) for the dashboard's SDK dependency.
- Added an npm `dev` and `start` script, both launching `server.js`.
- Added a default server port of `5173`, overridable with `PORT`.
- Reads Testnet Guard limits, epoch usage, active fleet/bot pauses, token metadata, and the configured bot wallets' live token balances from `deployments/testnet.json` using Stellar RPC simulation.
- Added read-only `get_fleet_pause` and `get_bot_pause` Guard accessors; each returns only an unexpired pause. Their coverage was added to the existing fleet/bot expiry tests.
- Exposes `POST /api/actions/tricked-refund`, `alarm-tighten`, `alarm-upgrade`, and `burst`. Write actions use Stellar CLI identity aliases from the local secure store; no secret key is sent to the browser or written by the dashboard.
- The burst creates one fresh Friendbot-funded recipient identity in the CLI secure store and runs ten simulated request sources across the three deployed wallet contracts. It does not claim to deploy ten wallets.
- The live server binds to loopback, checks local origins for POST requests, serializes writes, and includes Testnet Explorer links when the CLI reports a transaction hash.
- `?mock=1` enables the clearly marked in-memory fallback; mock actions do not contact RPC or submit transactions. The original reject/burst demo routes remain mock-only.
- Added responsive UI with real token amounts, bot balances and pause status, pending/success/failure results, and per-attempt burst results.
- Written but not run against Testnet: the deployment manifest is absent and Stellar CLI is not installed in this environment. A current Guard deployment with the new pause getters is required.

Local verification found:

- `npm ci --prefix dashboard` passed; npm reported zero known vulnerabilities.
- `node --check dashboard/server.js`, `node --check dashboard/public/app.js`, and `node --check scripts/bot_simulator.js` passed.
- `cargo fmt --manifest-path contracts/Cargo.toml --all -- --check` passed.
- `cargo test --manifest-path contracts/Cargo.toml -p canary_guard --no-run` compiled the Guard tests, including the pause getter assertions.
- Running the Guard test executable and Guard Clippy were blocked by Windows Application Control (`os error 4551`); the assertions did not run.
- The configured Testnet RPC endpoint returned a latest-ledger response.
- Local server startup, static page loading, mock status, mock alarm/burst actions, and a 10-entry simulated burst were verified in the browser.
- A foreign-origin POST was rejected with HTTP 403. Live `/api/status` returned an explicit HTTP 503 because `deployments/testnet.json` is absent; the live dashboard did not silently use mock data.
- The Stellar CLI is unavailable, so real Testnet transactions, transaction-hash parsing, explorer links, and deployed pause getters remain unverified.

## Partially Implemented

### Bot Wallet Integration

- `send_payment` now requires owner auth, calls Guard, then transfers through a configured SEP-41 interface.
- `__check_auth` rejects external custom-account authorization; internal Guard/token auth is narrowly granted with `authorize_as_current_contract`.
- The tests compile and exercise direct-auth denial, Guard denial, and approved SAC transfer when run; their assertions remain unverified because host policy blocks the test executable.
- Testnet configuration, deployment, and a live native-SAC or USDC payout remain unverified.

### Upgrade Manager

- The proposal and execution state machine exists.
- The Manager invokes the configured target's `upgrade(wasm_hash)` entry point, but no production target contract is yet wired to this Manager.
- The target must store this Manager as its upgrade administrator and call `env.deployer().update_current_contract_wasm(wasm_hash)`; the Manager cannot replace another contract's executable directly.
- The candidate WASM must already be installed. Uploading, validating, and selecting a deployed target WASM are not implemented.
- Manager tests use a test-only target double that records the requested hash; they do not prove a live WASM executable was replaced.
- Target storage migration is not orchestrated.
- Runtime execution of the Manager tests remains blocked on this Windows host by Application Control; the first CI run stopped at the Guard failures before reaching this suite.
- No role or quorum model exists for verifier attestations.

### Antibodies

- The replay harness and structured expected results compile; runtime assertions are blocked by Windows Application Control before they run.
- The runner tests checked-out Guard and Upgrade Manager Rust source; it does not load arbitrary candidate WASM.
- The manifest and vectors are not cryptographically signed, and no signature verification is implemented.
- No on-chain antibody hash registry is implemented.
- Candidate artifact/hash validation is not part of this source-level runner.

### Shadow Mode

- The shadow script is only a status-printing placeholder.
- It does not capture live payment requests.
- It does not invoke a candidate contract.
- It does not compare candidate allow/block decisions with the live rulebook.
- It does not persist observations.
- It does not raise a review event for cases where the candidate allows an old ruleblock.

### Dashboard

- Testnet state reads and transaction actions are implemented but remain unverified against a deployed manifest and live RPC.
- The UI is Testnet-only and does not provide wallet/network selection. Signing uses preconfigured local Stellar CLI aliases.
- The burst uses three deployed wallet contracts for ten simulated request sources; it is not ten independent on-chain bots.
- The dashboard refreshes by polling current state; it does not ingest contract event history.
- Upgrade proposal/shadow/timelock execution, rollback, and owner-loosening controls are not dashboard features.

### Deployment

- The new deployment script is written but has not been run against the Stellar CLI or Testnet; successful deployment, initialization, funding, and smoke-payment behavior are unverified.
- Each successful run creates fresh contract instances and overwrites `deployments/testnet.json`; it does not clean up instances from earlier or partially failed runs.
- The script configures Guard as the Upgrade Manager target, but Guard does not yet expose the required Manager-gated `upgrade(wasm_hash)` method; upgrade execution is not operational.
- A custom `CANARYFUSE_TOKEN_ID` requires a deployed SAC and sufficient owner balance; only the default native XLM SAC is expected to work with the script's Friendbot-funded owner.

## Not Completed

### Contract Test Coverage

Fifteen Guard tests cover the principal budget, warm-up, pause, alarm/owner authorization, and event paths. They compile locally, but Windows Application Control prevents local execution. The first CI run executed them: 10 passed, while five event assertions failed because each followed another call that replaced the last-invocation event list. Assertions were reordered without removing or weakening any test; CI rerun pending.

Remaining contract test coverage includes:

- Guard warm-up expiry and storage TTL behavior.
- Additional arithmetic, boundary, and cross-contract integration cases.
- Run the new bot-wallet authorization and SAC payment tests in CI; verify their runtime behavior.
- Runtime verification of the new Upgrade Manager gate, timelock, repeated-execution, wrong-key, and rollback tests.
- Custom-account authentication behavior.

### Soroban Build Verification

`cargo fmt --all -- --check` passes. `cargo test --workspace --no-run` passes and compiles all four workspace test binaries, including the antibody replays, Guard tests, and four bot-wallet/SAC tests. Local test execution is blocked by Windows Application Control (`os error 4551`); the first GitHub Actions run executed 3 antibody and 4 wallet tests successfully, then reported five Guard event-assertion failures. The Guard assertions have been corrected and are awaiting CI rerun.

Guard and bot-wallet test execution fail locally before assertions because Windows Application Control blocks their generated executables (`os error 4551`). This is a host policy failure, not a Rust source/compiler diagnostic. Local Clippy is likewise blocked when Application Control prevents dependency build scripts from running. GitHub Actions Clippy completed with two warnings on the prior run; both were fixed, and the workflow now denies warnings across all targets.

The Guard tests still need runtime execution on a host that permits the generated test binaries.

### Stellar CLI Verification

The Stellar CLI is not installed or not available on `PATH` in the current environment.

The following commands cannot currently be verified:

- `stellar contract build`.
- WASM generation.
- Testnet deployment.
- Contract initialization.
- Contract invocation.
- Testnet account/Friendbot setup.

### Real Blockchain Integration

Not yet completed or verified against Testnet:

- Deployment and initialization of the three contracts with real owner, alarm, and rollback identities.
- Creation and linkage of actual bot wallet contracts.
- Linkage of Upgrade Manager to a production upgradeable target.
- Real XLM or token transfers and custom-account authorization flows.
- Live RPC reads and submitted transaction flows from the dashboard.
- Testnet evidence, confirmed transaction links, and a funded live demo pool.

### Security and Economic Enforcement

The core concepts exist as contract code, but the following remain incomplete:

- Testnet verification of the SEP-41 payout implementation.
- Deployed evidence that cross-contract authorization prevents Guard bypass.
- Formal protection against reentrancy or unexpected invocation context, if applicable.
- A hard maximum for `warmup_ledgers` and TTL behavior for unusually long warm-up windows.
- Fee, transaction, or gas attack analysis.
- Recipient address spoofing or address model analysis.
- Storage state migration and upgrade design.
- Guard migration path to a future guarded implementation.
- Incident recovery and key rotation procedures.
- Multisig owner implementation.
- M-of-N alarm or owner control.
- Key compromise response automation.
- Operational monitoring and alerting.
- Audit logging.
- Production-grade state-query service; the current dashboard API is deliberately local-only.

### Antibody Verification

Not yet completed:

- Signed manifest format.
- Cryptographic signing of each attack vector.
- Signature verification by an approval process.
- Execution of arbitrary candidate WASM in a local Soroban environment.
- On-chain antibody hashes.
- Re-attestation after new antibodies are added.
- Rollback protection tied to re-attestation.
- CI has run the replay target successfully (3 tests); the corrected rerun is still needed for the full workspace, including Upgrade Manager.
- Reporting/attestation of replay results for a candidate artifact.

### Upgrade and Shadow Pipeline

Not yet completed:

- Proposal submission by an on-chain owner/multisig.
- Candidate contract/WASM validation.
- Candidate hash verification.
- Real shadow execution beside a live rulebook.
- Decision-comparison logs.
- Human-review escalation for candidate allowances that the live rulebook blocked.
- Timelock visibility and cancellation workflow.
- Last-known-good re-attestation.
- Verifier attestations.
- Funded decoy candidate deployment.
- Canary rollout.
- Automatic rollback triggers.
- Upgrade audit and execution events.
- Governance authorization for owner and rollback roles.

### M-of-N Verifier Attestations

This roadmap item is not implemented.

Required future work includes:

- Verifier key registration.
- M-of-N threshold configuration.
- Signature collection.
- Antibody-run attestations.
- Shadow-result attestations.
- Verification of candidate hash.
- Expiration or replay protection for attestations.
- Upgrade Manager integration.

### Funded Decoy

This roadmap item is not implemented.

Required future work includes:

- Deployment of a small funded candidate contract/wallet.
- Controlled bounty or decoy budget.
- State-dependent attack probes.
- Candidate scoring and reporting.
- Limits preventing decoy funds from becoming a treasury-risk.

### CAP-85 / CAP-84

These are explicitly documented as optional protocol-dependent optimizations, not MVP dependencies.

They are not implemented or verified. Before implementation, the team must confirm:

- Current network support.
- Stellar protocol compatibility.
- Soroban SDK support.
- Whether shared-executable deployment is safe and cost-effective.
- Whether muxed-style addresses meet routing and accounting requirements.

### Dashboard Integration

The dashboard's live Testnet code path, mock-only fallback, action UI, and loopback server are written. Remaining work includes:

- Deploying the updated Guard and running all four actions against Testnet.
- Verifying that transaction hashes from the installed Stellar CLI version produce usable explorer links.
- Verifying the fresh-recipient burst behavior and limits against the deployed configuration.
- Adding event ingestion/history if live event timelines become a requirement.
- Building separate owner-governance screens for loosening, proposals, timelock execution, and rollback if needed.

### CI/CD and Automation

The push/PR workflow has run twice. Run 1 exposed five Guard event assertion-order failures and two Clippy warnings; these are fixed. Run 2 passed formatting and CLI installation but found the missing release overflow setting at the Soroban build step. The setting is added per Stellar's Rust dialect guidance; another run is pending. CI builds Wasm before tests and enforces warning-free all-target Clippy. Remaining automation includes:

- Runtime verification of the antibody replay target in GitHub Actions.
- Dashboard build/start smoke test in GitHub Actions (a local manual smoke test passed).
- Shell-script validation.
- Testnet deployment preview or promotion.
- Artifact publishing.
- Dependency and secret scanning.
- Branch protection and required checks.

### Developer Experience

Potential additions include:

- Environment variable templates.
- Contract address configuration.
- Network configuration.
- One-command local demo setup.
- One-command testnet setup.
- Seed/demo account automation.
- Contract initialization scripts.
- Contract invocation examples.
- Dashboard build scripts for a production bundle.
- API documentation.
- Integration test documentation.
- Troubleshooting documentation for Rust build-policy failures.

## Validation Results

| Area | Result |
|---|---|
| Git worktree | Modified; includes the current uncommitted changes |
| Current branch | `publish-canaryfuse` |
| Guard Rust unit tests | 15 compile; prior CI run: 10 passed, 5 event assertion failures due to read order; corrected assertions await rerun. Local runtime blocked by Windows Application Control (`os error 4551`) |
| `cargo test --workspace --no-run` | Passed; compiled all four workspace test binaries, including Upgrade Manager tests, antibody replay target, and four bot-wallet/SAC tests |
| Bot wallet CI tests | 4 passed in prior GitHub Actions run |
| Antibody replay CI tests | 3 passed in prior GitHub Actions run |
| Upgrade Manager runtime tests | Compiled locally; prior CI run stopped at Guard failures before reaching this suite; local runtime blocked by Windows Application Control (`os error 4551`) |
| `cargo test -p canary_antibodies --test antibodies -- --nocapture` | Blocked before test executable starts by Windows Application Control (`os error 4551`); no replay assertions ran |
| `bash scripts/run_antibodies.sh` | Reached the real Cargo replay target; returned nonzero because Windows Application Control blocked the test executable (`os error 4551`) |
| Bot-wallet test runtime | Blocked before assertions when Windows Application Control denied the generated executable (`os error 4551`) |
| `cargo fmt --all -- --check` | Passed from `contracts/` |
| `bash -n scripts/deploy_testnet.sh` | Passed |
| `bash -n scripts/run_antibodies.sh` | Passed |
| Antibody JSON parsing | Passed for all five vector files and the manifest |
| `git diff --check` | Passed |
| `cargo test -p canary_guard` | Blocked before test executable starts by Windows Application Control (`os error 4551`) |
| `cargo clippy --workspace --all-targets -- -D warnings` | Local check blocked when host policy prevents a dependency build script from running; prior CI had 2 `unnecessary_map_or` warnings, fixed before the strict rerun |
| JavaScript syntax checks | Passed for dashboard server, browser app, and bot simulator |
| Dashboard dependency installation | `npm ci --prefix dashboard` passed; npm reported zero known vulnerabilities |
| Dashboard startup/API | Passed: local server, mock status/actions, browser flow, and foreign-origin rejection |
| Testnet RPC endpoint | Passed: latest-ledger query returned a response |
| Dashboard live RPC/action flow | Written-unverified; no deployment manifest or Stellar CLI is available |
| Dashboard mock-only API flow | Pending |
| Antibody source replay harness | Compiled; runtime execution blocked before tests by Windows Application Control |
| Expected/actual payment and state comparisons | Implemented and compiled; runtime assertions not observed |
| Vulnerable Guard regression control | Implemented and compiled for cumulative-recipient-cap split payments; runtime assertion not observed |
| Alarm-key Upgrade Manager replay | Implemented and compiled against a ready proposal; runtime assertion not observed |
| Arbitrary candidate WASM replay | Not implemented |
| Stellar CLI | Not available on `PATH`; deployment script not executed |
| Testnet deployment flow | Written; build/deploy/init/funding/smoke path not run against Testnet |
| Soroban WASM build | Run 2 reached `stellar contract build`, which failed because `[profile.release] overflow-checks = true` was missing; added for the next run |
| GitHub Actions CI | Run 1 failed at 5 Guard event assertions; run 2 failed at Wasm build configuration; both causes corrected, next run pending |
| Graphify | `graphify update .` re-extracted 3 of 33 scanned code files; no topology change, so outputs were left untouched. Fail-closed retained 52 nodes from four files absent from the scan corpus. Documentation semantic updates remain pending |
| Testnet deployment | Not performed |
| Contract initialization | Not performed |
| End-to-end payment | Not performed |
| Upgrade Manager test-double execution | Not performed; executable blocked before assertions |
| Live target WASM upgrade/rollback | Not performed |

## Known Implementation Gaps and Risk Areas

1. **Guard test runtime remains unverified.** Test binaries compile, but host policy blocks execution before assertions.
2. **No actual WASM build verification in this environment.** The Stellar CLI is unavailable.
3. **No Stellar CLI in the environment.** Deployment and invocation cannot be performed here.
4. **Antibody replays have not yet been executed locally or in CI.** The harness targets checked-out contract sources, not arbitrary candidate WASM.
5. **Shadow script is a placeholder.**
6. **Dashboard Testnet integration is written but not runtime-verified.** No deployment manifest or Stellar CLI is available here.
7. **Actual target upgrade remains integration-dependent.** The Manager invokes the target's authorized `upgrade` entry point, but no production target is wired to it and no live WASM switch has been verified.
8. **Rollback to the prior hash is implemented but not runtime-verified or exercised against a deployed target.**
9. **`warmup_ledgers` has no hard upper bound;** very long windows need a storage-TTL policy.
10. **Wallet/SAC test assertions remain unexecuted, and testnet native SAC/USDC transfers remain unverified.**
11. **Dashboard state polling is implemented, but contract event ingestion/history is not.**
12. **The corrected CI workflow must pass before proceeding to Phase 2; initial event test and warning findings are fixed but the rerun is pending.**
13. **No on-chain M-of-N verifier system exists.**
14. **No funded decoy implementation exists.**
15. **No real testnet deployment metadata or contract IDs exist in the repository.**
16. **No real test vectors are cryptographically signed or verified.**
17. **No migration path for upgrading or replacing the Guard contract is implemented.**

## Recommended Next Steps

The work should be completed in this order:

1. Run Guard tests in CI/on a host that permits test binaries; inspect every runtime assertion.
2. Add Guard warm-up expiry and storage TTL boundary tests.
3. Run bot-wallet authorization and end-to-end payment tests in CI/on a host that permits test binaries.
4. Run the new Upgrade Manager tests in CI/on a host that permits test binaries.
5. Add a bounded warm-up maximum and align recipient TTL with the permitted warm-up window.
6. Run the wallet authorization and SAC integration tests in CI; select and configure the intended testnet native SAC or USDC contract address.
7. Run the new antibody replay test target in CI/on a host that permits test binaries; then add cryptographic signing/hash checks and candidate-WASM validation.
8. Implement the real shadow-mode candidate runner and state comparison.
9. Implement and deploy a target contract whose upgrade entry point is governed by this Manager; verify the live WASM switch and any required storage migration.
10. Implement M-of-N verifier attestations.
11. Implement funded decoy and canary procedures.
12. Deploy and initialize contracts to testnet.
13. Deploy the updated contracts and verify the dashboard's RPC reads, actions, and Testnet Explorer links.
14. Add event ingestion and history to the dashboard if the demo requires a transaction timeline.
15. Run and maintain the GitHub Actions workflow; add dashboard smoke checks and preserve antibody replay results.
16. Document a complete demo with reproducible Testnet accounts and reset instructions.

<!-- CANARYFUSE_STATUS_WATCH_START -->
## Automatically refreshed code snapshot

Maintained by `scripts/watch_status.js`. This records file changes and inventory; it does not infer feature completion.

- Last code edit observed: 2026-12-20T17:14:14.080Z
- Latest changed files: `contracts/guard/src/lib.rs` (modified), `.github/workflows/ci.yml` (modified), `dashboard/package.json` (modified), `dashboard/package-lock.json` (added), `dashboard/server.js` (modified), `dashboard/public/app.js` (modified), `dashboard/public/index.html` (modified), `dashboard/public/styles.css` (modified)
- Monitored source/config files: 29
- Snapshot refreshed: 2026-12-20T17:14:14.080Z
<!-- CANARYFUSE_STATUS_WATCH_END -->
