#![no_std]
// Soroban generates client methods from the existing multi-argument contract ABI.
#![allow(clippy::too_many_arguments)]

use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    Executable, IntoVal, Symbol, Val, Vec,
};

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::{Address as _, Ledger as _};

    #[contract]
    struct WalletMock;

    #[contractimpl]
    impl WalletMock {
        pub fn retired_through(_env: Env) -> u64 {
            1
        }

        pub fn request_count(_env: Env) -> u64 {
            0
        }
    }

    #[contract]
    struct ChangingWallet;

    #[contractimpl]
    impl ChangingWallet {
        pub fn retired_through(_env: Env) -> u64 {
            0
        }
        pub fn request_count(_env: Env) -> u64 {
            1
        }
        pub fn request_at(env: Env, _sequence: u64) -> Option<BytesN<32>> {
            Some(BytesN::from_array(&env, &[3; 32]))
        }
        pub fn get_rulebook(env: Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "router"))
                .unwrap()
        }
        pub fn get_request(env: Env, _id: BytesN<32>) -> Option<RegisteredPayment> {
            let key = Symbol::new(&env, "calls");
            let calls: u32 = env.storage().instance().get(&key).unwrap_or(0);
            env.storage().instance().set(&key, &(calls + 1));
            Some(RegisteredPayment {
                recipient: env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "recipient"))
                    .unwrap(),
                amount: i128::from(calls) + 1,
                registered_at: 1,
                consumed: false,
            })
        }
    }

    #[contract]
    struct RouterChangingWallet;

    #[contractimpl]
    impl RouterChangingWallet {
        pub fn retired_through(_env: Env) -> u64 {
            0
        }
        pub fn request_count(_env: Env) -> u64 {
            1
        }
        pub fn request_at(env: Env, _sequence: u64) -> Option<BytesN<32>> {
            Some(BytesN::from_array(&env, &[3; 32]))
        }
        pub fn get_rulebook(env: Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "router"))
                .unwrap()
        }
        pub fn get_request(env: Env, _id: BytesN<32>) -> Option<RegisteredPayment> {
            let calls_key = Symbol::new(&env, "calls");
            let calls: u32 = env.storage().instance().get(&calls_key).unwrap_or(0);
            env.storage().instance().set(&calls_key, &(calls + 1));
            if calls == 1 {
                let router: Address = env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "router"))
                    .unwrap();
                let replacement: Address = env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "replacement"))
                    .unwrap();
                if env
                    .storage()
                    .instance()
                    .get::<_, bool>(&Symbol::new(&env, "swap_router"))
                    .unwrap_or(false)
                {
                    env.storage()
                        .instance()
                        .set(&Symbol::new(&env, "router"), &replacement);
                } else {
                    env.invoke_contract::<()>(
                        &router,
                        &Symbol::new(&env, "set_policy"),
                        (replacement,).into_val(&env),
                    );
                }
            }
            Some(RegisteredPayment {
                recipient: env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "recipient"))
                    .unwrap(),
                amount: 1,
                registered_at: 1,
                consumed: false,
            })
        }
    }

    #[contract]
    struct AllowPolicy;

    #[contractimpl]
    impl AllowPolicy {
        pub fn allows(_env: Env, _bot: Address, _recipient: Address, _amount: i128) -> bool {
            true
        }
    }

    #[contract]
    struct RouterMock;

    #[contractimpl]
    impl RouterMock {
        pub fn manager(env: Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "manager"))
                .unwrap()
        }
        pub fn policy(env: Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "policy"))
                .unwrap()
        }
        pub fn allows(_env: Env, _bot: Address, _recipient: Address, _amount: i128) -> bool {
            true
        }
        pub fn set_policy(env: Env, policy: Address) {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "policy"), &policy);
        }
    }

    fn wasm_hash(address: &Address) -> BytesN<32> {
        match address.executable().unwrap() {
            Executable::Wasm(hash) => hash,
            _ => panic!("test contract must have a WASM executable"),
        }
    }

    #[contract]
    struct ReceiptWallet;

    #[contractimpl]
    impl ReceiptWallet {
        pub fn retired_through(_env: Env) -> u64 {
            0
        }
        pub fn request_count(_env: Env) -> u64 {
            1
        }
        pub fn request_at(env: Env, sequence: u64) -> Option<BytesN<32>> {
            if sequence == 1 {
                Some(BytesN::from_array(&env, &[3; 32]))
            } else {
                None
            }
        }
        pub fn get_request(env: Env, _id: BytesN<32>) -> Option<RegisteredPayment> {
            Some(RegisteredPayment {
                recipient: env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "recipient"))
                    .unwrap(),
                amount: env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "amount"))
                    .unwrap_or(5),
                registered_at: 2,
                consumed: env
                    .storage()
                    .instance()
                    .get(&Symbol::new(&env, "consumed"))
                    .unwrap_or(false),
            })
        }
        pub fn get_rulebook(env: Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "router"))
                .unwrap()
        }
    }

    #[contract]
    struct ReceiptManager;
    #[contractimpl]
    impl ReceiptManager {
        pub fn get_proposal(env: Env, _candidate: BytesN<32>) -> Option<ManagerProposal> {
            env.storage().instance().get(&Symbol::new(&env, "proposal"))
        }
        pub fn get_proposal_generation(env: Env, _candidate: BytesN<32>) -> Option<u64> {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "generation"))
        }
        pub fn evidence_config(env: Env) -> (BytesN<32>, u32) {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "config"))
                .unwrap()
        }
    }

    #[test]
    fn bound_receipts_match_exact_request_and_expire_on_reproposal_or_config_change() {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(3);
        let wallet = env.register(ReceiptWallet, ());
        let router = env.register(RouterMock, ());
        let policy = env.register(AllowPolicy, ());
        let sandbox = env.register(PolicyObserver, ());
        let observer = env.register(PolicyObserver, ());
        let manager = env.register(ReceiptManager, ());
        let recipient = Address::generate(&env);
        let suite = BytesN::from_array(&env, &[7; 32]);
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "router"), &router);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "recipient"), &recipient);
        });
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "manager"), &manager);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "policy"), &policy)
        });
        let proposal = ManagerProposal {
            candidate: wasm_hash(&policy),
            target: router.clone(),
            policy: policy.clone(),
            proposed_at: 1,
            execute_after: 361,
            antibodies_passed: false,
            shadow_passed: false,
            suite: suite.clone(),
            revision: 1,
            antibody_evidence: BytesN::from_array(&env, &[0; 32]),
            shadow_evidence: BytesN::from_array(&env, &[0; 32]),
            cutoffs: soroban_sdk::vec![
                &env,
                WalletCutoff {
                    wallet: wallet.clone(),
                    cutoff: 0
                }
            ],
        };
        env.as_contract(&manager, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "proposal"), &proposal);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "generation"), &1u64);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "config"), &(suite.clone(), 1u32));
        });
        let run = CoverageRun {
            controller: Address::generate(&env),
            sandbox: sandbox.clone(),
            sandbox_hash: wasm_hash(&sandbox),
            wallet: wallet.clone(),
            wallet_hash: wasm_hash(&wallet),
            router: router.clone(),
            router_hash: wasm_hash(&router),
            baseline: policy.clone(),
            baseline_hash: wasm_hash(&policy),
            candidate: policy.clone(),
            candidate_hash: wasm_hash(&policy),
            started_at: 2,
            cutoff: 0,
            last_observed_at: 0,
            next_sequence: 1,
            regressions: 0,
        };
        env.as_contract(&observer, || env.storage().instance().set(&Key::Run, &run));
        let client = PolicyObserverClient::new(&env, &observer);
        assert!(client.get_receipt(&1).is_none());
        assert!(client
            .mock_auths(&[])
            .try_bind_proposal(&manager, &wasm_hash(&manager), &1)
            .is_err());
        assert_eq!(
            client.try_bind_proposal(&manager, &wasm_hash(&manager), &2),
            Err(Ok(Error::InvalidProposalBinding))
        );
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "manager"), &Address::generate(&env));
        });
        assert_eq!(
            client.try_bind_proposal(&manager, &wasm_hash(&manager), &1),
            Err(Ok(Error::InvalidProposalBinding))
        );
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "manager"), &manager);
        });
        client.bind_proposal(&manager, &wasm_hash(&manager), &1);
        assert_eq!(client.record_next(), (true, true));
        let receipt = client.get_receipt(&1).unwrap();
        assert_eq!(receipt.sequence, 1);
        assert_eq!(receipt.wallet, wallet);
        assert_eq!(
            receipt.request.request_id,
            BytesN::from_array(&env, &[3; 32])
        );
        assert_eq!(receipt.request.request.recipient, recipient);
        assert_eq!(receipt.request.request.amount, 5);
        assert_eq!(receipt.binding.generation, 1);
        assert!(client.get_receipt(&2).is_none());
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "manager"), &Address::generate(&env));
        });
        assert!(client.get_receipt(&1).is_none());
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "manager"), &manager);
        });
        assert!(client.get_receipt(&1).is_some());
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "consumed"), &true)
        });
        assert!(client.get_receipt(&1).is_none());
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "consumed"), &false);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "amount"), &6i128);
        });
        assert!(client.get_receipt(&1).is_none());
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "amount"), &5i128)
        });
        env.as_contract(&manager, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "generation"), &2u64)
        });
        assert!(client.get_receipt(&1).is_none());
        env.as_contract(&manager, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "generation"), &1u64);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "config"), &(suite, 2u32));
        });
        assert!(client.get_receipt(&1).is_none());
        env.as_contract(&manager, || {
            env.storage().instance().set(
                &Symbol::new(&env, "config"),
                &(proposal.suite.clone(), 1u32),
            )
        });
        env.ledger().set_sequence_number(364);
        assert!(client.get_receipt(&1).is_none());
    }

    #[test]
    fn changed_indexed_request_rejects_without_advancing_run() {
        let env = Env::default();
        env.ledger().set_sequence_number(2);
        let wallet = env.register(ChangingWallet, ());
        let router = env.register(RouterMock, ());
        let policy = env.register(AllowPolicy, ());
        let sandbox = env.register(PolicyObserver, ());
        let observer = env.register(PolicyObserver, ());
        let recipient = Address::generate(&env);
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "router"), &router);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "recipient"), &recipient);
        });
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "policy"), &policy)
        });
        let run = CoverageRun {
            controller: Address::generate(&env),
            sandbox: sandbox.clone(),
            sandbox_hash: wasm_hash(&sandbox),
            wallet: wallet.clone(),
            wallet_hash: wasm_hash(&wallet),
            router: router.clone(),
            router_hash: wasm_hash(&router),
            baseline: policy.clone(),
            baseline_hash: wasm_hash(&policy),
            candidate: policy.clone(),
            candidate_hash: wasm_hash(&policy),
            started_at: 1,
            cutoff: 0,
            last_observed_at: 0,
            next_sequence: 1,
            regressions: 0,
        };
        env.as_contract(&observer, || env.storage().instance().set(&Key::Run, &run));
        let client = PolicyObserverClient::new(&env, &observer);
        assert_eq!(client.try_record_next(), Err(Ok(Error::RequestMismatch)));
        assert_eq!(client.get_run(), Some(run));
    }

    #[test]
    fn changed_baseline_after_observation_rejects_without_advancing_run() {
        let env = Env::default();
        env.ledger().set_sequence_number(2);
        let wallet = env.register(RouterChangingWallet, ());
        let router = env.register(RouterMock, ());
        let policy = env.register(AllowPolicy, ());
        let replacement = env.register(AllowPolicy, ());
        let sandbox = env.register(PolicyObserver, ());
        let observer = env.register(PolicyObserver, ());
        let recipient = Address::generate(&env);
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "router"), &router);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "recipient"), &recipient);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "replacement"), &replacement);
        });
        env.as_contract(&router, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "policy"), &policy)
        });
        let run = CoverageRun {
            controller: Address::generate(&env),
            sandbox: sandbox.clone(),
            sandbox_hash: wasm_hash(&sandbox),
            wallet: wallet.clone(),
            wallet_hash: wasm_hash(&wallet),
            router: router.clone(),
            router_hash: wasm_hash(&router),
            baseline: policy.clone(),
            baseline_hash: wasm_hash(&policy),
            candidate: policy.clone(),
            candidate_hash: wasm_hash(&policy),
            started_at: 1,
            cutoff: 0,
            last_observed_at: 0,
            next_sequence: 1,
            regressions: 0,
        };
        env.as_contract(&observer, || env.storage().instance().set(&Key::Run, &run));
        let client = PolicyObserverClient::new(&env, &observer);
        assert_eq!(client.try_record_next(), Err(Ok(Error::BaselineChanged)));
        assert_eq!(client.get_run(), Some(run.clone()));
        assert_eq!(RouterMockClient::new(&env, &router).policy(), policy);

        let replacement_router = env.register(RouterMock, ());
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "swap_router"), &true);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "replacement"), &replacement_router);
        });
        assert_eq!(client.try_record_next(), Err(Ok(Error::RequestMismatch)));
        assert_eq!(client.get_run(), Some(run));
        assert_eq!(
            RouterChangingWalletClient::new(&env, &wallet).get_rulebook(),
            router
        );
    }

    #[test]
    fn changed_cutoff_rejects_without_advancing_run() {
        let env = Env::default();
        let wallet = env.register(WalletMock, ());
        let observer = env.register(PolicyObserver, ());
        let wallet_hash = match wallet.executable().unwrap() {
            Executable::Wasm(hash) => hash,
            _ => panic!("test wallet must have a WASM executable"),
        };
        let other = Address::generate(&env);
        let hash = BytesN::from_array(&env, &[1; 32]);
        let mut run = CoverageRun {
            controller: other.clone(),
            sandbox: other.clone(),
            sandbox_hash: hash.clone(),
            wallet,
            wallet_hash,
            router: other.clone(),
            router_hash: hash.clone(),
            baseline: other.clone(),
            baseline_hash: hash.clone(),
            candidate: other,
            candidate_hash: hash,
            started_at: 1,
            cutoff: 0,
            last_observed_at: 0,
            next_sequence: 1,
            regressions: 0,
        };
        env.as_contract(&observer, || env.storage().instance().set(&Key::Run, &run));
        let client = PolicyObserverClient::new(&env, &observer);
        assert_eq!(client.try_record_next(), Err(Ok(Error::RunCutoffChanged)));
        assert_eq!(client.get_run(), Some(run.clone()));

        let valid_hash = run.wallet_hash.clone();
        run.wallet_hash = BytesN::from_array(&env, &[0; 32]);
        env.as_contract(&observer, || env.storage().instance().set(&Key::Run, &run));
        assert_eq!(client.try_record_next(), Err(Ok(Error::WalletHashMismatch)));
        assert_eq!(client.get_run(), Some(run.clone()));

        run.wallet_hash = valid_hash;
        run.cutoff = 1;
        run.next_sequence = 2;
        env.as_contract(&observer, || env.storage().instance().set(&Key::Run, &run));
        assert_eq!(client.try_record_next(), Err(Ok(Error::RequestNotFound)));
        assert_eq!(client.get_run(), Some(run));
    }
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    RouterHashMismatch = 2,
    CandidateHashMismatch = 3,
    InvalidBaseline = 4,
    WalletHashMismatch = 5,
    RequestNotFound = 6,
    RequestMismatch = 7,
    RequestNotFinal = 8,
    ShadowCallFailed = 9,
    ShadowSandboxFailed = 10,
    RunAlreadyStarted = 11,
    RunNotStarted = 12,
    RequestAlreadyConsumed = 13,
    BaselineChanged = 14,
    CounterOverflow = 15,
    RequestObservationLate = 16,
    AntibodyAssertionFailed = 17,
    InvalidAntibodySuite = 18,
    RunCutoffChanged = 19,
    InvalidProposalBinding = 20,
    ShadowDenyDeny = 100,
    ShadowAllowAllow = 103,
}

