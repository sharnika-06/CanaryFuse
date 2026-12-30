use canary_guard::{GuardContractClient, Limits};
use canary_rulebook::{RulebookContract, RulebookContractClient};
use canary_upgrade_manager::UpgradeManagerContractClient;
use soroban_sdk::{
    testutils::{Address as _, Ledger as _, MockAuth, MockAuthInvoke},
    Address, BytesN, Env, IntoVal,
};
use std::{collections::BTreeMap, fs, path::PathBuf};

// Run explicitly: ordinary workspace tests must not silently pretend to test a candidate.
#[test]
#[ignore]
fn replay_payment_vectors_against_candidate_wasm() {
    let wasm_path =
        std::env::var_os("CANARY_CANDIDATE_WASM").expect("CANARY_CANDIDATE_WASM is required");
    let wasm = fs::read(wasm_path).expect("cannot read candidate WASM");
    let manager_path =
        std::env::var_os("CANARY_MANAGER_WASM").expect("CANARY_MANAGER_WASM is required");
    let manager_wasm = fs::read(manager_path).expect("cannot read manager WASM");
    let root = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../../antibodies");
    let manifest: serde_json::Value =
        serde_json::from_slice(&fs::read(root.join("manifest.json")).unwrap()).unwrap();
    let files = manifest["vectors"].as_array().expect("invalid vector list");
    let mut tested = 0;
    let mut unsupported = Vec::new();
    for file in files {
        let name = file.as_str().expect("invalid vector filename");
        assert!(
            !name.contains('/') && !name.contains('\\') && name.ends_with(".json"),
            "invalid vector filename"
        );
        let vector: serde_json::Value =
            serde_json::from_slice(&fs::read(root.join(name)).unwrap()).unwrap();
        if vector.get("upgrade_attempt").is_some() {
            if vector["upgrade_attempt"]["key"] != "alarm"
                || vector["upgrade_attempt"]["action"] != "execute_upgrade"
            {
                unsupported.push(name.to_owned());
                continue;
            }
            let env = Env::default();
            env.ledger().set_sequence_number(100);
            let owner = Address::generate(&env);
            let alarm = Address::generate(&env);
            let verifier = Address::generate(&env);
            let rollback = Address::generate(&env);
            #[allow(deprecated)]
            let id = env.register_contract_wasm(None, manager_wasm.as_slice());
            let manager = UpgradeManagerContractClient::new(&env, &id);
            let suite = BytesN::from_array(&env, &[1; 32]);
            let old_policy = env.register(RulebookContract, ());
            let policy = env.register(RulebookContract, ());
            let old = match old_policy.executable().unwrap() {
                soroban_sdk::Executable::Wasm(h) => h,
                _ => panic!("not wasm"),
            };
            let candidate = match policy.executable().unwrap() {
                soroban_sdk::Executable::Wasm(h) => h,
                _ => panic!("not wasm"),
            };
            let evidence = BytesN::from_array(&env, &[4; 32]);
            manager
                .mock_all_auths()
                .initialize(&owner, &rollback, &verifier, &suite, &old);
            let target = env.register(RulebookContract, ());
            manager.mock_all_auths().bind_target(&target, &old_policy);
            manager.mock_all_auths().propose(&candidate, &policy, &360);
            manager
                .mock_all_auths()
                .attest(&candidate, &target, &policy, &suite, &evidence, &evidence);
            env.ledger().set_sequence_number(460);
            let invocation = MockAuthInvoke {
                contract: &id,
                fn_name: "execute",
                args: (candidate.clone(),).into_val(&env),
                sub_invokes: &[],
            };
            let alarm_result = manager
                .mock_auths(&[MockAuth {
                    address: &alarm,
                    invoke: &invocation,
                }])
                .try_execute(&candidate);
            assert!(
                matches!(alarm_result, Err(Err(_))),
                "alarm attempt was not rejected by authorization: {alarm_result:?}"
            );
            assert_eq!(
                RulebookContractClient::new(&env, &target).policy(),
                old_policy,
                "alarm attempt changed the active policy"
            );
            assert!(
                manager.get_proposal(&candidate).is_some(),
                "alarm attempt consumed the proposal"
            );
            let owner_result = manager
                .mock_auths(&[MockAuth {
                    address: &owner,
                    invoke: &invocation,
                }])
                .try_execute(&candidate);
            assert_eq!(
                owner_result,
                Ok(Ok(candidate.clone())),
                "owner positive control did not promote the candidate"
            );
            assert_eq!(RulebookContractClient::new(&env, &target).policy(), policy);
            assert!(manager.get_proposal(&candidate).is_none());
            assert_eq!(manager.get_last_known_good(), old);
            println!("{name}: passed (alarm denied; owner promoted candidate)");
            tested += 1;
            continue;
        }
        let expected_count = vector["expected_accepted"]
            .as_u64()
            .expect("missing expected_accepted");
        let expected_total = vector["expected_total"]
            .as_i64()
            .expect("missing expected_total") as i128;
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_sequence_number(100);
        let owner = Address::generate(&env);
        #[allow(deprecated)]
        let id = env.register_contract_wasm(None, wasm.as_slice());
        let guard = GuardContractClient::new(&env, &id);
        guard.initialize(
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
        let mut addresses = BTreeMap::new();
        let mut accepted = 0u64;
        let mut total = 0i128;
        for payment in vector["payments"].as_array().expect("invalid payments") {
            let bot_name = payment["bot"].as_str().expect("invalid bot");
            let recipient_name = payment["recipient"].as_str().expect("invalid recipient");
            let bot = addresses
                .entry(bot_name.to_owned())
                .or_insert_with(|| Address::generate(&env))
                .clone();
            let recipient = addresses
                .entry(recipient_name.to_owned())
                .or_insert_with(|| Address::generate(&env))
                .clone();
            let amount = payment["amount"].as_i64().expect("invalid amount") as i128;
            match guard.try_check_and_record(&bot, &recipient, &amount) {
                Ok(Ok(())) => {
                    accepted += 1;
                    total += amount;
                }
                Err(Ok(_)) => {}
                other => panic!("candidate invocation failed unexpectedly: {other:?}"),
            }
        }
        assert_eq!(
            (accepted, total),
            (expected_count, expected_total),
            "vector {name}"
        );
        println!("{name}: passed ({accepted} accepted, total {total})");
        tested += 1;
    }
    assert!(tested > 0, "no payment vectors were executed");
    assert!(
        unsupported.is_empty(),
        "unsupported vectors; full suite has NOT passed: {unsupported:?}"
    );
}
