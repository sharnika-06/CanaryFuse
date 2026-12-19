#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env, Symbol,
    Vec,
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
}

#[contract]
pub struct BotWalletContract;

#[contractimpl]
impl BotWalletContract {
    pub fn initialize(env: Env, owner: Address, guard: Address) {
        if env.storage().instance().has(&Key::Owner) {
            panic!("already initialized");
        }
        owner.require_auth();
        let bot = env.current_contract_address();
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Bot, &bot);
        env.storage().instance().set(&Key::Guard, &guard);
    }

    pub fn send_payment(env: Env, recipient: Address, amount: i128) -> Result<(), Error> {
        if amount <= 0 {
            return Err(Error::InvalidPayment);
        }
        let bot = env.storage().instance().get::<Key, Address>(&Key::Bot).ok_or(Error::Unauthorized)?;
        bot.require_auth();
        let guard = env.storage().instance().get::<Key, Address>(&Key::Guard).ok_or(Error::Unauthorized)?;
        env.invoke_contract::<Result<(), soroban_sdk::Error>>(
            &guard,
            &Symbol::new(&env, "check_and_record"),
            (bot, recipient, amount).into(),
        )
        .map_err(|_| Error::InvalidPayment)?;
        Ok(())
    }

    pub fn __check_auth(
        env: Env,
        _signature_payload: BytesN<32>,
        _signatures: Vec<BytesN<64>>,
        _auth_context: Vec<soroban_sdk::auth::Context>,
    ) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        Ok(())
    }
}

