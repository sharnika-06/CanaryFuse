#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracttype, Address, BytesN, Env, Executable, IntoVal, Symbol,
};

#[contracttype]
#[derive(Clone)]
enum Key {
    Manager,
    Policy,
    PolicyHash,
}

fn require_hash(policy: &Address, hash: &BytesN<32>) {
    if policy.executable() != Some(Executable::Wasm(hash.clone())) {
        panic!("policy executable mismatch");
    }
}

#[contract]
pub struct RulebookContract;

#[contractimpl]
impl RulebookContract {
    pub fn initialize(env: Env, manager: Address, policy: Address, hash: BytesN<32>) {
        if env.storage().instance().has(&Key::Manager) {
            panic!("already initialized");
        }
        manager.require_auth();
        require_hash(&policy, &hash);
        env.storage().instance().set(&Key::Manager, &manager);
        env.storage().instance().set(&Key::Policy, &policy);
        env.storage().instance().set(&Key::PolicyHash, &hash);
        env.storage().instance().extend_ttl(100_000, 100_000);
    }

    pub fn manager(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Manager)
            .expect("not initialized")
    }

    pub fn policy(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Policy)
            .expect("not initialized")
    }

    pub fn set_policy(env: Env, policy: Address, hash: BytesN<32>) {
        let manager = Self::manager(env.clone());
        manager.require_auth();
        require_hash(&policy, &hash);
        env.storage().instance().set(&Key::Policy, &policy);
        env.storage().instance().set(&Key::PolicyHash, &hash);
        env.storage().instance().extend_ttl(100_000, 100_000);
    }

    pub fn allows(env: Env, bot: Address, recipient: Address, amount: i128) -> bool {
        let policy = Self::policy(env.clone());
        let hash = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::PolicyHash)
            .expect("not initialized");
        require_hash(&policy, &hash);
        let manager = Self::manager(env.clone());
        let managed = env.invoke_contract::<bool>(
            &manager,
            &Symbol::new(&env, "is_managed_wallet"),
            (bot.clone(),).into_val(&env),
        );
        if !managed {
            return false;
        }
        env.invoke_contract(
            &policy,
            &Symbol::new(&env, "allows"),
            (bot, recipient, amount).into_val(&env),
        )
    }
}
