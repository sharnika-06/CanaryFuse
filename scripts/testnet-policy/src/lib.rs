#![no_std]

// Disposable testnet fixture only. Never use as a production policy.
use soroban_sdk::{contract, contractimpl, Address, Env};

#[contract]
pub struct TestnetPolicy;

#[contractimpl]
impl TestnetPolicy {
    pub fn allows(_env: Env, _bot: Address, _recipient: Address, amount: i128) -> bool {
        let cap = if cfg!(feature = "stricter") { 10 } else { 50 };
        amount > 0 && amount <= cap
    }
}
