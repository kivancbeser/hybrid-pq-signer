//! # Dual-limit policy (v0.2.0, separately versioned; does not replace the deployed USD tier policy)
//!
//! A policy for OpenZeppelin `stellar-accounts` 0.8 smart accounts. Install it on context rules
//! scoped to one token each (`ContextRuleType::CallContract(token)`) whose signers are the
//! everyday (classical) signer, e.g. a passkey. A classical-only `transfer` through such a rule
//! passes only if it satisfies BOTH limits:
//!
//! 1. **Shared USD allowance**: the account's cumulative USD value spent in the last 24 hours,
//!    across every supported asset, stays within `daily_limit_usd`. Priced on-chain by a
//!    Reflector (SEP-40) feed.
//! 2. **Per-token unit cap**: the cumulative amount of *this token* (in its smallest units) spent
//!    in the last 24 hours stays within `daily_limit_units`. This cap does not depend on the
//!    oracle, so a wrong (too low) price cannot raise it.
//!
//! If either limit would be exceeded the policy refuses, and the payment has to go through a
//! stronger rule (passkey + ML-DSA in the intended setup).
//!
//! Fail-closed choices:
//! - Only `transfer(from = this account, to, amount >= 0)` on the configured token is accepted.
//! - Every signer of the rule must have signed (OZ skips that check when a rule has policies).
//! - A missing, non-positive, future-dated or stale price rejects the payment, and so does a
//!   price outside the configured sanity band `[min_price_usd, max_price_usd]`. In particular a
//!   stablecoin is never assumed to be worth exactly 1 USD: it is priced by the oracle and refused
//!   when it leaves its band.
//! - Install refuses a token whose decimals differ from the parameters and an oracle that has no
//!   price for the configured asset, so an asset-to-feed mapping must exist before it can be used.
//! - Checked integer arithmetic everywhere; any overflow rejects the payment.
//!
//! Rounding and boundaries (explicit):
//! - USD value = ceil(amount × price / 10^(token_decimals + oracle_decimals − 7)); i.e. rounded
//!   **up**, so splitting a payment can only cost more allowance, never less.
//! - Unit amounts are exact integers (no rounding).
//! - A payment that brings a total to exactly its limit passes; one unit (or one 10⁻⁷ USD) more
//!   is refused.
//! - The window is rolling by ledger timestamp: a spend at time t counts until t + 24 h; at
//!   exactly t + 24 h it no longer counts.
//! - Price age: accepted while `now − timestamp ≤ max_price_age`; refused when greater.
//!
//! Splitting and concurrency: both budgets are stored per account (the unit budget per account
//! and token) and updated by every accepted spend, so splitting across transactions, rules, a
//! batch or (for USD) assets does not reset or multiply them. Soroban executes transactions that
//! write the same ledger entry one after another, so concurrent payments are each checked against
//! the totals left by the previous one.
//!
//! Storage: entries are persistent and their TTL is extended on every use. Persistent entries are
//! never deleted: an archived entry is restored when a transaction touches it (CAP-0066,
//! automatic restoration since Protocol 23), so archival cannot reset a budget or drop a rule.
//!
//! Known limits: payments within the limits are protected only by the classical signer, so they
//! are **not** post-quantum protected; the oracle is trusted within its sanity band; resetting the
//! budgets (uninstalling every rule) requires the account's admin authorization.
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

