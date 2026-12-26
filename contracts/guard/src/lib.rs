#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, symbol_short, Address, Env,
};

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum Error {
    Unauthorized = 1,
    InvalidAmount = 2,
    FleetBudgetExceeded = 3,
    RecipientLimitExceeded = 5,
    RecipientFleetLimitExceeded = 6,
    BotPaused = 7,
    FleetPaused = 8,
    InvalidLimit = 9,
    InvalidDuration = 10,
<<<<<<< HEAD
    CooldownActive = 11,
    NewRecipientsBlocked = 12,
=======
    AlarmCoolingDown = 11,
    InvalidScope = 12,
    RecipientBlocked = 13,
    NoPendingLimits = 14,
    TimelockNotElapsed = 15,
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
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
<<<<<<< HEAD
=======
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
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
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
    NewRecipientPause,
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
<<<<<<< HEAD
const MAX_ALARM_DURATION_LEDGERS: u32 = 360;
const MAX_EPOCH_LEDGERS: u32 = 10_000;

fn limits_are_valid(limits: &Limits) -> bool {
    limits.fleet_budget > 0
        && limits.bot_cap > 0
        && limits.recipient_cap > 0
        && limits.recipient_fleet_budget > 0
        && limits.epoch_ledgers > 0
        && limits.epoch_ledgers <= MAX_EPOCH_LEDGERS
        && limits.warmup_ledgers > 0
        && limits.fleet_budget <= MAX_FLEET_BUDGET
        && limits.bot_cap <= MAX_BOT_CAP
        && limits.recipient_cap <= MAX_RECIPIENT_CAP
        && limits.recipient_fleet_budget <= MAX_RECIPIENT_FLEET_BUDGET
}

fn validate_alarm_duration(duration_ledgers: u32) -> Result<(), Error> {
    if duration_ledgers == 0 || duration_ledgers > MAX_ALARM_DURATION_LEDGERS {
        return Err(Error::InvalidDuration);
    }
    Ok(())
}

fn ensure_alarm_cooldown(env: &Env) -> Result<(), Error> {
    let now = env.ledger().sequence();
    if env
        .storage()
        .instance()
        .get::<Key, u32>(&Key::AlarmCooldown)
        .is_some_and(|cooldown_until| now < cooldown_until)
    {
        return Err(Error::CooldownActive);
    }
    Ok(())
}

fn new_alarm_pause(env: &Env, duration_ledgers: u32) -> Pause {
    let now = env.ledger().sequence();
    Pause {
        expires_at: now.saturating_add(duration_ledgers),
        cooldown_until: now.saturating_add(duration_ledgers.saturating_mul(2)),
    }
=======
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
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
}

fn get_epoch(env: &Env) -> u32 {
    let limits = env
        .storage()
        .instance()
        .get::<Key, Limits>(&Key::Limits)
        .unwrap();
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
        if !limits_are_valid(&limits) {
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
        env.events()
            .publish((symbol_short!("LIMITS"),), limits.clone());
        store_and_extend(&env);
        Ok(())
    }

    /// Returns `false` when it records a per-bot cap breach; callers must reject that payment.
    pub fn check_and_record(
        env: Env,
        bot: Address,
        recipient: Address,
        amount: i128,
    ) -> Result<bool, Error> {
        bot.require_auth();
        evaluate_payment(&env, bot, recipient, amount, true)
    }

<<<<<<< HEAD
        let now = env.ledger().sequence();
        if let Some(pause) = env.storage().instance().get::<Key, Pause>(&Key::FleetPause) {
            if now < pause.expires_at {
                return Err(Error::FleetPaused);
            }
        }
        if let Some(pause) = env
            .storage()
            .persistent()
            .get::<Key, Pause>(&Key::BotPause(bot.clone()))
        {
            if now < pause.expires_at {
                return Err(Error::BotPaused);
            }
        }

        let limits = env
            .storage()
            .instance()
            .get::<Key, Limits>(&Key::Limits)
            .ok_or(Error::InvalidLimit)?;
        if amount > limits.bot_cap {
            let pause = Pause {
                expires_at: now.saturating_add(limits.warmup_ledgers),
                cooldown_until: now.saturating_add(limits.warmup_ledgers.saturating_mul(2)),
            };
            env.storage()
                .persistent()
                .set(&Key::BotPause(bot.clone()), &pause);
            env.storage()
                .persistent()
                .extend_ttl(&Key::BotPause(bot.clone()), 100_000, 100_000);
            env.events().publish(
                (symbol_short!("PAUSE"), symbol_short!("BOT"), bot.clone()),
                (pause.expires_at, pause.cooldown_until),
            );
            env.events().publish(
                (symbol_short!("PAYMENT"), bot.clone(), recipient.clone()),
                (amount, false),
            );
            store_and_extend(&env);
            return Ok(false);
        }
=======
    // Advisory only: ledger state may change before a payment executes.
    pub fn preview(env: Env, bot: Address, recipient: Address, amount: i128) -> Result<(), Error> {
        evaluate_payment(&env, bot, recipient, amount, false)
    }

    pub fn get_snapshot(env: Env, bot: Address, recipient: Address) -> Result<PaymentSnapshot, Error> {
        payment_snapshot(&env, bot, recipient)
    }
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69

    // Snapshot input is untrusted and is never used to authorize or record a payment.
    pub fn preview_snapshot(_env: Env, snapshot: PaymentSnapshot, amount: i128) -> Result<(), Error> {
        decide(&snapshot, amount)
    }

<<<<<<< HEAD
        let recipient_key = Key::Recipient(recipient.clone());
        let existing_recipient_state = env
            .storage()
            .persistent()
            .get::<Key, RecipientState>(&recipient_key);
        if existing_recipient_state.is_none()
            && env
                .storage()
                .instance()
                .get::<Key, Pause>(&Key::NewRecipientPause)
                .is_some_and(|pause| now < pause.expires_at)
        {
            return Err(Error::NewRecipientsBlocked);
        }
        let mut recipient_state = existing_recipient_state.unwrap_or(RecipientState {
            first_seen: now,
            total: 0,
        });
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
        env.storage()
            .persistent()
            .set(&recipient_key, &recipient_state);
        env.storage()
            .persistent()
            .extend_ttl(&recipient_key, 100_000, 100_000);
        env.events().publish(
            (symbol_short!("PAYMENT"), bot.clone(), recipient.clone()),
            (amount, true),
        );
        store_and_extend(&env);
        Ok(true)
    }

    pub fn tighten(env: Env, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Alarm)
            .ok_or(Error::Unauthorized)?;
        alarm.require_auth();
        validate_alarm_duration(duration_ledgers)?;
        ensure_alarm_cooldown(&env)?;
        let pause = new_alarm_pause(&env, duration_ledgers);
        env.storage().instance().set(&Key::FleetPause, &pause);
        env.storage()
            .instance()
            .set(&Key::AlarmCooldown, &pause.cooldown_until);
        env.events().publish(
            (symbol_short!("PAUSE"), symbol_short!("FLEET")),
            (pause.expires_at, pause.cooldown_until),
        );
        store_and_extend(&env);
=======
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
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
        Ok(())
    }

    pub fn tighten_bot(env: Env, bot: Address, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Alarm)
            .ok_or(Error::Unauthorized)?;
        alarm.require_auth();
        validate_alarm_duration(duration_ledgers)?;
        ensure_alarm_cooldown(&env)?;
        let pause = new_alarm_pause(&env, duration_ledgers);
        let key = Key::BotPause(bot.clone());
        env.storage().persistent().set(&key, &pause);
        env.storage()
            .persistent()
            .extend_ttl(&key, 100_000, 100_000);
        env.storage()
            .instance()
            .set(&Key::AlarmCooldown, &pause.cooldown_until);
        env.events().publish(
            (symbol_short!("PAUSE"), symbol_short!("BOT"), bot.clone()),
            (pause.expires_at, pause.cooldown_until),
        );
        store_and_extend(&env);
        Ok(())
    }

    pub fn block_new_recipients(env: Env, duration_ledgers: u32) -> Result<(), Error> {
        let alarm = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Alarm)
            .ok_or(Error::Unauthorized)?;
        alarm.require_auth();
        validate_alarm_duration(duration_ledgers)?;
        ensure_alarm_cooldown(&env)?;
        let pause = new_alarm_pause(&env, duration_ledgers);
        env.storage()
            .instance()
            .set(&Key::NewRecipientPause, &pause);
        env.storage()
            .instance()
            .set(&Key::AlarmCooldown, &pause.cooldown_until);
        env.events().publish(
            (symbol_short!("PAUSE"), symbol_short!("NEWRECIP")),
            (pause.expires_at, pause.cooldown_until),
        );
        store_and_extend(&env);
        Ok(())
    }

    pub fn loosen(env: Env) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
