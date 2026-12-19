#![no_std]

use soroban_sdk::{
    contract, contracterror, contractimpl, contracttype, Address, BytesN, Env,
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
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct Proposal {
    pub candidate: BytesN<32>,
    pub proposed_at: u32,
    pub execute_after: u32,
    pub antibodies_passed: bool,
    pub shadow_passed: bool,
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Key {
    Owner,
    Rollback,
    LastKnownGood,
    Proposal(BytesN<32>),
}

#[contract]
pub struct UpgradeManagerContract;

#[contractimpl]
impl UpgradeManagerContract {
    pub fn initialize(
        env: Env,
        owner: Address,
        rollback: Address,
        last_known_good: BytesN<32>,
    ) {
        if env.storage().instance().has(&Key::Owner) {
            panic!("already initialized");
        }
        owner.require_auth();
        env.storage().instance().set(&Key::Owner, &owner);
        env.storage().instance().set(&Key::Rollback, &rollback);
        env.storage().instance().set(&Key::LastKnownGood, &last_known_good);
        env.storage().instance().extend_ttl(100_000, 100_000);
    }

    pub fn propose(
        env: Env,
        candidate: BytesN<32>,
        antibodies_passed: bool,
        shadow_passed: bool,
        timelock_ledgers: u32,
    ) -> Result<(), Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        if !antibodies_passed {
            return Err(Error::AntibodiesFailed);
        }
        if !shadow_passed {
            return Err(Error::NotShadowPassed);
        }
        let now = env.ledger().sequence();
        env.storage().instance().set(
            &Key::Proposal(candidate.clone()),
            &Proposal {
                candidate,
                proposed_at: now,
                execute_after: now.saturating_add(timelock_ledgers),
                antibodies_passed,
                shadow_passed,
            },
        );
        Ok(())
    }

    pub fn execute(env: Env, candidate: BytesN<32>) -> Result<BytesN<32>, Error> {
        let owner = env.storage().instance().get::<Key, Address>(&Key::Owner).ok_or(Error::Unauthorized)?;
        owner.require_auth();
        let proposal = env
            .storage()
            .instance()
            .get::<Key, Proposal>(&Key::Proposal(candidate))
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
        env.storage().instance().set(&Key::LastKnownGood, &proposal.candidate);
        Ok(proposal.candidate)
    }

    pub fn rollback(env: Env) -> Result<BytesN<32>, Error> {
        let rollback = env.storage().instance().get::<Key, Address>(&Key::Rollback).ok_or(Error::Unauthorized)?;
        rollback.require_auth();
        let last = env
            .storage()
            .instance()
            .get::<Key, BytesN<32>>(&Key::LastKnownGood)
            .ok_or(Error::UnknownProposal)?;
        Ok(last)
    }

    pub fn get_last_known_good(env: Env) -> Result<BytesN<32>, Error> {
        env.storage()
            .instance()
            .get(&Key::LastKnownGood)
            .ok_or(Error::UnknownProposal)
    }
}

