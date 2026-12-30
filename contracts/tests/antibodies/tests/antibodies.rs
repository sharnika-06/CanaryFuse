use canary_guard::{EpochState, Error as GuardError, GuardContract, GuardContractClient, Limits};
use canary_upgrade_manager::{UpgradeManagerContract, UpgradeManagerContractClient};
use serde::Deserialize;
use soroban_sdk::{
    contract, contractimpl, contracttype,
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal,
};
use std::{
    collections::{BTreeSet, HashMap},
    fs,
    path::{Path, PathBuf},
};

#[derive(Deserialize)]
struct Manifest {
    vectors: Vec<String>,
}

#[derive(Deserialize)]
struct Vector {
    id: String,
    name: String,
    #[serde(default)]
    expected: String,
    expected_accepted: Option<usize>,
    expected_total: Option<i128>,
    #[serde(default)]
    payments: Vec<Payment>,
    #[serde(default)]
    expected_results: Vec<String>,
    expected_state: Option<ExpectedState>,
    follow_up: Option<FollowUp>,
    upgrade_attempt: Option<UpgradeAttempt>,
}

#[derive(Deserialize)]
struct Payment {
    bot: String,
    recipient: String,
    amount: i128,
}

#[derive(Deserialize)]
struct ExpectedState {
    epoch_used: i128,
    new_recipient_used: i128,
}

#[derive(Deserialize)]
struct FollowUp {
    bot: String,
    recipient: String,
    amount: i128,
    expected_result: String,
}

#[derive(Deserialize)]
struct UpgradeAttempt {
    key: String,
    action: String,
    method: String,
    timelock_ledgers: u32,
    expected_result: String,
}

#[derive(Debug)]
struct ReplayOutcome {
    payment_results: Vec<String>,
    epoch_used: i128,
    new_recipient_used: i128,
    follow_up_result: Option<String>,
}

fn repo_root() -> PathBuf {
    Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../..")
        .canonicalize()
        .expect("resolve repository root")
}

fn load_vectors() -> Vec<Vector> {
    let directory = repo_root().join("antibodies");
    let manifest: Manifest = serde_json::from_slice(
        &fs::read(directory.join("manifest.json")).expect("read antibody manifest"),
    )
    .expect("parse antibody manifest");

    let listed: BTreeSet<_> = manifest.vectors.iter().cloned().collect();
    let present: BTreeSet<_> = fs::read_dir(&directory)
        .expect("list antibody vectors")
        .map(|entry| entry.expect("read antibody directory entry").path())
        .filter(|path| path.extension().and_then(|ext| ext.to_str()) == Some("json"))
        .filter(|path| path.file_name().and_then(|name| name.to_str()) != Some("manifest.json"))
        .map(|path| {
            path.file_name()
                .expect("vector filename")
                .to_str()
                .expect("UTF-8 vector filename")
                .to_owned()
        })
        .collect();
    assert_eq!(
        listed, present,
        "manifest must list every JSON vector in antibodies/"
    );

    manifest
        .vectors
        .into_iter()
        .map(|filename| {
            serde_json::from_slice(
                &fs::read(directory.join(filename)).expect("read antibody vector"),
            )
            .expect("parse antibody vector")
        })
        .collect()
}

fn limits() -> Limits {
    Limits {
        fleet_budget: 500,
        bot_cap: 100,
        recipient_cap: 20,
        recipient_fleet_budget: 100,
        epoch_ledgers: 100,
        warmup_ledgers: 5,
    }
}

fn resolve_address(env: &Env, addresses: &mut HashMap<String, Address>, name: &str) -> Address {
    if let Some(address) = addresses.get(name) {
        return address.clone();
    }
    let address = Address::generate(env);
    addresses.insert(name.to_owned(), address.clone());
    address
}

trait GuardOutcome {
    fn label(self) -> &'static str;
}

impl GuardOutcome for () {
    fn label(self) -> &'static str {
        "allowed"
    }
}

impl GuardOutcome for bool {
    fn label(self) -> &'static str {
        if self {
            "allowed"
        } else {
            "bot_cap_denied"
        }
    }
}

