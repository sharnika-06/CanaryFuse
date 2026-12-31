#![no_std]
// Soroban generates client methods from the existing multi-argument contract ABI.
#![allow(clippy::too_many_arguments)]

use soroban_sdk::xdr::ToXdr;
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, Address, BytesN, Env,
    Executable, IntoVal, Symbol, Vec,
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

// This records a policy-case check, not a complete antibody attestation or upgrade approval.
#[contractevent(topics = ["canary", "policycases"])]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PolicyCasesChecked {
    pub verifier: Address,
    pub target: Address,
    pub policy: Address,
    pub candidate: BytesN<32>,
    pub suite: BytesN<32>,
    pub revision: u32,
    pub proposed_at: u32,
    pub proposal_generation: u64,
    pub observer: Address,
    pub observer_hash: BytesN<32>,
    pub sandbox: Address,
    pub sandbox_hash: BytesN<32>,
    pub cases: u32,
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
    ProposalGeneration(BytesN<32>),
    Verifier,
    Suite,
    Revision,
    LastKnownGoodPolicy,
    RollbackAttestation,
    Wallets,
    TrustedObserverHashes,
    TrustedSandboxHash,
    CurrentPolicy,
}

const MIN_TIMELOCK: u32 = 360;
const MAX_WALLETS: u32 = 16;

#[contract]
pub struct UpgradeManagerContract;

// Both paths verify the router before switching and read back the new pointer.
// A contract error or trap rolls back the entire invocation, including router writes.
fn switch_policy(
    env: &Env,
    router: &Address,
    policy: &Address,
    hash: &BytesN<32>,
) -> Result<Address, Error> {
    let storage = env.storage().instance();
    let manager = env.current_contract_address();
    let old: Address = storage
        .get(&Key::CurrentPolicy)
        .ok_or(Error::ExecutionUnavailable)?;
    let old_hash: BytesN<32> = storage
        .get(&Key::CurrentWasmHash)
        .ok_or(Error::ExecutionUnavailable)?;
    if storage.get::<_, Address>(&Key::Target).as_ref() != Some(router)
        || env.invoke_contract::<Address>(router, &Symbol::new(env, "manager"), ().into_val(env))
            != manager
        || env.invoke_contract::<Address>(router, &Symbol::new(env, "policy"), ().into_val(env))
            != old
        || old == *policy
    {
        return Err(Error::TargetMismatch);
    }
    if old.executable() != Some(Executable::Wasm(old_hash))
        || policy.executable() != Some(Executable::Wasm(hash.clone()))
    {
        return Err(Error::PolicyHashMismatch);
    }
    // Invalidate other outstanding approvals tied to the previous baseline.
    let revision = storage
        .get::<_, u32>(&Key::Revision)
        .ok_or(Error::Unauthorized)?
        .checked_add(1)
        .ok_or(Error::InvalidEvidence)?;
    env.invoke_contract::<()>(
        router,
        &Symbol::new(env, "set_policy"),
        (policy.clone(), hash.clone()).into_val(env),
    );
    if env.invoke_contract::<Address>(router, &Symbol::new(env, "policy"), ().into_val(env))
        != *policy
    {
        return Err(Error::TargetMismatch);
    }
    storage.set(&Key::CurrentPolicy, policy);
    storage.set(&Key::CurrentWasmHash, hash);
    storage.set(&Key::Revision, &revision);
    storage.remove(&Key::RollbackAttestation);
    storage.extend_ttl(100_000, 100_000);
    Ok(old)
}

fn trusted_observer(env: &Env, hash: &BytesN<32>) -> bool {
    env.storage()
        .instance()
        .get::<Key, Vec<BytesN<32>>>(&Key::TrustedObserverHashes)
        .is_some_and(|hashes| hashes.iter().any(|trusted| trusted == *hash))
}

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
    if !trusted_observer(env, &observer_hash)
        || env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::TrustedSandboxHash)
            != Some(sandbox_hash.clone())
    {
        return Err(Error::InvalidCoverage);
    }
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

