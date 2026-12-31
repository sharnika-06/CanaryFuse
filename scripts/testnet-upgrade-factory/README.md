# Testnet upgrade factory

This experimental factory creates a manager, router and wallet in one transaction. The configured owner must authorize the transaction; the manager's rollback role is the same owner and its verifier must be a different address. It binds the initial policy and registers the wallet atomically, so none of those contracts is exposed in an uninitialized state between transactions.

This is a testnet fixture, not a production upgrade system. The factory itself does not verify the supplied contract hashes or verifier, configure evidence, propose a candidate, or create attestations. The experimental local dashboard orchestrates those steps separately with a temporary server-held verifier. Previously deployed demo fleets cannot be converted using this factory.

The wallet WASM must be built with the `atomic-init` feature. Build the guard, manager, rulebook, test policy, and that wallet first; then, from this directory, set `CARGO_TARGET_DIR` to the repository's `contracts/target` and run `stellar contract build --locked --optimize=false`. Run the smoke check from the repository root with `node scripts/testnet-upgrade-factory/smoke.cjs --run-testnet`. The smoke check funds a disposable account, deploys the factory and verifies the manager, router and wallet bindings. It does not retain keys or test promotion or rollback.
