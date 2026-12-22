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
All bot wallets spend through one **Guard contract**. It keeps a per-epoch fleet budget and a per-bot cap. Every payment is checked and recorded inside the transaction, so there is no race against an off-chain reaction. When the counter is exhausted, the next payment is declined.

### 2. Tighten-only alarm key
The security monitor holds a cheap, limited key. It can:
- pause one bot or the whole fleet
- lower limits
- block new recipients

It **cannot** upgrade code, raise limits, or move funds. Every tightening **expires automatically** (default 30 minutes) with a cooldown, so a stolen key can cause only a short outage, never theft or permanent ransom. Only the owner path can lift a restriction early.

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
Every attack we block (a burst, split payments, a fake refund) is saved as a **signed, replayable test vector**. Hashes are stored on-chain, vectors live in this repo. The test suite grows with each incident.

### 7. Rollback to last-known-good only
The rollback key can only point to the `last_known_good` version, which is re-attested after each new antibody. This closes the downgrade attack where a thief rolls back to a vulnerable version.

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
   (custom account, __check_auth calls Guard)

   Upgrade Manager: propose -> antibody check -> shadow -> timelock -> execute
                    rollback -> last_known_good only
```

### Contracts

| Contract | Responsibility |
|---|---|
| `guard` | Budgets, caps, recipient warm-up, pause levels with expiry, role checks |
| `bot_wallet` | Custom account; `__check_auth` calls the guard before authorizing a payment |
| `upgrade_manager` | Propose / timelock / execute upgrades, `last_known_good` pointer, rollback |

### Guard interface (sketch)

```rust
check_and_record(bot: Address, recipient: Address, amount: i128)
tighten(level: PauseLevel, scope: Scope)    // alarm key only, auto-expires
loosen(...)                                  // owner only
set_limits(...)                              // owner only, within hard bounds
```

### Roles

| Key | Can | Cannot |
|---|---|---|
| Alarm key | Pause, lower limits, block new recipients (auto-expiring) | Upgrade, raise limits, move funds |
| Rollback key | Revert to `last_known_good` | Install any other code |
| Owner (multisig) | Loosen, set bounded limits, execute timelocked upgrades | Skip the timelock or antibody gate |

---

## Antibody suite

Located in `antibodies/`. Each vector is a script plus a signed manifest.

| ID | Attack | Expected result |
|---|---|---|
| 001 | 10 bots send to a new recipient at once | Capped at the new-recipient limit |
| 002 | Five small payments to a new recipient | Total bounded at the warm-up cap |
| 003 | Many fresh recipients, small amounts each | Bounded by the fleet new-recipient budget |
| 004 | Refund far above the per-bot cap | Rejected |
| 005 | Alarm key attempts upgrade | Rejected |

Run against any candidate rulebook:

```bash
./scripts/run_antibodies.sh <candidate_wasm_hash>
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
./scripts/deploy_testnet.sh

# start the demo dashboard
cd dashboard && npm install && npm run dev
```

Project layout:

```
contracts/
  guard/
  bot_wallet/
  upgrade_manager/
antibodies/          # replayable attack vectors
scripts/             # deploy, run_antibodies, shadow_run, bot simulator
dashboard/           # live demo UI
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

Run the five replayable antibody vectors locally:

```bash
./scripts/run_antibodies.sh <candidate_wasm_hash>
```

Start the demo dashboard:

```bash
cd dashboard
npm install
npm run dev
```

---

## Demo (3 minutes, testnet)

The dashboard shows a live pool balance and the status of each bot (3 to 5 real wallets, the rest simulated traffic, labelled as such).

1. **Prompt-inject bot #7:** the payment is rejected and only that bot is paused.
2. **Steal the alarm key and attempt a rulebook swap:** rejected; the only effect is an auto-expiring pause.
3. **Fire a 10-bot burst:** the guard declines payments once the limit is hit.
4. **Ship the loophole rulebook:** the antibody suite and shadow mode flag it, promotion is blocked, and a new antibody appears.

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

## License

MIT
