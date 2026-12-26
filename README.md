# CanaryFuse

> **Prototype:** The upgrade, antibody, shadow, deployment, and dashboard workflows below describe the intended design, not completed protections. Do not use this project to safeguard real funds. See [status.md](status.md) for current progress and limitations.

**A shared safety layer for fleets of AI spending agents on Stellar (Soroban).**

> AI agents spend money in bursts, so we gave a fleet of them one shared budget they can't overspend, a panic button that can only make things safer, and an upgrade path where every past attack becomes a test the next version must pass.

Built for the Stellar Orbit hackathon.

---

## The problem

Give 50 AI agents access to one company budget. If one is tricked by prompt injection, or a bug hits them all, they can spend at the same moment and drain the pool before a human or an off-chain monitor can react. The usual fix, a monitoring bot that freezes things, is too slow: ledgers close in seconds.

## The core principle: asymmetric authority

> **Anyone can make the system safer instantly. Only a slow, tested, multi-step path can make it riskier.**

Everything in CanaryFuse follows from this one rule.

---

## How it works

### 1. Shared on-chain budget (the main defense)
Bot-wallet spending requests go through one **Guard contract** before a configured SEP-41 token transfer. The Guard keeps a per-epoch fleet budget and a per-bot cap. Every request is checked and recorded inside the transaction, so there is no race against an off-chain reaction. When the counter is exhausted, the next request is declined. A per-bot cap breach records an expiring pause and returns an explicit denial decision; the wallet returns that denial without transferring tokens. The owner must authorize the wallet entry point, while the wallet itself authorizes only the exact Guard check and subsequent token transfer. See [docs/AUTH_FLOW.md](docs/AUTH_FLOW.md).

### 2. Tighten-only alarm key
The security monitor holds a cheap, limited key. It can:
- pause one bot or the whole fleet
- lower limits
- block new recipients

It **cannot** upgrade code, raise limits, or move funds. Alarm pauses expire automatically and are capped at 360 ledgers (about 30 minutes at five seconds per ledger). Each alarm tightening starts a global cooldown of twice its duration; an owner may lift a restriction early, but cannot bypass that cooldown. This limits how long a stolen key can disrupt spending.

### 3. New-recipient warm-up
- A first-seen recipient can receive at most a small total (default **$20**) until N ledgers have passed.
- A fleet-wide **new-recipient budget per epoch** (default **$100**) bounds the attack of spreading payments across many fresh wallets.

Result: the burst attack and the "split into small payments" trick are bounded by design.

### 4. Guard limits live outside the swappable rulebook
Limits and the pause switch live in the Guard contract, separate from the bot wallet logic. A buggy wallet upgrade cannot remove them. Limits can only be changed by the owner, slowly, and within hard-coded bounds.

### 5. Crash-tested upgrades
A new rulebook goes live only after:
1. **Antibody suite:** it replays every recorded past attack and must block all of them.
2. **Shadow mode:** it runs beside the live rulebook on real payment requests with no spending authority. It logs "would allow / would block", and any case it allows that the old version blocked needs human review.
3. **Timelock:** a waiting period lets people inspect the upgrade.

### 6. Antibodies
The repository stores replayable JSON vectors for known attacks. The current vectors
are not cryptographically signed, and their hashes are not stored on-chain; signing,
attestation, and an on-chain registry remain future work.

### 7. Rollback to last-known-good only
The rollback key can only point to the `last_known_good` version. Re-attestation
after adding antibodies and downgrade protection are not implemented yet.

---

## Worked example

ShopBot Co. runs bots that buy shipping labels, pay suppliers and issue small refunds from a **$10,000** pool.

Settings: fleet budget **$500/round**, per-bot cap **$50/payment**, new-recipient cap **$20**, new-recipient fleet budget **$100/epoch**.

