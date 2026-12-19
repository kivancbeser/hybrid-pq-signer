//! # Function-guard policy (EXPERIMENTAL, v0.3.0; experimental testnet deployment, not audited)
//!
//! A policy for OpenZeppelin `stellar-accounts` 0.8 smart accounts. Install it on a context rule
//! scoped to one contract (`ContextRuleType::CallContract(target)`). The rule can then authorize
//! only calls to the listed functions of `target`, and (optionally) only when the first argument is
//! the account itself.
//!
//! Intended use in Hybrid PQ Signer: an **emergency rule** whose only signer is the owner's
//! everyday passkey and whose target is the agent policy, limited to `suspend` and `revoke`. The
//! passkey alone can then stop every agent at once or revoke one, but it cannot resume, loosen a
//! limit or change any other rule: those still need the hybrid (passkey + ML-DSA) admin rule.
//! "Tighten-only" actions need less authorization than "loosen" actions.
//!
//! Why a separate contract: Soroban forbids contract re-entry, so the agent policy cannot be the
//! policy that guards calls into itself (`agent_policy.suspend -> account.__check_auth ->
//! agent_policy.enforce` would re-enter).
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractimpl, contracttype, panic_with_error, Address, Env, Symbol,
    TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

#[cfg(test)]
mod test;

pub const MAX_FUNCTIONS: u32 = 8;

const DAY_IN_LEDGERS: u32 = 17280;
const TTL_EXTEND: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND - DAY_IN_LEDGERS;

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct GuardParams {
    /// The only contract the rule may call. Must equal the rule's `CallContract` address.
    pub target: Address,
    /// The only functions the rule may call (1..=8, no duplicates).
    pub functions: Vec<Symbol>,
    /// When true, the first argument of the call must be the smart account itself.
    pub first_arg_is_account: bool,
}

#[contracttype]
enum Key {
    Rule(Address, u32),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum GuardError {
    NotInstalled = 5300,
    AlreadyInstalled = 5301,
    InvalidParams = 5302,
    RuleMustTargetContract = 5303,
    NotAllowed = 5304,
    MissingSigner = 5305,
}

#[contract]
pub struct FnGuardPolicy;

#[contractimpl]
impl Policy for FnGuardPolicy {
    type AccountParams = GuardParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        // OZ skips its "all signers present" check when a rule has policies: do it here.
        if context_rule.signers.is_empty() || authenticated_signers.len() != context_rule.signers.len() {
            panic_with_error!(e, GuardError::MissingSigner);
        }
        for s in context_rule.signers.iter() {
            if !authenticated_signers.contains(&s) {
                panic_with_error!(e, GuardError::MissingSigner);
            }
        }
        let p = params(e, &smart_account, context_rule.id);
        let Context::Contract(ContractContext { contract, fn_name, args }) = context else {
            panic_with_error!(e, GuardError::NotAllowed)
        };
        if contract != p.target || !p.functions.contains(&fn_name) {
            panic_with_error!(e, GuardError::NotAllowed);
        }
        if p.first_arg_is_account {
            let first = args.get(0).unwrap_or_else(|| panic_with_error!(e, GuardError::NotAllowed));
            let a = Address::try_from_val(e, &first).unwrap_or_else(|_| panic_with_error!(e, GuardError::NotAllowed));
            if a != smart_account {
                panic_with_error!(e, GuardError::NotAllowed);
            }
        }
    }

    fn install(e: &Env, p: GuardParams, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        if p.functions.is_empty() || p.functions.len() > MAX_FUNCTIONS {
            panic_with_error!(e, GuardError::InvalidParams);
        }
        for (i, f) in p.functions.iter().enumerate() {
            if p.functions.first_index_of(&f) != Some(i as u32) {
                panic_with_error!(e, GuardError::InvalidParams);
            }
        }
        if context_rule.context_type != ContextRuleType::CallContract(p.target.clone()) {
            panic_with_error!(e, GuardError::RuleMustTargetContract);
        }
        let key = Key::Rule(smart_account, context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(e, GuardError::AlreadyInstalled);
        }
        e.storage().persistent().set(&key, &p);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = Key::Rule(smart_account, context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(e, GuardError::NotInstalled);
        }
        e.storage().persistent().remove(&key);
    }
}

#[contractimpl]
impl FnGuardPolicy {
    pub fn get_params(e: Env, smart_account: Address, context_rule_id: u32) -> GuardParams {
        params(&e, &smart_account, context_rule_id)
    }
}

fn params(e: &Env, account: &Address, id: u32) -> GuardParams {
    let key = Key::Rule(account.clone(), id);
    let p: GuardParams = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, GuardError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    p
}
