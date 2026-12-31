#![no_std]

use soroban_sdk::{contract, contractimpl, contracttype, Address, BytesN, Env, IntoVal, Symbol};

/// Inputs for a disposable testnet fleet. Contract hashes must be independently
/// verified by the caller; this factory does not audit a policy or verifier.
#[contracttype]
#[derive(Clone)]
pub struct FleetConfig {
    pub owner: Address,
    pub verifier: Address,
    pub guard: Address,
    pub asset: Address,
    pub initial_policy: Address,
    pub initial_policy_hash: BytesN<32>,
    pub suite: BytesN<32>,
    pub manager_hash: BytesN<32>,
    pub router_hash: BytesN<32>,
    pub wallet_hash: BytesN<32>,
    pub manager_salt: BytesN<32>,
    pub router_salt: BytesN<32>,
    pub wallet_salt: BytesN<32>,
}

#[contracttype]
pub struct Fleet {
    pub manager: Address,
    pub router: Address,
    pub wallet: Address,
}

#[contract]
pub struct TestnetUpgradeFactory;

#[contractimpl]
impl TestnetUpgradeFactory {
    /// Deploys and initializes all three contracts in one transaction. A failed
    /// authorization, initialization, bind, or registration reverts the deploys.
    pub fn create(env: Env, config: FleetConfig) -> Fleet {
        config.owner.require_auth();
        assert!(
            config.owner != config.verifier,
            "verifier must differ from owner"
        );

        let manager = env
            .deployer()
            .with_current_contract(config.manager_salt)
            .deploy_v2(config.manager_hash, ());
        let router = env
            .deployer()
            .with_current_contract(config.router_salt)
            .deploy_v2(config.router_hash, ());
        // This expects the wallet built with its `atomic-init` feature.
        let wallet = env
            .deployer()
            .with_current_contract(config.wallet_salt)
            .deploy_v2(
                config.wallet_hash.clone(),
                (
                    config.owner.clone(),
                    config.guard,
                    config.asset,
                    router.clone(),
                ),
            );

        env.invoke_contract::<()>(
            &manager,
            &Symbol::new(&env, "initialize"),
            (
                config.owner.clone(),
                config.owner.clone(),
                config.verifier,
                config.suite,
                config.initial_policy_hash,
            )
                .into_val(&env),
        );
        env.invoke_contract::<()>(
            &manager,
            &Symbol::new(&env, "bind_target"),
            (router.clone(), config.initial_policy).into_val(&env),
        );
        env.invoke_contract::<()>(
            &manager,
            &Symbol::new(&env, "register_wallet"),
            (wallet.clone(), config.wallet_hash).into_val(&env),
        );
        Fleet {
            manager,
            router,
            wallet,
        }
    }
}