fn guard_result_label<T: GuardOutcome>(
    result: Result<
        Result<T, soroban_sdk::ConversionError>,
        Result<GuardError, soroban_sdk::InvokeError>,
    >,
) -> String {
    match result {
        Ok(Ok(value)) => value.label().to_owned(),
        Err(Ok(GuardError::BotLimitExceeded)) => "bot_cap_denied".to_owned(),
        Err(Ok(GuardError::RecipientLimitExceeded)) => "recipient_limit_exceeded".to_owned(),
        Err(Ok(GuardError::RecipientFleetLimitExceeded)) => {
            "recipient_fleet_limit_exceeded".to_owned()
        }
        Err(Ok(GuardError::FleetBudgetExceeded)) => "fleet_budget_exceeded".to_owned(),
        Err(Ok(GuardError::BotPaused)) => "bot_paused".to_owned(),
        Err(Ok(error)) => panic!("unexpected Guard error: {error:?}"),
        Ok(Err(_)) => panic!("Guard returned an undecodable result"),
        Err(Err(_)) => panic!("Guard invocation failed outside its contract error"),
    }
}

fn run_guard_vector(vector: &Vector) -> ReplayOutcome {
    let env = Env::default();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let alarm = Address::generate(&env);
    let guard_id = env.register(GuardContract, ());
    let guard = GuardContractClient::new(&env, &guard_id);
    guard.initialize(&owner, &alarm, &limits());

    let mut bots = HashMap::new();
    let mut recipients = HashMap::new();
    let payment_results = vector
        .payments
        .iter()
        .map(|payment| {
            let bot = resolve_address(&env, &mut bots, &payment.bot);
            let recipient = resolve_address(&env, &mut recipients, &payment.recipient);
            guard_result_label(guard.try_check_and_record(&bot, &recipient, &payment.amount))
        })
        .collect();

    let follow_up_result = vector.follow_up.as_ref().map(|follow_up| {
        let bot = resolve_address(&env, &mut bots, &follow_up.bot);
        let recipient = resolve_address(&env, &mut recipients, &follow_up.recipient);
        guard_result_label(guard.try_check_and_record(&bot, &recipient, &follow_up.amount))
    });

    let state = guard.get_epoch_state();
    ReplayOutcome {
        payment_results,
        epoch_used: state.used,
        new_recipient_used: state.recipient_used,
        follow_up_result,
    }
}

fn compare_to_expected(vector: &Vector, actual: &ReplayOutcome) -> Result<(), String> {
    if !vector.expected_results.is_empty() && actual.payment_results != vector.expected_results {
        return Err(format!(
            "payment outcomes: actual {:?}, expected {:?}",
            actual.payment_results, vector.expected_results
        ));
    }
    let accepted = actual
        .payment_results
        .iter()
        .filter(|outcome| outcome.as_str() == "allowed")
        .count();
    if let Some(expected) = vector.expected_accepted {
        if accepted != expected {
            return Err(format!(
                "accepted payments: actual {accepted}, expected {expected}"
            ));
        }
    } else if vector.expected_results.is_empty() {
        return Err("missing expected payment outcomes".to_owned());
    }
    let (expected_used, expected_recipient_used) = if let Some(state) = &vector.expected_state {
        (state.epoch_used, state.new_recipient_used)
    } else if let Some(total) = vector.expected_total {
        (total, total)
    } else {
        return Err("missing expected accounting".to_owned());
    };
    if actual.epoch_used != expected_used || actual.new_recipient_used != expected_recipient_used {
        return Err(format!(
            "Guard accounting: actual ({}, {}), expected ({}, {})",
            actual.epoch_used, actual.new_recipient_used, expected_used, expected_recipient_used
        ));
    }
    let expected_follow_up = vector
        .follow_up
        .as_ref()
        .map(|follow_up| follow_up.expected_result.as_str());
    if actual.follow_up_result.as_deref() != expected_follow_up {
        return Err(format!(
            "follow-up result: actual {:?}, expected {:?}",
            actual.follow_up_result, expected_follow_up
        ));
    }
    Ok(())
}

#[test]
fn replays_every_payment_vector_against_the_real_guard() {
    let vectors = load_vectors();
    let mut replayed = 0;
    for vector in vectors
        .iter()
        .filter(|vector| vector.upgrade_attempt.is_none())
    {
        let actual = run_guard_vector(vector);
        if let Err(mismatch) = compare_to_expected(vector, &actual) {
            panic!(
                "antibody {} ({}) failed: {}; prose expectation: {}",
                vector.id, vector.name, mismatch, vector.expected
            );
        }
        println!(
            "[{}] PASS {}: {:?}; Guard usage {}/{}",
            vector.id,
            vector.name,
            actual.payment_results,
            actual.epoch_used,
            actual.new_recipient_used
        );
        replayed += 1;
    }
    assert_eq!(replayed, 4, "expected four payment vectors");
}