<<<<<<< HEAD
        env.storage().instance().remove(&Key::FleetPause);
        env.events().publish(
            (symbol_short!("LOOSEN"), symbol_short!("FLEET")),
            symbol_short!("OK"),
        );
=======
        match scope {
            Scope::Fleet => env.storage().instance().remove(&Key::FleetPause),
            Scope::Bot => return Err(Error::InvalidScope),
        }
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
        store_and_extend(&env);
        Ok(())
    }

    pub fn loosen_bot(env: Env, bot: Address) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        env.storage()
            .persistent()
            .remove(&Key::BotPause(bot.clone()));
        env.events().publish(
            (symbol_short!("LOOSEN"), symbol_short!("BOT"), bot),
            symbol_short!("OK"),
        );
        Ok(())
    }

    pub fn allow_new_recipients(env: Env) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
        env.storage().instance().remove(&Key::NewRecipientPause);
        env.events().publish(
            (symbol_short!("LOOSEN"), symbol_short!("NEWRECIP")),
            symbol_short!("OK"),
        );
        store_and_extend(&env);
        Ok(())
    }

    pub fn set_limits(env: Env, limits: Limits) -> Result<(), Error> {
        let owner = env
            .storage()
            .instance()
            .get::<Key, Address>(&Key::Owner)
            .ok_or(Error::Unauthorized)?;
        owner.require_auth();
<<<<<<< HEAD
        if !limits_are_valid(&limits) {
            return Err(Error::InvalidLimit);
        }
        env.storage().instance().set(&Key::Limits, &limits);
        env.events()
            .publish((symbol_short!("LIMITS"),), limits.clone());
=======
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
>>>>>>> 4e5c8ece941e0f1533a0689c49748eb397f10d69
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

    pub fn get_fleet_pause(env: Env) -> Option<Pause> {
        let now = env.ledger().sequence();
        env.storage()
            .instance()
            .get::<Key, Pause>(&Key::FleetPause)
            .filter(|pause| now < pause.expires_at)
    }

    pub fn get_bot_pause(env: Env, bot: Address) -> Option<Pause> {
        let now = env.ledger().sequence();
        env.storage()
            .persistent()
            .get::<Key, Pause>(&Key::BotPause(bot))
            .filter(|pause| now < pause.expires_at)
    }
}

