#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, Executable, IntoVal,
    Symbol, Vec,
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
    ExecutionUnavailable = 6,
    InvalidTimelock = 7,
    InvalidEvidence = 8,
    TargetAlreadyBound = 9,
    TargetMismatch = 10,
    TargetNotBound = 11,
    PolicyHashMismatch = 12,
    RollbackNotAttested = 13,
    InvalidCoverage = 14,
    WalletAlreadyRegistered = 15,
    WalletLimitReached = 16,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct ManagedWallet {
    pub wallet: Address,
    pub hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletCutoff {
    pub wallet: Address,
    pub cutoff: u64,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct WalletEvidence {
    pub wallet: Address,
    pub observer: Address,
    pub observer_hash: BytesN<32>,
    pub sandbox_hash: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct AntibodyCase {
    pub bot: Address,
    pub recipient: Address,
    pub amount: i128,
    pub expected: bool,
}

// Contract value returned by the pinned policy observer.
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
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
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
pub struct RollbackAttestation {
    pub target: Address,
    pub policy: Address,
    pub hash: BytesN<32>,
    pub suite: BytesN<32>,
    pub revision: u32,
    pub evidence: BytesN<32>,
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
    Verifier,
    Suite,
    Revision,
    Target,
    LastKnownGoodPolicy,
    RollbackAttestation,
    Wallets,
}

const MIN_TIMELOCK: u32 = 360;
const MAX_WALLETS: u32 = 16;

#[contract]
pub struct UpgradeManagerContract;

fn check_coverage_inner(
    env: &Env,
    verifier: &Address,
    candidate: BytesN<32>,
    observer: Address,
    observer_hash: BytesN<32>,
    wallet: Address,
    wallet_hash: BytesN<32>,
    sandbox_hash: BytesN<32>,
) -> Result<u64, Error> {
    let proposal = env
        .storage()
        .instance()
        .get::<Key, Proposal>(&Key::Proposal(candidate.clone()))
        .ok_or(Error::UnknownProposal)?;
    if observer.executable() != Some(Executable::Wasm(observer_hash)) {
        return Err(Error::InvalidCoverage);
    }
    let run = env
        .invoke_contract::<Option<CoverageRun>>(
            &observer,
            &Symbol::new(env, "get_run"),
            ().into_val(env),
        )
        .ok_or(Error::InvalidCoverage)?;
    let bound = proposal
        .cutoffs
        .iter()
        .find(|item| item.wallet == wallet)
        .ok_or(Error::InvalidCoverage)?;
    let current_cutoff = env.invoke_contract::<u64>(
        &wallet,
        &Symbol::new(env, "retired_through"),
        ().into_val(env),
    );
    if run.controller != *verifier
        || run.wallet != wallet
        || run.wallet_hash != wallet_hash
        || wallet.executable() != Some(Executable::Wasm(wallet_hash))
        || run.sandbox_hash != sandbox_hash
        || run.sandbox.executable() != Some(Executable::Wasm(sandbox_hash))
        || run.router != proposal.target
        || run.router.executable() != Some(Executable::Wasm(run.router_hash.clone()))
        || run.candidate != proposal.policy
        || run.candidate_hash != candidate
        || run.candidate.executable() != Some(Executable::Wasm(candidate))
        || run.started_at <= proposal.proposed_at
        || run.cutoff != bound.cutoff
        || current_cutoff != bound.cutoff
        || run.next_sequence <= run.cutoff.saturating_add(1)
        || run.regressions != 0
        || run.last_observed_at == 0
        || run.last_observed_at > env.ledger().sequence()
        || env.ledger().sequence() - run.last_observed_at > 360
    {
        return Err(Error::InvalidCoverage);
    }
    let baseline =
        env.invoke_contract::<Address>(&run.router, &Symbol::new(env, "policy"), ().into_val(env));
    if baseline != run.baseline
        || baseline.executable() != Some(Executable::Wasm(run.baseline_hash))
    {
        return Err(Error::InvalidCoverage);
    }
    let count = env.invoke_contract::<u64>(
        &wallet,
        &Symbol::new(env, "request_count"),
        ().into_val(env),
    );
    if count.checked_add(1) != Some(run.next_sequence) {
        return Err(Error::InvalidCoverage);
    }
    let suite = env
        .storage()
        .instance()
        .get::<Key, BytesN<32>>(&Key::Suite)
        .ok_or(Error::Unauthorized)?;
    let revision = env
        .storage()
        .instance()
        .get::<Key, u32>(&Key::Revision)
        .ok_or(Error::Unauthorized)?;
    if proposal.suite != suite || proposal.revision != revision {
        return Err(Error::InvalidCoverage);
    }
    count
        .checked_sub(bound.cutoff)
        .ok_or(Error::InvalidCoverage)
}

#[contractimpl]
impl UpgradeManagerContract {
    // Runs the proposal's hashed policy-case vector; does not attest the complete antibody system.
    pub fn check_antibodies(
        env: Env,
        candidate: BytesN<32>,
        observer: Address,
        observer_hash: BytesN<32>,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        cases: Vec<AntibodyCase>,
    ) -> Result<(), Error> {
        let verifier = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Verifier)
            .ok_or(Error::Unauthorized)?;
        verifier.require_auth();
        let proposal = env
            .storage()
            .instance()
            .get::<Key, Proposal>(&Key::Proposal(candidate.clone()))
            .ok_or(Error::UnknownProposal)?;
        if observer.executable() != Some(Executable::Wasm(observer_hash))
            || proposal.policy.executable() != Some(Executable::Wasm(candidate.clone()))
        {
            return Err(Error::InvalidEvidence);
        }
        let suite = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::Suite)
            .ok_or(Error::Unauthorized)?;
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        if proposal.suite != suite || proposal.revision != revision {
            return Err(Error::AntibodiesFailed);
        }
        env.invoke_contract::<()>(
            &observer,
            &Symbol::new(&env, "assert_suite"),
            (
                sandbox,
                sandbox_hash,
                proposal.policy,
                candidate,
                suite,
                cases,
            )
                .into_val(&env),
        );
        Ok(())
    }

    pub fn register_wallet(env: Env, wallet: Address, hash: BytesN<32>) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let target = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Target)
            .ok_or(Error::TargetNotBound)?;
        let mut wallets = env
            .storage()
            .instance()
            .get::<Key, Vec<ManagedWallet>>(&Key::Wallets)
            .ok_or(Error::Unauthorized)?;
        if wallets.iter().any(|item| item.wallet == wallet) {
            return Err(Error::WalletAlreadyRegistered);
        }
        if wallets.len() >= MAX_WALLETS {
            return Err(Error::WalletLimitReached);
        }
        if wallet.executable() != Some(Executable::Wasm(hash.clone())) {
            return Err(Error::InvalidCoverage);
        }
        let rulebook = env.invoke_contract::<Address>(
            &wallet,
            &Symbol::new(&env, "get_rulebook"),
            ().into_val(&env),
        );
        if rulebook != target {
            return Err(Error::TargetMismatch);
        }
        wallets.push_back(ManagedWallet { wallet, hash });
        env.storage().instance().set(&Key::Wallets, &wallets);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    pub fn get_wallets(env: Env) -> Vec<ManagedWallet> {
        env.storage()
            .instance()
            .get(&Key::Wallets)
            .expect("not initialized")
    }

    pub fn is_managed_wallet(env: Env, wallet: Address) -> bool {
        let wallets = match env
            .storage()
            .instance()
            .get::<Key, Vec<ManagedWallet>>(&Key::Wallets)
        {
            Some(value) => value,
            None => return false,
        };
        wallets.iter().any(|item| {
            item.wallet == wallet && wallet.executable() == Some(Executable::Wasm(item.hash))
        })
    }

    // Checks the entire registered roster in canonical order at this transaction's ledger.
    pub fn check_all_coverage(
        env: Env,
        candidate: BytesN<32>,
        evidence: Vec<WalletEvidence>,
    ) -> Result<u64, Error> {
        let verifier = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Verifier)
            .ok_or(Error::Unauthorized)?;
        verifier.require_auth();
        let wallets = env
            .storage()
            .instance()
            .get::<Key, Vec<ManagedWallet>>(&Key::Wallets)
            .ok_or(Error::Unauthorized)?;
        if wallets.is_empty() || wallets.len() != evidence.len() {
            return Err(Error::InvalidCoverage);
        }
        let proposal = env
            .storage()
            .instance()
            .get::<Key, Proposal>(&Key::Proposal(candidate.clone()))
            .ok_or(Error::UnknownProposal)?;
        if proposal.cutoffs.len() != wallets.len() {
            return Err(Error::InvalidCoverage);
        }
        let mut total = 0u64;
        for index in 0..wallets.len() {
            let registered = wallets.get(index).ok_or(Error::InvalidCoverage)?;
            let item = evidence.get(index).ok_or(Error::InvalidCoverage)?;
            if registered.wallet != item.wallet {
                return Err(Error::InvalidCoverage);
            }
            let count = check_coverage_inner(
                &env,
                &verifier,
                candidate.clone(),
                item.observer,
                item.observer_hash,
                registered.wallet,
                registered.hash,
                item.sandbox_hash,
            )?;
            total = total.checked_add(count).ok_or(Error::InvalidCoverage)?;
        }
        Ok(total)
    }

    // Verifies a single wallet at the current ledger; this does not attest or enable execution.
    pub fn check_coverage(
        env: Env,
        candidate: BytesN<32>,
        observer: Address,
        observer_hash: BytesN<32>,
        wallet: Address,
        wallet_hash: BytesN<32>,
        sandbox_hash: BytesN<32>,
    ) -> Result<u64, Error> {
        let verifier = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Verifier)
            .ok_or(Error::Unauthorized)?;
        verifier.require_auth();
        check_coverage_inner(
            &env,
            &verifier,
            candidate,
            observer,
            observer_hash,
            wallet,
            wallet_hash,
            sandbox_hash,
        )
    }

    pub fn initialize(
        env: Env,
        owner: Address,
        rollback: Address,
        verifier: Address,
        suite: BytesN<32>,
        last_known_good: BytesN<32>,
    ) {
        if env.storage().instance().has(&Key::Owner) {
            panic!("already initialized");
        }
        owner.require_auth();
        if verifier == owner {
            panic!("verifier must differ from owner");
        }
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Rollback, &rollback);
        env.storage().instance().set(&Key::Verifier, &verifier);
        env.storage().instance().set(&Key::Suite, &suite);
        env.storage().instance().set(&Key::Revision, &0u32);
        env.storage()
            .instance()
            .set(&Key::LastKnownGood, &last_known_good);
        env.storage()
            .instance()
            .set(&Key::Wallets, &Vec::<ManagedWallet>::new(&env));
        env.storage().instance().extend_ttl(100_000, 100_000);
    }

    pub fn propose(
        env: Env,
        candidate: BytesN<32>,
        policy: Address,
        timelock_ledgers: u32,
    ) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let target = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Target)
            .ok_or(Error::TargetNotBound)?;
        if policy.executable() != Some(Executable::Wasm(candidate.clone())) {
            return Err(Error::PolicyHashMismatch);
        }
        if timelock_ledgers < MIN_TIMELOCK {
            return Err(Error::InvalidTimelock);
        }
        let now = env.ledger().sequence();
        let execute_after = now
            .checked_add(timelock_ledgers)
            .ok_or(Error::InvalidTimelock)?;
        let suite = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::Suite)
            .ok_or(Error::Unauthorized)?;
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        let wallets = env
            .storage()
            .instance()
            .get::<Key, Vec<ManagedWallet>>(&Key::Wallets)
            .ok_or(Error::Unauthorized)?;
        let mut cutoffs = Vec::<WalletCutoff>::new(&env);
        for registered in wallets.iter() {
            if registered.wallet.executable() != Some(Executable::Wasm(registered.hash)) {
                return Err(Error::InvalidCoverage);
            }
            let cutoff = env.invoke_contract::<u64>(
                &registered.wallet,
                &Symbol::new(&env, "retired_through"),
                ().into_val(&env),
            );
            let count = env.invoke_contract::<u64>(
                &registered.wallet,
                &Symbol::new(&env, "request_count"),
                ().into_val(&env),
            );
            if cutoff != count {
                return Err(Error::InvalidCoverage);
            }
            cutoffs.push_back(WalletCutoff {
                wallet: registered.wallet,
                cutoff,
            });
        }
        env.storage().instance().set(
            &Key::Proposal(candidate.clone()),
            &Proposal {
                candidate,
                target,
                policy,
                proposed_at: now,
                execute_after,
                antibodies_passed: false,
                shadow_passed: false,
                suite,
                revision,
                antibody_evidence: BytesN::from_array(&env, &[0; 32]),
                shadow_evidence: BytesN::from_array(&env, &[0; 32]),
                cutoffs,
            },
        );
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    pub fn attest(
        env: Env,
        candidate: BytesN<32>,
        target: Address,
        policy: Address,
        suite: BytesN<32>,
        antibody_evidence: BytesN<32>,
        shadow_evidence: BytesN<32>,
    ) -> Result<(), Error> {
        let verifier = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Verifier)
            .ok_or(Error::Unauthorized)?;
        verifier.require_auth();
        let key = Key::Proposal(candidate);
        let mut proposal = env
            .storage()
            .instance()
            .get::<Key, Proposal>(&key)
            .ok_or(Error::UnknownProposal)?;
        if proposal.target != target
            || proposal.policy != policy
            || env.storage().instance().get::<Key, Address>(&Key::Target) != Some(target)
        {
            return Err(Error::TargetMismatch);
        }
        if policy.executable() != Some(Executable::Wasm(proposal.candidate.clone())) {
            return Err(Error::PolicyHashMismatch);
        }
        let current = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::Suite)
            .ok_or(Error::Unauthorized)?;
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        if suite != current || proposal.suite != suite || proposal.revision != revision {
            return Err(Error::AntibodiesFailed);
        }
        let empty = BytesN::from_array(&env, &[0; 32]);
        if antibody_evidence == empty || shadow_evidence == empty {
            return Err(Error::InvalidEvidence);
        }
        proposal.antibodies_passed = true;
        proposal.shadow_passed = true;
        proposal.antibody_evidence = antibody_evidence;
        proposal.shadow_evidence = shadow_evidence;
        env.storage().instance().set(&key, &proposal);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    pub fn get_proposal(env: Env, candidate: BytesN<32>) -> Option<Proposal> {
        env.storage().instance().get(&Key::Proposal(candidate))
    }

    pub fn bind_target(env: Env, target: Address, initial_policy: Address) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        if env.storage().instance().has(&Key::Target) {
            return Err(Error::TargetAlreadyBound);
        }
        let manager = env.current_contract_address();
        let initial_hash = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::LastKnownGood)
            .ok_or(Error::Unauthorized)?;
        if initial_policy.executable() != Some(Executable::Wasm(initial_hash.clone())) {
            return Err(Error::PolicyHashMismatch);
        }
        env.invoke_contract::<()>(
            &target,
            &Symbol::new(&env, "initialize"),
            (manager.clone(), initial_policy.clone(), initial_hash).into_val(&env),
        );
        let target_manager = env.invoke_contract::<Address>(
            &target,
            &Symbol::new(&env, "manager"),
            ().into_val(&env),
        );
        if target_manager != manager {
            return Err(Error::TargetMismatch);
        }
        env.storage().instance().set(&Key::Target, &target);
        env.storage()
            .instance()
            .set(&Key::LastKnownGoodPolicy, &initial_policy);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    pub fn get_target(env: Env) -> Option<Address> {
        env.storage().instance().get(&Key::Target)
    }

    pub fn attest_rollback(
        env: Env,
        target: Address,
        policy: Address,
        hash: BytesN<32>,
        suite: BytesN<32>,
        evidence: BytesN<32>,
    ) -> Result<(), Error> {
        let verifier = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Verifier)
            .ok_or(Error::Unauthorized)?;
        verifier.require_auth();
        if env.storage().instance().get::<Key, Address>(&Key::Target) != Some(target.clone())
            || env
                .storage()
                .instance()
                .get::<Key, Address>(&Key::LastKnownGoodPolicy)
                != Some(policy.clone())
            || env
                .storage()
                .instance()
                .get::<Key, BytesN<32>>(&Key::LastKnownGood)
                != Some(hash.clone())
        {
            return Err(Error::TargetMismatch);
        }
        if policy.executable() != Some(Executable::Wasm(hash.clone())) {
            return Err(Error::PolicyHashMismatch);
        }
        if env.storage().instance().get::<Key, BytesN<32>>(&Key::Suite) != Some(suite.clone()) {
            return Err(Error::AntibodiesFailed);
        }
        if evidence == BytesN::from_array(&env, &[0; 32]) {
            return Err(Error::InvalidEvidence);
        }
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        env.storage().instance().set(
            &Key::RollbackAttestation,
            &RollbackAttestation {
                target,
                policy,
                hash,
                suite,
                revision,
                evidence,
            },
        );
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }

    pub fn get_rollback_attestation(env: Env) -> Option<RollbackAttestation> {
        env.storage().instance().get(&Key::RollbackAttestation)
    }

    pub fn set_suite(env: Env, suite: BytesN<32>) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?
            .checked_add(1)
            .ok_or(Error::InvalidTimelock)?;
        env.storage().instance().set(&Key::Suite, &suite);
        env.storage().instance().set(&Key::Revision, &revision);
        env.storage().instance().extend_ttl(100_000, 100_000);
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
        let suite = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::Suite)
            .ok_or(Error::Unauthorized)?;
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        if proposal.suite != suite || proposal.revision != revision {
            return Err(Error::AntibodiesFailed);
        }
        if proposal.policy.executable() != Some(Executable::Wasm(proposal.candidate.clone())) {
            return Err(Error::PolicyHashMismatch);
        }
        // Live evidence and atomic promotion are not yet enforced; fail closed.
        Err(Error::ExecutionUnavailable)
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
        let attestation = env
            .storage()
            .instance()
            .get::<Key, RollbackAttestation>(&Key::RollbackAttestation)
            .ok_or(Error::RollbackNotAttested)?;
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        let suite = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::Suite)
            .ok_or(Error::Unauthorized)?;
        if attestation.revision != revision
            || attestation.suite != suite
            || attestation.hash != last
            || env.storage().instance().get::<Key, Address>(&Key::Target)
                != Some(attestation.target)
            || env
                .storage()
                .instance()
                .get::<Key, Address>(&Key::LastKnownGoodPolicy)
                != Some(attestation.policy.clone())
        {
            return Err(Error::RollbackNotAttested);
        }
        if attestation.policy.executable() != Some(Executable::Wasm(last)) {
            return Err(Error::PolicyHashMismatch);
        }
        Err(Error::ExecutionUnavailable)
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
