//! # USD tier policy
//!
//! A policy for OpenZeppelin `stellar-accounts` 0.8 smart accounts. Install it on a context rule
//! scoped to one token (`ContextRuleType::CallContract(token)`) whose signers are the everyday
//! signer (for example a passkey). That rule can then authorize `transfer` calls on that token
//! only while the account's **cumulative USD value spent in the last 24 hours** stays within a
//! daily limit. The USD value is priced on-chain by a Reflector (SEP-40) oracle.
//!
//! Everything else the account does (larger payments, other functions such as `approve`, other
//! contracts, and all admin operations such as signer, rule and policy changes or upgrades) does
//! not match this rule and falls through to the account's other rules. In the intended setup that
//! is a `Default` rule with no policy whose signers are the passkey **and** an ML-DSA key, so it
//! needs both signatures. This contract does not create that rule; see the README.
//!
//! Fail-closed choices:
//! - Only `transfer(from = this account, to, amount)` on the configured token is accepted.
//! - Every signer of the rule must have signed (OZ passes the matched signers; with a policy
//!   installed OZ does not check this itself).
//! - A missing, non-positive, future-dated or stale price rejects the payment.
//! - USD values are rounded **up**; any arithmetic overflow rejects the payment.
//! - The budget is shared by every rule of the account that uses this policy, so splitting a
//!   payment across transactions, tokens, rules or a batch does not reset or multiply it.
//! - The 24-hour window is rolling (by ledger timestamp), not a calendar day, so there is no
//!   boundary at which twice the limit can be spent back to back.
//!
//! Known limits (documented, not solved here): payments within the limit are protected only by
//! the everyday signer, so they are **not** post-quantum protected; the oracle is trusted.
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, Address, Env, Symbol, TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{ContextRule, ContextRuleType, Signer},
};

#[cfg(test)]
mod test;

/// USD amounts in this contract have 7 decimals (1 USD = 10_000_000).
pub const USD_DECIMALS: u32 = 7;
pub const WINDOW_SECONDS: u64 = 24 * 60 * 60;
pub const MAX_HISTORY: u32 = 64;
pub const MAX_PRICE_AGE_LIMIT: u64 = 3600;

const DAY_IN_LEDGERS: u32 = 17280;
const TTL_EXTEND: u32 = 30 * DAY_IN_LEDGERS;
const TTL_THRESHOLD: u32 = TTL_EXTEND - DAY_IN_LEDGERS;

// ---------------------------------------------------------------- Reflector (SEP-40) interface

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contractclient(name = "PriceOracleClient")]
pub trait PriceOracle {
    fn decimals(e: Env) -> u32;
    fn lastprice(e: Env, asset: Asset) -> Option<PriceData>;
}