/// Version of this policy's interface and semantics.
pub const POLICY_VERSION: u32 = 2;
/// USD amounts in this contract have 7 decimals (1 USD = 10_000_000).
pub const USD_DECIMALS: u32 = 7;
pub const WINDOW_SECONDS: u64 = 24 * 60 * 60;
/// Maximum spends kept in the shared 24 h history (and therefore per token).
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
pub struct DualLimitParams {
    /// Reflector feed quoted in USD.
    pub oracle: Address,
    /// The token contract this rule may move. Must equal the rule's `CallContract` address.
    pub token: Address,
    /// How the oracle names this token, e.g. `Other("XLM")` or `Other("USDC")`.
    pub asset: Asset,
    pub token_decimals: u32,
    /// Shared rolling 24 h limit in USD (7 decimals). Must be the same for every rule of an account.
    pub daily_limit_usd: i128,
    /// Rolling 24 h limit for this token in its smallest units. Must be the same for every rule of
    /// the account that targets this token.
    pub daily_limit_units: i128,
    /// Oldest acceptable price, in seconds (1..=3600).
    pub max_price_age: u64,
    /// Inclusive sanity band for the oracle price, USD with 7 decimals (0 < min <= max).
    pub min_price_usd: i128,
    pub max_price_usd: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct RuleConfig {
    pub oracle: Address,
    pub token: Address,
    pub asset: Asset,
    pub token_decimals: u32,
    pub max_price_age: u64,
    pub min_price_usd: i128,
    pub max_price_usd: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Spend {
    pub timestamp: u64,
    pub value: i128,
}

/// A rolling 24 h budget: USD (shared) or units of one token.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Budget {
    pub limit: i128,
    pub rules: u32,
    pub history: Vec<Spend>,
    pub spent: i128,
}

#[contracttype]
enum Key {
    Rule(Address, u32),
    Usd(Address),
    Units(Address, Address),
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum DualLimitError {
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
    UnitLimitExceeded = 5114,
    PriceOutOfBounds = 5115,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct DualSpent {
    #[topic]
    pub smart_account: Address,
    #[topic]
    pub token: Address,
    pub context_rule_id: u32,
    pub amount: i128,
    pub usd: i128,
    pub spent_usd_24h: i128,
    pub spent_units_24h: i128,
}

// ---------------------------------------------------------------- contract

#[contract]
pub struct DualLimitPolicy;

#[contractimpl]
impl Policy for DualLimitPolicy {
    type AccountParams = DualLimitParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        // Only the account itself (from its __check_auth) may consume its budgets.
        smart_account.require_auth();

        // OZ skips its "all signers present" check when a rule has policies: do it here.
        if context_rule.signers.is_empty() || authenticated_signers.len() != context_rule.signers.len() {
            panic_with_error!(e, DualLimitError::MissingSigner);
        }
        for s in context_rule.signers.iter() {
            if !authenticated_signers.contains(&s) {
                panic_with_error!(e, DualLimitError::MissingSigner);
            }
        }

        let cfg = rule_config(e, &smart_account, context_rule.id);
        let amount = transfer_amount(e, &context, &cfg.token, &smart_account);
        if amount == 0 {
            return; // moves nothing
        }
        let now = e.ledger().timestamp();

        // 1. Per-token unit cap: independent of the oracle.
        let ukey = Key::Units(smart_account.clone(), cfg.token.clone());
        let mut units = load(e, &ukey);
        evict(e, &mut units, now);
        let units_total = add(e, units.spent, amount);
        if units_total > units.limit {
            panic_with_error!(e, DualLimitError::UnitLimitExceeded);
        }

        // 2. Shared USD allowance, priced by the oracle (fail closed on any price problem).
        let usd = usd_value(e, &cfg, amount);
        let bkey = Key::Usd(smart_account.clone());
        let mut budget = load(e, &bkey);
        evict(e, &mut budget, now);
        let usd_total = add(e, budget.spent, usd);
        if usd_total > budget.limit {
            panic_with_error!(e, DualLimitError::DailyLimitExceeded);
        }
        if budget.history.len() >= MAX_HISTORY || units.history.len() >= MAX_HISTORY {
            panic_with_error!(e, DualLimitError::HistoryFull);
        }

        budget.history.push_back(Spend { timestamp: now, value: usd });
        budget.spent = usd_total;
        units.history.push_back(Spend { timestamp: now, value: amount });
        units.spent = units_total;
        e.storage().persistent().set(&bkey, &budget);
        e.storage().persistent().set(&ukey, &units);

        DualSpent {
            smart_account,
            token: cfg.token,
            context_rule_id: context_rule.id,
            amount,
            usd,
            spent_usd_24h: usd_total,
            spent_units_24h: units_total,
        }
        .publish(e);
    }

    fn install(e: &Env, p: DualLimitParams, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();

        if p.daily_limit_usd <= 0
            || p.daily_limit_units <= 0
            || p.token_decimals > 18
            || p.max_price_age == 0
            || p.max_price_age > MAX_PRICE_AGE_LIMIT
            || p.min_price_usd <= 0
            || p.min_price_usd > p.max_price_usd
        {
            panic_with_error!(e, DualLimitError::InvalidParams);
        }
        if context_rule.context_type != ContextRuleType::CallContract(p.token.clone()) {
            panic_with_error!(e, DualLimitError::RuleMustTargetToken);
        }
        // The token's decimals must match the chain: a wrong value would misprice every payment.
        if soroban_sdk::token::TokenClient::new(e, &p.token).decimals() != p.token_decimals {
            panic_with_error!(e, DualLimitError::InvalidParams);
        }
        let oracle = PriceOracleClient::new(e, &p.oracle);
        if oracle.decimals() > 18 {
            panic_with_error!(e, DualLimitError::InvalidParams);
        }
        // The asset-to-feed mapping must exist now (a typo or an unsupported asset fails here).
        if oracle.lastprice(&p.asset).is_none() {
            panic_with_error!(e, DualLimitError::PriceUnavailable);
        }

        let rkey = Key::Rule(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&rkey) {
            panic_with_error!(e, DualLimitError::AlreadyInstalled);
        }
        join(e, &Key::Usd(smart_account.clone()), p.daily_limit_usd);
        join(e, &Key::Units(smart_account.clone(), p.token.clone()), p.daily_limit_units);
        e.storage().persistent().set(
            &rkey,
            &RuleConfig {
                oracle: p.oracle,
                token: p.token,
                asset: p.asset,
                token_decimals: p.token_decimals,
                max_price_age: p.max_price_age,
                min_price_usd: p.min_price_usd,
                max_price_usd: p.max_price_usd,
            },
        );
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let rkey = Key::Rule(smart_account.clone(), context_rule.id);
        let cfg: RuleConfig = e
            .storage()
            .persistent()
            .get(&rkey)
            .unwrap_or_else(|| panic_with_error!(e, DualLimitError::NotInstalled));
        e.storage().persistent().remove(&rkey);
        leave(e, &Key::Usd(smart_account.clone()));
        leave(e, &Key::Units(smart_account, cfg.token));
    }
}

#[contractimpl]
impl DualLimitPolicy {
    pub fn version(_e: Env) -> u32 {
        POLICY_VERSION
    }

