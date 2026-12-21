#![no_std]

use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contracterror, contractimpl, contracttype,
    token::TokenClient,
    Address, BytesN, Env, IntoVal, Symbol, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidPayment = 2,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Key {
    Owner,
    Bot,
    Guard,
    Token,
}

#[contract]
pub struct BotWalletContract;

#[contractimpl]
impl BotWalletContract {
    pub fn initialize(env: Env, owner: Address, guard: Address, token: Address) {
        if env.storage().instance().has(&Key::Owner) {
            panic!("already initialized");
        }
        owner.require_auth();
        let bot = env.current_contract_address();
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Bot, &bot);
        env.storage().instance().set(&Key::Guard, &guard);
        env.storage().instance().set(&Key::Token, &token);
    }

    /// Returns false when Guard rejects the payment; no token transfer is performed.
    pub fn send_payment(env: Env, recipient: Address, amount: i128) -> Result<bool, Error> {
        if amount <= 0 {
            return Err(Error::InvalidPayment);
        }
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();

        let bot = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Bot)
            .ok_or(Error::Unauthorized)?;
        let guard = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Guard)
            .ok_or(Error::Unauthorized)?;
        let token = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Token)
            .ok_or(Error::Unauthorized)?;

        env.authorize_as_current_contract(soroban_sdk::vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: guard.clone(),
                    fn_name: Symbol::new(&env, "check_and_record"),
                    args: (bot.clone(), recipient.clone(), amount).into_val(&env),
                },
                sub_invocations: soroban_sdk::vec![&env],
            }),
        ]);
        let allowed = match env.try_invoke_contract::<bool, soroban_sdk::Error>(
            &guard,
            &Symbol::new(&env, "check_and_record"),
            soroban_sdk::vec![
                &env,
                bot.clone().into_val(&env),
                recipient.clone().into_val(&env),
                amount.into_val(&env)
            ],
        ) {
            Ok(Ok(allowed)) => allowed,
            Ok(Err(_)) | Err(_) => return Err(Error::InvalidPayment),
        };
        if !allowed {
            return Ok(false);
        }

        env.authorize_as_current_contract(soroban_sdk::vec![
            &env,
            InvokerContractAuthEntry::Contract(SubContractInvocation {
                context: ContractContext {
                    contract: token.clone(),
                    fn_name: Symbol::new(&env, "transfer"),
                    args: (bot.clone(), recipient.clone(), amount).into_val(&env),
                },
                sub_invocations: soroban_sdk::vec![&env],
            }),
        ]);
        match TokenClient::new(&env, &token).try_transfer(&bot, &recipient, &amount) {
            Ok(Ok(())) => Ok(true),
            Ok(Err(_)) | Err(_) => Err(Error::InvalidPayment),
        }
    }

    pub fn __check_auth(
        _env: Env,
        _signature_payload: BytesN<32>,
        _signatures: Vec<BytesN<64>>,
        _auth_context: Vec<soroban_sdk::auth::Context>,
    ) -> Result<(), Error> {
        Err(Error::Unauthorized)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use canary_guard::{GuardContract, GuardContractClient, Limits};
    use soroban_sdk::{
        auth::{Context, ContractContext},
        testutils::Address as _,
        token::{StellarAssetClient, TokenClient},
        Env,
    };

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
        wallet_client.initialize(&owner, &guard_id, &token);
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

        assert!(!wallet_client.send_payment(&recipient, &11));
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

        assert!(wallet_client.send_payment(&recipient, &15));
        assert_eq!(TokenClient::new(&env, &token).balance(&wallet), 85);
        assert_eq!(TokenClient::new(&env, &token).balance(&recipient), 15);
        let state = guard_client.get_epoch_state();
        assert_eq!(state.used, 15);
        assert_eq!(state.recipient_used, 15);
    }
}