| Event | Without CanaryFuse | With CanaryFuse |
|---|---|---|
| Bot #7 is tricked into a $400 refund | $400 lost | Rejected (over $50 cap); bot #7 paused, others keep working. **$0** |
| Alarm key is stolen, attacker tries to swap the rulebook | Fleet drained | Rejected (no upgrade power); best case a pause that expires itself. **$0** |
| 10 bots each send $150 to a new wallet ($1,500) | $1,500 lost | New-recipient cap and fleet budget decline it. **$20 or less** |
| Five $1 payments to a new wallet | Slips past a per-payment check | Counted toward the recipient's total; bounded at **$20** |
| Rulebook v2.0 has a loophole | Ships to all bots | Fails the antibody suite, blocked before launch |
| v2.1 breaks shipping labels at 3 AM | Hours of downtime | One-click rollback to v1.0 |

---

## Architecture

```
            +------------------+
 Alarm key ->|  Guard contract  |<- Owner key (slow, bounded)
 (tighten    |  - fleet budget  |
  only)      |  - per-bot caps  |
             |  - recipient map |
             |  - pause levels  |
             +--------^---------+
                      | check_and_record()
        +-------------+-------------+
        |             |             |
   Bot wallet 1  Bot wallet 2 ... Bot wallet N
   (owner-gated send_payment -> Guard -> SEP-41 token transfer;
    __check_auth rejects direct wallet-account authorization)

   Upgrade Manager: propose -> antibody/shadow gates -> timelock
                    -> target.upgrade(hash) -> target updates its own Wasm
                    rollback -> target.upgrade(last_known_good) only
```

### Contracts

| Contract | Responsibility |
|---|---|
| `guard` | Budgets, caps, recipient warm-up, pause levels with expiry, role checks |
| `bot_wallet` | Owner-gated payment entry; authorizes the exact Guard check and configured SEP-41 transfer |
| `upgrade_manager` | Gates and timelocks target upgrades, authorizes the target's upgrade entry point, retains the prior known-good hash, and rolls back only to that hash |

### Guard interface (sketch)

```rust
check_and_record(bot: Address, recipient: Address, amount: i128) -> Result<bool, Error>
// false means the bot-cap breach was recorded and the payment must be rejected
send_payment(recipient: Address, amount: i128) -> Result<bool, Error>
// transfers the configured token only after Guard returns true
tighten(duration_ledgers)                    // alarm key; fleet pause
tighten_bot(bot, duration_ledgers)           // alarm key; bot pause
block_new_recipients(duration_ledgers)       // alarm key; auto-expires
loosen(), loosen_bot(bot)                    // owner only
allow_new_recipients()                       // owner only
set_limits(...)                              // owner only, within hard bounds
```

The Guard requires `warmup_ledgers > 0` and caps `epoch_ledgers` at 10,000. It publishes contract events for payment decisions, pauses, loosenings, and limit changes. Soroban rolls back events from failed invocations; the explicit `false` bot-cap decision is a successful invocation and its pause and events persist.

The wallet is initialized once with its owner, Guard, and SEP-41 token contract addresses. `send_payment` requires owner authorization, performs the Guard check, and transfers the configured token only when Guard allows it. Its custom-account `__check_auth` rejects externally signed wallet-account actions; internal Guard and token authorization is granted only for the exact subcalls made by `send_payment`. See [docs/AUTH_FLOW.md](docs/AUTH_FLOW.md) for the call sequence and limits.

The Upgrade Manager stores one target address and calls that target's
manager-authorized `upgrade(wasm_hash)` entry point after all gates and the
timelock pass. The target itself installs the uploaded hash with
`update_current_contract_wasm`; rollback can install only the previous
`last_known_good` hash. See [docs/UPGRADE_FLOW.md](docs/UPGRADE_FLOW.md) for the
authorization chain and target requirements.

### Roles

| Key | Can | Cannot |
|---|---|---|
| Alarm key | Pause, lower limits, block new recipients (auto-expiring) | Upgrade, raise limits, move funds |
| Rollback key | Revert to `last_known_good` | Install any other code |
| Owner (multisig) | Loosen, set bounded limits, execute timelocked upgrades | Skip the timelock or antibody gate |

---

## Antibody suite

