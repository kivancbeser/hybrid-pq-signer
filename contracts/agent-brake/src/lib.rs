//! # Agent brake (EXPERIMENTAL, v0.3.0; testnet only, not audited)
//!
//! A tighten-only switch for `agent-policy` (review N3). The passkey-only emergency rule of a smart
//! account is scoped to THIS contract (`ContextRuleType::CallContract(agent_brake)`), not to the agent
//! policy. This contract has only two state-changing functions, both of which can only reduce what
//! agents may do:
//! - `suspend(account)`: bumps the account's suspension epoch; every agent of the account stops until
//!   the owner resumes them **in agent-policy** with the hybrid admin rule.
//! - `revoke(account, rule)`: permanently marks one agent rule as revoked.
//!
//! There is deliberately no `resume`, no limit setter and no way to clear a revocation. So even if a
//! policy is removed from the emergency rule, the passkey alone still cannot loosen anything: the
//! structural fix for "detaching fn-guard lets the passkey resume agents".
#![no_std]

use soroban_sdk::{contract, contractevent, contractimpl, contracttype, Address, Env};

#[cfg(test)]
mod test;

const TTL_THRESHOLD: u32 = 100_000;
const TTL_EXTEND: u32 = 500_000;

#[contracttype]
#[derive(Clone)]
enum Key {
    Epoch(Address),
    Revoked(Address, u32),
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrakeSuspended {
    #[topic]
    pub smart_account: Address,
    pub epoch: u32,
}

#[contractevent]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct BrakeRevoked {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contract]
pub struct AgentBrake;

#[contractimpl]
impl AgentBrake {
    /// Stops every agent of `smart_account` (tighten-only).
    pub fn suspend(e: Env, smart_account: Address) {
        smart_account.require_auth();
        let k = Key::Epoch(smart_account.clone());
        let epoch = e.storage().persistent().get::<_, u32>(&k).unwrap_or(0).checked_add(1).expect("epoch overflow");
        e.storage().persistent().set(&k, &epoch);
        e.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
        BrakeSuspended { smart_account, epoch }.publish(&e);
    }

    /// Permanently disables the agent of one context rule (tighten-only; cannot be undone here).
    pub fn revoke(e: Env, smart_account: Address, context_rule_id: u32) {
        smart_account.require_auth();
        let k = Key::Revoked(smart_account.clone(), context_rule_id);
        e.storage().persistent().set(&k, &true);
        e.storage().persistent().extend_ttl(&k, TTL_THRESHOLD, TTL_EXTEND);
        BrakeRevoked { smart_account, context_rule_id }.publish(&e);
    }

    /// (suspension epoch of the account, whether the rule was revoked here). Read by agent-policy.
    pub fn state(e: Env, smart_account: Address, context_rule_id: u32) -> (u32, bool) {
        let epoch = e.storage().persistent().get::<_, u32>(&Key::Epoch(smart_account.clone())).unwrap_or(0);
        (epoch, e.storage().persistent().has(&Key::Revoked(smart_account, context_rule_id)))
    }

    pub fn epoch(e: Env, smart_account: Address) -> u32 {
        e.storage().persistent().get::<_, u32>(&Key::Epoch(smart_account)).unwrap_or(0)
    }
}
