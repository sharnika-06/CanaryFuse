use canary_guard::{GuardContractClient, Limits, PaymentSnapshot};
use soroban_sdk::{
    testutils::{Address as _, Ledger as _},
    Address, Env,
};
use std::{collections::BTreeMap, fs};

struct Replay {
    env: Env,
    guard: Address,
    addresses: BTreeMap<String, Address>,
}

impl Replay {
    fn new(path: &str) -> Self {
        let wasm = fs::read(path).expect("cannot read guard WASM");
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        #[allow(deprecated)]
        let guard = env.register_contract_wasm(None, wasm.as_slice());
        GuardContractClient::new(&env, &guard).initialize(
            &owner,
            &owner,
            &Limits {
                fleet_budget: 500,
                bot_cap: 50,
                recipient_cap: 20,
                recipient_fleet_budget: 100,
                epoch_ledgers: 1000,
                warmup_ledgers: 10,
            },
        );
        Self {
            env,
            guard,
            addresses: BTreeMap::new(),
        }
    }

    fn apply(&mut self, payment: &serde_json::Value) -> (bool, PaymentSnapshot, i128) {
        let bot_name = payment["bot"].as_str().expect("missing bot");
        let recipient_name = payment["recipient"].as_str().expect("missing recipient");
        let amount = payment["amount"].as_i64().expect("invalid amount") as i128;
        assert!(amount > 0, "invalid payment amount");
        let bot = self
            .addresses
            .entry(bot_name.to_owned())
            .or_insert_with(|| Address::generate(&self.env))
            .clone();
        let recipient = self
            .addresses
            .entry(recipient_name.to_owned())
            .or_insert_with(|| Address::generate(&self.env))
            .clone();
        let client = GuardContractClient::new(&self.env, &self.guard);
        let snapshot = client.get_snapshot(&bot, &recipient);
        let allowed = match client.try_check_and_record(&bot, &recipient, &amount) {
            Ok(Ok(())) => true,
            Err(Ok(_)) => false,
            other => panic!("guard invocation failed unexpectedly: {other:?}"),
        };
        (allowed, snapshot, amount)
    }

    fn preview_snapshot(&self, snapshot: &PaymentSnapshot, amount: i128) -> bool {
        match GuardContractClient::new(&self.env, &self.guard)
            .try_preview_snapshot(snapshot, &amount)
        {
            Ok(Ok(())) => true,
            Err(Ok(_)) => false,
            other => panic!("candidate snapshot invocation failed unexpectedly: {other:?}"),
        }
    }
}

#[test]
#[ignore]
fn compare_guard_wasm_on_recorded_requests() {
    let baseline = std::env::var("CANARY_BASELINE_WASM").expect("baseline WASM required");
    let candidate = std::env::var("CANARY_CANDIDATE_WASM").expect("candidate WASM required");
    let requests_path = std::env::var("CANARY_REQUESTS").expect("requests file required");
    let requests: serde_json::Value =
        serde_json::from_slice(&fs::read(requests_path).expect("cannot read requests"))
            .expect("invalid JSON");
    let requests = requests.as_array().expect("requests must be a JSON array");
    assert!(!requests.is_empty(), "empty shadow input");
    let mut live = Replay::new(&baseline);
    let shadow = Replay::new(&candidate);
    let mut regressions = 0;
    for (index, request) in requests.iter().enumerate() {
        let (old, snapshot, amount) = live.apply(request);
        let new = shadow.preview_snapshot(&snapshot, amount);
        println!(
            "request {index}: baseline={} candidate={}",
            if old { "allow" } else { "block" },
            if new { "allow" } else { "block" }
        );
        if !old && new {
            regressions += 1;
        }
    }
    assert_eq!(
        regressions, 0,
        "candidate allowed requests rejected by the baseline"
    );
}
