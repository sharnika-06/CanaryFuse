#![no_std]

use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, token, Address, BytesN,
    Env, IntoVal, Symbol, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidPayment = 2,
    PolicyRejected = 3,
    RequestNotRegistered = 4,
    RequestAlreadyRegistered = 5,
    RequestNotReady = 6,
    RequestCounterOverflow = 7,
    InvalidCutoff = 8,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentRequest {
    pub recipient: Address,
    pub amount: i128,
    pub registered_at: u32,
    pub consumed: bool,
}

#[contractevent(topics = ["canary", "request"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RequestRegistered {
    #[topic]
    pub request_id: BytesN<32>,
    pub recipient: Address,
    pub amount: i128,
}

#[contractevent(topics = ["canary", "cancel"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RequestCancelled {
    #[topic]
    pub request_id: BytesN<32>,
}

#[contractevent(topics = ["canary", "retire"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RequestsRetired {
    pub through: u64,
}

#[contractevent(topics = ["canary", "payment"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentExecuted {
    #[topic]
    pub request_id: BytesN<32>,
    pub recipient: Address,
    pub asset: Address,
    pub amount: i128,
}

#[cfg(test)]
mod test {
    use super::*;
    use canary_guard::{GuardContract, GuardContractClient, Limits, Scope};
    use canary_policy_observer::{Error as ObserverError, PolicyObserver, PolicyObserverClient};
    use canary_rulebook::{RulebookContract, RulebookContractClient};
    use canary_upgrade_manager::{
        Error as ManagerError, UpgradeManagerContract, UpgradeManagerContractClient, WalletEvidence,
    };
    use soroban_sdk::testutils::{
        Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke,
    };
    use soroban_sdk::xdr::ToXdr as _;
    use soroban_sdk::Event as _;

    #[contract]
    struct TestPolicy;
    #[contractimpl]
    impl TestPolicy {
        pub fn allows(_env: Env, _bot: Address, _recipient: Address, amount: i128) -> bool {
            amount <= 45
        }
        pub fn switch(env: Env, hash: BytesN<32>) {
            env.deployer()
                .update_current_contract(soroban_sdk::ContractExecutable::Wasm(hash));
        }
    }
    #[contract]
    struct ChangedPolicy;
    #[contractimpl]
    impl ChangedPolicy {
        pub fn allows(_env: Env, _bot: Address, _recipient: Address, _amount: i128) -> bool {
            true
        }
    }