// Mirrors the pinned wallet's contract value; the executable check is essential.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RegisteredPayment {
    pub recipient: Address,
    pub amount: i128,
    pub registered_at: u32,
    pub consumed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct IndexedPayment {
    pub request_id: BytesN<32>,
    pub request: RegisteredPayment,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct CoverageRun {
    pub controller: Address,
    pub sandbox: Address,
    pub sandbox_hash: BytesN<32>,
    pub wallet: Address,
    pub wallet_hash: BytesN<32>,
    pub router: Address,
    pub router_hash: BytesN<32>,
    pub baseline: Address,
    pub baseline_hash: BytesN<32>,
    pub candidate: Address,
    pub candidate_hash: BytesN<32>,
    pub started_at: u32,
    pub cutoff: u64,
    pub last_observed_at: u32,
    pub next_sequence: u64,
    pub regressions: u64,
}

// Mirrors the trusted manager's proposal value. Consumers must also pin the
// manager and observer executables; a receipt alone is not an admission gate.
#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletCutoff {
    pub wallet: Address,
    pub cutoff: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ManagerProposal {
    pub candidate: BytesN<32>,
    pub target: Address,
    pub policy: Address,
    pub proposed_at: u32,
    pub execute_after: u32,
    pub antibodies_passed: bool,
    pub shadow_passed: bool,
    pub suite: BytesN<32>,
    pub revision: u32,
    pub antibody_evidence: BytesN<32>,
    pub shadow_evidence: BytesN<32>,
    pub cutoffs: Vec<WalletCutoff>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ProposalBinding {
    pub manager: Address,
    pub manager_hash: BytesN<32>,
    pub generation: u64,
    pub suite: BytesN<32>,
    pub revision: u32,
    pub proposed_at: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ObservationReceipt {
    pub binding: ProposalBinding,
    pub wallet: Address,
    pub sequence: u64,
    pub request: IndexedPayment,
    pub candidate: Address,
    pub candidate_hash: BytesN<32>,
    pub observed_at: u32,
    pub baseline_allow: bool,
    pub candidate_allow: bool,
}

#[contracttype]
enum Key {
    Run,
    Binding,
    Receipt(u64),
}

#[contractevent(topics = ["canary", "shadow"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ShadowObserved {
    #[topic]
    pub sequence: u64,
    pub request_id: BytesN<32>,
    pub wallet: Address,
    pub wallet_hash: BytesN<32>,
    pub router: Address,
    pub router_hash: BytesN<32>,
    pub baseline: Address,
    pub baseline_hash: BytesN<32>,
    pub candidate: Address,
    pub candidate_hash: BytesN<32>,
    pub sandbox: Address,
    pub sandbox_hash: BytesN<32>,
    pub ledger: u32,
    pub baseline_allow: bool,
    pub candidate_allow: bool,
}

#[contractevent(topics = ["canary", "antibody"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AntibodyPassed {
    pub candidate: Address,
    pub candidate_hash: BytesN<32>,
    pub sandbox: Address,
    pub sandbox_hash: BytesN<32>,
    pub bot: Address,
    pub recipient: Address,
    pub amount: i128,
    pub expected: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AntibodyCase {
    pub bot: Address,
    pub recipient: Address,
    pub amount: i128,
    pub expected: bool,
}

#[contractevent(topics = ["canary", "suite"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AntibodySuitePassed {
    pub suite: BytesN<32>,
    pub candidate: Address,
    pub candidate_hash: BytesN<32>,
    pub cases: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Observation {
    pub ledger: u32,
    pub router: Address,
    pub baseline: Address,
    pub baseline_hash: BytesN<32>,
    pub candidate: Address,
    pub candidate_hash: BytesN<32>,
    pub baseline_allow: bool,
    pub candidate_allow: bool,
}

fn isolated_decision(
    env: &Env,
    sandbox: &Address,
    target: Address,
    target_hash: BytesN<32>,
    bot: Address,
    recipient: Address,
    amount: i128,
) -> Result<bool, Error> {
    let args = (target, target_hash, bot, recipient, amount).into_val(env);
    match env.try_invoke_contract::<(), Error>(sandbox, &Symbol::new(env, "shadow_sandbox"), args) {
        Err(Ok(Error::ShadowDenyDeny)) => Ok(false),
        Err(Ok(Error::ShadowAllowAllow)) => Ok(true),
        _ => Err(Error::ShadowSandboxFailed),
    }
}

#[contract]
pub struct PolicyObserver;

// Keep the exact indexed request and pinned baseline together through a comparison.
#[allow(clippy::too_many_arguments)]
fn validate_binding(env: &Env, run: &CoverageRun, binding: &ProposalBinding) -> Result<(), Error> {
    if binding.generation == 0
        || binding.manager.executable() != Some(Executable::Wasm(binding.manager_hash.clone()))
        || run.router.executable() != Some(Executable::Wasm(run.router_hash.clone()))
    {
        return Err(Error::InvalidProposalBinding);
    }
    let router_manager =
        env.invoke_contract::<Address>(&run.router, &Symbol::new(env, "manager"), ().into_val(env));
    if router_manager != binding.manager {
        return Err(Error::InvalidProposalBinding);
    }
    let generation = env.invoke_contract::<Option<u64>>(
        &binding.manager,
        &Symbol::new(env, "get_proposal_generation"),
        (run.candidate_hash.clone(),).into_val(env),
    );
    let proposal = env
        .invoke_contract::<Option<ManagerProposal>>(
            &binding.manager,
            &Symbol::new(env, "get_proposal"),
            (run.candidate_hash.clone(),).into_val(env),
        )
        .ok_or(Error::InvalidProposalBinding)?;
    let config = env.invoke_contract::<(BytesN<32>, u32)>(
        &binding.manager,
        &Symbol::new(env, "evidence_config"),
        ().into_val(env),
    );
    if generation != Some(binding.generation)
        || proposal.candidate != run.candidate_hash
        || proposal.policy != run.candidate
        || proposal.target != run.router
        || proposal.proposed_at != binding.proposed_at
        || proposal.suite != binding.suite
        || proposal.revision != binding.revision
        || config != (binding.suite.clone(), binding.revision)
        || run.started_at <= proposal.proposed_at
        || !proposal
            .cutoffs
            .iter()
            .any(|c| c.wallet == run.wallet && c.cutoff == run.cutoff)
        || binding.manager.executable() != Some(Executable::Wasm(binding.manager_hash.clone()))
    {
        return Err(Error::InvalidProposalBinding);
    }
    Ok(())
}

fn observe_indexed(
    env: Env,
    sandbox: Address,
    sandbox_hash: BytesN<32>,
    wallet: Address,
    wallet_hash: BytesN<32>,
    router: Address,
    router_hash: BytesN<32>,
    candidate: Address,
    candidate_hash: BytesN<32>,
    sequence: u64,
    indexed: IndexedPayment,
    expected_baseline: Option<(Address, BytesN<32>)>,
) -> Result<(bool, bool), Error> {
    let wallet_router = env.invoke_contract::<Address>(
        &wallet,
        &Symbol::new(&env, "get_rulebook"),
        ().into_val(&env),
    );
    if wallet_router != router {
        return Err(Error::RequestMismatch);
    }
    if router.executable() != Some(Executable::Wasm(router_hash.clone())) {
        return Err(Error::RouterHashMismatch);
    }
    let baseline =
        env.invoke_contract::<Address>(&router, &Symbol::new(&env, "policy"), ().into_val(&env));
    let baseline_hash = match baseline.executable() {
        Some(Executable::Wasm(hash)) => hash,
        _ => return Err(Error::InvalidBaseline),
    };
    if let Some((expected, expected_hash)) = expected_baseline {
        if baseline != expected || baseline_hash != expected_hash {
            return Err(Error::BaselineChanged);
        }
    }
    let (baseline_allow, candidate_allow) = PolicyObserver::isolated_compare(
        env.clone(),
        sandbox.clone(),
        sandbox_hash.clone(),
        router.clone(),
        router_hash.clone(),
        candidate.clone(),
        candidate_hash.clone(),
        wallet.clone(),
        indexed.request.recipient,
        indexed.request.amount,
    )?;
    let result = ShadowObserved {
        sequence,
        request_id: indexed.request_id,
        wallet,
        wallet_hash,
        router,
        router_hash,
        baseline,
        baseline_hash,
        candidate,
        candidate_hash,
        sandbox,
        sandbox_hash,
        ledger: env.ledger().sequence(),
        baseline_allow,
        candidate_allow,
    };
    result.publish(&env);
    Ok((baseline_allow, candidate_allow))
}

#[contractimpl]
impl PolicyObserver {
    // The suite hash is SHA-256 of the SDK XDR encoding of the ordered case vector.
    pub fn assert_suite(
        env: Env,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        candidate: Address,
        candidate_hash: BytesN<32>,
        suite: BytesN<32>,
        cases: Vec<AntibodyCase>,
    ) -> Result<(), Error> {
        if cases.is_empty() || cases.len() > 16 {
            return Err(Error::InvalidAntibodySuite);
        }
        let actual_hash: BytesN<32> = env.crypto().sha256(&cases.clone().to_xdr(&env)).into();
        if actual_hash != suite {
            return Err(Error::InvalidAntibodySuite);
        }
        for case in cases.iter() {
            Self::assert_candidate(
                env.clone(),
                sandbox.clone(),
                sandbox_hash.clone(),
                candidate.clone(),
                candidate_hash.clone(),
                case.bot,
                case.recipient,
                case.amount,
                case.expected,
            )?;
        }
        AntibodySuitePassed {
            suite,
            candidate,
            candidate_hash,
            cases: cases.len(),
        }
        .publish(&env);
        Ok(())
    }

    // Checks one supplied case, not the completeness of an antibody suite.
    pub fn assert_candidate(
        env: Env,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        candidate: Address,
        candidate_hash: BytesN<32>,
        bot: Address,
        recipient: Address,
        amount: i128,
        expected: bool,
    ) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if sandbox == env.current_contract_address()
            || sandbox.executable() != Some(Executable::Wasm(sandbox_hash.clone()))
        {
            return Err(Error::ShadowSandboxFailed);
        }
        if candidate.executable() != Some(Executable::Wasm(candidate_hash.clone())) {
            return Err(Error::CandidateHashMismatch);
        }
        let actual = isolated_decision(
            &env,
            &sandbox,
            candidate.clone(),
            candidate_hash.clone(),
            bot.clone(),
            recipient.clone(),
            amount,
        )?;
        if actual != expected {
            return Err(Error::AntibodyAssertionFailed);
        }
        AntibodyPassed {
            candidate,
            candidate_hash,
            sandbox,
            sandbox_hash,
            bot,
            recipient,
            amount,
            expected,
        }
        .publish(&env);
        Ok(())
    }

    // One immutable run per observer instance; process each index after the captured cutoff.
    pub fn begin_run(
        env: Env,
        controller: Address,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        wallet: Address,
        wallet_hash: BytesN<32>,
        router: Address,
        router_hash: BytesN<32>,
        candidate: Address,
        candidate_hash: BytesN<32>,
    ) -> Result<(), Error> {
        controller.require_auth();
        if env.storage().instance().has(&Key::Run) {
            return Err(Error::RunAlreadyStarted);
        }
        if sandbox == env.current_contract_address()
            || sandbox.executable() != Some(Executable::Wasm(sandbox_hash.clone()))
        {
            return Err(Error::ShadowSandboxFailed);
        }
        if wallet.executable() != Some(Executable::Wasm(wallet_hash.clone())) {
            return Err(Error::WalletHashMismatch);
        }
        if router.executable() != Some(Executable::Wasm(router_hash.clone())) {
            return Err(Error::RouterHashMismatch);
        }
        if candidate.executable() != Some(Executable::Wasm(candidate_hash.clone())) {
            return Err(Error::CandidateHashMismatch);
        }
        let wallet_router = env.invoke_contract::<Address>(
            &wallet,
            &Symbol::new(&env, "get_rulebook"),
            ().into_val(&env),
        );
        if wallet_router != router {
            return Err(Error::RequestMismatch);
        }
        let baseline = env.invoke_contract::<Address>(
            &router,
            &Symbol::new(&env, "policy"),
            ().into_val(&env),
        );
        let baseline_hash = match baseline.executable() {
            Some(Executable::Wasm(hash)) => hash,
            _ => return Err(Error::InvalidBaseline),
        };
        let cutoff = env.invoke_contract::<u64>(
            &wallet,
            &Symbol::new(&env, "retired_through"),
            ().into_val(&env),
        );
        let next_sequence = cutoff.checked_add(1).ok_or(Error::CounterOverflow)?;
        let run = CoverageRun {
            controller,
            sandbox,
            sandbox_hash,
            wallet,
            wallet_hash,
            router,
            router_hash,
            baseline,
            baseline_hash,
            candidate,
            candidate_hash,
            started_at: env.ledger().sequence(),
            cutoff,
            last_observed_at: 0,
            next_sequence,
            regressions: 0,
        };
        env.storage().instance().set(&Key::Run, &run);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    pub fn get_run(env: Env) -> Option<CoverageRun> {
        env.storage().instance().get(&Key::Run)
    }

    // Bind before the first record. The caller must pin the manager executable
    // independently; controller authorization alone does not establish trust.
    pub fn bind_proposal(
        env: Env,
        manager: Address,
        manager_hash: BytesN<32>,
        generation: u64,
    ) -> Result<(), Error> {
        let run = env
            .storage()
            .instance()
            .get::<Key, CoverageRun>(&Key::Run)
            .ok_or(Error::RunNotStarted)?;
        run.controller.require_auth();
        if env.storage().instance().has(&Key::Binding)
            || run.next_sequence != run.cutoff.checked_add(1).ok_or(Error::CounterOverflow)?
            || run.last_observed_at != 0
            || manager.executable() != Some(Executable::Wasm(manager_hash.clone()))
        {
            return Err(Error::InvalidProposalBinding);
        }
        let proposal = env
            .invoke_contract::<Option<ManagerProposal>>(
                &manager,
                &Symbol::new(&env, "get_proposal"),
                (run.candidate_hash.clone(),).into_val(&env),
            )
            .ok_or(Error::InvalidProposalBinding)?;
        let binding = ProposalBinding {
            manager,
            manager_hash,
            generation,
            suite: proposal.suite,
            revision: proposal.revision,
            proposed_at: proposal.proposed_at,
        };
        validate_binding(&env, &run, &binding)?;
        env.storage().instance().set(&Key::Binding, &binding);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    // A receipt covers only this indexed registration. It does not prove that
    // every attempted or unsubmitted payment was observed.
    pub fn get_receipt(env: Env, sequence: u64) -> Option<ObservationReceipt> {
        let run = env
            .storage()
            .instance()
            .get::<Key, CoverageRun>(&Key::Run)?;
        let binding = env
            .storage()
            .instance()
            .get::<Key, ProposalBinding>(&Key::Binding)?;
        if validate_binding(&env, &run, &binding).is_err()
            || run.wallet.executable() != Some(Executable::Wasm(run.wallet_hash.clone()))
            || run.router.executable() != Some(Executable::Wasm(run.router_hash.clone()))
            || run.candidate.executable() != Some(Executable::Wasm(run.candidate_hash.clone()))
            || run.sandbox.executable() != Some(Executable::Wasm(run.sandbox_hash.clone()))
        {
            return None;
        }
        let cutoff = env.invoke_contract::<u64>(
            &run.wallet,
            &Symbol::new(&env, "retired_through"),
            ().into_val(&env),
        );
        let router = env.invoke_contract::<Address>(
            &run.wallet,
            &Symbol::new(&env, "get_rulebook"),
            ().into_val(&env),
        );
        let baseline = env.invoke_contract::<Address>(
            &run.router,
            &Symbol::new(&env, "policy"),
            ().into_val(&env),
        );
        if cutoff != run.cutoff
            || router != run.router
            || baseline != run.baseline
            || baseline.executable() != Some(Executable::Wasm(run.baseline_hash.clone()))
            || sequence <= run.cutoff
            || sequence >= run.next_sequence
        {
            return None;
        }
        let receipt = env
            .storage()
            .persistent()
            .get::<Key, ObservationReceipt>(&Key::Receipt(sequence))?;
        if receipt.binding != binding
            || receipt.wallet != run.wallet
            || receipt.sequence != sequence
            || receipt.candidate != run.candidate
            || receipt.candidate_hash != run.candidate_hash
            || receipt.observed_at > env.ledger().sequence()
            || env.ledger().sequence() - receipt.observed_at > 360
            || Self::verify_request_at(
                env.clone(),
                run.wallet.clone(),
                run.wallet_hash.clone(),
                sequence,
            )
            .ok()
            .as_ref()
                != Some(&receipt.request)
            || validate_binding(&env, &run, &binding).is_err()
        {
            return None;
        }
        Some(receipt)
    }

    pub fn record_next(env: Env) -> Result<(bool, bool), Error> {
        let mut run = env
            .storage()
            .instance()
            .get::<Key, CoverageRun>(&Key::Run)
            .ok_or(Error::RunNotStarted)?;
        let binding = env
            .storage()
            .instance()
            .get::<Key, ProposalBinding>(&Key::Binding);
        if let Some(ref value) = binding {
            validate_binding(&env, &run, value)?;
        }
        if run.wallet.executable() != Some(Executable::Wasm(run.wallet_hash.clone())) {
            return Err(Error::WalletHashMismatch);
        }
        let cutoff = env.invoke_contract::<u64>(
            &run.wallet,
            &Symbol::new(&env, "retired_through"),
            ().into_val(&env),
        );
        if cutoff != run.cutoff {
            return Err(Error::RunCutoffChanged);
        }
        let indexed = Self::verify_request_at(
            env.clone(),
            run.wallet.clone(),
            run.wallet_hash.clone(),
            run.next_sequence,
        )?;
        if indexed.request.consumed {
            let cancelled = env.invoke_contract::<bool>(
                &run.wallet,
                &Symbol::new(&env, "is_cancelled"),
                (indexed.request_id.clone(),).into_val(&env),
            );
            if !cancelled {
                return Err(Error::RequestAlreadyConsumed);
            }
        }
        if env.ledger().sequence() - indexed.request.registered_at > 360 {
            return Err(Error::RequestObservationLate);
        }
        if run.router.executable() != Some(Executable::Wasm(run.router_hash.clone())) {
            return Err(Error::RouterHashMismatch);
        }
        let baseline = env.invoke_contract::<Address>(
            &run.router,
            &Symbol::new(&env, "policy"),
            ().into_val(&env),
        );
        if baseline != run.baseline
            || baseline.executable() != Some(Executable::Wasm(run.baseline_hash.clone()))
        {
            return Err(Error::BaselineChanged);
        }
        let decisions = observe_indexed(
            env.clone(),
            run.sandbox.clone(),
            run.sandbox_hash.clone(),
            run.wallet.clone(),
            run.wallet_hash.clone(),
            run.router.clone(),
            run.router_hash.clone(),
            run.candidate.clone(),
            run.candidate_hash.clone(),
            run.next_sequence,
            indexed.clone(),
            Some((run.baseline.clone(), run.baseline_hash.clone())),
        )?;
        // Do not advance a run if the wallet's indexed registration changed while
        // the observer was comparing policies. A pinned executable alone does
        // not make multiple calls into that executable an atomic read.
        let current = Self::verify_request_at(
            env.clone(),
            run.wallet.clone(),
            run.wallet_hash.clone(),
            run.next_sequence,
        )?;
        if current != indexed {
            return Err(Error::RequestMismatch);
        }
        let current_cutoff = env.invoke_contract::<u64>(
            &run.wallet,
            &Symbol::new(&env, "retired_through"),
            ().into_val(&env),
        );
        if current_cutoff != run.cutoff {
            return Err(Error::RunCutoffChanged);
        }
        // Calls into the wallet after comparison must not change the pinned router,
        // policy, or executables before this observation is committed.
        let current_router = env.invoke_contract::<Address>(
            &run.wallet,
            &Symbol::new(&env, "get_rulebook"),
            ().into_val(&env),
        );
        if current_router != run.router {
            return Err(Error::RequestMismatch);
        }
        if run.router.executable() != Some(Executable::Wasm(run.router_hash.clone())) {
            return Err(Error::RouterHashMismatch);
        }
        let current_baseline = env.invoke_contract::<Address>(
            &run.router,
            &Symbol::new(&env, "policy"),
            ().into_val(&env),
        );
        if current_baseline != run.baseline
            || current_baseline.executable() != Some(Executable::Wasm(run.baseline_hash.clone()))
        {
            return Err(Error::BaselineChanged);
        }
        if run.candidate.executable() != Some(Executable::Wasm(run.candidate_hash.clone())) {
            return Err(Error::CandidateHashMismatch);
        }
        if run.sandbox.executable() != Some(Executable::Wasm(run.sandbox_hash.clone())) {
            return Err(Error::ShadowSandboxFailed);
        }
        if let Some(value) = binding {
            validate_binding(&env, &run, &value)?;
            let receipt_key = Key::Receipt(run.next_sequence);
            let receipt = ObservationReceipt {
                binding: value,
                wallet: run.wallet.clone(),
                sequence: run.next_sequence,
                request: indexed,
                candidate: run.candidate.clone(),
                candidate_hash: run.candidate_hash.clone(),
                observed_at: env.ledger().sequence(),
                baseline_allow: decisions.0,
                candidate_allow: decisions.1,
            };
            env.storage().persistent().set(&receipt_key, &receipt);
            env.storage()
                .persistent()
                .extend_ttl(&receipt_key, 100_000, 100_000);
        }
        run.next_sequence = run
            .next_sequence
            .checked_add(1)
            .ok_or(Error::CounterOverflow)?;
        run.last_observed_at = env.ledger().sequence();
        if !decisions.0 && decisions.1 {
            run.regressions = run
                .regressions
                .checked_add(1)
                .ok_or(Error::CounterOverflow)?;
        }
        env.storage().instance().set(&Key::Run, &run);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(decisions)
    }

    pub fn observe_request_at(
        env: Env,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        wallet: Address,
        wallet_hash: BytesN<32>,
        router: Address,
        router_hash: BytesN<32>,
        candidate: Address,
        candidate_hash: BytesN<32>,
        sequence: u64,
    ) -> Result<(bool, bool), Error> {
        let indexed =
            Self::verify_request_at(env.clone(), wallet.clone(), wallet_hash.clone(), sequence)?;
        observe_indexed(
            env,
            sandbox,
            sandbox_hash,
            wallet,
            wallet_hash,
            router,
            router_hash,
            candidate,
            candidate_hash,
            sequence,
            indexed,
            None,
        )
    }

    // This frame must fail so the host rolls back all writes made by the policy.
    pub fn shadow_sandbox(
        env: Env,
        target: Address,
        target_hash: BytesN<32>,
        bot: Address,
        recipient: Address,
        amount: i128,
    ) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if target.executable() != Some(Executable::Wasm(target_hash)) {
            return Err(Error::ShadowSandboxFailed);
        }
        let args: Vec<Val> = (bot, recipient, amount).into_val(&env);
        let decision = match env.try_invoke_contract::<bool, Error>(
            &target,
            &Symbol::new(&env, "allows"),
            args,
        ) {
            Ok(Ok(value)) => value,
            _ => return Err(Error::ShadowCallFailed),
        };
        Err(if decision {
            Error::ShadowAllowAllow
        } else {
            Error::ShadowDenyDeny
        })
    }

    pub fn isolated_compare(
        env: Env,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        router: Address,
        router_hash: BytesN<32>,
        candidate: Address,
        candidate_hash: BytesN<32>,
        bot: Address,
        recipient: Address,
        amount: i128,
    ) -> Result<(bool, bool), Error> {
        let current = env.current_contract_address();
        if sandbox == current || sandbox.executable() != Some(Executable::Wasm(sandbox_hash)) {
            return Err(Error::ShadowSandboxFailed);
        }
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if router.executable() != Some(Executable::Wasm(router_hash.clone())) {
            return Err(Error::RouterHashMismatch);
        }
        if candidate.executable() != Some(Executable::Wasm(candidate_hash.clone())) {
            return Err(Error::CandidateHashMismatch);
        }
        let baseline = isolated_decision(
            &env,
            &sandbox,
            router,
            router_hash,
            bot.clone(),
            recipient.clone(),
            amount,
        )?;
        let proposed = isolated_decision(
            &env,
            &sandbox,
            candidate,
            candidate_hash,
            bot,
            recipient,
            amount,
        )?;
        Ok((baseline, proposed))
    }

    pub fn verify_request_at(
        env: Env,
        wallet: Address,
        wallet_hash: BytesN<32>,
        sequence: u64,
    ) -> Result<IndexedPayment, Error> {
        if wallet.executable() != Some(Executable::Wasm(wallet_hash.clone())) {
            return Err(Error::WalletHashMismatch);
        }
        let count = env.invoke_contract::<u64>(
            &wallet,
            &Symbol::new(&env, "request_count"),
            ().into_val(&env),
        );
        if sequence == 0 || sequence > count {
            return Err(Error::RequestNotFound);
        }
        let request_id = env
            .invoke_contract::<Option<BytesN<32>>>(
                &wallet,
                &Symbol::new(&env, "request_at"),
                (sequence,).into_val(&env),
            )
            .ok_or(Error::RequestNotFound)?;
        let request = env
            .invoke_contract::<Option<RegisteredPayment>>(
                &wallet,
                &Symbol::new(&env, "get_request"),
                (request_id.clone(),).into_val(&env),
            )
            .ok_or(Error::RequestNotFound)?;
        if wallet.executable() != Some(Executable::Wasm(wallet_hash)) {
            return Err(Error::WalletHashMismatch);
        }
        if request.registered_at >= env.ledger().sequence() {
            return Err(Error::RequestNotFinal);
        }
        Ok(IndexedPayment {
            request_id,
            request,
        })
    }

    // Verifies one previously committed registration, not feed completeness or a shadow run.
    pub fn verify_request(
        env: Env,
        wallet: Address,
        wallet_hash: BytesN<32>,
        request_id: BytesN<32>,
        recipient: Address,
        amount: i128,
    ) -> Result<RegisteredPayment, Error> {
        if amount <= 0 || request_id == BytesN::from_array(&env, &[0; 32]) {
            return Err(Error::InvalidAmount);
        }
        if wallet.executable() != Some(Executable::Wasm(wallet_hash.clone())) {
            return Err(Error::WalletHashMismatch);
        }
        let request = env
            .invoke_contract::<Option<RegisteredPayment>>(
                &wallet,
                &Symbol::new(&env, "get_request"),
                (request_id,).into_val(&env),
            )
            .ok_or(Error::RequestNotFound)?;
        if wallet.executable() != Some(Executable::Wasm(wallet_hash)) {
            return Err(Error::WalletHashMismatch);
        }
        if request.recipient != recipient || request.amount != amount {
            return Err(Error::RequestMismatch);
        }
        if request.registered_at >= env.ledger().sequence() {
            return Err(Error::RequestNotFinal);
        }
        Ok(request)
    }

    // Invoke only via simulation for advisory comparisons; never authorizes payment.
    pub fn compare(
        env: Env,
        router: Address,
        router_hash: BytesN<32>,
        candidate: Address,
        candidate_hash: BytesN<32>,
        bot: Address,
        recipient: Address,
        amount: i128,
    ) -> Result<Observation, Error> {
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }
        if router.executable() != Some(Executable::Wasm(router_hash.clone())) {
            return Err(Error::RouterHashMismatch);
        }
        let baseline = env.invoke_contract::<Address>(
            &router,
            &Symbol::new(&env, "policy"),
            ().into_val(&env),
        );
        let baseline_hash = match baseline.executable() {
            Some(Executable::Wasm(hash)) => hash,
            _ => return Err(Error::InvalidBaseline),
        };
        if router.executable() != Some(Executable::Wasm(router_hash)) {
            return Err(Error::RouterHashMismatch);
        }
        let args: Vec<Val> = (bot, recipient, amount).into_val(&env);
        let baseline_allow =
            env.invoke_contract::<bool>(&router, &Symbol::new(&env, "allows"), args.clone());
        if candidate.executable() != Some(Executable::Wasm(candidate_hash.clone())) {
            return Err(Error::CandidateHashMismatch);
        }
        let candidate_allow =
            env.invoke_contract::<bool>(&candidate, &Symbol::new(&env, "allows"), args);
        Ok(Observation {
            ledger: env.ledger().sequence(),
            router,
            baseline,
            baseline_hash,
            candidate,
            candidate_hash,
            baseline_allow,
            candidate_allow,
        })
    }
}
