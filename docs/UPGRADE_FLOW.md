# Upgrade flow

The Upgrade Manager coordinates an upgrade of a configured target contract; it
does not replace its own executable. The target must be an upgradeable Soroban
contract whose `upgrade(wasm_hash)` entry point authorizes the Manager and calls
`env.deployer().update_current_contract_wasm(wasm_hash)`.

```rust
pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
    let manager: Address = env.storage().instance().get(&Key::Manager).unwrap();
    manager.require_auth();
    env.deployer().update_current_contract_wasm(wasm_hash);
}
```

Configure the target with the Manager contract address as its upgrade
administrator, then initialize the Manager with that target address and the
target's current WASM hash. On `execute`, the Manager requires owner
authorization, verifies the proposal gates and non-zero timelock, and
authorizes only the target's `upgrade` call with the proposed hash. The target's
`manager.require_auth()` check therefore cannot be satisfied by an unrelated
caller. A successful execution removes the proposal, records the new current
hash, and retains the previously active hash as `last_known_good`.

`rollback()` has no hash argument. It requires the configured rollback key and
calls the same target entry point with only the stored `last_known_good` hash.
It then records that hash as current. A failed target call fails the Manager
operation, so neither the proposal nor Manager's hash state advances.

The target WASM must already be installed before `execute`; the Manager does
not upload or validate candidate code. This flow currently upgrades code only;
target-specific storage migration is not included.

Stellar's [contract-upgrade guide](https://developers.stellar.org/docs/build/guides/conventions/upgrading-contracts)
shows the target's self-upgrade entry point and an upgrader invoking that target
entry point. The [authorization guide](https://developers.stellar.org/docs/learn/fundamentals/contract-development/authorization#authorizing-sub-contract-calls)
covers the exact sub-contract authorization tree. The workspace pins
`soroban-sdk` 22.0.7, whose `Deployer` exposes
`update_current_contract_wasm`.
