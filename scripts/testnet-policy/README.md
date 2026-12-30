# Disposable testnet payment fixture

This capped allow policy is a test fixture, not a production policy. The smoke
script creates disposable accounts and deploys five contracts on Stellar
testnet. It does not retain secret keys, and the deployments are not intended
for reuse. It verifies a registered payment and balances; it does not verify
live request coverage, antibody evidence, promotion, or rollback.

Build the workspace contracts and this fixture with Stellar CLI 30.1 or later:

```powershell
cd contracts
stellar contract build --package canary_guard
stellar contract build --package canary_upgrade_manager
stellar contract build --package canary_rulebook
stellar contract build --package canary_bot_wallet
cd ..
stellar contract build --manifest-path scripts/testnet-policy/Cargo.toml --locked
npm ci --prefix shadow
node scripts/testnet-payment-smoke.cjs --run-testnet
```

Run only against testnet. Upload and deployment resource fees are paid from a
newly funded testnet account, and a failure may leave partial deployments.

For the upgrade demo, build all five contracts and both policy variants from
the repository root. The second build uses a separate directory to preserve
the original policy. The script waits for 360 ledger closes, checks the
candidate with the verifier, and makes a 10-stroop payment after promotion.
The candidate rejects 11 stroops. After re-attestation and rollback, the same
registered 11-stroop request must succeed.

```powershell
Push-Location contracts
stellar contract build --locked
Pop-Location
stellar contract build --manifest-path scripts/testnet-policy/Cargo.toml --locked
$env:CARGO_TARGET_DIR = (Resolve-Path scripts/testnet-policy/target).Path + '\stricter'
stellar contract build --manifest-path scripts/testnet-policy/Cargo.toml --locked --features stricter
Remove-Item Env:CARGO_TARGET_DIR
npm ci --prefix shadow
node scripts/testnet-upgrade-smoke.cjs --run-testnet
```