    /// The account's shared USD budget with entries older than 24 h removed (read-only view).
    pub fn get_budget(e: Env, smart_account: Address) -> Budget {
        let mut b = load(&e, &Key::Usd(smart_account));
        evict(&e, &mut b, e.ledger().timestamp());
        b
    }

    /// The account's unit budget for `token` with entries older than 24 h removed.
    pub fn get_unit_budget(e: Env, smart_account: Address, token: Address) -> Budget {
        let mut b = load(&e, &Key::Units(smart_account, token));
        evict(&e, &mut b, e.ledger().timestamp());
        b
    }

    /// USD (7 decimals) the classical signer may still spend now, across all assets.
    pub fn remaining_usd(e: Env, smart_account: Address) -> i128 {
        let b = Self::get_budget(e, smart_account);
        b.limit - b.spent
    }

    /// Units of `token` the classical signer may still spend now (the USD limit applies too).
    pub fn remaining_units(e: Env, smart_account: Address, token: Address) -> i128 {
        let b = Self::get_unit_budget(e, smart_account, token);
        b.limit - b.spent
    }

    pub fn get_rule_config(e: Env, smart_account: Address, context_rule_id: u32) -> RuleConfig {
        rule_config(&e, &smart_account, context_rule_id)
    }

    /// The USD value (7 decimals, rounded up) the policy would charge for `amount` now.
    pub fn quote_usd(e: Env, smart_account: Address, context_rule_id: u32, amount: i128) -> i128 {
        let cfg = rule_config(&e, &smart_account, context_rule_id);
        if amount < 0 {
            panic_with_error!(&e, DualLimitError::NegativeAmount);
        }
        usd_value(&e, &cfg, amount)
    }
}

// ---------------------------------------------------------------- helpers

fn add(e: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b).unwrap_or_else(|| overflow(e))
}

fn rule_config(e: &Env, account: &Address, id: u32) -> RuleConfig {
    let key = Key::Rule(account.clone(), id);
    let c: RuleConfig = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, DualLimitError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    c
}

fn load(e: &Env, key: &Key) -> Budget {
    let b: Budget = e
        .storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(e, DualLimitError::NotInstalled));
    e.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
    b
}