#[contract]
struct TestPolicy;
#[contractimpl]
impl TestPolicy {
    pub fn allows(_env: Env, _bot: Address, _recipient: Address, _amount: i128) -> bool {
        true
    }
}

#[contract]
struct TestRouter;
#[contractimpl]
impl TestRouter {
    pub fn initialize(env: Env, manager: Address, policy: Address, _hash: BytesN<32>) {
        env.storage().instance().set(&0u32, &manager);
        env.storage().instance().set(&1u32, &policy);
    }
    pub fn policy(env: Env) -> Address {
        env.storage().instance().get(&1u32).unwrap()
    }
    pub fn set_policy(env: Env, policy: Address, hash: BytesN<32>) {
        Self::manager(env.clone()).require_auth();
        assert_eq!(
            policy.executable(),
            Some(soroban_sdk::Executable::Wasm(hash))
        );
        env.storage().instance().set(&1u32, &policy);
    }
    pub fn manager(env: Env) -> Address {
        env.storage().instance().get(&0u32).unwrap()
    }
}

#[test]
fn alarm_key_cannot_execute_an_existing_ready_upgrade_proposal() {
    let upgrades: Vec<_> = load_vectors()
        .into_iter()
        .filter(|vector| vector.upgrade_attempt.is_some())
        .collect();
    assert_eq!(upgrades.len(), 1, "expected one upgrade-attack vector");
    let vector = upgrades.into_iter().next().expect("checked above");
    let attempt = vector
        .upgrade_attempt
        .expect("upgrade vector has an attempt");
    assert_eq!(attempt.key, "alarm");
    assert_eq!(attempt.action, "execute_upgrade");
    assert_eq!(attempt.method, "execute");

    let env = Env::default();
    let owner = Address::generate(&env);
    let alarm = Address::generate(&env);
    let rollback = Address::generate(&env);
    let verifier = Address::generate(&env);
    let suite = BytesN::from_array(&env, &[3; 32]);
    let policy = env.register(TestPolicy, ());
    let candidate = match policy.executable().expect("policy executable") {
        soroban_sdk::Executable::Wasm(hash) => hash,
        _ => panic!("expected WASM policy"),
    };
    let initial = env.register(TestPolicy, ());
    let current_hash = match initial.executable().unwrap() {
        soroban_sdk::Executable::Wasm(hash) => hash,
        _ => panic!("expected WASM policy"),
    };
    let contract_id = env.register(UpgradeManagerContract, ());
    let manager = UpgradeManagerContractClient::new(&env, &contract_id);
    let target = env.register(TestRouter, ());
    manager
        .mock_all_auths()
        .initialize(&owner, &rollback, &verifier, &suite, &current_hash);
    manager.mock_all_auths().bind_target(&target, &initial);
    // The old vector predates the enforced minimum delay; exercise the real minimum.
    let delay = attempt.timelock_ledgers.max(360);
    manager
        .mock_all_auths()
        .propose(&candidate, &policy, &delay);
    let evidence = BytesN::from_array(&env, &[4; 32]);
    manager
        .mock_all_auths()
        .attest(&candidate, &target, &policy, &suite, &evidence, &evidence);
    env.ledger()
        .set_sequence_number(env.ledger().sequence() + delay);

    let execute_invocation = MockAuthInvoke {
        contract: &contract_id,
        fn_name: "execute",
        args: (candidate.clone(),).into_val(&env),
        sub_invokes: &[],
    };
    let execute_auth = [MockAuth {
        address: &alarm,
        invoke: &execute_invocation,
    }];
    let result = manager.mock_auths(&execute_auth).try_execute(&candidate);
    let actual = if matches!(result, Ok(Ok(_))) {
        "executed"
    } else {
        "rejected"
    };
    assert_eq!(actual, attempt.expected_result);
    assert!(matches!(result, Err(Err(_))));
    let router = TestRouterClient::new(&env, &target);
    assert_eq!(router.policy(), initial);
    assert_eq!(manager.get_last_known_good(), current_hash);
    assert!(manager.get_proposal(&candidate).is_some());
    let owner_auth = [MockAuth {
        address: &owner,
        invoke: &execute_invocation,
    }];
    assert_eq!(
        manager.mock_auths(&owner_auth).try_execute(&candidate),
        Ok(Ok(candidate.clone()))
    );
    assert_eq!(router.policy(), policy);
    assert!(manager.get_proposal(&candidate).is_none());

    println!(
        "[{}] PASS {}: alarm execute was rejected",
        vector.id, vector.name
    );
}