fn check_all_coverage_inner(
    env: &Env,
    verifier: &Address,
    candidate: BytesN<32>,
    evidence: Vec<WalletEvidence>,
) -> Result<u64, Error> {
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
            env,
            verifier,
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

#[contractimpl]
impl UpgradeManagerContract {
    // Changing trusted executables advances the suite revision, invalidating prior proposals.
    pub fn set_evidence_hashes(
        env: Env,
        observer_hashes: Vec<BytesN<32>>,
        sandbox_hash: BytesN<32>,
    ) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let zero = BytesN::from_array(&env, &[0; 32]);
        if observer_hashes.is_empty()
            || observer_hashes.len() > MAX_WALLETS
            || observer_hashes.iter().any(|hash| hash == zero)
            || sandbox_hash == zero
        {
            return Err(Error::InvalidEvidence);
        }
        let revision = env
            .storage()
            .instance()
            .get::<Key, u32>(&Key::Revision)
            .ok_or(Error::Unauthorized)?
            .checked_add(1)
            .ok_or(Error::InvalidEvidence)?;
        env.storage()
            .instance()
            .set(&Key::TrustedObserverHashes, &observer_hashes);
        env.storage()
            .instance()
            .set(&Key::TrustedSandboxHash, &sandbox_hash);
        env.storage().instance().set(&Key::Revision, &revision);
        env.storage().instance().extend_ttl(100_000, 100_000);
        Ok(())
    }
    // Point-in-time verifier check only: it creates no attestation and does not enable execution.
    // Observer and sandbox hashes must match the owner's trusted configuration.
    // Policy-only cases do not cover the full antibody suite or failed/unsubmitted requests.
    pub fn check_evidence_now(
        env: Env,
        candidate: BytesN<32>,
        evidence: Vec<WalletEvidence>,
        observer: Address,
        observer_hash: BytesN<32>,
        sandbox: Address,
        sandbox_hash: BytesN<32>,
        cases: Vec<AntibodyCase>,
    ) -> Result<u64, Error> {
        // Check coverage last so it reflects any effects of the observer's suite call.
        Self::check_antibodies(
            env.clone(),
            candidate.clone(),
            observer,
            observer_hash,
            sandbox,
            sandbox_hash,
            cases,
        )?;
        let verifier = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Verifier)
            .ok_or(Error::Unauthorized)?;
        check_all_coverage_inner(&env, &verifier, candidate, evidence)
    }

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
        if !trusted_observer(&env, &observer_hash)
            || env
                .storage()
                .instance()
                .get::<Key, BytesN<32>>(&Key::TrustedSandboxHash)
                != Some(sandbox_hash.clone())
            || sandbox.executable() != Some(Executable::Wasm(sandbox_hash.clone()))
        {
            return Err(Error::InvalidEvidence);
        }
        let proposal = env
            .storage()
            .instance()
            .get::<Key, Proposal>(&Key::Proposal(candidate.clone()))
            .ok_or(Error::UnknownProposal)?;
        let generation_key = Key::ProposalGeneration(candidate.clone());
        let proposal_generation = env
            .storage()
            .instance()
            .get::<Key, u64>(&generation_key)
            .ok_or(Error::InvalidEvidence)?;
        if observer.executable() != Some(Executable::Wasm(observer_hash.clone()))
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
        if cases.is_empty() || cases.len() > 16 {
            return Err(Error::InvalidEvidence);
        }
        let actual_suite: BytesN<32> = env.crypto().sha256(&cases.clone().to_xdr(&env)).into();
        if actual_suite != suite {
            return Err(Error::InvalidEvidence);
        }
        let case_count = cases.len();
        env.invoke_contract::<()>(
            &observer,
            &Symbol::new(&env, "assert_suite"),
            (
                sandbox.clone(),
                sandbox_hash.clone(),
                proposal.policy.clone(),
                candidate.clone(),
                suite.clone(),
                cases,
            )
                .into_val(&env),
        );
        // External observer code may re-enter; never publish evidence for a
        // proposal or verifier configuration that changed during the call.
        if env.storage().instance().get::<Key, u64>(&generation_key) != Some(proposal_generation)
            || env
                .storage()
                .instance()
                .get::<Key, Proposal>(&Key::Proposal(candidate.clone()))
                != Some(proposal.clone())
            || env.storage().instance().get::<Key, u32>(&Key::Revision) != Some(revision)
            || observer.executable() != Some(Executable::Wasm(observer_hash.clone()))
            || sandbox.executable() != Some(Executable::Wasm(sandbox_hash.clone()))
            || proposal.policy.executable() != Some(Executable::Wasm(candidate.clone()))
        {
            return Err(Error::InvalidEvidence);
        }
        PolicyCasesChecked {
            verifier,
            target: proposal.target,
            policy: proposal.policy,
            candidate,
            suite,
            revision,
            proposed_at: proposal.proposed_at,
            proposal_generation,
            observer,
            observer_hash,
            sandbox,
            sandbox_hash,
            cases: case_count,
        }
        .publish(&env);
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
        check_all_coverage_inner(&env, &verifier, candidate, evidence)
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
        let generation_key = Key::ProposalGeneration(candidate.clone());
        let generation = env
            .storage()
            .instance()
            .get::<Key, u64>(&generation_key)
            .unwrap_or(0)
            .checked_add(1)
            .ok_or(Error::InvalidEvidence)?;
        env.storage().instance().set(&generation_key, &generation);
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

    // Current values let evidence consumers reject proposals invalidated by configuration changes.
    pub fn evidence_config(env: Env) -> Result<(BytesN<32>, u32), Error> {
        let suite = env
            .storage()
            .instance()
            .get(&Key::Suite)
            .ok_or(Error::Unauthorized)?;
        let revision = env
            .storage()
            .instance()
            .get(&Key::Revision)
            .ok_or(Error::Unauthorized)?;
        Ok((suite, revision))
    }

    // Monotonically identifies successive proposals for the same candidate,
    // including proposals created in the same ledger.
    pub fn get_proposal_generation(env: Env, candidate: BytesN<32>) -> Option<u64> {
        if !env
            .storage()
            .instance()
            .has(&Key::Proposal(candidate.clone()))
        {
            return None;
        }
        env.storage()
            .instance()
            .get(&Key::ProposalGeneration(candidate))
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
            (
                manager.clone(),
                initial_policy.clone(),
                initial_hash.clone(),
            )
                .into_val(&env),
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
            .set(&Key::CurrentPolicy, &initial_policy);
        env.storage()
            .instance()
            .set(&Key::CurrentWasmHash, &initial_hash);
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
        let empty = BytesN::from_array(&env, &[0; 32]);
        if proposal.antibody_evidence == empty || proposal.shadow_evidence == empty {
            return Err(Error::InvalidEvidence);
        }
        if proposal.candidate != candidate {
            return Err(Error::PolicyHashMismatch);
        }
        let storage = env.storage().instance();
        let old_hash: BytesN<32> = storage
            .get(&Key::CurrentWasmHash)
            .ok_or(Error::ExecutionUnavailable)?;
        let old = switch_policy(&env, &proposal.target, &proposal.policy, &candidate)?;
        storage.set(&Key::LastKnownGood, &old_hash);
        storage.set(&Key::LastKnownGoodPolicy, &old);
        storage.remove(&Key::Proposal(candidate.clone()));
        Ok(candidate)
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
                != Some(attestation.target.clone())
            || env
                .storage()
                .instance()
                .get::<Key, Address>(&Key::LastKnownGoodPolicy)
                != Some(attestation.policy.clone())
        {
            return Err(Error::RollbackNotAttested);
        }
        if attestation.policy.executable() != Some(Executable::Wasm(last.clone())) {
            return Err(Error::PolicyHashMismatch);
        }
        if attestation.evidence == BytesN::from_array(&env, &[0; 32]) {
            return Err(Error::InvalidEvidence);
        }
        switch_policy(&env, &attestation.target, &attestation.policy, &last)?;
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
    use soroban_sdk::events::Event as _;
    use soroban_sdk::testutils::{Address as _, Events as _, Ledger as _};

    #[contract]
    struct InitialPolicy;
    #[contractimpl]
    impl InitialPolicy {
        pub fn allows(_env: Env) -> bool {
            true
        }
    }
    #[contract]
    struct CandidatePolicy;
    #[contractimpl]
    impl CandidatePolicy {
        pub fn allows(_env: Env) -> bool {
            false
        }
    }
    #[contracttype]
    #[derive(Clone)]
    enum RouterKey {
        Manager,
        Policy,
        Hash,
        FailSwitch,
    }
    #[contract]
    struct Router;
    #[contractimpl]
    impl Router {
        pub fn initialize(env: Env, manager: Address, policy: Address, hash: BytesN<32>) {
            env.storage().instance().set(&RouterKey::Manager, &manager);
            env.storage().instance().set(&RouterKey::Policy, &policy);
            env.storage().instance().set(&RouterKey::Hash, &hash);
        }
        pub fn manager(env: Env) -> Address {
            env.storage().instance().get(&RouterKey::Manager).unwrap()
        }
        pub fn policy(env: Env) -> Address {
            env.storage().instance().get(&RouterKey::Policy).unwrap()
        }
        pub fn hash(env: Env) -> BytesN<32> {
            env.storage().instance().get(&RouterKey::Hash).unwrap()
        }
        pub fn set_policy(env: Env, policy: Address, hash: BytesN<32>) {
            Self::manager(env.clone()).require_auth();
            assert_eq!(policy.executable(), Some(Executable::Wasm(hash.clone())));
            env.storage().instance().set(&RouterKey::Hash, &hash);
            if !env.storage().instance().has(&RouterKey::FailSwitch) {
                env.storage().instance().set(&RouterKey::Policy, &policy);
            }
        }
    }
    fn hash(address: &Address) -> BytesN<32> {
        match address.executable().unwrap() {
            Executable::Wasm(hash) => hash,
            _ => panic!("expected wasm"),
        }
    }
    struct Setup {
        manager: Address,
        verifier: Address,
        router: Address,
        initial: Address,
        initial_hash: BytesN<32>,
        policy: Address,
        candidate: BytesN<32>,
        suite: BytesN<32>,
    }
    fn setup(env: &Env) -> Setup {
        env.mock_all_auths();
        let owner = Address::generate(env);
        let rollback = Address::generate(env);
        let verifier = Address::generate(env);
        let initial = env.register(InitialPolicy, ());
        let initial_hash = hash(&initial);
        let policy = env.register(CandidatePolicy, ());
        let candidate = hash(&policy);
        let suite = BytesN::from_array(env, &[7; 32]);
        let manager = env.register(UpgradeManagerContract, ());
        let router = env.register(Router, ());
        let client = UpgradeManagerContractClient::new(env, &manager);
        client.initialize(&owner, &rollback, &verifier, &suite, &initial_hash);
        client.bind_target(&router, &initial);
        Setup {
            manager,
            verifier,
            router,
            initial,
            initial_hash,
            policy,
            candidate,
            suite,
        }
    }
    fn propose(env: &Env, s: &Setup) {
        UpgradeManagerContractClient::new(env, &s.manager).propose(&s.candidate, &s.policy, &360);
    }
    fn attest(env: &Env, s: &Setup) {
        let evidence = BytesN::from_array(env, &[8; 32]);
        UpgradeManagerContractClient::new(env, &s.manager).attest(
            &s.candidate,
            &s.router,
            &s.policy,
            &s.suite,
            &evidence,
            &evidence,
        );
    }

    #[contract]
    struct TestWallet;
    #[contractimpl]
    impl TestWallet {
        pub fn get_rulebook(env: Env) -> Address {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "router"))
                .unwrap()
        }
        pub fn retired_through(_env: Env) -> u64 {
            0
        }
        pub fn request_count(env: Env) -> u64 {
            env.storage()
                .instance()
                .get(&Symbol::new(&env, "count"))
                .unwrap_or(0)
        }
    }

    #[contract]
    struct TestSandbox;
    #[contractimpl]
    impl TestSandbox {
        pub fn ping(_env: Env) {}
    }

    #[contract]
    struct TestObserver;
    #[contractimpl]
    impl TestObserver {
        pub fn get_run(env: Env) -> Option<CoverageRun> {
            env.storage().instance().get(&Symbol::new(&env, "run"))
        }
        pub fn assert_suite(
            env: Env,
            sandbox: Address,
            sandbox_hash: BytesN<32>,
            candidate: Address,
            candidate_hash: BytesN<32>,
            suite: BytesN<32>,
            cases: Vec<AntibodyCase>,
        ) {
            assert_eq!(sandbox.executable(), Some(Executable::Wasm(sandbox_hash)));
            assert_eq!(
                candidate.executable(),
                Some(Executable::Wasm(candidate_hash))
            );
            let actual: BytesN<32> = env.crypto().sha256(&cases.clone().to_xdr(&env)).into();
            assert_eq!(suite, actual);
            assert_eq!(cases.len(), 1);
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "called"), &true);
        }
    }

    #[test]
    fn same_ledger_reproposal_has_distinct_policy_check_evidence() {
        let env = Env::default();
        let s = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &s.manager);
        let observer = env.register(TestObserver, ());
        let sandbox = env.register(TestSandbox, ());
        let cases = soroban_sdk::vec![
            &env,
            AntibodyCase {
                bot: Address::generate(&env),
                recipient: Address::generate(&env),
                amount: 1,
                expected: true,
            }
        ];
        let suite: BytesN<32> = env.crypto().sha256(&cases.clone().to_xdr(&env)).into();
        manager.set_suite(&suite);
        let (configured_suite, revision_before_hashes) = manager.evidence_config();
        assert_eq!(configured_suite, suite);
        manager.set_evidence_hashes(&soroban_sdk::vec![&env, hash(&observer)], &hash(&sandbox));
        assert_eq!(
            manager.evidence_config(),
            (suite.clone(), revision_before_hashes + 1)
        );
        assert_eq!(manager.get_proposal_generation(&s.candidate), None);

        for generation in 1..=2u64 {
            propose(&env, &s);
            assert_eq!(
                manager.get_proposal_generation(&s.candidate),
                Some(generation)
            );
            let proposal = manager.get_proposal(&s.candidate).unwrap();
            manager.check_antibodies(
                &s.candidate,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &cases,
            );
            let event = PolicyCasesChecked {
                verifier: s.verifier.clone(),
                target: s.router.clone(),
                policy: s.policy.clone(),
                candidate: s.candidate.clone(),
                suite: suite.clone(),
                revision: proposal.revision,
                proposed_at: proposal.proposed_at,
                proposal_generation: generation,
                observer: observer.clone(),
                observer_hash: hash(&observer),
                sandbox: sandbox.clone(),
                sandbox_hash: hash(&sandbox),
                cases: 1,
            };
            assert!(env
                .events()
                .all()
                .filter_by_contract(&s.manager)
                .events()
                .contains(&event.to_xdr(&env, &s.manager)));
        }
        assert_eq!(
            manager.try_propose(&s.candidate, &s.policy, &0),
            Err(Ok(Error::InvalidTimelock))
        );
        assert_eq!(manager.get_proposal_generation(&s.candidate), Some(2));
    }

    #[test]
    fn combined_check_requires_both_policy_and_current_roster_coverage() {
        let env = Env::default();
        let s = setup(&env);
        let manager = UpgradeManagerContractClient::new(&env, &s.manager);
        let wallet = env.register(TestWallet, ());
        let cases = soroban_sdk::vec![
            &env,
            AntibodyCase {
                bot: wallet.clone(),
                recipient: Address::generate(&env),
                amount: 1,
                expected: true
            }
        ];
        let suite: BytesN<32> = env.crypto().sha256(&cases.clone().to_xdr(&env)).into();
        manager.set_suite(&suite);
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "router"), &s.router);
        });
        let sandbox = env.register(TestSandbox, ());
        let observer = env.register(TestObserver, ());
        assert!(manager
            .mock_auths(&[])
            .try_set_evidence_hashes(&soroban_sdk::vec![&env, hash(&observer)], &hash(&sandbox))
            .is_err());
        assert_eq!(
            manager.try_set_evidence_hashes(&soroban_sdk::vec![&env], &hash(&sandbox)),
            Err(Ok(Error::InvalidEvidence))
        );
        let mut too_many = soroban_sdk::Vec::new(&env);
        for _ in 0..=MAX_WALLETS {
            too_many.push_back(hash(&observer));
        }
        assert_eq!(
            manager.try_set_evidence_hashes(&too_many, &hash(&sandbox)),
            Err(Ok(Error::InvalidEvidence))
        );
        assert_eq!(
            manager.try_set_evidence_hashes(
                &soroban_sdk::vec![&env, BytesN::from_array(&env, &[0; 32])],
                &hash(&sandbox)
            ),
            Err(Ok(Error::InvalidEvidence))
        );
        manager.set_evidence_hashes(&soroban_sdk::vec![&env, hash(&observer)], &hash(&sandbox));
        manager.register_wallet(&wallet, &hash(&wallet));
        propose(&env, &s);
        let proposed_at = env.ledger().sequence();
        env.ledger().set_sequence_number(proposed_at + 2);
        env.as_contract(&wallet, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "count"), &1u64);
        });
        let run = CoverageRun {
            controller: s.verifier.clone(),
            sandbox: sandbox.clone(),
            sandbox_hash: hash(&sandbox),
            wallet: wallet.clone(),
            wallet_hash: hash(&wallet),
            router: s.router.clone(),
            router_hash: hash(&s.router),
            baseline: s.initial.clone(),
            baseline_hash: s.initial_hash.clone(),
            candidate: s.policy.clone(),
            candidate_hash: s.candidate.clone(),
            started_at: proposed_at + 1,
            cutoff: 0,
            last_observed_at: proposed_at + 2,
            next_sequence: 2,
            regressions: 0,
        };
        env.as_contract(&observer, || {
            env.storage()
                .instance()
                .set(&Symbol::new(&env, "run"), &run);
        });
        let evidence = soroban_sdk::vec![
            &env,
            WalletEvidence {
                wallet: wallet.clone(),
                observer: observer.clone(),
                observer_hash: hash(&observer),
                sandbox_hash: hash(&sandbox)
            }
        ];
        let mut changed_cases = cases.clone();
        let mut changed_case = changed_cases.get(0).unwrap();
        changed_case.expected = false;
        changed_cases.set(0, changed_case);
        assert_eq!(
            manager.try_check_antibodies(
                &s.candidate,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &changed_cases
            ),
            Err(Ok(Error::InvalidEvidence))
        );
        assert_eq!(
            manager.try_check_antibodies(
                &s.candidate,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &soroban_sdk::vec![&env]
            ),
            Err(Ok(Error::InvalidEvidence))
        );
        let mut too_many_cases = cases.clone();
        for _ in 1..17 {
            too_many_cases.push_back(cases.get(0).unwrap());
        }
        assert_eq!(
            manager.try_check_antibodies(
                &s.candidate,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &too_many_cases
            ),
            Err(Ok(Error::InvalidEvidence))
        );
        assert!(!env.as_contract(&observer, || env
            .storage()
            .instance()
            .get::<_, bool>(&Symbol::new(&env, "called"))
            .unwrap_or(false)));
        assert!(env
            .events()
            .all()
            .filter_by_contract(&s.manager)
            .events()
            .is_empty());
        let proposal_revision = manager.get_proposal(&s.candidate).unwrap().revision;
        assert_eq!(
            manager.check_evidence_now(
                &s.candidate,
                &evidence,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &cases
            ),
            1
        );
        let checked = PolicyCasesChecked {
            verifier: s.verifier.clone(),
            target: s.router.clone(),
            policy: s.policy.clone(),
            candidate: s.candidate.clone(),
            suite: suite.clone(),
            revision: proposal_revision,
            proposed_at,
            proposal_generation: 1,
            observer: observer.clone(),
            observer_hash: hash(&observer),
            sandbox: sandbox.clone(),
            sandbox_hash: hash(&sandbox),
            cases: 1,
        };
        assert!(env
            .events()
            .all()
            .filter_by_contract(&s.manager)
            .events()
            .contains(&checked.to_xdr(&env, &s.manager)));
        assert!(env.as_contract(&observer, || env
            .storage()
            .instance()
            .get::<_, bool>(&Symbol::new(&env, "called"))
            .unwrap_or(false)));
        assert!(
            !manager
                .get_proposal(&s.candidate)
                .unwrap()
                .antibodies_passed
        );
        assert_eq!(
            manager.try_check_evidence_now(
                &s.candidate,
                &soroban_sdk::vec![&env],
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &cases
            ),
            Err(Ok(Error::InvalidCoverage))
        );
        // A later coverage failure rolls back the policy-check event with the invocation.
        assert!(env
            .events()
            .all()
            .filter_by_contract(&s.manager)
            .events()
            .is_empty());
        let wrong_hash = BytesN::from_array(&env, &[99; 32]);
        assert_eq!(
            manager.try_check_evidence_now(
                &s.candidate,
                &evidence,
                &observer,
                &wrong_hash,
                &sandbox,
                &hash(&sandbox),
                &cases
            ),
            Err(Ok(Error::InvalidEvidence))
        );
        assert_eq!(
            manager.try_check_evidence_now(
                &s.candidate,
                &evidence,
                &observer,
                &hash(&observer),
                &sandbox,
                &wrong_hash,
                &cases
            ),
            Err(Ok(Error::InvalidEvidence))
        );
        let mut wrong_evidence = evidence.clone();
        let mut first = wrong_evidence.get(0).unwrap();
        first.sandbox_hash = wrong_hash;
        wrong_evidence.set(0, first);
        assert_eq!(
            manager.try_check_all_coverage(&s.candidate, &wrong_evidence),
            Err(Ok(Error::InvalidCoverage))
        );
        assert!(manager
            .mock_auths(&[])
            .try_check_evidence_now(
                &s.candidate,
                &evidence,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &cases
            )
            .is_err());
        manager.set_evidence_hashes(&soroban_sdk::vec![&env, hash(&observer)], &hash(&sandbox));
        assert_eq!(
            manager.try_check_evidence_now(
                &s.candidate,
                &evidence,
                &observer,
                &hash(&observer),
                &sandbox,
                &hash(&sandbox),
                &cases
            ),
            Err(Ok(Error::AntibodiesFailed))
        );
    }
    #[test]
    fn proposal_rejects_wrong_hash_and_insufficient_timelock() {
        let env = Env::default();
        let s = setup(&env);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        assert_eq!(
            m.try_propose(&s.initial_hash, &s.policy, &360),
            Err(Ok(Error::PolicyHashMismatch))
        );
        assert_eq!(
            m.try_propose(&s.candidate, &s.policy, &0),
            Err(Ok(Error::InvalidTimelock))
        );
        assert!(m.get_proposal(&s.candidate).is_none());
    }
    #[test]
    fn execution_before_timelock_is_rejected() {
        let env = Env::default();
        let s = setup(&env);
        propose(&env, &s);
        attest(&env, &s);
        assert_eq!(
            UpgradeManagerContractClient::new(&env, &s.manager).try_execute(&s.candidate),
            Err(Ok(Error::TimelockNotElapsed))
        );
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.initial);
    }
    #[test]
    fn unattested_proposal_cannot_execute() {
        let env = Env::default();
        let s = setup(&env);
        propose(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        assert_eq!(
            UpgradeManagerContractClient::new(&env, &s.manager).try_execute(&s.candidate),
            Err(Ok(Error::AntibodiesFailed))
        );
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.initial);
    }
    #[test]
    fn unauthorized_execute_and_rollback_are_rejected() {
        let env = Env::default();
        let s = setup(&env);
        propose(&env, &s);
        attest(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        let evidence = BytesN::from_array(&env, &[9; 32]);
        m.attest_rollback(&s.router, &s.initial, &s.initial_hash, &s.suite, &evidence);
        let execution = m.mock_auths(&[]).try_execute(&s.candidate);
        let rollback = m.mock_auths(&[]).try_rollback();
        assert!(execution.is_err());
        assert_ne!(execution, Err(Ok(Error::ExecutionUnavailable)));
        assert!(rollback.is_err());
        assert_ne!(rollback, Err(Ok(Error::ExecutionUnavailable)));
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.initial);
        m.execute(&s.candidate);
        m.attest_rollback(&s.router, &s.initial, &s.initial_hash, &s.suite, &evidence);
        assert!(matches!(m.mock_auths(&[]).try_rollback(), Err(Err(_))));
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.policy);
        assert!(m.get_rollback_attestation().is_some());
    }
    #[test]
    fn promotion_switches_once_and_saves_previous_policy() {
        let env = Env::default();
        let s = setup(&env);
        propose(&env, &s);
        attest(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        let evidence = BytesN::from_array(&env, &[9; 32]);
        m.attest_rollback(&s.router, &s.initial, &s.initial_hash, &s.suite, &evidence);
        assert_eq!(m.get_current_wasm_hash(), s.initial_hash);
        assert_eq!(m.execute(&s.candidate), s.candidate);
        let router = RouterClient::new(&env, &s.router);
        assert_eq!(router.policy(), s.policy);
        assert_eq!(router.hash(), s.candidate);
        assert_eq!(m.get_current_wasm_hash(), s.candidate);
        assert_eq!(m.get_last_known_good(), s.initial_hash);
        assert!(m.get_rollback_attestation().is_none());
        assert!(m.get_proposal(&s.candidate).is_none());
        assert_eq!(m.try_execute(&s.candidate), Err(Ok(Error::UnknownProposal)));
        assert_eq!(router.policy(), s.policy);
    }
    #[test]
    fn rollback_requires_fresh_approval_and_restores_once() {
        let env = Env::default();
        let s = setup(&env);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        propose(&env, &s);
        attest(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        m.execute(&s.candidate);
        assert_eq!(m.try_rollback(), Err(Ok(Error::RollbackNotAttested)));
        let evidence = BytesN::from_array(&env, &[9; 32]);
        m.attest_rollback(&s.router, &s.initial, &s.initial_hash, &s.suite, &evidence);
        let suite = BytesN::from_array(&env, &[10; 32]);
        m.set_suite(&suite);
        assert_eq!(m.try_rollback(), Err(Ok(Error::RollbackNotAttested)));
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.policy);
        m.attest_rollback(&s.router, &s.initial, &s.initial_hash, &suite, &evidence);
        assert_eq!(m.rollback(), s.initial_hash);
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.initial);
        assert_eq!(RouterClient::new(&env, &s.router).hash(), s.initial_hash);
        assert_eq!(m.get_current_wasm_hash(), s.initial_hash);
        assert!(m.get_rollback_attestation().is_none());
        assert_eq!(m.try_rollback(), Err(Ok(Error::RollbackNotAttested)));
    }

    #[test]
    fn failed_switch_reverts_partial_router_write_and_preserves_proposal() {
        let env = Env::default();
        let s = setup(&env);
        propose(&env, &s);
        attest(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        let proposal = m.get_proposal(&s.candidate);
        let config = m.evidence_config();
        env.as_contract(&s.router, || {
            env.storage().instance().set(&RouterKey::FailSwitch, &true)
        });
        assert_eq!(m.try_execute(&s.candidate), Err(Ok(Error::TargetMismatch)));
        let router = RouterClient::new(&env, &s.router);
        assert_eq!(router.policy(), s.initial);
        assert_eq!(router.hash(), s.initial_hash);
        assert_eq!(m.get_current_wasm_hash(), s.initial_hash);
        assert_eq!(m.get_proposal(&s.candidate), proposal);
        assert_eq!(m.evidence_config(), config);
        env.as_contract(&s.router, || {
            env.storage().instance().remove(&RouterKey::FailSwitch)
        });
        m.execute(&s.candidate);
        let evidence = BytesN::from_array(&env, &[9; 32]);
        m.attest_rollback(&s.router, &s.initial, &s.initial_hash, &s.suite, &evidence);
        let approval = m.get_rollback_attestation();
        env.as_contract(&s.router, || {
            env.storage().instance().set(&RouterKey::FailSwitch, &true)
        });
        assert_eq!(m.try_rollback(), Err(Ok(Error::TargetMismatch)));
        assert_eq!(router.policy(), s.policy);
        assert_eq!(router.hash(), s.candidate);
        assert_eq!(m.get_current_wasm_hash(), s.candidate);
        assert_eq!(m.get_rollback_attestation(), approval);
    }

    #[test]
    fn second_promotion_saves_the_immediately_previous_policy() {
        let env = Env::default();
        let s = setup(&env);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        propose(&env, &s);
        attest(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        m.execute(&s.candidate);
        let next = env.register(CandidatePolicy, ());
        let next_hash = hash(&next);
        let evidence = BytesN::from_array(&env, &[9; 32]);
        m.propose(&next_hash, &next, &360);
        m.attest(&next_hash, &s.router, &next, &s.suite, &evidence, &evidence);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        m.execute(&next_hash);
        assert_eq!(m.get_last_known_good(), s.candidate);
        assert_eq!(
            m.try_attest_rollback(&s.router, &s.initial, &s.initial_hash, &s.suite, &evidence),
            Err(Ok(Error::TargetMismatch))
        );
        m.attest_rollback(&s.router, &s.policy, &s.candidate, &s.suite, &evidence);
        assert_eq!(m.rollback(), s.candidate);
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.policy);
    }

    #[test]
    fn reproposal_invalidates_prior_approval_and_execution_rechecks_hash() {
        let env = Env::default();
        let s = setup(&env);
        let m = UpgradeManagerContractClient::new(&env, &s.manager);
        propose(&env, &s);
        attest(&env, &s);
        propose(&env, &s);
        env.ledger()
            .set_sequence_number(env.ledger().sequence() + 360);
        assert_eq!(
            m.try_execute(&s.candidate),
            Err(Ok(Error::AntibodiesFailed))
        );
        attest(&env, &s);
        env.as_contract(&s.manager, || {
            let key = Key::Proposal(s.candidate.clone());
            let mut proposal: Proposal = env.storage().instance().get(&key).unwrap();
            proposal.policy = s.initial.clone();
            env.storage().instance().set(&key, &proposal);
        });
        assert_eq!(
            m.try_execute(&s.candidate),
            Err(Ok(Error::PolicyHashMismatch))
        );
        assert_eq!(RouterClient::new(&env, &s.router).policy(), s.initial);
    }
}