/// Adds a rule to a budget, creating it or checking that its limit matches.
fn join(e: &Env, key: &Key, limit: i128) {
    let b = match e.storage().persistent().get::<_, Budget>(key) {
        Some(mut b) => {
            if b.limit != limit {
                panic_with_error!(e, DualLimitError::LimitMismatch);
            }
            b.rules = b.rules.checked_add(1).unwrap_or_else(|| overflow(e));
            b
        }
        None => Budget { limit, rules: 1, history: Vec::new(e), spent: 0 },
    };
    e.storage().persistent().set(key, &b);
}

/// Removes a rule from a budget; the budget (and its history) goes away with its last rule.
fn leave(e: &Env, key: &Key) {
    let mut b = load(e, key);
    b.rules -= 1;
    if b.rules == 0 {
        e.storage().persistent().remove(key);
    } else {
        e.storage().persistent().set(key, &b);
    }
}

/// Drops spends at or before `now - 24h` and recomputes the total.
fn evict(e: &Env, b: &mut Budget, now: u64) {
    let cutoff = now.saturating_sub(WINDOW_SECONDS);
    let mut kept = Vec::new(e);
    let mut total: i128 = 0;
    for s in b.history.iter() {
        if now >= WINDOW_SECONDS && s.timestamp <= cutoff {
            continue;
        }
        total = add(e, total, s.value);
        kept.push_back(s);
    }
    b.history = kept;
    b.spent = total;
}

/// Accepts only `token.transfer(account, to, amount)`; returns `amount`.
fn transfer_amount(e: &Env, context: &Context, token: &Address, account: &Address) -> i128 {
    let Context::Contract(ContractContext { contract, fn_name, args }) = context else {
        panic_with_error!(e, DualLimitError::NotAllowed)
    };
    if contract != token || *fn_name != symbol_short!("transfer") || args.len() != 3 {
        panic_with_error!(e, DualLimitError::NotAllowed);
    }
    let from = Address::try_from_val(e, &args.get_unchecked(0))
        .unwrap_or_else(|_| panic_with_error!(e, DualLimitError::NotAllowed));
    if from != *account {
        panic_with_error!(e, DualLimitError::NotAllowed);
    }
    let amount = i128::try_from_val(e, &args.get_unchecked(2))
        .unwrap_or_else(|_| panic_with_error!(e, DualLimitError::NotAllowed));
    if amount < 0 {
        panic_with_error!(e, DualLimitError::NegativeAmount);
    }
    amount
}

/// `amount` priced in USD with 7 decimals, rounded up. Rejects missing, bad, stale or out-of-band prices.
fn usd_value(e: &Env, cfg: &RuleConfig, amount: i128) -> i128 {
    let oracle = PriceOracleClient::new(e, &cfg.oracle);
    let oracle_decimals = oracle.decimals();
    if oracle_decimals > 18 {
        panic_with_error!(e, DualLimitError::InvalidPrice);
    }
    let p = oracle
        .lastprice(&cfg.asset)
        .unwrap_or_else(|| panic_with_error!(e, DualLimitError::PriceUnavailable));
    if p.price <= 0 {
        panic_with_error!(e, DualLimitError::InvalidPrice);
    }
    let now = e.ledger().timestamp();
    if p.timestamp > now || now - p.timestamp > cfg.max_price_age {
        panic_with_error!(e, DualLimitError::StalePrice);
    }
    // Sanity band, compared exactly by cross-multiplication: price / 10^d vs bound / 10^7.
    let scale_p = 10i128.checked_pow(USD_DECIMALS).unwrap_or_else(|| overflow(e));
    let scale_b = 10i128.checked_pow(oracle_decimals).unwrap_or_else(|| overflow(e));
    let lhs = p.price.checked_mul(scale_p).unwrap_or_else(|| panic_with_error!(e, DualLimitError::PriceOutOfBounds));
    let lo = cfg.min_price_usd.checked_mul(scale_b).unwrap_or_else(|| overflow(e));
    let hi = cfg.max_price_usd.checked_mul(scale_b).unwrap_or_else(|| overflow(e));
    if lhs < lo || lhs > hi {
        panic_with_error!(e, DualLimitError::PriceOutOfBounds);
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
    panic_with_error!(e, DualLimitError::Overflow)
}
