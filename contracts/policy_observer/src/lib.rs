#![no_std]

use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    Executable, IntoVal, Symbol, Val, Vec,
};

#[cfg(test)]
mod tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;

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

#[contracttype]
enum Key {
    Run,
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

    pub fn record_next(env: Env) -> Result<(bool, bool), Error> {
        let mut run = env
            .storage()
            .instance()
            .get::<Key, CoverageRun>(&Key::Run)
            .ok_or(Error::RunNotStarted)?;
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
        let decisions = Self::observe_request_at(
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
        )?;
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
        let baseline = env.invoke_contract::<Address>(
            &router,
            &Symbol::new(&env, "policy"),
            ().into_val(&env),
        );
        let baseline_hash = match baseline.executable() {
            Some(Executable::Wasm(hash)) => hash,
            _ => return Err(Error::InvalidBaseline),
        };
        let (baseline_allow, candidate_allow) = Self::isolated_compare(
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
