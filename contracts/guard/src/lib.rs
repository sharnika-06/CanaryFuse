#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidAmount = 2,
    FleetBudgetExceeded = 3,
    BotLimitExceeded = 4,
    RecipientLimitExceeded = 5,
    RecipientFleetLimitExceeded = 6,
    BotPaused = 7,
    FleetPaused = 8,
    InvalidLimit = 9,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Limits {
    pub fleet_budget: i128,
    pub bot_cap: i128,
    pub recipient_cap: i128,
    pub recipient_fleet_budget: i128,
    pub epoch_ledgers: u32,
    pub warmup_ledgers: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct EpochState {
    pub epoch: u32,
    pub used: i128,
    pub recipient_used: i128,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct RecipientState {
    pub first_seen: u32,
    pub total: i128,
}

#[contracttype]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
pub enum Scope {
    Bot,
    Fleet,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Pause {
    pub expires_at: u32,
    pub cooldown_until: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Key {
    Owner,
    Alarm,
    Limits,
    Epoch,
    FleetPause,
    AlarmCooldown,
    BotPause(Address),
    BotUsed(Address),
    Recipient(Address),
}

#[contract]
pub struct GuardContract;

const MAX_FLEET_BUDGET: i128 = 1_000_000_000;
const MAX_BOT_CAP: i128 = 100_000_000;
const MAX_RECIPIENT_CAP: i128 = 10_000_000;
const MAX_RECIPIENT_FLEET_BUDGET: i128 = 100_000_000;

fn get_epoch(env: &Env) -> u32 {
    let limits = env.storage().instance().get::<Key, Limits>(&Key::Limits).unwrap();
    env.ledger().sequence() / limits.epoch_ledgers
}

fn epoch_state(env: &Env) -> EpochState {
    let epoch = get_epoch(env);
    match env.storage().instance().get::<Key, EpochState>(&Key::Epoch) {
        Some(state) if state.epoch == epoch => state,
        _ => EpochState {
            epoch,
            used: 0,
            recipient_used: 0,
        },
    }
}

fn store_and_extend(env: &Env) {
    env.storage().instance().extend_ttl(100_000, 100_000);
}

#[contractimpl]
impl GuardContract {
    pub fn initialize(
        env: Env,
        owner: Address,
        alarm: Address,
        limits: Limits,
    ) -> Result<(), Error> {
        if env.storage().instance().has(&Key::Owner) {
            return Err(Error::Unauthorized);
        }
        owner.require_auth();
        if limits.fleet_budget <= 0
            || limits.bot_cap <= 0
            || limits.recipient_cap <= 0
            || limits.recipient_fleet_budget <= 0
            || limits.epoch_ledgers == 0
            || limits.fleet_budget > MAX_FLEET_BUDGET
            || limits.bot_cap > MAX_BOT_CAP
            || limits.recipient_cap > MAX_RECIPIENT_CAP
            || limits.recipient_fleet_budget > MAX_RECIPIENT_FLEET_BUDGET
        {
            return Err(Error::InvalidLimit);
        }
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Alarm, &alarm);
        env.storage().instance().set(&Key::Limits, &limits);
        let epoch = get_epoch(&env);
        env.storage().instance().set(
            &Key::Epoch,
            &EpochState {
                epoch,
                used: 0,
                recipient_used: 0,
            },
        );
        store_and_extend(&env);
        Ok(())
    }

    pub fn check_and_record(
        env: Env,
        bot: Address,
        recipient: Address,
        amount: i128,
    ) -> Result<(), Error> {
        bot.require_auth();
        if amount <= 0 {
            return Err(Error::InvalidAmount);
        }

        let now = env.ledger().sequence();
        if let Some(pause) = env.storage().instance().get::<Key, Pause>(&Key::FleetPause) {
            if now < pause.expires_at {
                return Err(Error::FleetPaused);
            }
        }
        if let Some(pause) = env.storage()
            .persistent()
            .get::<Key, Pause>(&Key::BotPause(bot.clone()))
        {
            if now < pause.expires_at {
                return Err(Error::BotPaused);
            }
        }

        let limits = env.storage().instance().get::<Key, Limits>(&Key::Limits).ok_or(Error::InvalidLimit)?;
        if amount > limits.bot_cap {
            env.storage().persistent().set(
                &Key::BotPause(bot.clone()),
                &Pause {
                    expires_at: now.saturating_add(limits.warmup_ledgers),
                    cooldown_until: now.saturating_add(limits.warmup_ledgers.saturating_mul(2)),
                },
            );
            return Err(Error::BotLimitExceeded);
        }

        let mut state = epoch_state(&env);
        if state.used.saturating_add(amount) > limits.fleet_budget {
            return Err(Error::FleetBudgetExceeded);
        }

        let recipient_key = Key::Recipient(recipient.clone());
        let mut recipient_state =
            env.storage().persistent().get::<Key, RecipientState>(&recipient_key).unwrap_or(
                RecipientState {
                    first_seen: now,
                    total: 0,
                },
            );
        let in_warmup = now.saturating_sub(recipient_state.first_seen) < limits.warmup_ledgers;
        if in_warmup {
            if recipient_state.total.saturating_add(amount) > limits.recipient_cap {
                return Err(Error::RecipientLimitExceeded);
            }
            if state.recipient_used.saturating_add(amount) > limits.recipient_fleet_budget {
                return Err(Error::RecipientFleetLimitExceeded);
            }
        }

        state.used = state.used.saturating_add(amount);
        if in_warmup {
            state.recipient_used = state.recipient_used.saturating_add(amount);
        }
        recipient_state.total = recipient_state.total.saturating_add(amount);

        env.storage().instance().set(&Key::Epoch, &state);
        env.storage().persistent().set(&recipient_key, &recipient_state);
        env.storage().persistent().extend_ttl(&recipient_key, 100_000, 100_000);
        store_and_extend(&env);
        Ok(())
    }

    pub fn tighten(env: Env, scope: Scope, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env.storage().instance().get::<Key, Address>(&Key::Alarm).ok_or(Error::Unauthorized)?;
        alarm.require_auth();

        let now = env.ledger().sequence();
        let pause = Pause {
            expires_at: now.saturating_add(duration_ledgers),
            cooldown_until: now.saturating_add(duration_ledgers.saturating_mul(2)),
        };
        match scope {
            Scope::Fleet => env.storage().instance().set(&Key::FleetPause, &pause),
            Scope::Bot => {}
        }
        store_and_extend(&env);
        Ok(())
    }

    pub fn tighten_bot(
        env: Env,
        bot: Address,
        duration_ledgers: u32,
    ) -> Result<(), Error> {
        let alarm = env.storage().instance().get::<Key, Address>(&Key::Alarm).ok_or(Error::Unauthorized)?;
        alarm.require_auth();
        let now = env.ledger().sequence();
        env.storage().persistent().set(
            &Key::BotPause(bot.clone()),
            &Pause {
                expires_at: now.saturating_add(duration_ledgers),
                cooldown_until: now.saturating_add(duration_ledgers.saturating_mul(2)),
            },
        );
        Ok(())
    }

    pub fn loosen(env: Env, scope: Scope) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        match scope {
            Scope::Fleet => env.storage().instance().remove(&Key::FleetPause),
            Scope::Bot => {}
        }
        store_and_extend(&env);
        Ok(())
    }

    pub fn loosen_bot(env: Env, bot: Address) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        env.storage().persistent().remove(&Key::BotPause(bot));
        Ok(())
    }

    pub fn set_limits(env: Env, limits: Limits) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        if limits.fleet_budget <= 0
            || limits.bot_cap <= 0
            || limits.recipient_cap <= 0
            || limits.recipient_fleet_budget <= 0
            || limits.epoch_ledgers == 0
            || limits.fleet_budget > MAX_FLEET_BUDGET
            || limits.bot_cap > MAX_BOT_CAP
            || limits.recipient_cap > MAX_RECIPIENT_CAP
            || limits.recipient_fleet_budget > MAX_RECIPIENT_FLEET_BUDGET
        {
            return Err(Error::InvalidLimit);
        }
        env.storage().instance().set(&Key::Limits, &limits);
        store_and_extend(&env);
        Ok(())
    }

    pub fn get_limits(env: Env) -> Limits {
        env.storage().instance().get(&Key::Limits).unwrap()
    }

    pub fn get_epoch_state(env: Env) -> EpochState {
        epoch_state(&env)
    }
}