    #[contract]
    struct StatefulPolicy;
    #[contractimpl]
    impl StatefulPolicy {
        pub fn allows(env: Env, _bot: Address, _recipient: Address, amount: i128) -> bool {
            let key = Symbol::new(&env, "count");
            let count = env
                .storage()
                .instance()
                .get::<Symbol, u32>(&key)
                .unwrap_or(0);
            env.storage().instance().set(&key, &(count + 1));
            amount <= 10
        }
        pub fn count(env: Env) -> u32 {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "count"))
                .unwrap_or(0)
        }
    }

    #[contract]
    struct SpoofPolicy;
    #[contractimpl]
    impl SpoofPolicy {
        pub fn allows(
            _env: Env,
            _bot: Address,
            _recipient: Address,
            _amount: i128,
        ) -> Result<bool, ObserverError> {
            Err(ObserverError::ShadowAllowAllow)
        }
    }

    #[contract]
    struct ReadsBaselinePolicy;
    #[contractimpl]
    impl ReadsBaselinePolicy {
        pub fn initialize(env: Env, baseline: Address) {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "baseline"), &baseline);
        }
        pub fn allows(env: Env, _bot: Address, _recipient: Address, _amount: i128) -> bool {
            let baseline: Address = env
                .storage()
                .instance()
                .get(&Symbol::new(&env, "baseline"))
                .unwrap();
            StatefulPolicyClient::new(&env, &baseline).count() == 0
        }
    }

    fn wasm_hash(address: &Address) -> BytesN<32> {
        match address.executable().unwrap() {
            soroban_sdk::Executable::Wasm(hash) => hash,
            _ => panic!("not wasm"),
        }
    }

    #[test]
    fn proposal_bound_observation_receipt_expires_with_suite_and_reproposal() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let verifier = Address::generate(&env);
        let baseline = env.register(StatefulPolicy, ());
        let candidate = env.register(StatefulPolicy, ());
        let candidate_hash = wasm_hash(&candidate);
        let baseline_hash = wasm_hash(&baseline);
        let manager_id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(&env, &manager_id);
        manager.initialize(&owner, &owner, &verifier, &baseline_hash, &baseline_hash);
        let router = env.register(RulebookContract, ());
        manager.bind_target(&router, &baseline);
        let wallet_id = env.register(BotWalletContract, ());
        let wallet = BotWalletContractClient::new(&env, &wallet_id);
        wallet.initialize(&owner, &owner, &owner, &router);
        manager.register_wallet(&wallet_id, &wasm_hash(&wallet_id));
        let observer_id = env.register(PolicyObserver, ());
        let sandbox_id = env.register(PolicyObserver, ());
        let observer = PolicyObserverClient::new(&env, &observer_id);
        manager.set_evidence_hashes(
            &soroban_sdk::vec![&env, wasm_hash(&observer_id)],
            &wasm_hash(&sandbox_id),
        );
        manager.propose(&candidate_hash, &candidate, &360);
        let generation = manager.get_proposal_generation(&candidate_hash).unwrap();
        assert_eq!(generation, 1);
        env.ledger().set_sequence_number(101);
        observer.begin_run(
            &verifier,
            &sandbox_id,
            &wasm_hash(&sandbox_id),
            &wallet_id,
            &wasm_hash(&wallet_id),
            &router,
            &wasm_hash(&router),
            &candidate,
            &candidate_hash,
        );
        observer.bind_proposal(&manager_id, &wasm_hash(&manager_id), &generation);
        let request_id = BytesN::from_array(&env, &[61; 32]);
        let recipient = Address::generate(&env);
        wallet.register_request(&recipient, &5, &request_id);
        assert!(observer.get_receipt(&1).is_none());
        env.ledger().set_sequence_number(102);
        assert_eq!(observer.record_next(), (true, true));
        let receipt = observer.get_receipt(&1).unwrap();
        assert_eq!(receipt.binding.manager, manager_id);
        assert_eq!(receipt.binding.generation, generation);
        assert_eq!(receipt.wallet, wallet_id);
        assert_eq!(receipt.sequence, 1);
        assert_eq!(receipt.request.request_id, request_id);
        assert_eq!(receipt.request.request.recipient, recipient);
        assert_eq!(receipt.request.request.amount, 5);
        assert!(!receipt.request.request.consumed);
        assert_eq!(receipt.candidate_hash, candidate_hash);
        assert!(receipt.baseline_allow && receipt.candidate_allow);

        // A closed request must not retain an actionable receipt. A second
        // pending request can still be observed in sequence.
        wallet.cancel_request(&request_id);
        assert!(observer.get_receipt(&1).is_none());
        let second_id = BytesN::from_array(&env, &[62; 32]);
        wallet.register_request(&recipient, &5, &second_id);
        env.ledger().set_sequence_number(103);
        assert_eq!(observer.record_next(), (true, true));
        assert_eq!(
            observer.get_receipt(&2).unwrap().request.request_id,
            second_id
        );

        // A suite revision invalidates old receipts even while the proposal
        // and indexed request remain present.
        manager.set_suite(&BytesN::from_array(&env, &[42; 32]));
        assert!(observer.get_receipt(&2).is_none());
        wallet.retire_through(&2);
        manager.propose(&candidate_hash, &candidate, &360);
        assert_eq!(manager.get_proposal_generation(&candidate_hash), Some(2));
        assert!(observer.get_receipt(&2).is_none());
    }

    #[test]
    fn isolated_shadow_comparison_rolls_back_both_policies_and_rejects_spoofed_errors() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let verifier = Address::generate(&env);
        let baseline = env.register(StatefulPolicy, ());
        let candidate = env.register(StatefulPolicy, ());
        let baseline_hash = wasm_hash(&baseline);
        let candidate_hash = wasm_hash(&candidate);
        let manager_id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(&env, &manager_id);
        manager.initialize(&owner, &owner, &verifier, &baseline_hash, &baseline_hash);
        let router = env.register(RulebookContract, ());
        manager.bind_target(&router, &baseline);
        let router_hash = wasm_hash(&router);
        let wallet_id = env.register(BotWalletContract, ());
        let wallet = BotWalletContractClient::new(&env, &wallet_id);
        wallet.initialize(&owner, &owner, &owner, &router);
        let wallet_hash = wasm_hash(&wallet_id);
        manager.register_wallet(&wallet_id, &wallet_hash);
        let observer_id = env.register(PolicyObserver, ());
        let sandbox_id = env.register(PolicyObserver, ());
        let sandbox_hash = wasm_hash(&sandbox_id);
        let observer = PolicyObserverClient::new(&env, &observer_id);
        assert_eq!(
            observer.isolated_compare(
                &sandbox_id,
                &sandbox_hash,
                &router,
                &router_hash,
                &candidate,
                &candidate_hash,
                &wallet_id,
                &owner,
                &5
            ),
            (true, true)
        );
        assert_eq!(StatefulPolicyClient::new(&env, &baseline).count(), 0);
        assert_eq!(StatefulPolicyClient::new(&env, &candidate).count(), 0);
        observer.assert_candidate(
            &sandbox_id,
            &sandbox_hash,
            &candidate,
            &candidate_hash,
            &wallet_id,
            &owner,
            &5,
            &true,
        );
        let antibody_event = canary_policy_observer::AntibodyPassed {
            candidate: candidate.clone(),
            candidate_hash: candidate_hash.clone(),
            sandbox: sandbox_id.clone(),
            sandbox_hash: sandbox_hash.clone(),
            bot: wallet_id.clone(),
            recipient: owner.clone(),
            amount: 5,
            expected: true,
        };
        assert!(env
            .events()
            .all()
            .filter_by_contract(&observer_id)
            .events()
            .contains(&antibody_event.to_xdr(&env, &observer_id)));
        assert_eq!(StatefulPolicyClient::new(&env, &candidate).count(), 0);
        assert_eq!(
            observer.try_assert_candidate(
                &sandbox_id,
                &sandbox_hash,
                &candidate,
                &candidate_hash,
                &wallet_id,
                &owner,
                &5,
                &false
            ),
            Err(Ok(ObserverError::AntibodyAssertionFailed))
        );
        let cases = soroban_sdk::vec![
            &env,
            canary_policy_observer::AntibodyCase {
                bot: wallet_id.clone(),
                recipient: owner.clone(),
                amount: 5,
                expected: true
            },
            canary_policy_observer::AntibodyCase {
                bot: wallet_id.clone(),
                recipient: owner.clone(),
                amount: 11,
                expected: false
            }
        ];
        let suite: BytesN<32> = env.crypto().sha256(&cases.clone().to_xdr(&env)).into();
        observer.assert_suite(
            &sandbox_id,
            &sandbox_hash,
            &candidate,
            &candidate_hash,
            &suite,
            &cases,
        );
        let passed = canary_policy_observer::AntibodySuitePassed {
            suite: suite.clone(),
            candidate: candidate.clone(),
            candidate_hash: candidate_hash.clone(),
            cases: 2,
        };
        assert!(env
            .events()
            .all()
            .filter_by_contract(&observer_id)
            .events()
            .contains(&passed.to_xdr(&env, &observer_id)));
        assert_eq!(StatefulPolicyClient::new(&env, &candidate).count(), 0);
        assert_eq!(
            observer.try_assert_suite(
                &sandbox_id,
                &sandbox_hash,
                &candidate,
                &candidate_hash,
                &BytesN::from_array(&env, &[0; 32]),
                &cases
            ),
            Err(Ok(ObserverError::InvalidAntibodySuite))
        );
        let bad_cases = soroban_sdk::vec![
            &env,
            canary_policy_observer::AntibodyCase {
                bot: wallet_id.clone(),
                recipient: owner.clone(),
                amount: 5,
                expected: false
            }
        ];
        let bad_suite: BytesN<32> = env.crypto().sha256(&bad_cases.clone().to_xdr(&env)).into();
        assert_eq!(
            observer.try_assert_suite(
                &sandbox_id,
                &sandbox_hash,
                &candidate,
                &candidate_hash,
                &bad_suite,
                &bad_cases
            ),
            Err(Ok(ObserverError::AntibodyAssertionFailed))
        );
        assert!(env
            .events()
            .all()
            .filter_by_contract(&observer_id)
            .events()
            .is_empty());
        let second_observer_id = env.register(PolicyObserver, ());
        let recovery_id = env.register(PolicyObserver, ());
        manager.set_evidence_hashes(
            &soroban_sdk::vec![
                &env,
                wasm_hash(&observer_id),
                wasm_hash(&second_observer_id),
                wasm_hash(&recovery_id)
            ],
            &sandbox_hash,
        );
        manager.set_suite(&suite);
        manager.propose(&candidate_hash, &candidate, &360);
        let manager_cases = soroban_sdk::vec![
            &env,
            canary_upgrade_manager::AntibodyCase {
                bot: wallet_id.clone(),
                recipient: owner.clone(),
                amount: 5,
                expected: true
            },
            canary_upgrade_manager::AntibodyCase {
                bot: wallet_id.clone(),
                recipient: owner.clone(),
                amount: 11,
                expected: false
            }
        ];
        manager.check_antibodies(
            &candidate_hash,
            &observer_id,
            &wasm_hash(&observer_id),
            &sandbox_id,
            &sandbox_hash,
            &manager_cases,
        );
        let missing_case = soroban_sdk::vec![&env, manager_cases.get(0).unwrap()];
        assert!(manager
            .try_check_antibodies(
                &candidate_hash,
                &observer_id,
                &wasm_hash(&observer_id),
                &sandbox_id,
                &sandbox_hash,
                &missing_case
            )
            .is_err());
        assert_eq!(
            observer.isolated_compare(
                &sandbox_id,
                &sandbox_hash,
                &router,
                &router_hash,
                &candidate,
                &candidate_hash,
                &wallet_id,
                &owner,
                &11
            ),
            (false, false)
        );
        let reads = env.register(ReadsBaselinePolicy, ());
        ReadsBaselinePolicyClient::new(&env, &reads).initialize(&baseline);
        let reads_hash = wasm_hash(&reads);
        assert_eq!(
            observer.isolated_compare(
                &sandbox_id,
                &sandbox_hash,
                &router,
                &router_hash,
                &reads,
                &reads_hash,
                &wallet_id,
                &owner,
                &5
            ),
            (true, true)
        );
        let second_wallet_id = env.register(BotWalletContract, ());
        let second_wallet = BotWalletContractClient::new(&env, &second_wallet_id);
        second_wallet.initialize(&owner, &owner, &owner, &router);
        let second_wallet_hash = wasm_hash(&second_wallet_id);
        assert_eq!(
            manager.try_register_wallet(&wallet_id, &wallet_hash),
            Err(Ok(ManagerError::WalletAlreadyRegistered))
        );
        manager.register_wallet(&second_wallet_id, &second_wallet_hash);
        let second_observer = PolicyObserverClient::new(&env, &second_observer_id);
        manager.propose(&reads_hash, &reads, &360);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        observer.begin_run(
            &verifier,
            &sandbox_id,
            &sandbox_hash,
            &wallet_id,
            &wallet_hash,
            &router,
            &router_hash,
            &reads,
            &reads_hash,
        );
        second_observer.begin_run(
            &verifier,
            &sandbox_id,
            &sandbox_hash,
            &second_wallet_id,
            &second_wallet_hash,
            &router,
            &router_hash,
            &reads,
            &reads_hash,
        );
        let evidence = soroban_sdk::vec![
            &env,
            WalletEvidence {
                wallet: wallet_id.clone(),
                observer: observer_id.clone(),
                observer_hash: wasm_hash(&observer_id),
                sandbox_hash: sandbox_hash.clone()
            },
            WalletEvidence {
                wallet: second_wallet_id.clone(),
                observer: second_observer_id.clone(),
                observer_hash: wasm_hash(&second_observer_id),
                sandbox_hash: sandbox_hash.clone()
            }
        ];
        assert_eq!(
            manager.try_check_all_coverage(&reads_hash, &soroban_sdk::vec![&env]),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        assert_eq!(
            observer.try_begin_run(
                &verifier,
                &sandbox_id,
                &sandbox_hash,
                &wallet_id,
                &wallet_hash,
                &router,
                &router_hash,
                &reads,
                &reads_hash
            ),
            Err(Ok(ObserverError::RunAlreadyStarted))
        );
        let request_id = BytesN::from_array(&env, &[33; 32]);
        wallet.register_request(&owner, &5, &request_id);
        wallet.cancel_request(&request_id);
        second_wallet.register_request(&owner, &5, &BytesN::from_array(&env, &[35; 32]));
        assert_eq!(
            observer.try_record_next(),
            Err(Ok(ObserverError::RequestNotFinal))
        );
        assert_eq!(observer.get_run().unwrap().next_sequence, 1);
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &observer_id,
                &wasm_hash(&observer_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        let observed = observer.record_next();
        assert_eq!(observed, (true, true));
        let event = canary_policy_observer::ShadowObserved {
            sequence: 1,
            request_id,
            wallet: wallet_id.clone(),
            wallet_hash: wasm_hash(&wallet_id),
            router: router.clone(),
            router_hash: router_hash.clone(),
            baseline: baseline.clone(),
            baseline_hash: baseline_hash.clone(),
            candidate: reads.clone(),
            candidate_hash: reads_hash.clone(),
            sandbox: sandbox_id.clone(),
            sandbox_hash: sandbox_hash.clone(),
            ledger: env.ledger().sequence(),
            baseline_allow: true,
            candidate_allow: true,
        };
        assert!(env
            .events()
            .all()
            .filter_by_contract(&observer_id)
            .events()
            .contains(&event.to_xdr(&env, &observer_id)));
        let run = observer.get_run().unwrap();
        assert_eq!(run.next_sequence, 2);
        assert_eq!(run.regressions, 0);
        assert_eq!(
            manager.check_coverage(
                &reads_hash,
                &observer_id,
                &wasm_hash(&observer_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            1
        );
        assert_eq!(
            manager.try_check_all_coverage(&reads_hash, &evidence),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        assert_eq!(second_observer.record_next(), (true, true));
        assert_eq!(manager.check_all_coverage(&reads_hash, &evidence), 2);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        assert_eq!(manager.check_all_coverage(&reads_hash, &evidence), 2);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        assert_eq!(
            manager.try_check_all_coverage(&reads_hash, &evidence),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        let reversed = soroban_sdk::vec![&env, evidence.get(1).unwrap(), evidence.get(0).unwrap()];
        assert_eq!(
            manager.try_check_all_coverage(&reads_hash, &reversed),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        let late_wallet = env.register(BotWalletContract, ());
        BotWalletContractClient::new(&env, &late_wallet)
            .initialize(&owner, &owner, &owner, &router);
        manager.register_wallet(&late_wallet, &wasm_hash(&late_wallet));
        assert_eq!(
            manager.try_check_all_coverage(&reads_hash, &evidence),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        assert_eq!(
            manager.try_propose(&reads_hash, &reads, &360),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        wallet.retire_through(&1);
        second_wallet.retire_through(&1);
        manager.propose(&reads_hash, &reads, &360);
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &observer_id,
                &wasm_hash(&observer_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        let recovery = PolicyObserverClient::new(&env, &recovery_id);
        recovery.begin_run(
            &verifier,
            &sandbox_id,
            &sandbox_hash,
            &wallet_id,
            &wallet_hash,
            &router,
            &router_hash,
            &reads,
            &reads_hash,
        );
        assert_eq!(recovery.get_run().unwrap().next_sequence, 2);
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &observer_id,
                &BytesN::from_array(&env, &[99; 32]),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        assert_eq!(
            observer.try_record_next(),
            Err(Ok(ObserverError::RunCutoffChanged))
        );
        assert_eq!(observer.get_run().unwrap().next_sequence, 2);
        assert_eq!(StatefulPolicyClient::new(&env, &baseline).count(), 0);
        let second_id = BytesN::from_array(&env, &[34; 32]);
        wallet.register_request(&owner, &5, &second_id);
        assert_eq!(
            manager.try_check_all_coverage(&reads_hash, &evidence),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &observer_id,
                &wasm_hash(&observer_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        assert_eq!(
            observer.try_record_next(),
            Err(Ok(ObserverError::RunCutoffChanged))
        );
        assert_eq!(recovery.record_next(), (true, true));
        assert_eq!(
            manager.check_coverage(
                &reads_hash,
                &recovery_id,
                &wasm_hash(&recovery_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            1
        );
        wallet.retire_through(&2);
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &recovery_id,
                &wasm_hash(&recovery_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        assert_eq!(
            recovery.try_record_next(),
            Err(Ok(ObserverError::RunCutoffChanged))
        );
        assert_eq!(recovery.get_run().unwrap().next_sequence, 3);
        let regression_observer_id = env.register(PolicyObserver, ());
        let regression_observer = PolicyObserverClient::new(&env, &regression_observer_id);
        regression_observer.begin_run(
            &verifier,
            &sandbox_id,
            &sandbox_hash,
            &wallet_id,
            &wallet_hash,
            &router,
            &router_hash,
            &reads,
            &reads_hash,
        );
        let regression_id = BytesN::from_array(&env, &[37; 32]);
        wallet.register_request(&owner, &11, &regression_id);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        assert_eq!(regression_observer.record_next(), (false, true));
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &recovery_id,
                &wasm_hash(&recovery_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        let run = regression_observer.get_run().unwrap();
        assert_eq!(run.next_sequence, 4);
        assert_eq!(run.regressions, 1);
        assert_eq!(
            manager.try_check_coverage(
                &reads_hash,
                &observer_id,
                &wasm_hash(&observer_id),
                &wallet_id,
                &wallet_hash,
                &sandbox_hash
            ),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        let late_id = BytesN::from_array(&env, &[36; 32]);
        wallet.register_request(&owner, &5, &late_id);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 361);
        assert_eq!(
            regression_observer.try_record_next(),
            Err(Ok(ObserverError::RequestObservationLate))
        );
        wallet.cancel_request(&late_id);
        assert_eq!(
            regression_observer.try_record_next(),
            Err(Ok(ObserverError::RequestObservationLate))
        );
        assert_eq!(regression_observer.get_run().unwrap().next_sequence, 4);
        let spoof = env.register(SpoofPolicy, ());
        let spoof_hash = wasm_hash(&spoof);
        assert_eq!(
            observer.try_assert_candidate(
                &sandbox_id,
                &sandbox_hash,
                &spoof,
                &spoof_hash,
                &wallet_id,
                &owner,
                &5,
                &true
            ),
            Err(Ok(ObserverError::ShadowSandboxFailed))
        );
        assert_eq!(
            observer.try_isolated_compare(
                &sandbox_id,
                &sandbox_hash,
                &router,
                &router_hash,
                &spoof,
                &spoof_hash,
                &wallet_id,
                &owner,
                &5
            ),
            Err(Ok(ObserverError::ShadowSandboxFailed))
        );
        assert_eq!(
            observer.try_isolated_compare(
                &candidate,
                &sandbox_hash,
                &router,
                &router_hash,
                &candidate,
                &candidate_hash,
                &owner,
                &owner,
                &5
            ),
            Err(Ok(ObserverError::ShadowSandboxFailed))
        );
        assert_eq!(StatefulPolicyClient::new(&env, &baseline).count(), 0);
    }

    #[test]
    fn policy_comparison_uses_one_ledger_and_expected_executables() {
        let env = Env::default();
        env.ledger().set_sequence_number(123);
        let owner = Address::generate(&env);
        let verifier = Address::generate(&env);
        let manager_id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(&env, &manager_id);
        let baseline = env.register(TestPolicy, ());
        let candidate = env.register(ChangedPolicy, ());
        let baseline_hash = wasm_hash(&baseline);
        let candidate_hash = wasm_hash(&candidate);
        let suite = BytesN::from_array(&env, &[9; 32]);
        manager
            .mock_all_auths()
            .initialize(&owner, &owner, &verifier, &suite, &baseline_hash);
        let router = env.register(RulebookContract, ());
        manager.mock_all_auths().bind_target(&router, &baseline);
        let router_hash = wasm_hash(&router);
        let wallet_id = env.register(BotWalletContract, ());
        BotWalletContractClient::new(&env, &wallet_id)
            .mock_all_auths()
            .initialize(&owner, &owner, &owner, &router);
        manager
            .mock_all_auths()
            .register_wallet(&wallet_id, &wasm_hash(&wallet_id));
        let observer_id = env.register(PolicyObserver, ());
        let observer = PolicyObserverClient::new(&env, &observer_id);
        let result = observer.compare(
            &router,
            &router_hash,
            &candidate,
            &candidate_hash,
            &wallet_id,
            &owner,
            &46,
        );
        assert_eq!(result.ledger, 123);
        assert_eq!(result.baseline, baseline);
        assert_eq!(result.baseline_hash, baseline_hash);
        assert!(!result.baseline_allow && result.candidate_allow);
        let wrong = BytesN::from_array(&env, &[0; 32]);
        assert!(observer
            .try_compare(
                &router,
                &wrong,
                &candidate,
                &candidate_hash,
                &owner,
                &owner,
                &46
            )
            .is_err());
        assert!(observer
            .try_compare(
                &router,
                &router_hash,
                &candidate,
                &wrong,
                &owner,
                &owner,
                &46
            )
            .is_err());
    }

    #[test]
    fn manager_binds_one_target_and_direct_upgrade_is_denied() {
        let env = Env::default();
        let owner = Address::generate(&env);
        let verifier = Address::generate(&env);
        let rollback = Address::generate(&env);
        let id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(&env, &id);
        let policy = env.register(TestPolicy, ());
        let hash = wasm_hash(&policy);
        manager
            .mock_all_auths()
            .initialize(&owner, &rollback, &verifier, &hash, &hash);
        let target_id = env.register(RulebookContract, ());
        let target = RulebookContractClient::new(&env, &target_id);
        assert!(manager
            .mock_auths(&[])
            .try_bind_target(&target_id, &policy)
            .is_err());
        let bind = MockAuthInvoke {
            contract: &id,
            fn_name: "bind_target",
            args: (target_id.clone(), policy.clone()).into_val(&env),
            sub_invokes: &[],
        };
        manager
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &bind,
            }])
            .bind_target(&target_id, &policy);
        assert_eq!(manager.get_target(), Some(target_id.clone()));
        assert_eq!(target.manager(), id);
        let wallet_id = env.register(BotWalletContract, ());
        BotWalletContractClient::new(&env, &wallet_id)
            .mock_all_auths()
            .initialize(&owner, &owner, &owner, &target_id);
        assert!(!target.allows(&wallet_id, &owner, &10));
        assert!(manager
            .mock_auths(&[])
            .try_register_wallet(&wallet_id, &wasm_hash(&wallet_id))
            .is_err());
        assert!(manager.get_wallets().is_empty());
        assert_eq!(
            manager
                .mock_all_auths()
                .try_register_wallet(&wallet_id, &BytesN::from_array(&env, &[98; 32])),
            Err(Ok(ManagerError::InvalidCoverage))
        );
        manager
            .mock_all_auths()
            .register_wallet(&wallet_id, &wasm_hash(&wallet_id));
        assert!(target.allows(&wallet_id, &owner, &10));
        assert!(!target.allows(&wallet_id, &owner, &50));
        let incorrect_hash = BytesN::from_array(&env, &[9; 32]);
        assert!(target
            .mock_all_auths()
            .try_set_policy(&policy, &incorrect_hash)
            .is_err());
        assert_eq!(target.policy(), policy);
        let other = env.register(RulebookContract, ());
        assert!(manager
            .mock_all_auths()
            .try_bind_target(&other, &policy)
            .is_err());
        assert!(target
            .mock_auths(&[])
            .try_set_policy(&policy, &hash)
            .is_err());
        let changed = env.register(ChangedPolicy, ());
        let changed_hash = wasm_hash(&changed);
        TestPolicyClient::new(&env, &policy).switch(&changed_hash);
        assert_eq!(wasm_hash(&policy), changed_hash);
        assert!(target.try_allows(&wallet_id, &owner, &10).is_err());
    }

    #[test]
    fn preview_uses_current_state_without_recording_or_authorizing_payment() {
        let env = Env::default();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let bot = Address::generate(&env);
        let recipient = Address::generate(&env);
        let guard_id = env.register(GuardContract, ());
        let guard = GuardContractClient::new(&env, &guard_id);
        guard.mock_all_auths().initialize(
            &owner,
            &owner,
            &Limits {
                fleet_budget: 100,
                bot_cap: 50,
                recipient_cap: 20,
                recipient_fleet_budget: 100,
                epoch_ledgers: 1000,
                warmup_ledgers: 10,
            },
        );
        guard.preview(&bot, &recipient, &15);
        guard.preview(&bot, &recipient, &15);
        assert_eq!(guard.get_epoch_state().used, 0);
        guard
            .mock_all_auths()
            .check_and_record(&bot, &recipient, &15);
        assert_eq!(guard.get_epoch_state().used, 15);
        let snapshot = guard.get_snapshot(&bot, &recipient);
        assert_eq!(snapshot.ledger, 100);
        assert_eq!(snapshot.recipient.total, 15);
        let candidate_id = env.register(GuardContract, ());
        let candidate = GuardContractClient::new(&env, &candidate_id);
        candidate.preview_snapshot(&snapshot, &5);
        assert_eq!(candidate.shadow_decision(&snapshot, &5), 0);
        assert_eq!(
            candidate.shadow_decision(&snapshot, &6),
            canary_guard::Error::RecipientLimitExceeded as u32
        );
        assert!(candidate.try_preview_snapshot(&snapshot, &6).is_err());
        assert!(guard.try_preview(&bot, &recipient, &6).is_err());
        assert!(guard
            .mock_all_auths()
            .try_check_and_record(&bot, &recipient, &6)
            .is_err());
        guard.preview(&bot, &recipient, &5);
        assert_eq!(guard.get_epoch_state().used, 15);
        guard.mock_all_auths().tighten(&Scope::Fleet, &10);
        let paused = guard.get_snapshot(&bot, &recipient);
        assert!(paused.fleet_paused);
        assert!(candidate.try_preview_snapshot(&paused, &1).is_err());
        assert!(guard.try_preview(&bot, &recipient, &1).is_err());
        assert!(guard
            .mock_all_auths()
            .try_check_and_record(&bot, &recipient, &1)
            .is_err());
    }

    #[test]
    fn upgrades_require_verifier_current_suite_and_delay() {
        let env = Env::default();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let verifier = Address::generate(&env);
        let rollback = Address::generate(&env);
        let manager_id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(&env, &manager_id);
        let suite = BytesN::from_array(&env, &[1; 32]);
        let old_policy = env.register(TestPolicy, ());
        let policy = env.register(TestPolicy, ());
        let candidate = wasm_hash(&policy);
        let old = wasm_hash(&old_policy);
        manager
            .mock_all_auths()
            .initialize(&owner, &rollback, &verifier, &suite, &old);
        let target = env.register(RulebookContract, ());
        manager.mock_all_auths().bind_target(&target, &old_policy);
        let wrong_hash = BytesN::from_array(&env, &[9; 32]);
        assert!(manager
            .mock_all_auths()
            .try_propose(&wrong_hash, &policy, &360)
            .is_err());
        assert!(manager
            .mock_all_auths()
            .try_propose(&candidate, &policy, &0)
            .is_err());
        manager.mock_all_auths().propose(&candidate, &policy, &360);
        let coverage_args = (
            candidate.clone(),
            policy.clone(),
            candidate.clone(),
            target.clone(),
            candidate.clone(),
            candidate.clone(),
        )
            .into_val(&env);
        let coverage_invoke = MockAuthInvoke {
            contract: &manager_id,
            fn_name: "check_coverage",
            args: coverage_args,
            sub_invokes: &[],
        };
        assert!(manager
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &coverage_invoke
            }])
            .try_check_coverage(&candidate, &policy, &candidate, &target, &candidate, &candidate)
            .is_err());
        let antibody = BytesN::from_array(&env, &[5; 32]);
        let shadow = BytesN::from_array(&env, &[6; 32]);
        let empty = BytesN::from_array(&env, &[0; 32]);
        assert!(manager
            .mock_all_auths()
            .try_attest(&candidate, &target, &policy, &suite, &empty, &shadow)
            .is_err());
        let wrong_policy = env.register(TestPolicy, ());
        assert!(manager
            .mock_all_auths()
            .try_attest(
                &candidate,
                &target,
                &wrong_policy,
                &suite,
                &antibody,
                &shadow
            )
            .is_err());
        let args = (
            candidate.clone(),
            target.clone(),
            policy.clone(),
            suite.clone(),
            antibody.clone(),
            shadow.clone(),
        )
            .into_val(&env);
        let invoke = MockAuthInvoke {
            contract: &manager_id,
            fn_name: "attest",
            args,
            sub_invokes: &[],
        };
        assert!(manager
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &invoke
            }])
            .try_attest(&candidate, &target, &policy, &suite, &antibody, &shadow)
            .is_err());
        manager
            .mock_auths(&[MockAuth {
                address: &verifier,
                invoke: &invoke,
            }])
            .attest(&candidate, &target, &policy, &suite, &antibody, &shadow);
        assert_eq!(
            manager.get_proposal(&candidate).unwrap().antibody_evidence,
            antibody.clone()
        );
        assert_eq!(
            manager.get_proposal(&candidate).unwrap().shadow_evidence,
            shadow.clone()
        );
        assert!(manager.mock_all_auths().try_execute(&candidate).is_err());
        env.ledger().set_sequence_number(460);
        assert_eq!(manager.mock_all_auths().execute(&candidate), candidate);
        let router = RulebookContractClient::new(&env, &target);
        assert_eq!(router.policy(), policy);
        assert_eq!(
            manager.mock_all_auths().try_execute(&candidate),
            Err(Ok(ManagerError::UnknownProposal))
        );
        assert_eq!(manager.get_last_known_good(), old);
        assert_eq!(
            manager.mock_all_auths().try_rollback(),
            Err(Ok(ManagerError::RollbackNotAttested))
        );
        assert!(manager
            .mock_all_auths()
            .try_attest_rollback(&target, &policy, &old, &suite, &antibody)
            .is_err());
        let rollback_args = (
            target.clone(),
            old_policy.clone(),
            old.clone(),
            suite.clone(),
            antibody.clone(),
        )
            .into_val(&env);
        let rollback_invoke = MockAuthInvoke {
            contract: &manager_id,
            fn_name: "attest_rollback",
            args: rollback_args,
            sub_invokes: &[],
        };
        assert!(manager
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &rollback_invoke
            }])
            .try_attest_rollback(&target, &old_policy, &old, &suite, &antibody)
            .is_err());
        manager
            .mock_auths(&[MockAuth {
                address: &verifier,
                invoke: &rollback_invoke,
            }])
            .attest_rollback(&target, &old_policy, &old, &suite, &antibody);
        let new_suite = BytesN::from_array(&env, &[4; 32]);
        manager.mock_all_auths().set_suite(&new_suite);
        assert_eq!(
            manager.mock_all_auths().try_rollback(),
            Err(Ok(ManagerError::RollbackNotAttested))
        );
        assert_eq!(router.policy(), policy);
        manager
            .mock_all_auths()
            .attest_rollback(&target, &old_policy, &old, &new_suite, &antibody);
        assert_eq!(manager.mock_all_auths().rollback(), old);
        assert_eq!(router.policy(), old_policy);
        assert!(manager
            .mock_all_auths()
            .try_attest(&candidate, &target, &policy, &suite, &antibody, &shadow)
            .is_err());
        assert!(manager.mock_all_auths().try_execute(&candidate).is_err());
    }

    #[test]
    fn owner_limit_changes_are_delayed_and_role_scoped() {
        let env = Env::default();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let alarm = Address::generate(&env);
        let guard_id = env.register(GuardContract, ());
        let guard = GuardContractClient::new(&env, &guard_id);
        let limits = Limits {
            fleet_budget: 100,
            bot_cap: 50,
            recipient_cap: 100,
            recipient_fleet_budget: 100,
            epoch_ledgers: 1000,
            warmup_ledgers: 10,
        };
        guard.mock_all_auths().initialize(&owner, &alarm, &limits);
        let mut raised = limits.clone();
        raised.bot_cap = 60;
        let args = (raised.clone(),).into_val(&env);
        let invoke = MockAuthInvoke {
            contract: &guard_id,
            fn_name: "set_limits",
            args,
            sub_invokes: &[],
        };
        let wrong = MockAuth {
            address: &alarm,
            invoke: &invoke,
        };
        assert!(guard.mock_auths(&[wrong]).try_set_limits(&raised).is_err());
        assert_eq!(guard.get_limits(), limits);
        let right = MockAuth {
            address: &owner,
            invoke: &invoke,
        };
        guard.mock_auths(&[right]).set_limits(&raised);
        assert_eq!(guard.get_pending_limits().unwrap().execute_after, 460);
        assert!(guard.mock_all_auths().try_execute_limits().is_err());
        assert_eq!(guard.get_limits(), limits);
        env.ledger().set_sequence_number(460);
        let exec = MockAuthInvoke {
            contract: &guard_id,
            fn_name: "execute_limits",
            args: ().into_val(&env),
            sub_invokes: &[],
        };
        assert!(guard
            .mock_auths(&[MockAuth {
                address: &alarm,
                invoke: &exec
            }])
            .try_execute_limits()
            .is_err());
        guard
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &exec,
            }])
            .execute_limits();
        assert_eq!(guard.get_limits(), raised);
        assert!(guard.get_pending_limits().is_none());
        let mut changed_epoch = raised.clone();
        changed_epoch.epoch_ledgers = 1;
        assert!(guard
            .mock_all_auths()
            .try_set_limits(&changed_epoch)
            .is_err());
        assert!(guard
            .mock_auths(&[])
            .try_tighten(&Scope::Fleet, &10)
            .is_err());
        let alarm_invoke = MockAuthInvoke {
            contract: &guard_id,
            fn_name: "tighten",
            args: (Scope::Fleet, 10u32).into_val(&env),
            sub_invokes: &[],
        };
        assert!(guard
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &alarm_invoke
            }])
            .try_tighten(&Scope::Fleet, &10)
            .is_err());
        guard
            .mock_auths(&[MockAuth {
                address: &alarm,
                invoke: &alarm_invoke,
            }])
            .tighten(&Scope::Fleet, &10);
    }

    #[test]
    fn alarm_limits_and_recipient_blocks_expire_and_respect_cooldown() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let guard_id = env.register(GuardContract, ());
        let guard = GuardContractClient::new(&env, &guard_id);
        let limits = Limits {
            fleet_budget: 100,
            bot_cap: 50,
            recipient_cap: 100,
            recipient_fleet_budget: 100,
            epoch_ledgers: 1000,
            warmup_ledgers: 10,
        };
        guard.initialize(&owner, &owner, &limits);
        let bot = Address::generate(&env);
        let recipient = Address::generate(&env);
        let mut reduced = limits.clone();
        reduced.bot_cap = 10;
        let mut raised = limits.clone();
        raised.bot_cap = 51;
        assert!(guard.try_tighten_limits(&raised, &10).is_err());
        guard.tighten_limits(&reduced, &10);
        assert!(guard.try_check_and_record(&bot, &recipient, &11).is_err());
        assert!(guard.try_block_recipient(&recipient, &10).is_err());
        env.ledger().set_sequence_number(110);
        guard.check_and_record(&bot, &recipient, &11);
        env.ledger().set_sequence_number(120);
        guard.block_recipient(&recipient, &10);
        assert!(guard.try_check_and_record(&bot, &recipient, &1).is_err());
        let other = Address::generate(&env);
        guard.check_and_record(&bot, &other, &1);
        env.ledger().set_sequence_number(130);
        guard.check_and_record(&bot, &recipient, &1);
    }

    #[test]
    fn alarm_pause_is_bounded_and_cannot_be_repeated_during_cooldown() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let guard_id = env.register(GuardContract, ());
        let guard = GuardContractClient::new(&env, &guard_id);
        guard.initialize(
            &owner,
            &owner,
            &Limits {
                fleet_budget: 100,
                bot_cap: 50,
                recipient_cap: 100,
                recipient_fleet_budget: 100,
                epoch_ledgers: 100,
                warmup_ledgers: 10,
            },
        );
        let bot = Address::generate(&env);
        let recipient = Address::generate(&env);
        assert!(guard.try_tighten(&Scope::Fleet, &361).is_err());
        assert!(guard.try_tighten(&Scope::Bot, &10).is_err());
        guard.tighten(&Scope::Fleet, &10);
        assert!(guard.try_check_and_record(&bot, &recipient, &1).is_err());
        guard.loosen(&Scope::Fleet);
        assert!(guard.try_tighten_bot(&bot, &10).is_err());
        env.ledger().set_sequence_number(120);
        guard.tighten_bot(&bot, &10);
        assert!(guard.try_check_and_record(&bot, &recipient, &1).is_err());
        env.ledger().set_sequence_number(130);
        guard.check_and_record(&bot, &recipient, &1);
    }

    #[test]
    fn registration_rejects_reuse_when_reverse_index_survives() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let recipient = Address::generate(&env);
        let wallet_id = env.register(BotWalletContract, ());
        let wallet = BotWalletContractClient::new(&env, &wallet_id);
        wallet.initialize(&owner, &owner, &owner, &owner);
        let request_id = BytesN::from_array(&env, &[23; 32]);
        wallet.register_request(&recipient, &5, &request_id);
        let request = wallet.get_request(&request_id).unwrap();
        // Model a separately missing/archived request while its reverse index
        // remains. Re-registering would otherwise overwrite the reverse index
        // while the old forward entry still points at the same identifier.
        env.as_contract(&wallet_id, || {
            env.storage()
                .persistent()
                .remove(&Key::Request(request_id.clone()));
        });
        assert_eq!(
            wallet.try_register_request(&recipient, &5, &request_id),
            Err(Ok(Error::RequestAlreadyRegistered))
        );
        assert_eq!(wallet.request_count(), 1);
        assert_eq!(wallet.request_at(&1), Some(request_id.clone()));
        env.as_contract(&wallet_id, || {
            env.storage()
                .persistent()
                .set(&Key::Request(request_id.clone()), &request);
        });
        wallet.cancel_request(&request_id);
        env.as_contract(&wallet_id, || {
            env.storage()
                .persistent()
                .remove(&Key::Request(request_id.clone()));
            env.storage()
                .persistent()
                .remove(&Key::RequestIndex(request_id.clone()));
        });
        assert_eq!(
            wallet.try_register_request(&recipient, &5, &request_id),
            Err(Ok(Error::RequestAlreadyRegistered))
        );
        assert_eq!(wallet.request_count(), 1);
    }

    #[test]
    fn registration_requires_wallet_owner_authorization() {
        let env = Env::default();
        let owner = Address::generate(&env);
        let other = Address::generate(&env);
        let wallet_id = env.register(BotWalletContract, ());
        let wallet = BotWalletContractClient::new(&env, &wallet_id);
        wallet
            .mock_all_auths()
            .initialize(&owner, &other, &other, &other);
        let request_id = BytesN::from_array(&env, &[22; 32]);
        let args = (other.clone(), 5i128, request_id.clone()).into_val(&env);
        let invoke = MockAuthInvoke {
            contract: &wallet_id,
            fn_name: "register_request",
            args,
            sub_invokes: &[],
        };
        assert!(wallet
            .mock_auths(&[])
            .try_register_request(&other, &5, &request_id)
            .is_err());
        assert!(wallet
            .mock_auths(&[MockAuth {
                address: &other,
                invoke: &invoke
            }])
            .try_register_request(&other, &5, &request_id)
            .is_err());
        assert!(wallet.get_request(&request_id).is_none());
        wallet
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &invoke,
            }])
            .register_request(&other, &5, &request_id);
        assert!(!wallet.get_request(&request_id).unwrap().consumed);
        assert_eq!(wallet.request_count(), 1);
        assert_eq!(wallet.request_at(&1), Some(request_id.clone()));
        assert_eq!(wallet.request_at(&2), None);
        let observer_id = env.register(PolicyObserver, ());
        let observer = PolicyObserverClient::new(&env, &observer_id);
        let wallet_hash = wasm_hash(&wallet_id);
        let wrong_hash = BytesN::from_array(&env, &[99; 32]);
        assert!(observer
            .mock_auths(&[])
            .try_begin_run(
                &owner,
                &wallet_id,
                &wallet_hash,
                &wallet_id,
                &wallet_hash,
                &other,
                &wrong_hash,
                &wallet_id,
                &wallet_hash
            )
            .is_err());
        assert!(observer.get_run().is_none());
        assert_eq!(
            observer.try_verify_request(&wallet_id, &wrong_hash, &request_id, &other, &5),
            Err(Ok(ObserverError::WalletHashMismatch))
        );
        assert_eq!(
            observer.try_verify_request(&wallet_id, &wallet_hash, &request_id, &other, &5),
            Err(Ok(ObserverError::RequestNotFinal))
        );
        assert_eq!(
            observer.try_verify_request_at(&wallet_id, &wallet_hash, &1),
            Err(Ok(ObserverError::RequestNotFinal))
        );
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        assert_eq!(
            observer.try_verify_request(&wallet_id, &wallet_hash, &request_id, &other, &6),
            Err(Ok(ObserverError::RequestMismatch))
        );
        let missing = BytesN::from_array(&env, &[23; 32]);
        assert_eq!(
            observer.try_verify_request(&wallet_id, &wallet_hash, &missing, &other, &5),
            Err(Ok(ObserverError::RequestNotFound))
        );
        let verified = observer.verify_request(&wallet_id, &wallet_hash, &request_id, &other, &5);
        assert_eq!(verified.recipient, other);
        assert!(!verified.consumed);
        assert_eq!(
            observer.try_verify_request_at(&wallet_id, &wallet_hash, &0),
            Err(Ok(ObserverError::RequestNotFound))
        );
        assert_eq!(
            observer.try_verify_request_at(&wallet_id, &wallet_hash, &2),
            Err(Ok(ObserverError::RequestNotFound))
        );
        let indexed = observer.verify_request_at(&wallet_id, &wallet_hash, &1);
        assert_eq!(indexed.request_id, request_id);
        assert_eq!(indexed.request, verified);
        let cancel_invoke = MockAuthInvoke {
            contract: &wallet_id,
            fn_name: "cancel_request",
            args: (request_id.clone(),).into_val(&env),
            sub_invokes: &[],
        };
        assert!(wallet
            .mock_auths(&[])
            .try_cancel_request(&request_id)
            .is_err());
        assert!(wallet
            .mock_auths(&[MockAuth {
                address: &other,
                invoke: &cancel_invoke
            }])
            .try_cancel_request(&request_id)
            .is_err());
        assert!(!wallet.get_request(&request_id).unwrap().consumed);
        wallet
            .mock_auths(&[MockAuth {
                address: &owner,
                invoke: &cancel_invoke,
            }])
            .cancel_request(&request_id);
        let cancelled = RequestCancelled {
            request_id: request_id.clone(),
        }
        .to_xdr(&env, &wallet_id);
        assert!(env
            .events()
            .all()
            .filter_by_contract(&wallet_id)
            .events()
            .contains(&cancelled));
        assert!(wallet.get_request(&request_id).unwrap().consumed);
        assert!(wallet.is_cancelled(&request_id));
        assert_eq!(
            wallet
                .mock_all_auths()
                .try_send_payment(&other, &5, &request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        assert_eq!(
            wallet.mock_all_auths().try_cancel_request(&request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        let pending = BytesN::from_array(&env, &[24; 32]);
        wallet
            .mock_all_auths()
            .register_request(&other, &5, &pending);
        assert!(wallet.mock_auths(&[]).try_retire_through(&2).is_err());
        assert_eq!(
            wallet.mock_all_auths().try_retire_through(&3),
            Err(Ok(Error::InvalidCutoff))
        );
        wallet.mock_all_auths().retire_through(&2);
        assert_eq!(wallet.retired_through(), 2);
        assert_eq!(
            wallet.mock_all_auths().try_retire_through(&1),
            Err(Ok(Error::InvalidCutoff))
        );
        assert_eq!(
            wallet
                .mock_all_auths()
                .try_send_payment(&other, &5, &pending),
            Err(Ok(Error::RequestNotRegistered))
        );
    }

    #[test]
    fn payments_enforce_guard_and_roll_back_failed_transfers() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        let guard_id = env.register(GuardContract, ());
        let guard = GuardContractClient::new(&env, &guard_id);
        guard.initialize(
            &owner,
            &owner,
            &Limits {
                fleet_budget: 100,
                bot_cap: 50,
                recipient_cap: 100,
                recipient_fleet_budget: 100,
                epoch_ledgers: 100,
                warmup_ledgers: 10,
            },
        );
        let asset = env
            .register_stellar_asset_contract_v2(owner.clone())
            .address();
        let wallet_id = env.register(BotWalletContract, ());
        let wallet = BotWalletContractClient::new(&env, &wallet_id);
        let manager_id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(&env, &manager_id);
        let verifier = Address::generate(&env);
        let policy = env.register(TestPolicy, ());
        let hash = wasm_hash(&policy);
        manager.initialize(&owner, &owner, &verifier, &hash, &hash);
        let rulebook = env.register(RulebookContract, ());
        manager.bind_target(&rulebook, &policy);
        wallet.initialize(&owner, &guard_id, &asset, &rulebook);
        manager.register_wallet(&wallet_id, &wasm_hash(&wallet_id));
        let observer_id = env.register(PolicyObserver, ());
        let sandbox = env.register(PolicyObserver, ());
        let observer = PolicyObserverClient::new(&env, &observer_id);
        observer.begin_run(
            &owner,
            &sandbox,
            &wasm_hash(&sandbox),
            &wallet_id,
            &wasm_hash(&wallet_id),
            &rulebook,
            &wasm_hash(&rulebook),
            &policy,
            &hash,
        );
        let token = token::Client::new(&env, &asset);
        token::StellarAssetClient::new(&env, &asset).mint(&wallet_id, &60);
        let recipient = Address::generate(&env);
        let request_id = BytesN::from_array(&env, &[7; 32]);
        let empty_request_id = BytesN::from_array(&env, &[0; 32]);
        assert!(wallet
            .try_send_payment(&recipient, &1, &empty_request_id)
            .is_err());
        assert_eq!(
            wallet.try_send_payment(&recipient, &40, &request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        wallet.register_request(&recipient, &40, &request_id);
        let event = RequestRegistered {
            request_id: request_id.clone(),
            recipient: recipient.clone(),
            amount: 40,
        }
        .to_xdr(&env, &wallet_id);
        assert!(env
            .events()
            .all()
            .filter_by_contract(&wallet_id)
            .events()
            .contains(&event));
        assert_eq!(
            wallet.try_register_request(&recipient, &40, &request_id),
            Err(Ok(Error::RequestAlreadyRegistered))
        );
        assert_eq!(
            wallet.try_send_payment(&recipient, &40, &request_id),
            Err(Ok(Error::RequestNotReady))
        );
        env.ledger().set_sequence_number(101);
        assert_eq!(
            wallet.try_send_payment(&recipient, &39, &request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        // The request index and reverse index can archive independently. A
        // payment must never succeed unless the sequential feed can identify
        // this exact request through the same index.
        env.as_contract(&wallet_id, || {
            env.storage().persistent().remove(&Key::RequestAt(1));
        });
        assert_eq!(
            wallet.try_send_payment(&recipient, &40, &request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        assert_eq!(guard.get_epoch_state().used, 0);
        assert_eq!(token.balance(&recipient), 0);
        assert!(!wallet.get_request(&request_id).unwrap().consumed);
        env.as_contract(&wallet_id, || {
            env.storage()
                .persistent()
                .set(&Key::RequestAt(1), &BytesN::from_array(&env, &[99; 32]));
        });
        assert_eq!(
            wallet.try_send_payment(&recipient, &40, &request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        assert_eq!(guard.get_epoch_state().used, 0);
        assert_eq!(token.balance(&recipient), 0);
        env.as_contract(&wallet_id, || {
            env.storage()
                .persistent()
                .set(&Key::RequestAt(1), &request_id);
        });
        wallet.send_payment(&recipient, &40, &request_id);
        let event = PaymentExecuted {
            request_id: request_id.clone(),
            recipient: recipient.clone(),
            asset: asset.clone(),
            amount: 40,
        }
        .to_xdr(&env, &wallet_id);
        assert!(env
            .events()
            .all()
            .filter_by_contract(&wallet_id)
            .events()
            .contains(&event));
        assert_eq!(
            observer.try_record_next(),
            Err(Ok(ObserverError::RequestAlreadyConsumed))
        );
        assert_eq!(observer.get_run().unwrap().next_sequence, 1);
        assert_eq!(token.balance(&recipient), 40);
        assert_eq!(guard.get_epoch_state().used, 40);
        assert!(wallet.get_request(&request_id).unwrap().consumed);
        assert!(!wallet.is_cancelled(&request_id));
        assert_eq!(
            wallet.try_send_payment(&recipient, &40, &request_id),
            Err(Ok(Error::RequestNotRegistered))
        );
        let second = Address::generate(&env);
        let denied = BytesN::from_array(&env, &[8; 32]);
        let over = BytesN::from_array(&env, &[9; 32]);
        let insufficient = BytesN::from_array(&env, &[10; 32]);
        wallet.register_request(&second, &46, &denied);
        wallet.register_request(&recipient, &51, &over);
        wallet.register_request(&recipient, &30, &insufficient);
        assert_eq!(wallet.request_count(), 4);
        assert_eq!(wallet.request_at(&4), Some(insufficient.clone()));
        env.ledger().set_sequence_number(102);
        assert!(wallet.try_send_payment(&second, &46, &denied).is_err());
        assert!(env
            .events()
            .all()
            .filter_by_contract(&wallet_id)
            .events()
            .is_empty());
        assert_eq!(guard.get_epoch_state().used, 40);
        assert!(wallet.try_send_payment(&recipient, &51, &over).is_err());
        assert!(wallet
            .try_send_payment(&recipient, &30, &insufficient)
            .is_err());
        assert!(!wallet.get_request(&denied).unwrap().consumed);
        assert!(!wallet.get_request(&over).unwrap().consumed);
        assert!(!wallet.get_request(&insufficient).unwrap().consumed);
        assert_eq!(token.balance(&recipient), 40);
        assert_eq!(guard.get_epoch_state().used, 40);
    }
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Key {
    Owner,
    Bot,
    Guard,
    Asset,
    Rulebook,
    Request(BytesN<32>),
    Cancelled(BytesN<32>),
    RequestCount,
    RequestAt(u64),
    RequestIndex(BytesN<32>),
    RetiredThrough,
}

#[contract]
pub struct BotWalletContract;

#[contractimpl]
impl BotWalletContract {
    #[cfg(feature = "atomic-init")]
    pub fn __constructor(
        env: Env,
        owner: Address,
        guard: Address,
        asset: Address,
        rulebook: Address,
    ) {
        Self::initialize(env, owner, guard, asset, rulebook);
    }

    pub fn initialize(env: Env, owner: Address, guard: Address, asset: Address, rulebook: Address) {
        if env.storage().instance().has(&Key::Owner) {
            panic!("already initialized");
        }
        owner.require_auth();
        let bot = env.current_contract_address();
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Bot, &bot);
        env.storage().instance().set(&Key::Guard, &guard);
        env.storage().instance().set(&Key::Asset, &asset);
        env.storage().instance().set(&Key::Rulebook, &rulebook);
        env.storage().instance().set(&Key::RequestCount, &0u64);
        env.storage().instance().set(&Key::RetiredThrough, &0u64);
    }

    pub fn register_request(
        env: Env,
        recipient: Address,
        amount: i128,
        request_id: BytesN<32>,
    ) -> Result<(), Error> {
        if amount <= 0 || request_id == BytesN::from_array(&env, &[0; 32]) {
            return Err(Error::InvalidPayment);
        }
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let key = Key::Request(request_id.clone());
        if env.storage().persistent().has(&key)
            || env
                .storage()
                .persistent()
                .has(&Key::RequestIndex(request_id.clone()))
            || env
                .storage()
                .persistent()
                .has(&Key::Cancelled(request_id.clone()))
        {
            return Err(Error::RequestAlreadyRegistered);
        }
        let count = env
            .storage()
            .instance()
            .get::<Key, u64>(&Key::RequestCount)
            .ok_or(Error::Unauthorized)?
            .checked_add(1)
            .ok_or(Error::RequestCounterOverflow)?;
        let request = PaymentRequest {
            recipient: recipient.clone(),
            amount,
            registered_at: env.ledger().sequence(),
            consumed: false,
        };
        env.storage().persistent().set(&key, &request);
        env.storage()
            .persistent()
            .extend_ttl(&key, 100_000, 100_000);
        let index = Key::RequestAt(count);
        env.storage().persistent().set(&index, &request_id);
        env.storage()
            .persistent()
            .extend_ttl(&index, 100_000, 100_000);
        let reverse_index = Key::RequestIndex(request_id.clone());
        env.storage().persistent().set(&reverse_index, &count);
        env.storage()
            .persistent()
            .extend_ttl(&reverse_index, 100_000, 100_000);
        env.storage().instance().set(&Key::RequestCount, &count);
        RequestRegistered {
            request_id,
            recipient,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn get_request(env: Env, request_id: BytesN<32>) -> Option<PaymentRequest> {
        env.storage().persistent().get(&Key::Request(request_id))
    }

    pub fn cancel_request(env: Env, request_id: BytesN<32>) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let key = Key::Request(request_id.clone());
        let mut request = env
            .storage()
            .persistent()
            .get::<Key, PaymentRequest>(&key)
            .ok_or(Error::RequestNotRegistered)?;
        if request.consumed {
            return Err(Error::RequestNotRegistered);
        }
        request.consumed = true;
        env.storage().persistent().set(&key, &request);
        env.storage()
            .persistent()
            .extend_ttl(&key, 100_000, 100_000);
        let cancelled_key = Key::Cancelled(request_id.clone());
        env.storage().persistent().set(&cancelled_key, &true);
        env.storage()
            .persistent()
            .extend_ttl(&cancelled_key, 100_000, 100_000);
        RequestCancelled { request_id }.publish(&env);
        Ok(())
    }

    pub fn is_cancelled(env: Env, request_id: BytesN<32>) -> bool {
        env.storage()
            .persistent()
            .get(&Key::Cancelled(request_id))
            .unwrap_or(false)
    }

    pub fn request_count(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&Key::RequestCount)
            .expect("not initialized")
    }

    pub fn retired_through(env: Env) -> u64 {
        env.storage()
            .instance()
            .get(&Key::RetiredThrough)
            .expect("not initialized")
    }

    // Irreversibly disables pending requests through the supplied index.
    pub fn retire_through(env: Env, sequence: u64) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let current = Self::retired_through(env.clone());
        if sequence <= current || sequence > Self::request_count(env.clone()) {
            return Err(Error::InvalidCutoff);
        }
        env.storage()
            .instance()
            .set(&Key::RetiredThrough, &sequence);
        env.storage().instance().extend_ttl(100_000, 100_000);
        RequestsRetired { through: sequence }.publish(&env);
        Ok(())
    }

    pub fn request_at(env: Env, sequence: u64) -> Option<BytesN<32>> {
        env.storage().persistent().get(&Key::RequestAt(sequence))
    }

    pub fn get_rulebook(env: Env) -> Address {
        env.storage()
            .instance()
            .get(&Key::Rulebook)
            .expect("not initialized")
    }

    pub fn send_payment(
        env: Env,
        recipient: Address,
        amount: i128,
        request_id: BytesN<32>,
    ) -> Result<(), Error> {
        if amount <= 0 || request_id == BytesN::from_array(&env, &[0; 32]) {
            return Err(Error::InvalidPayment);
        }
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let sequence = env
            .storage()
            .persistent()
            .get::<Key, u64>(&Key::RequestIndex(request_id.clone()))
            .ok_or(Error::RequestNotRegistered)?;
        if sequence <= Self::retired_through(env.clone()) {
            return Err(Error::RequestNotRegistered);
        }
        // A request can be paid only while its forward and reverse indices
        // agree. These persistent entries can be archived independently.
        if Self::request_at(env.clone(), sequence) != Some(request_id.clone()) {
            return Err(Error::RequestNotRegistered);
        }
        let key = Key::Request(request_id.clone());
        let mut request = env
            .storage()
            .persistent()
            .get::<Key, PaymentRequest>(&key)
            .ok_or(Error::RequestNotRegistered)?;
        if request.consumed || request.recipient != recipient || request.amount != amount {
            return Err(Error::RequestNotRegistered);
        }
        if request.registered_at >= env.ledger().sequence() {
            return Err(Error::RequestNotReady);
        }
        let bot = env.current_contract_address();
        let guard = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Guard)
            .ok_or(Error::Unauthorized)?;
        let asset = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Asset)
            .ok_or(Error::Unauthorized)?;
        let rulebook = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Rulebook)
            .ok_or(Error::Unauthorized)?;
        env.invoke_contract::<()>(
            &guard,
            &Symbol::new(&env, "check_and_record"),
            (bot.clone(), recipient.clone(), amount).into_val(&env),
        );
        let allowed = env.invoke_contract::<bool>(
            &rulebook,
            &Symbol::new(&env, "allows"),
            (bot.clone(), recipient.clone(), amount).into_val(&env),
        );
        if !allowed {
            return Err(Error::PolicyRejected);
        }
        token::Client::new(&env, &asset).transfer(&bot, &recipient, &amount);
        request.consumed = true;
        env.storage().persistent().set(&key, &request);
        env.storage()
            .persistent()
            .extend_ttl(&key, 100_000, 100_000);
        PaymentExecuted {
            request_id,
            recipient,
            asset,
            amount,
        }
        .publish(&env);
        Ok(())
    }

    pub fn __check_auth(
        _env: Env,
        _signature_payload: BytesN<32>,
        _signatures: Vec<BytesN<64>>,
        _auth_context: Vec<soroban_sdk::auth::Context>,
    ) -> Result<(), Error> {
        // External invocations must never authorize a transfer around send_payment.
        Err(Error::Unauthorized)
    }
}

#[cfg(test)]
mod legacy_payment_tests {
    use super::*;
    use canary_guard::{GuardContract, GuardContractClient, Limits};
    use canary_rulebook::RulebookContract;
    use canary_upgrade_manager::{UpgradeManagerContract, UpgradeManagerContractClient};
    use soroban_sdk::{
        auth::{Context, ContractContext},
        testutils::{Address as _, Ledger as _},
        token::{StellarAssetClient, TokenClient},
        Env,
    };

    #[contract]
    struct AllowPolicy;
    #[contractimpl]
    impl AllowPolicy {
        pub fn allows(_env: Env, _bot: Address, _recipient: Address, _amount: i128) -> bool {
            true
        }
    }
    fn wasm_hash(address: &Address) -> BytesN<32> {
        match address.executable().unwrap() {
            soroban_sdk::Executable::Wasm(hash) => hash,
            _ => panic!("not wasm"),
        }
    }

    fn limits(bot_cap: i128) -> Limits {
        Limits {
            fleet_budget: 500,
            bot_cap,
            recipient_cap: 20,
            recipient_fleet_budget: 100,
            epoch_ledgers: 10,
            warmup_ledgers: 5,
        }
    }

    fn setup<'a>(
        env: &'a Env,
        bot_cap: i128,
    ) -> (
        Address,
        Address,
        GuardContractClient<'a>,
        BotWalletContractClient<'a>,
    ) {
        env.mock_all_auths();
        let owner = Address::generate(env);
        let alarm = Address::generate(env);
        let admin = Address::generate(env);
        let sac = env.register_stellar_asset_contract_v2(admin.clone());
        let token = sac.address();
        let guard_id = env.register(GuardContract, ());
        let guard_client = GuardContractClient::new(env, &guard_id);
        guard_client.initialize(&owner, &alarm, &limits(bot_cap));

        let wallet_id = env.register(BotWalletContract, ());
        let wallet_client = BotWalletContractClient::new(env, &wallet_id);
        let policy = env.register(AllowPolicy, ());
        let hash = wasm_hash(&policy);
        let manager_id = env.register(UpgradeManagerContract, ());
        let manager = UpgradeManagerContractClient::new(env, &manager_id);
        manager.initialize(&owner, &owner, &Address::generate(env), &hash, &hash);
        let rulebook = env.register(RulebookContract, ());
        manager.bind_target(&rulebook, &policy);
        wallet_client.initialize(&owner, &guard_id, &token, &rulebook);
        manager.register_wallet(&wallet_id, &wasm_hash(&wallet_id));
        (wallet_id, token, guard_client, wallet_client)
    }

    #[test]
    fn direct_token_transfer_auth_context_without_guard_is_rejected() {
        let env = Env::default();
        let (wallet, token, _, _) = setup(&env, 50);
        let recipient = Address::generate(&env);
        let transfer_context = Context::Contract(ContractContext {
            contract: token,
            fn_name: Symbol::new(&env, "transfer"),
            args: (wallet.clone(), recipient, 10_i128).into_val(&env),
        });
        let auth_context = soroban_sdk::vec![&env, transfer_context];

        assert_eq!(
            env.try_invoke_contract_check_auth::<Error>(
                &wallet,
                &BytesN::from_array(&env, &[0; 32]),
                soroban_sdk::vec![&env, BytesN::<64>::from_array(&env, &[0; 64])].into_val(&env),
                &auth_context,
            ),
            Err(Ok(Error::Unauthorized))
        );
    }

    #[test]
    fn direct_sac_transfer_from_wallet_without_authorization_fails() {
        let env = Env::default();
        let admin = Address::generate(&env);
        let token = env.register_stellar_asset_contract_v2(admin).address();
        let wallet = env.register(BotWalletContract, ());
        let recipient = Address::generate(&env);
        let token_client = TokenClient::new(&env, &token);

        assert!(!matches!(
            token_client.try_transfer(&wallet, &recipient, &1),
            Ok(Ok(()))
        ));
    }

    #[test]
    fn payment_over_bot_cap_is_denied_without_token_transfer() {
        let env = Env::default();
        let (wallet, token, guard_client, wallet_client) = setup(&env, 10);
        let recipient = Address::generate(&env);
        let wallet_tokens = StellarAssetClient::new(&env, &token);
        wallet_tokens.mint(&wallet, &100);

        let request = BytesN::from_array(&env, &[1; 32]);
        wallet_client.register_request(&recipient, &11, &request);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        assert!(wallet_client
            .try_send_payment(&recipient, &11, &request)
            .is_err());
        assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 0);
        assert_eq!(TokenClient::new(&env, &token).balance(&wallet), 100);
        assert_eq!(guard_client.get_epoch_state().used, 0);
    }

    #[test]
    fn payment_within_caps_transfers_tokens_and_updates_guard_state() {
        let env = Env::default();
        let (wallet, token, guard_client, wallet_client) = setup(&env, 50);
        let recipient = Address::generate(&env);
        StellarAssetClient::new(&env, &token).mint(&wallet, &100);

        let request = BytesN::from_array(&env, &[2; 32]);
        wallet_client.register_request(&recipient, &15, &request);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 1);
        wallet_client.send_payment(&recipient, &15, &request);
        assert_eq!(TokenClient::new(&env, &token).balance(&wallet), 85);
        assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 15);
        let state = guard_client.get_epoch_state();
        assert_eq!(state.used, 15);
        assert_eq!(state.recipient_used, 15);
    }
}