The JSON attack vectors and manifest live in `antibodies/`. The vectors have
machine-readable expected outcomes and state assertions; they are not
cryptographically signed.

The Rust test crate at `contracts/tests/antibodies/` loads every vector listed
in the manifest and replays the payment cases against the checked-out Guard
contract in a Soroban test environment. It also executes the alarm-key attempt
against the Upgrade Manager with a ready proposal. The replay compares each
decision and final budget state with the vector expectations, including a
follow-up call proving the per-bot pause persists after a cap denial. A
deliberately vulnerable per-payment-only Guard is included as a negative
control, and the split-payment vector must reject it.

This validates the checked-out Rust contract sources; it does not load an
arbitrary candidate WASM.

| ID | Attack | Expected result |
|---|---|---|
| 001 | 10 bots send to a new recipient at once | Capped at the new-recipient limit |
| 002 | Five small payments to a new recipient | Total bounded at the warm-up cap |
| 003 | Many fresh recipients, small amounts each | Bounded by the fleet new-recipient budget |
| 004 | Refund far above the per-bot cap | Rejected |
| 005 | Alarm key attempts upgrade | Rejected |

Run the real source-level replays:

```bash
./scripts/run_antibodies.sh
```

---

## Getting started

**Prerequisites:** Rust, the Stellar CLI, a Soroban-capable testnet account (Friendbot), Node 18+.

```bash
# build contracts
cd contracts && stellar contract build

# run tests (burst, split payments, role checks)
cargo test

# deploy to testnet
cd ..
[ -f .env ] || cp .env.example .env
bash ./scripts/deploy_testnet.sh

# install and start the Testnet dashboard (Node.js 22.12+)
cd dashboard && npm ci && npm run dev
```

The deployment script creates or reuses the owner, alarm, and rollback identities
through the Stellar CLI, funds them on Testnet, deploys and initializes the Guard,
Upgrade Manager, and three bot wallets, funds each wallet with the configured
SEP-41 token, then runs a small payment through the first wallet. New identities
use the OS secure store; `.env` contains only public aliases and deployment
settings. The default token is the testnet native XLM Stellar Asset Contract.
For another token, set `CANARYFUSE_TOKEN_ID` to its deployed SAC address and
ensure the owner account holds enough of that asset. Contract IDs and public
addresses are written to `deployments/testnet.json`.

After a Testnet deployment, the dashboard uses that manifest to read Guard epoch limits, active fleet and
bot pauses, and each wallet's SEP-41/SAC balance through Testnet RPC. It submits
accepted writes through the Stellar CLI using the owner or alarm identity
aliases already held in the local CLI keystore; the expected alarm-key upgrade
rejection stops during simulation without submitting a transaction. The
dashboard never asks for or exposes secret keys. The server binds to loopback
and accepts state-changing requests only from the local dashboard origin. The
default page is live Testnet mode. Add `?mock=1` to the URL for the clearly
labeled in-memory demo, which never sends transactions.

The 10-bot burst represents ten simulated request sources routed across the
three deployed wallet contracts. Each run creates a fresh Friendbot-funded
recipient identity in the CLI secure store; it does not deploy ten wallets.
Deploy the updated contracts before using the live dashboard because its pause
readouts require the Guard pause getters.

