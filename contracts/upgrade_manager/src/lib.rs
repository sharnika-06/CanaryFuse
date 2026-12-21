#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, IntoVal, Symbol,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    NotShadowPassed = 2,
    AntibodiesFailed = 3,
    TimelockNotElapsed = 4,
    UnknownProposal = 5,
    InvalidTimelock = 6,
    TargetUpgradeFailed = 7,
    TargetInvocationFailed = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub candidate: BytesN<32>,
    pub proposed_at: u32,
    pub execute_after: u32,
    pub antibodies_passed: bool,
    pub shadow_passed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Key {
    Owner,
    Rollback,
    Target,
    CurrentWasmHash,
    LastKnownGood,
    Proposal(BytesN<32>),
}

fn upgrade_target(env: &Env, target: &Address, wasm_hash: &BytesN<32>) -> Result<(), Error> {
    env.authorize_as_current_contract(soroban_sdk::vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: target.clone(),
                fn_name: Symbol::new(env, "upgrade"),
                args: (wasm_hash.clone(),).into_val(env),
            },
            sub_invocations: soroban_sdk::vec![env],
        }),
    ]);

    match env.try_invoke_contract::<(), soroban_sdk::Error>(
        target,
        &Symbol::new(env, "upgrade"),
        soroban_sdk::vec![env, wasm_hash.clone().into_val(env)],
    ) {
        Ok(Ok(())) => Ok(()),
        Ok(Err(_)) => Err(Error::TargetUpgradeFailed),
        Err(_) => Err(Error::TargetInvocationFailed),
    }
}

#[contract]
pub struct UpgradeManagerContract;