// ---------------------------------------------------------------- types

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct UsdTierParams {
    /// Reflector feed quoted in USD (testnet CEX/DEX feed: CCYOZJCO...RN63, base `Other("USD")`).
    pub oracle: Address,
    /// The token contract this rule may move. Must equal the rule's `CallContract` address.
    pub token: Address,
    /// How the oracle names this token, e.g. `Other("XLM")`.
    pub asset: Asset,
    pub token_decimals: u32,
    /// Rolling 24h limit in USD with 7 decimals. Must be the same for every rule of an account.
    pub daily_limit_usd: i128,
    /// Oldest acceptable price, in seconds (1..=3600).
    pub max_price_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct RuleConfig {
    pub oracle: Address,
    pub token: Address,
    pub asset: Asset,
    pub token_decimals: u32,
    pub max_price_age: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Spend {
    pub timestamp: u64,
    pub usd: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Budget {
    pub daily_limit_usd: i128,
    pub rules: u32,
    pub history: Vec<Spend>,
    pub spent_usd: i128,
}

#[contracttype]
enum Key {
    Rule(Address, u32),
    Budget(Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum UsdTierError {
    NotInstalled = 5100,
    AlreadyInstalled = 5101,
    InvalidParams = 5102,
    RuleMustTargetToken = 5103,
    LimitMismatch = 5104,
    NotAllowed = 5105,
    MissingSigner = 5106,
    PriceUnavailable = 5107,
    InvalidPrice = 5108,
    StalePrice = 5109,
    DailyLimitExceeded = 5110,
    HistoryFull = 5111,
    Overflow = 5112,
    NegativeAmount = 5113,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct UsdSpent {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub token: Address,
    pub amount: i128,
    pub usd: i128,
    pub spent_usd_24h: i128,
}

// ---------------------------------------------------------------- contract

#[contract]
pub struct UsdTierPolicy;

#[contractimpl]
impl Policy for UsdTierPolicy {
    type AccountParams = UsdTierParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        // Only the account itself (from its __check_auth) may consume its budget.
        smart_account.require_auth();

        // OZ skips its "all signers present" check when a rule has policies: do it here.
        if context_rule.signers.is_empty() || authenticated_signers.len() != context_rule.signers.len() {
            panic_with_error!(e, UsdTierError::MissingSigner);
        }
        for s in context_rule.signers.iter() {
            if !authenticated_signers.contains(&s) {
                panic_with_error!(e, UsdTierError::MissingSigner);
            }
        }

        let cfg = rule_config(e, &smart_account, context_rule.id);
        let amount = transfer_amount(e, &context, &cfg.token, &smart_account);
        if amount == 0 {
            return; // moves nothing
        }

        let usd = usd_value(e, &cfg, amount);

        let bkey = Key::Budget(smart_account.clone());
        let mut budget = budget(e, &smart_account);
        let now = e.ledger().timestamp();
        evict(e, &mut budget, now);

        let total = budget.spent_usd.checked_add(usd).unwrap_or_else(|| panic_with_error!(e, UsdTierError::Overflow));
        if total > budget.daily_limit_usd {
            panic_with_error!(e, UsdTierError::DailyLimitExceeded);
        }
        if budget.history.len() >= MAX_HISTORY {
            panic_with_error!(e, UsdTierError::HistoryFull);
        }
        budget.history.push_back(Spend { timestamp: now, usd });
        budget.spent_usd = total;
        e.storage().persistent().set(&bkey, &budget);

        UsdSpent {
            smart_account,
            context_rule_id: context_rule.id,
            token: cfg.token,
            amount,
            usd,
            spent_usd_24h: total,
        }
        .publish(e);
    }

    fn install(e: &Env, p: UsdTierParams, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();

        if p.daily_limit_usd <= 0
            || p.token_decimals > 18
            || p.max_price_age == 0
            || p.max_price_age > MAX_PRICE_AGE_LIMIT
        {
            panic_with_error!(e, UsdTierError::InvalidParams);
        }
        if context_rule.context_type != ContextRuleType::CallContract(p.token.clone()) {
            panic_with_error!(e, UsdTierError::RuleMustTargetToken);
        }
        // The token's decimals must match the chain: a wrong value would misprice every payment.
        if soroban_sdk::token::TokenClient::new(e, &p.token).decimals() != p.token_decimals {
            panic_with_error!(e, UsdTierError::InvalidParams);
        }
        // Fail early if the oracle is not a SEP-40 feed.
        let oracle_decimals = PriceOracleClient::new(e, &p.oracle).decimals();
        if oracle_decimals > 18 {
            panic_with_error!(e, UsdTierError::InvalidParams);
        }

        let rkey = Key::Rule(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&rkey) {
            panic_with_error!(e, UsdTierError::AlreadyInstalled);
        }
        let bkey = Key::Budget(smart_account.clone());
        let b = match e.storage().persistent().get::<_, Budget>(&bkey) {
            Some(mut b) => {
                if b.daily_limit_usd != p.daily_limit_usd {
                    panic_with_error!(e, UsdTierError::LimitMismatch);
                }
                b.rules += 1;
                b
            }
            None => Budget { daily_limit_usd: p.daily_limit_usd, rules: 1, history: Vec::new(e), spent_usd: 0 },
        };
        e.storage().persistent().set(&bkey, &b);
        e.storage().persistent().set(
            &rkey,
            &RuleConfig {
                oracle: p.oracle,
                token: p.token,
                asset: p.asset,
                token_decimals: p.token_decimals,
                max_price_age: p.max_price_age,
            },
        );
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let rkey = Key::Rule(smart_account.clone(), context_rule.id);
        if !e.storage().persistent().has(&rkey) {
            panic_with_error!(e, UsdTierError::NotInstalled);
        }
        e.storage().persistent().remove(&rkey);
        let bkey = Key::Budget(smart_account.clone());
        let mut b = budget(e, &smart_account);
        b.rules -= 1;
        if b.rules == 0 {
            e.storage().persistent().remove(&bkey);
        } else {
            e.storage().persistent().set(&bkey, &b);
        }
    }
}

#[contractimpl]
impl UsdTierPolicy {
    /// The account's budget with entries older than 24h already removed (read-only view).
    pub fn get_budget(e: Env, smart_account: Address) -> Budget {
        let mut b = budget(&e, &smart_account);
        evict(&e, &mut b, e.ledger().timestamp());
        b
    }

    /// USD (7 decimals) the everyday signer may still spend now.
    pub fn remaining_usd(e: Env, smart_account: Address) -> i128 {
        let b = Self::get_budget(e, smart_account);
        b.daily_limit_usd - b.spent_usd
    }

    pub fn get_rule_config(e: Env, smart_account: Address, context_rule_id: u32) -> RuleConfig {
        rule_config(&e, &smart_account, context_rule_id)
    }

    /// The USD value (7 decimals, rounded up) the policy would charge for `amount` now.
    pub fn quote_usd(e: Env, smart_account: Address, context_rule_id: u32, amount: i128) -> i128 {
        let cfg = rule_config(&e, &smart_account, context_rule_id);
        if amount < 0 {
            panic_with_error!(&e, UsdTierError::NegativeAmount);
        }
        usd_value(&e, &cfg, amount)
    }
}

// ---------------------------------------------------------------- helpers

fn rule_config(e: &Env, account: &Address, id: u32) -> RuleConfig {
    let key = Key::Rule(account.clone(), id);
    let c: RuleConfig = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, UsdTierError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    c
}

fn budget(e: &Env, account: &Address) -> Budget {
    let key = Key::Budget(account.clone());
    let b: Budget = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, UsdTierError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    b
}

/// Drops spends at or before `now - 24h`.
fn evict(e: &Env, b: &mut Budget, now: u64) {
    let cutoff = now.saturating_sub(WINDOW_SECONDS);
    let mut kept = Vec::new(e);
    let mut total: i128 = 0;
    for s in b.history.iter() {
        if now >= WINDOW_SECONDS && s.timestamp <= cutoff {
            continue;
        }
        total += s.usd;
        kept.push_back(s);
    }
    b.history = kept;
    b.spent_usd = total;
}

/// Accepts only `token.transfer(account, to, amount)`; returns `amount`.
fn transfer_amount(e: &Env, context: &Context, token: &Address, account: &Address) -> i128 {
    let Context::Contract(ContractContext { contract, fn_name, args }) = context else {
        panic_with_error!(e, UsdTierError::NotAllowed)
    };
    if contract != token || *fn_name != symbol_short!("transfer") || args.len() != 3 {
        panic_with_error!(e, UsdTierError::NotAllowed);
    }
    let from = Address::try_from_val(e, &args.get_unchecked(0))
        .unwrap_or_else(|_| panic_with_error!(e, UsdTierError::NotAllowed));
    if from != *account {
        panic_with_error!(e, UsdTierError::NotAllowed);
    }
    let amount = i128::try_from_val(e, &args.get_unchecked(2))
        .unwrap_or_else(|_| panic_with_error!(e, UsdTierError::NotAllowed));
    if amount < 0 {
        panic_with_error!(e, UsdTierError::NegativeAmount);
    }
    amount
}

/// `amount` priced in USD with 7 decimals, rounded up. Rejects missing, bad or stale prices.
fn usd_value(e: &Env, cfg: &RuleConfig, amount: i128) -> i128 {
    let oracle = PriceOracleClient::new(e, &cfg.oracle);
    let oracle_decimals = oracle.decimals();
    let p = oracle
        .lastprice(&cfg.asset)
        .unwrap_or_else(|| panic_with_error!(e, UsdTierError::PriceUnavailable));
    if p.price <= 0 {
        panic_with_error!(e, UsdTierError::InvalidPrice);
    }
    let now = e.ledger().timestamp();
    if p.timestamp > now || now - p.timestamp > cfg.max_price_age {
        panic_with_error!(e, UsdTierError::StalePrice);
    }
    let raw = amount.checked_mul(p.price).unwrap_or_else(|| overflow(e));
    let exp = cfg.token_decimals as i64 + oracle_decimals as i64 - USD_DECIMALS as i64;
    if exp >= 0 {
        let d = 10i128.checked_pow(exp as u32).unwrap_or_else(|| overflow(e));
        // ceil(raw / d) for raw >= 0
        raw / d + if raw % d == 0 { 0 } else { 1 }
    } else {
        let m = 10i128.checked_pow((-exp) as u32).unwrap_or_else(|| overflow(e));
        raw.checked_mul(m).unwrap_or_else(|| overflow(e))
    }
}

fn overflow(e: &Env) -> ! {
    panic_with_error!(e, UsdTierError::Overflow)
}