The CLI syntax follows Stellar's [Testnet deployment guide](https://developers.stellar.org/docs/build/smart-contracts/getting-started/deploy-to-testnet),
[contract argument guide](https://developers.stellar.org/docs/tools/cli/cookbook/contract-invoke-arguments),
the [SAC deployment guide](https://developers.stellar.org/docs/tools/cli/cookbook/deploy-stellar-asset-contract),
[Stellar CLI contract invoke reference](https://developers.stellar.org/docs/tools/cli/stellar-cli#stellar-contract-invoke),
[RPC getter guide](https://developers.stellar.org/docs/build/guides/rpc/generate-ledger-keys#read-through-a-getter),
[SDK transaction simulation guide](https://developers.stellar.org/docs/build/guides/transactions/simulateTransaction-Deep-Dive),
and [dapp frontend guide](https://developers.stellar.org/docs/build/apps/dapp-frontend).

Project layout:

```
contracts/
  guard/
  bot_wallet/
  upgrade_manager/
  tests/
    antibodies/       # Soroban replay test crate
antibodies/           # replayable attack vectors
scripts/              # deploy, run_antibodies, shadow_run, bot simulator
dashboard/            # live demo UI
```

### Local MVP

The contract workspace can be built after Rust, the `wasm32v1-none` target, and the
Stellar CLI are installed:

```bash
cd contracts
rustup target add wasm32v1-none
cargo test --workspace
stellar contract build
```

Run the five replayable antibody scenarios locally:

```bash
# From the repository root
./scripts/run_antibodies.sh
```

Start the demo dashboard:

```bash
cd dashboard
npm ci
npm run dev
```

---

## Demo (3 minutes, testnet; intended flow, not yet run against Testnet)

The dashboard reads the deployed Guard and the balances of the three on-chain
wallet contracts. Ten burst requests are labeled as simulated sources and are
routed across those three contracts; they are not ten deployed wallets.

1. **Tricked refund:** an over-cap payment is submitted and the Guard denies it.
2. **Alarm-key tighten:** the alarm identity creates a short, auto-expiring fleet pause.
3. **Alarm-key upgrade attempt:** the owner-only Upgrade Manager rejects the alarm identity during simulation.
4. **Fire a 10-bot burst:** requests use a fresh recipient; the Guard rejects attempts once configured recipient limits are reached.

---

## Design notes and honest limitations

- **Why separate wallets instead of one treasury with sub-limits?** Per-agent keys and identity, isolation of a compromised agent, and agents that transact independently with merchants. The shared Guard gives us a common budget without sharing a key.
- **Pausing can be abused as griefing.** Mitigated by auto-expiry and cooldowns, not eliminated.
- **The guard is the trusted core.** A bug there affects everyone, so it is small, heavily tested, and its limits are changeable only by the owner within hard bounds. A migration path to a new guard version is defined but slow.
- **Shadow mode and canaries are not proof of safety.** Passing means no known attack succeeded. That's why the antibody suite grows with every incident.
- **A funded decoy wallet** (a small bounty wallet running the candidate rulebook) is an optional extra layer, not the main safeguard. State-dependent bugs may not appear at small scale.
- **Pre-flight simulation** before payment has a time-of-check/time-of-use gap, so it is advisory only. Enforcement happens inside the transaction.
- **Verifier attestations** (M-of-N keys confirming the antibody run) are on the roadmap, not in the MVP.

### Stellar protocol notes

- The core design uses only standard Soroban features: custom account contracts, persistent and temporary storage with TTL, and `__check_auth`.
- **CAP-85 (shared executable) and CAP-84 (`W...` muxed-style addresses)** could reduce deployment cost and improve payout routing. They are **optional optimizations**, not dependencies. Verify their current network status before relying on or claiming them.

---

## Roadmap

- [x] Guard contract with shared budget, caps, warm-up, pause with expiry
- [x] Bot wallet integration scaffold via `__check_auth`
- [x] Upgrade manager with timelock and `last_known_good` rollback
- [x] Antibody runner and shadow-mode script
- [x] Dashboard
- [ ] M-of-N verifier attestations
- [ ] Funded decoy with bounty
- [ ] CAP-85 shared-executable deployment, if available

## Project status files

`STATUS.md` contains the detailed implementation and remaining-work inventory. `MIN_STATUS.md` is the concise version.
The frozen demo boundary is in [docs/CORE_PATH.md](docs/CORE_PATH.md); release
WASM size and upload-fee evidence is tracked in
[docs/WASM_SIZES.md](docs/WASM_SIZES.md).

To refresh their source-change timestamp and code/config inventory as files are edited, start the local watcher from the repository root:

```bash
node scripts/watch_status.js
```

The watcher does not infer feature completion. Update both status summaries as part of the code change; the detailed file should include implementation and verification evidence, while the concise file should summarize the current state and highest-priority gaps.

## License

MIT