#[cfg(test)]
mod test {
    use super::*;
    use soroban_sdk::{
        testutils::{Address as _, Events as _, Ledger as _, MockAuth, MockAuthInvoke},
        Env, IntoVal,
    };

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

    fn limits() -> Limits {
        Limits {
            fleet_budget: 500,
            bot_cap: 100,
            recipient_cap: 20,
            recipient_fleet_budget: 100,
            epoch_ledgers: 10,
            warmup_ledgers: 5,
        }
    }

    fn setup<'a>(env: &'a Env) -> (Address, Address, Address, Address, GuardContractClient<'a>) {
        env.mock_all_auths();
        let owner = Address::generate(env);
        let alarm = Address::generate(env);
        let bot = Address::generate(env);
        let contract_id = env.register(GuardContract, ());
        let client = GuardContractClient::new(env, &contract_id);
        client.initialize(&owner, &alarm, &limits());
        (contract_id, owner, alarm, bot, client)
    }

    #[test]
    fn initialize_succeeds_and_reinitialization_is_rejected() {
        let env = Env::default();
        let (_, owner, alarm, _, client) = setup(&env);

        assert_eq!(
            client.try_initialize(&owner, &alarm, &limits()),
            Err(Ok(Error::Unauthorized))
        );
    }

    #[test]
    fn initialization_and_limit_updates_reject_invalid_limits() {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let alarm = Address::generate(&env);
        let contract_id = env.register(GuardContract, ());
        let client = GuardContractClient::new(&env, &contract_id);

        let mut invalid = limits();
        invalid.fleet_budget = 0;
        assert_eq!(
            client.try_initialize(&owner, &alarm, &invalid),
            Err(Ok(Error::InvalidLimit))
        );

        invalid = limits();
        invalid.epoch_ledgers = 0;
        assert_eq!(
            client.try_initialize(&owner, &alarm, &invalid),
            Err(Ok(Error::InvalidLimit))
        );
        invalid.epoch_ledgers = MAX_EPOCH_LEDGERS + 1;
        assert_eq!(
            client.try_initialize(&owner, &alarm, &invalid),
            Err(Ok(Error::InvalidLimit))
        );
        invalid = limits();
        invalid.warmup_ledgers = 0;
        assert_eq!(
            client.try_initialize(&owner, &alarm, &invalid),
            Err(Ok(Error::InvalidLimit))
        );

        client.initialize(&owner, &alarm, &limits());
        invalid = limits();
        invalid.bot_cap = MAX_BOT_CAP + 1;
        assert_eq!(
            client.try_set_limits(&invalid),
            Err(Ok(Error::InvalidLimit))
        );
        invalid = limits();
        invalid.warmup_ledgers = 0;
        assert_eq!(
            client.try_set_limits(&invalid),
            Err(Ok(Error::InvalidLimit))
        );
        invalid = limits();
        invalid.epoch_ledgers = MAX_EPOCH_LEDGERS + 1;
        assert_eq!(
            client.try_set_limits(&invalid),
            Err(Ok(Error::InvalidLimit))
        );
        assert_eq!(client.get_limits(), limits());

        let mut valid = limits();
        valid.epoch_ledgers = MAX_EPOCH_LEDGERS;
        client.set_limits(&valid);
        assert_eq!(client.get_limits(), valid);
    }

    #[test]
    fn payment_within_limits_is_recorded() {
        let env = Env::default();
        let (_, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);

        assert!(client.check_and_record(&bot, &recipient, &20));
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    client.address.clone(),
                    (symbol_short!("PAYMENT"), bot.clone(), recipient.clone()).into_val(&env),
                    (20i128, true).into_val(&env)
                )
            ]
        );
        assert_eq!(
            client.get_epoch_state(),
            EpochState {
                epoch: 0,
                used: 20,
                recipient_used: 20,
            }
        );
        assert_eq!(
            env.as_contract(&client.address, || {
                env.storage()
                    .persistent()
                    .get::<Key, RecipientState>(&Key::Recipient(recipient))
            }),
            Some(RecipientState {
                first_seen: 0,
                total: 20,
            })
        );
    }

    #[test]
    fn per_bot_cap_breach_returns_denial_and_persists_pause() {
        let env = Env::default();
        let (contract_id, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);

        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &101),
            Ok(Ok(false))
        );
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id.clone(),
                    (symbol_short!("PAUSE"), symbol_short!("BOT"), bot.clone()).into_val(&env),
                    (5u32, 10u32).into_val(&env)
                ),
                (
                    contract_id.clone(),
                    (symbol_short!("PAYMENT"), bot.clone(), recipient.clone()).into_val(&env),
                    (101i128, false).into_val(&env)
                )
            ]
        );
        assert_eq!(
            env.as_contract(&contract_id, || {
                env.storage()
                    .persistent()
                    .get::<Key, Pause>(&Key::BotPause(bot.clone()))
            }),
            Some(Pause {
                expires_at: 5,
                cooldown_until: 10,
            })
        );
        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &1),
            Err(Ok(Error::BotPaused))
        );
    }

    #[test]
    fn fleet_budget_exhaustion_resets_after_epoch_rollover() {
        let env = Env::default();
        let (_, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);
        let mut configured = limits();
        configured.fleet_budget = 100;
        configured.recipient_cap = 1_000;
        configured.recipient_fleet_budget = 1_000;
        client.set_limits(&configured);

        assert!(client.check_and_record(&bot, &recipient, &60));
        assert!(client.check_and_record(&bot, &recipient, &40));
        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &1),
            Err(Ok(Error::FleetBudgetExceeded))
        );

        env.ledger().set_sequence_number(configured.epoch_ledgers);
        assert!(client.check_and_record(&bot, &recipient, &1));
        assert_eq!(
            client.get_epoch_state(),
            EpochState {
                epoch: 1,
                used: 1,
                recipient_used: 0,
            }
        );
    }

    #[test]
    fn ten_bots_bursting_to_one_fresh_recipient_stays_within_recipient_cap() {
        let env = Env::default();
        let (_, _, _, _, client) = setup(&env);
        let recipient = Address::generate(&env);

        for index in 0..10 {
            let bot = Address::generate(&env);
            if index < 2 {
                assert!(client.check_and_record(&bot, &recipient, &10));
            } else {
                assert_eq!(
                    client.try_check_and_record(&bot, &recipient, &10),
                    Err(Ok(Error::RecipientLimitExceeded))
                );
            }
        }

        assert_eq!(client.get_epoch_state().used, 20);
    }

    #[test]
    fn five_small_payments_to_one_fresh_recipient_are_bounded_by_warmup_cap() {
        let env = Env::default();
        let (_, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);

        for _ in 0..5 {
            assert!(client.check_and_record(&bot, &recipient, &4));
        }
        assert_eq!(client.get_epoch_state().used, 20);
        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &1),
            Err(Ok(Error::RecipientLimitExceeded))
        );
    }

    #[test]
    fn fresh_recipient_payments_are_bounded_by_fleet_budget() {
        let env = Env::default();
        let (_, _, _, bot, client) = setup(&env);

        for _ in 0..10 {
            let recipient = Address::generate(&env);
            assert!(client.check_and_record(&bot, &recipient, &10));
        }

        let last_recipient = Address::generate(&env);
        assert_eq!(
            client.try_check_and_record(&bot, &last_recipient, &1),
            Err(Ok(Error::RecipientFleetLimitExceeded))
        );
        assert_eq!(client.get_epoch_state().recipient_used, 100);
    }

    #[test]
    fn fleet_pause_expires_at_its_deadline() {
        let env = Env::default();
        let (contract_id, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);
        client.tighten(&2);
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id,
                    (symbol_short!("PAUSE"), symbol_short!("FLEET")).into_val(&env),
                    (2u32, 4u32).into_val(&env)
                )
            ]
        );
        assert_eq!(
            client.get_fleet_pause(),
            Some(Pause {
                expires_at: 2,
                cooldown_until: 4
            })
        );

        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &1),
            Err(Ok(Error::FleetPaused))
        );
        env.ledger().set_sequence_number(2);
        assert_eq!(client.get_fleet_pause(), None);
        assert!(client.check_and_record(&bot, &recipient, &1));
    }

    #[test]
    fn bot_pause_expires_at_its_deadline() {
        let env = Env::default();
        let (contract_id, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);
        client.tighten_bot(&bot, &2);
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id,
                    (symbol_short!("PAUSE"), symbol_short!("BOT"), bot.clone()).into_val(&env),
                    (2u32, 4u32).into_val(&env)
                )
            ]
        );
        assert_eq!(
            client.get_bot_pause(&bot),
            Some(Pause {
                expires_at: 2,
                cooldown_until: 4
            })
        );

        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &1),
            Err(Ok(Error::BotPaused))
        );
        env.ledger().set_sequence_number(2);
        assert_eq!(client.get_bot_pause(&bot), None);
        assert!(client.check_and_record(&bot, &recipient, &1));
    }

    #[test]
    fn alarm_duration_is_positive_and_bounded() {
        let env = Env::default();
        let (contract_id, _, _, _, client) = setup(&env);

        assert_eq!(client.try_tighten(&0), Err(Ok(Error::InvalidDuration)));
        assert_eq!(
            client.try_tighten(&(MAX_ALARM_DURATION_LEDGERS + 1)),
            Err(Ok(Error::InvalidDuration))
        );
        assert_eq!(
            client.try_tighten_bot(&Address::generate(&env), &(MAX_ALARM_DURATION_LEDGERS + 1)),
            Err(Ok(Error::InvalidDuration))
        );
        assert_eq!(
            client.try_block_new_recipients(&(MAX_ALARM_DURATION_LEDGERS + 1)),
            Err(Ok(Error::InvalidDuration))
        );
        client.tighten(&MAX_ALARM_DURATION_LEDGERS);
        assert_eq!(
            env.as_contract(&contract_id, || {
                env.storage().instance().get::<Key, Pause>(&Key::FleetPause)
            }),
            Some(Pause {
                expires_at: MAX_ALARM_DURATION_LEDGERS,
                cooldown_until: MAX_ALARM_DURATION_LEDGERS * 2,
            })
        );
    }

    #[test]
    fn alarm_cooldown_is_enforced_and_survives_owner_loosening() {
        let env = Env::default();
        let (_, _, _, bot, client) = setup(&env);

        client.tighten(&2);
        client.loosen();
        assert_eq!(
            client.try_tighten_bot(&bot, &1),
            Err(Ok(Error::CooldownActive))
        );
        env.ledger().set_sequence_number(3);
        assert_eq!(
            client.try_block_new_recipients(&1),
            Err(Ok(Error::CooldownActive))
        );
        env.ledger().set_sequence_number(4);
        client.tighten_bot(&bot, &1);
    }

    #[test]
    fn alarm_can_tighten_a_bot_during_an_automatic_pause() {
        let env = Env::default();
        let (contract_id, _, _, bot, client) = setup(&env);
        let recipient = Address::generate(&env);

        assert_eq!(
            client.try_check_and_record(&bot, &recipient, &101),
            Ok(Ok(false))
        );
        client.tighten_bot(&bot, &10);
        assert_eq!(
            env.as_contract(&contract_id, || {
                env.storage()
                    .persistent()
                    .get::<Key, Pause>(&Key::BotPause(bot))
            }),
            Some(Pause {
                expires_at: 10,
                cooldown_until: 20,
            })
        );
    }

    #[test]
    fn block_new_recipients_expires_and_only_blocks_unseen_recipients() {
        let env = Env::default();
        let (contract_id, _, _, bot, client) = setup(&env);
        let existing_recipient = Address::generate(&env);
        let new_recipient = Address::generate(&env);
        assert!(client.check_and_record(&bot, &existing_recipient, &1));

        client.block_new_recipients(&2);
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id.clone(),
                    (symbol_short!("PAUSE"), symbol_short!("NEWRECIP")).into_val(&env),
                    (2u32, 4u32).into_val(&env)
                )
            ]
        );
        assert!(client.check_and_record(&bot, &existing_recipient, &1));
        assert_eq!(
            client.try_check_and_record(&bot, &new_recipient, &1),
            Err(Ok(Error::NewRecipientsBlocked))
        );
        env.ledger().set_sequence_number(2);
        assert!(client.check_and_record(&bot, &new_recipient, &1));
    }

    #[test]
    fn alarm_cannot_loosen_or_change_limits_but_owner_can() {
        let env = Env::default();
        let owner = Address::generate(&env);
        let alarm = Address::generate(&env);
        let bot = Address::generate(&env);
        let contract_id = env.register(GuardContract, ());
        let client = GuardContractClient::new(&env, &contract_id);
        let configured = limits();

        call_as!(
            &client,
            &contract_id,
            &owner,
            "initialize",
            (owner.clone(), alarm.clone(), configured.clone()).into_val(&env),
            |client: &GuardContractClient<'_>| client.initialize(&owner, &alarm, &configured)
        );
        call_as!(
            &client,
            &contract_id,
            &alarm,
            "tighten",
            (10u32,).into_val(&env),
            |client: &GuardContractClient<'_>| client.tighten(&10)
        );
        env.ledger().set_sequence_number(20);
        call_as!(
            &client,
            &contract_id,
            &alarm,
            "tighten_bot",
            (bot.clone(), 10u32).into_val(&env),
            |client: &GuardContractClient<'_>| client.tighten_bot(&bot, &10)
        );
        env.ledger().set_sequence_number(40);
        call_as!(
            &client,
            &contract_id,
            &alarm,
            "block_new_recipients",
            (10u32,).into_val(&env),
            |client: &GuardContractClient<'_>| client.block_new_recipients(&10)
        );

        assert!(call_as!(
            &client,
            &contract_id,
            &alarm,
            "loosen",
            ().into_val(&env),
            |client: &GuardContractClient<'_>| client.try_loosen()
        )
        .is_err());
        assert!(call_as!(
            &client,
            &contract_id,
            &alarm,
            "allow_new_recipients",
            ().into_val(&env),
            |client: &GuardContractClient<'_>| client.try_allow_new_recipients()
        )
        .is_err());

        let updated = Limits {
            fleet_budget: 400,
            ..configured.clone()
        };
        assert!(call_as!(
            &client,
            &contract_id,
            &alarm,
            "set_limits",
            (updated.clone(),).into_val(&env),
            |client: &GuardContractClient<'_>| client.try_set_limits(&updated)
        )
        .is_err());
        assert_eq!(client.get_limits(), configured);

        call_as!(
            &client,
            &contract_id,
            &owner,
            "loosen",
            ().into_val(&env),
            |client: &GuardContractClient<'_>| client.loosen()
        );
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id.clone(),
                    (symbol_short!("LOOSEN"), symbol_short!("FLEET")).into_val(&env),
                    symbol_short!("OK").into_val(&env)
                )
            ]
        );
        call_as!(
            &client,
            &contract_id,
            &owner,
            "loosen_bot",
            (bot.clone(),).into_val(&env),
            |client: &GuardContractClient<'_>| client.loosen_bot(&bot)
        );
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id.clone(),
                    (symbol_short!("LOOSEN"), symbol_short!("BOT"), bot.clone()).into_val(&env),
                    symbol_short!("OK").into_val(&env)
                )
            ]
        );
        call_as!(
            &client,
            &contract_id,
            &owner,
            "allow_new_recipients",
            ().into_val(&env),
            |client: &GuardContractClient<'_>| client.allow_new_recipients()
        );
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id.clone(),
                    (symbol_short!("LOOSEN"), symbol_short!("NEWRECIP")).into_val(&env),
                    symbol_short!("OK").into_val(&env)
                )
            ]
        );
        call_as!(
            &client,
            &contract_id,
            &owner,
            "set_limits",
            (updated.clone(),).into_val(&env),
            |client: &GuardContractClient<'_>| client.set_limits(&updated)
        );
        assert_eq!(
            env.events().all(),
            soroban_sdk::vec![
                &env,
                (
                    contract_id.clone(),
                    (symbol_short!("LIMITS"),).into_val(&env),
                    updated.clone().into_val(&env)
                )
            ]
        );
        assert_eq!(client.get_limits(), updated);
        assert_eq!(
            env.as_contract(&contract_id, || {
                env.storage().instance().get::<Key, Pause>(&Key::FleetPause)
            }),
            None
        );
        assert_eq!(
            env.as_contract(&contract_id, || {
                env.storage()
                    .persistent()
                    .get::<Key, Pause>(&Key::BotPause(bot))
            }),
            None
        );
        assert_eq!(
            env.as_contract(&contract_id, || {
                env.storage()
                    .instance()
                    .get::<Key, Pause>(&Key::NewRecipientPause)
            }),
            None
        );
    }
}