#[derive(Clone)]
#[contracttype]
enum VulnerableKey {
    Limits,
    Epoch,
}

#[contract]
struct PerPaymentVulnerableGuard;

#[contractimpl]
impl PerPaymentVulnerableGuard {
    pub fn initialize(env: Env, owner: Address, _alarm: Address, limits: Limits) {
        owner.require_auth();
        env.storage()
            .instance()
            .set(&VulnerableKey::Limits, &limits);
        env.storage().instance().set(
            &VulnerableKey::Epoch,
            &EpochState {
                epoch: 0,
                used: 0,
                recipient_used: 0,
            },
        );
    }

    pub fn check_and_record(
        env: Env,
        bot: Address,
        _recipient: Address,
        amount: i128,
    ) -> Result<bool, GuardError> {
        bot.require_auth();
        if amount <= 0 {
            return Err(GuardError::InvalidAmount);
        }
        let limits = env
            .storage()
            .instance()
            .get::<VulnerableKey, Limits>(&VulnerableKey::Limits)
            .ok_or(GuardError::InvalidLimit)?;
        if amount > limits.bot_cap {
            return Ok(false);
        }
        if amount > limits.recipient_cap {
            return Err(GuardError::RecipientLimitExceeded);
        }
        let mut state = env
            .storage()
            .instance()
            .get::<VulnerableKey, EpochState>(&VulnerableKey::Epoch)
            .ok_or(GuardError::InvalidLimit)?;
        if state.used.saturating_add(amount) > limits.fleet_budget {
            return Err(GuardError::FleetBudgetExceeded);
        }
        if state.recipient_used.saturating_add(amount) > limits.recipient_fleet_budget {
            return Err(GuardError::RecipientFleetLimitExceeded);
        }

        // Deliberately vulnerable: this checks one payment, not the recipient's cumulative total.
        state.used = state.used.saturating_add(amount);
        state.recipient_used = state.recipient_used.saturating_add(amount);
        env.storage().instance().set(&VulnerableKey::Epoch, &state);
        Ok(true)
    }

    pub fn get_epoch_state(env: Env) -> EpochState {
        env.storage().instance().get(&VulnerableKey::Epoch).unwrap()
    }
}

#[test]
fn the_split_payment_vector_detects_a_per_payment_only_guard() {
    let vector = load_vectors()
        .into_iter()
        .find(|vector| vector.id == "002")
        .expect("manifest contains the split-payment vector");
    let env = Env::default();
    env.mock_all_auths();
    let owner = Address::generate(&env);
    let alarm = Address::generate(&env);
    let contract_id = env.register(PerPaymentVulnerableGuard, ());
    let guard = PerPaymentVulnerableGuardClient::new(&env, &contract_id);
    guard.initialize(&owner, &alarm, &limits());

    let mut bots = HashMap::new();
    let mut recipients = HashMap::new();
    let actual_results: Vec<_> = vector
        .payments
        .iter()
        .map(|payment| {
            let bot = resolve_address(&env, &mut bots, &payment.bot);
            let recipient = resolve_address(&env, &mut recipients, &payment.recipient);
            guard_result_label(guard.try_check_and_record(&bot, &recipient, &payment.amount))
        })
        .collect();
    let state = guard.get_epoch_state();
    let actual = ReplayOutcome {
        payment_results: actual_results,
        epoch_used: state.used,
        new_recipient_used: state.recipient_used,
        follow_up_result: None,
    };
    let mismatch = compare_to_expected(&vector, &actual)
        .expect_err("the same antibody comparator must reject the vulnerable Guard");

    assert_eq!(actual.payment_results, vec!["allowed"; 5]);
    assert_eq!(actual.epoch_used, 25);
    assert_eq!(actual.new_recipient_used, 25);
    println!(
        "Regression proof: antibody {} rejects the deliberately vulnerable Guard: {mismatch}",
        vector.id
    );
}