#[contractimpl]
impl UpgradeManagerContract {
    pub fn initialize(
        env: Env,
        owner: Address,
        rollback: Address,
        target: Address,
        last_known_good: BytesN<32>,
    ) {
        if env.storage().instance().has(&Key::Owner) {
            panic!("already initialized");
        }
        owner.require_auth();
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Rollback, &rollback);
        env.storage().instance().set(&Key::Target, &target);
        env.storage()
            .instance()
            .set(&Key::CurrentWasmHash, &last_known_good);
        env.storage()
            .instance()
            .set(&Key::LastKnownGood, &last_known_good);
        env.storage().instance().extend_ttl(100_000, 100_000);
    }

    pub fn propose(
        env: Env,
        candidate: BytesN<32>,
        antibodies_passed: bool,
        shadow_passed: bool,
        timelock_ledgers: u32,
    ) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        if !antibodies_passed {
            return Err(Error::AntibodiesFailed);
        }
        if !shadow_passed {
            return Err(Error::NotShadowPassed);
        }
        if timelock_ledgers == 0 {
            return Err(Error::InvalidTimelock);
        }
        let now = env.ledger().sequence();
        env.storage().instance().set(
            &Key::Proposal(candidate.clone()),
            &Proposal {
                candidate,
                proposed_at: now,
                execute_after: now.saturating_add(timelock_ledgers),
                antibodies_passed,
                shadow_passed,
            },
        );
        Ok(())
    }

    pub fn execute(env: Env, candidate: BytesN<32>) -> Result<BytesN<32>, Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let proposal = env
            .storage()
            .instance()
            .get::<Key, Proposal>(&Key::Proposal(candidate.clone()))
            .ok_or(Error::UnknownProposal)?;
        if env.ledger().sequence() < proposal.execute_after {
            return Err(Error::TimelockNotElapsed);
        }
        if !proposal.antibodies_passed {
            return Err(Error::AntibodiesFailed);
        }
        if !proposal.shadow_passed {
            return Err(Error::NotShadowPassed);
        }
        let target = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Target)
            .ok_or(Error::Unauthorized)?;
        let current = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::CurrentWasmHash)
            .ok_or(Error::UnknownProposal)?;

        upgrade_target(&env, &target, &proposal.candidate)?;
        env.storage().instance().set(&Key::LastKnownGood, &current);
        env.storage()
            .instance()
            .set(&Key::CurrentWasmHash, &proposal.candidate);
        env.storage().instance().remove(&Key::Proposal(candidate));
        Ok(proposal.candidate)
    }

    pub fn rollback(env: Env) -> Result<BytesN<32>, Error> {
        let rollback = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Rollback)
            .ok_or(Error::Unauthorized)?;
        rollback.require_auth();
        let last = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::LastKnownGood)
            .ok_or(Error::UnknownProposal)?;
        let target = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Target)
            .ok_or(Error::Unauthorized)?;

        upgrade_target(&env, &target, &last)?;
        env.storage().instance().set(&Key::CurrentWasmHash, &last);
        Ok(last)
    }

    pub fn get_last_known_good(env: Env) -> Result<BytesN<32>, Error> {
        env.storage()
            .instance()
            .get(&Key::LastKnownGood)
            .ok_or(Error::UnknownProposal)
    }

    pub fn get_current_wasm_hash(env: Env) -> Result<BytesN<32>, Error> {
        env.storage()
            .instance()
            .get(&Key::CurrentWasmHash)
            .ok_or(Error::UnknownProposal)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke};

    macro_rules! call_as {
        ($client:expr, $contract_id:expr, $address:expr, $fn_name:expr, $args:expr, $call:expr) => {{
            let invocation = MockAuthInvoke {
                contract: $contract_id,
                fn_name: $fn_name,
                args: $args,
                sub_invokes: &[],
            };
            let auths = [MockAuth {
                address: $address,
                invoke: &invocation,
            }];
            let authorized_client = ($client).mock_auths(&auths);
            ($call)(&authorized_client)
        }};
    }

    #[derive(Clone)]
    #[contracttype]
    enum TargetKey {
        Manager,
        CurrentWasmHash,
        UpgradeCalls,
    }

    #[contract]
    struct UpgradeTargetMock;

    #[contractimpl]
    impl UpgradeTargetMock {
        pub fn __constructor(env: Env, manager: Address, initial_hash: BytesN<32>) {
            env.storage().instance().set(&TargetKey::Manager, &manager);
            env.storage()
                .instance()
                .set(&TargetKey::CurrentWasmHash, &initial_hash);
            env.storage()
                .instance()
                .set(&TargetKey::UpgradeCalls, &0_u32);
        }

        pub fn upgrade(env: Env, wasm_hash: BytesN<32>) {
            let manager = env
                .storage()
                .instance()
                .get::<TargetKey, Address>(&TargetKey::Manager)
                .unwrap();
            manager.require_auth();
            env.storage()
                .instance()
                .set(&TargetKey::CurrentWasmHash, &wasm_hash);
            let calls = env
                .storage()
                .instance()
                .get::<TargetKey, u32>(&TargetKey::UpgradeCalls)
                .unwrap();
            env.storage()
                .instance()
                .set(&TargetKey::UpgradeCalls, &(calls + 1));
        }

        pub fn current_wasm_hash(env: Env) -> BytesN<32> {
            env.storage()
                .instance()
                .get(&TargetKey::CurrentWasmHash)
                .unwrap()
        }

        pub fn upgrade_calls(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&TargetKey::UpgradeCalls)
                .unwrap()
        }
    }

    struct Setup {
        manager_id: Address,
        target_id: Address,
        owner: Address,
        rollback: Address,
        initial_hash: BytesN<32>,
    }

    fn setup(env: &Env) -> Setup {
        let manager_id = env.register(UpgradeManagerContract, ());
        let owner = Address::generate(env);
        let rollback = Address::generate(env);
        let initial_hash = BytesN::from_array(env, &[1; 32]);
        let target_id = env.register(UpgradeTargetMock, (&manager_id, &initial_hash));
        let manager = UpgradeManagerContractClient::new(env, &manager_id);
        call_as!(
            &manager,
            &manager_id,
            &owner,
            "initialize",
            (
                owner.clone(),
                rollback.clone(),
                target_id.clone(),
                initial_hash.clone()
            )
                .into_val(env),
            |client: &UpgradeManagerContractClient<'_>| client.initialize(
                &owner,
                &rollback,
                &target_id,
                &initial_hash
            )
        );
        Setup {
            manager_id,
            target_id,
            owner,
            rollback,
            initial_hash,
        }
    }

    fn candidate(env: &Env, byte: u8) -> BytesN<32> {
        BytesN::from_array(env, &[byte; 32])
    }

    #[test]
    fn proposal_gates_and_zero_timelock_are_rejected() {
        let env = Env::default();
        let setup = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &setup.manager_id);
        let hash = candidate(&env, 2);

        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.owner,
                "propose",
                (hash.clone(), false, true, 10_u32).into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| client
                    .try_propose(&hash, &false, &true, &10)
            ),
            Err(Ok(Error::AntibodiesFailed))
        );
        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.owner,
                "propose",
                (hash.clone(), true, false, 10_u32).into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| client
                    .try_propose(&hash, &true, &false, &10)
            ),
            Err(Ok(Error::NotShadowPassed))
        );
        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.owner,
                "propose",
                (hash.clone(), true, true, 0_u32).into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| client
                    .try_propose(&hash, &true, &true, &0)
            ),
            Err(Ok(Error::InvalidTimelock))
        );

        let target = UpgradeTargetMockClient::new(&env, &setup.target_id);
        assert_eq!(target.upgrade_calls(), 0);
    }

    #[test]
    fn execution_before_timelock_is_rejected() {
        let env = Env::default();
        let setup = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &setup.manager_id);
        let hash = candidate(&env, 2);
        env.ledger().set_sequence_number(10);
        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "propose",
            (hash.clone(), true, true, 3_u32).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.propose(&hash, &true, &true, &3)
        );

        env.ledger().set_sequence_number(12);
        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.owner,
                "execute",
                (hash.clone(),).into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| client.try_execute(&hash)
            ),
            Err(Ok(Error::TimelockNotElapsed))
        );
        assert_eq!(
            UpgradeTargetMockClient::new(&env, &setup.target_id).upgrade_calls(),
            0
        );
    }

    #[test]
    fn execution_upgrades_target_and_cannot_be_repeated() {
        let env = Env::default();
        let setup = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &setup.manager_id);
        let target = UpgradeTargetMockClient::new(&env, &setup.target_id);
        let hash = candidate(&env, 2);

        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "propose",
            (hash.clone(), true, true, 1_u32).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.propose(&hash, &true, &true, &1)
        );
        env.ledger().set_sequence_number(1);
        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.owner,
                "execute",
                (hash.clone(),).into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| client.try_execute(&hash)
            ),
            Ok(Ok(hash.clone()))
        );
        assert_eq!(target.current_wasm_hash(), hash);
        assert_eq!(manager.get_current_wasm_hash(), hash);
        assert_eq!(manager.get_last_known_good(), setup.initial_hash);
        assert_eq!(target.upgrade_calls(), 1);
        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.owner,
                "execute",
                (candidate(&env, 2),).into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| {
                    client.try_execute(&candidate(&env, 2))
                }
            ),
            Err(Ok(Error::UnknownProposal))
        );
        assert_eq!(target.upgrade_calls(), 1);
    }

    #[test]
    fn wrong_keys_cannot_execute_or_rollback() {
        let env = Env::default();
        let setup = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &setup.manager_id);
        let hash = candidate(&env, 2);

        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "propose",
            (hash.clone(), true, true, 1_u32).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.propose(&hash, &true, &true, &1)
        );
        assert!(call_as!(
            &manager,
            &setup.manager_id,
            &setup.rollback,
            "execute",
            (hash.clone(),).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.try_execute(&hash)
        )
        .is_err());
        assert!(call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "rollback",
            ().into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.try_rollback()
        )
        .is_err());

        assert_eq!(
            UpgradeTargetMockClient::new(&env, &setup.target_id).upgrade_calls(),
            0
        );
    }

    #[test]
    fn rollback_restores_only_the_recorded_last_known_good_hash() {
        let env = Env::default();
        let setup = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &setup.manager_id);
        let target = UpgradeTargetMockClient::new(&env, &setup.target_id);
        let first = candidate(&env, 2);
        let second = candidate(&env, 3);

        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "propose",
            (first.clone(), true, true, 1_u32).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.propose(&first, &true, &true, &1)
        );
        env.ledger().set_sequence_number(1);
        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "execute",
            (first.clone(),).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.execute(&first)
        );
        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "propose",
            (second.clone(), true, true, 1_u32).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.propose(&second, &true, &true, &1)
        );
        env.ledger().set_sequence_number(2);
        call_as!(
            &manager,
            &setup.manager_id,
            &setup.owner,
            "execute",
            (second.clone(),).into_val(&env),
            |client: &UpgradeManagerContractClient<'_>| client.execute(&second)
        );

        assert_eq!(manager.get_last_known_good(), first);
        assert_eq!(target.current_wasm_hash(), candidate(&env, 3));
        assert_eq!(
            call_as!(
                &manager,
                &setup.manager_id,
                &setup.rollback,
                "rollback",
                ().into_val(&env),
                |client: &UpgradeManagerContractClient<'_>| client.try_rollback()
            ),
            Ok(Ok(first.clone()))
        );
        assert_eq!(target.current_wasm_hash(), first);
        assert_eq!(manager.get_current_wasm_hash(), first);
        assert_eq!(target.upgrade_calls(), 3);
    }
}
