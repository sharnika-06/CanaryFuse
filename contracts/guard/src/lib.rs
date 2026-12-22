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
    InvalidDuration = 10,
    AlarmCoolingDown = 11,
    InvalidScope = 12,
    RecipientBlocked = 13,
    NoPendingLimits = 14,
    TimelockNotElapsed = 15,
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
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PaymentSnapshot {
    pub ledger: u32,
    pub limits: Limits,
    pub epoch: EpochState,
    pub recipient: RecipientState,
    pub fleet_paused: bool,
    pub bot_paused: bool,
    pub recipient_blocked: bool,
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
pub struct TemporaryLimits {
    pub limits: Limits,
    pub expires_at: u32,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PendingLimits {
    pub limits: Limits,
    pub execute_after: u32,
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
    AlarmLimits,
    BlockedRecipient(Address),
    PendingLimits,
}

#[contract]
pub struct GuardContract;

const MAX_FLEET_BUDGET: i128 = 1_000_000_000;
const MAX_BOT_CAP: i128 = 100_000_000;
const MAX_RECIPIENT_CAP: i128 = 10_000_000;
const MAX_RECIPIENT_FLEET_BUDGET: i128 = 100_000_000;
const MAX_ALARM_LEDGERS: u32 = 360;
const LIMIT_CHANGE_DELAY: u32 = 360;

fn alarm_pause(env: &Env, duration: u32) -> Result<Pause, Error> {
    if duration == 0 || duration > MAX_ALARM_LEDGERS {
        return Err(Error::InvalidDuration);
    }
    let now = env.ledger().sequence();
    if now < env.storage().instance().get::<Key, u32>(&Key::AlarmCooldown).unwrap_or(0) {
        return Err(Error::AlarmCoolingDown);
    }
    let expires_at = now.checked_add(duration).ok_or(Error::InvalidDuration)?;
    let cooldown_until = expires_at.checked_add(duration).ok_or(Error::InvalidDuration)?;
    env.storage().instance().set(&Key::AlarmCooldown, &cooldown_until);
    Ok(Pause { expires_at, cooldown_until })
}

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

fn payment_snapshot(env: &Env, bot: Address, recipient: Address) -> Result<PaymentSnapshot, Error> {
    let now = env.ledger().sequence();
    let fleet_paused = env.storage().instance().get::<Key, Pause>(&Key::FleetPause).map_or(false, |p| now < p.expires_at);
    let bot_paused = env.storage().persistent().get::<Key, Pause>(&Key::BotPause(bot)).map_or(false, |p| now < p.expires_at);
    let recipient_blocked = env.storage().persistent().get::<Key, Pause>(&Key::BlockedRecipient(recipient.clone())).map_or(false, |p| now < p.expires_at);
    let mut limits = env.storage().instance().get::<Key, Limits>(&Key::Limits).ok_or(Error::InvalidLimit)?;
    if let Some(temporary) = env.storage().instance().get::<Key, TemporaryLimits>(&Key::AlarmLimits) {
        if now < temporary.expires_at {
            limits.fleet_budget = limits.fleet_budget.min(temporary.limits.fleet_budget);
            limits.bot_cap = limits.bot_cap.min(temporary.limits.bot_cap);
            limits.recipient_cap = limits.recipient_cap.min(temporary.limits.recipient_cap);
            limits.recipient_fleet_budget = limits.recipient_fleet_budget.min(temporary.limits.recipient_fleet_budget);
        }
    }
    let recipient_state = env.storage().persistent().get::<Key, RecipientState>(&Key::Recipient(recipient))
        .unwrap_or(RecipientState { first_seen: now, total: 0 });
    Ok(PaymentSnapshot { ledger: now, limits, epoch: epoch_state(env), recipient: recipient_state,
        fleet_paused, bot_paused, recipient_blocked })
}

fn decide(snapshot: &PaymentSnapshot, amount: i128) -> Result<(), Error> {
    if amount <= 0 { return Err(Error::InvalidAmount); }
    if snapshot.fleet_paused { return Err(Error::FleetPaused); }
    if snapshot.bot_paused { return Err(Error::BotPaused); }
    if snapshot.recipient_blocked { return Err(Error::RecipientBlocked); }
    if amount > snapshot.limits.bot_cap { return Err(Error::BotLimitExceeded); }
    if snapshot.epoch.used.saturating_add(amount) > snapshot.limits.fleet_budget { return Err(Error::FleetBudgetExceeded); }
    let in_warmup = snapshot.ledger.saturating_sub(snapshot.recipient.first_seen) < snapshot.limits.warmup_ledgers;
    if in_warmup {
        if snapshot.recipient.total.saturating_add(amount) > snapshot.limits.recipient_cap { return Err(Error::RecipientLimitExceeded); }
        if snapshot.epoch.recipient_used.saturating_add(amount) > snapshot.limits.recipient_fleet_budget { return Err(Error::RecipientFleetLimitExceeded); }
    }
    Ok(())
}

fn evaluate_payment(env: &Env, bot: Address, recipient: Address, amount: i128, record: bool) -> Result<(), Error> {
    if amount <= 0 { return Err(Error::InvalidAmount); }
    let snapshot = payment_snapshot(env, bot, recipient.clone())?;
    decide(&snapshot, amount)?;
    if !record { return Ok(()); }
    let mut state = snapshot.epoch;
    let mut recipient_state = snapshot.recipient;
    let in_warmup = snapshot.ledger.saturating_sub(recipient_state.first_seen) < snapshot.limits.warmup_ledgers;
    state.used = state.used.saturating_add(amount);
    if in_warmup { state.recipient_used = state.recipient_used.saturating_add(amount); }
    recipient_state.total = recipient_state.total.saturating_add(amount);
    env.storage().instance().set(&Key::Epoch, &state);
    let recipient_key = Key::Recipient(recipient);
    env.storage().persistent().set(&recipient_key, &recipient_state);
    env.storage().persistent().extend_ttl(&recipient_key, 100_000, 100_000);
    store_and_extend(env);
    Ok(())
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
        evaluate_payment(&env, bot, recipient, amount, true)
    }

    // Advisory only: ledger state may change before a payment executes.
    pub fn preview(env: Env, bot: Address, recipient: Address, amount: i128) -> Result<(), Error> {
        evaluate_payment(&env, bot, recipient, amount, false)
    }

    pub fn get_snapshot(env: Env, bot: Address, recipient: Address) -> Result<PaymentSnapshot, Error> {
        payment_snapshot(&env, bot, recipient)
    }

    // Snapshot input is untrusted and is never used to authorize or record a payment.
    pub fn preview_snapshot(_env: Env, snapshot: PaymentSnapshot, amount: i128) -> Result<(), Error> {
        decide(&snapshot, amount)
    }

    // Zero means allow; nonzero values are Error codes. Advisory only.
    pub fn shadow_decision(_env: Env, snapshot: PaymentSnapshot, amount: i128) -> u32 {
        match decide(&snapshot, amount) {
            Ok(()) => 0,
            Err(error) => error as u32,
        }
    }

    pub fn tighten(env: Env, scope: Scope, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env.storage().instance().get::<Key, Address>(&Key::Alarm).ok_or(Error::Unauthorized)?;
        alarm.require_auth();

        if scope != Scope::Fleet { return Err(Error::InvalidScope); }
        let pause = alarm_pause(&env, duration_ledgers)?;
        match scope {
            Scope::Fleet => env.storage().instance().set(&Key::FleetPause, &pause),
            Scope::Bot => return Err(Error::InvalidScope),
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
        let pause = alarm_pause(&env, duration_ledgers)?;
        let key = Key::BotPause(bot);
        env.storage().persistent().set(
            &key,
            &pause,
        );
        env.storage().persistent().extend_ttl(&key, 100_000, 100_000);
        store_and_extend(&env);
        Ok(())
    }

    pub fn tighten_limits(env: Env, limits: Limits, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env.storage().instance().get::<Key, Address>(&Key::Alarm).ok_or(Error::Unauthorized)?;
        alarm.require_auth();
        let current = env.storage().instance().get::<Key, Limits>(&Key::Limits).ok_or(Error::InvalidLimit)?;
        if limits.fleet_budget < 0 || limits.fleet_budget > current.fleet_budget
            || limits.bot_cap < 0 || limits.bot_cap > current.bot_cap
            || limits.recipient_cap < 0 || limits.recipient_cap > current.recipient_cap
            || limits.recipient_fleet_budget < 0 || limits.recipient_fleet_budget > current.recipient_fleet_budget
            || limits.epoch_ledgers != current.epoch_ledgers || limits.warmup_ledgers != current.warmup_ledgers {
            return Err(Error::InvalidLimit);
        }
        let pause = alarm_pause(&env, duration_ledgers)?;
        env.storage().instance().set(&Key::AlarmLimits, &TemporaryLimits { limits, expires_at: pause.expires_at });
        store_and_extend(&env);
        Ok(())
    }

    pub fn block_recipient(env: Env, recipient: Address, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env.storage().instance().get::<Key, Address>(&Key::Alarm).ok_or(Error::Unauthorized)?;
        alarm.require_auth();
        let pause = alarm_pause(&env, duration_ledgers)?;
        let key = Key::BlockedRecipient(recipient);
        env.storage().persistent().set(&key, &pause);
        env.storage().persistent().extend_ttl(&key, 100_000, 100_000);
        store_and_extend(&env);
        Ok(())
    }

    pub fn clear_alarm_limits(env: Env) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        env.storage().instance().remove(&Key::AlarmLimits);
        Ok(())
    }

    pub fn unblock_recipient(env: Env, recipient: Address) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        env.storage().persistent().remove(&Key::BlockedRecipient(recipient));
        Ok(())
    }

    pub fn loosen(env: Env, scope: Scope) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        match scope {
            Scope::Fleet => env.storage().instance().remove(&Key::FleetPause),
            Scope::Bot => return Err(Error::InvalidScope),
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
        let current = env.storage().instance().get::<Key, Limits>(&Key::Limits).ok_or(Error::InvalidLimit)?;
        if limits.epoch_ledgers != current.epoch_ledgers || limits.warmup_ledgers != current.warmup_ledgers
            || limits.fleet_budget <= 0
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
        let execute_after = env.ledger().sequence().checked_add(LIMIT_CHANGE_DELAY).ok_or(Error::InvalidDuration)?;
        env.storage().instance().set(&Key::PendingLimits, &PendingLimits { limits, execute_after });
        store_and_extend(&env);
        Ok(())
    }

    pub fn execute_limits(env: Env) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let pending = env.storage().instance().get::<Key, PendingLimits>(&Key::PendingLimits).ok_or(Error::NoPendingLimits)?;
        if env.ledger().sequence() < pending.execute_after { return Err(Error::TimelockNotElapsed); }
        env.storage().instance().set(&Key::Limits, &pending.limits);
        env.storage().instance().remove(&Key::PendingLimits);
        store_and_extend(&env);
        Ok(())
    }

    pub fn cancel_limits(env: Env) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        env.storage().instance().remove(&Key::PendingLimits);
        Ok(())
    }

    pub fn get_pending_limits(env: Env) -> Option<PendingLimits> {
        env.storage().instance().get(&Key::PendingLimits)
    }

    pub fn get_limits(env: Env) -> Limits {
        env.storage().instance().get(&Key::Limits).unwrap()
    }

    pub fn get_epoch_state(env: Env) -> EpochState {
        epoch_state(&env)
    }
}

