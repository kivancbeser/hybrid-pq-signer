//! # Agent spending policy, version 8 (EXPERIMENTAL, NOT DEPLOYED, not audited)
//!
//! Same rules, limits, checks, errors and views as version 7 (`contracts/agent-policy`). Only the way spends
//! are stored differs, because storage rent is about 97% of the fee of a version 7 agent payment:
//! - **One packed record per payment** (45 bytes) instead of three map entries (240 bytes). Agent, per-token and
//!   shared totals are all computed from the same records, so they cannot disagree.
//! - The records live in **temporary** storage (half the rent rate, short lifetime). They matter for 24 hours only.
//! - **A lost record can never mean "nothing spent".** The persistent pool entry keeps the time of the last spend. If
//!   the records are missing while that time is inside the window, every payment is refused (#5229 HistoryUnavailable).
//!   Safety does not depend on ledger speed or on the lifetime setting; only availability does.
//! - The owner pays the rent of the long-lived entries when the agent is installed, not the agent at each payment. Only
//!   on the last day of a 30-day delegation can a payment pay for one more extension.
//! - While records are missing, #5229 comes before the budget errors. The views still answer (`history_available`).
//! - This is a separate contract with its own pool: an account that moves here from version 7 should remove its old agents
//!   first and wait 24 h, or start with a smaller pool, or it can spend two pools within one day.
//!
//!
//! A policy for OpenZeppelin `stellar-accounts` 0.8 smart accounts that lets an AI agent (or any
//! delegated service) spend from the account under limits the owner sets. The agent holds only its
//! own key (an OZ `Signer`, e.g. an ed25519 key behind the OZ ed25519 verifier); it never receives
//! the owner's passkey or ML-DSA key.
//!
//! ## Roles
//! - **Owner / admin**: the account's hybrid rule (passkey + ML-DSA, no policies). Adds, removes and
//!   reconfigures agent rules, resumes after a suspension, changes the shared pool limit, and pays
//!   anything the agent may not (human escalation).
//! - **Emergency (optional)**: a passkey-only rule scoped to `agent-brake` (no policy). The brake
//!   has only `suspend` and `revoke`, and this contract obeys it. Tighten-only: it can never loosen.
//!   A passkey rule scoped to THIS contract would reach `resume`/`set_pool_limit`: never add one.
//! - **Agent**: one context rule per agent whose signer is the agent key and whose policies include
//!   this contract. It can only make `transfer(account, to, amount)` calls that pass every check
//!   below. Any other call (approve, admin functions of the account, calls into this policy, other
//!   tokens, other contracts) is refused.
//!
//! ## Checks on every agent payment (all on-chain, fail closed)
//! 1. The account is not suspended; the agent is not revoked; `now < expires_at`.
//!    (OZ additionally refuses the rule after its `valid_until` ledger, which install requires.)
//! 2. Every signer of the rule signed (OZ skips that check when a rule has policies).
//! 3. The call is `transfer(from = account, to, amount >= 0)` on an allowed token.
//! 4. `to` is on the agent's recipient allow-list.
//! 5. Per-transaction caps: units of this token (#5224) and USD value (#5213).
//! 6. Rolling 24 h caps: the agent's USD total, the agent's units of this token, and the account's
//!    **shared pool** across all agents.
//!
//! USD values use a Reflector (SEP-40) feed, rounded **up** (splitting a payment can only cost more),
//! and are refused when the price is missing, non-positive, future-dated, older than `max_price_age`
//! or outside the per-token band.
//!
//! ## Budget-reset resistance (on-chain, unlike the v0.2 dual-limit policy)
//! The shared pool is **kept** when its last agent rule is removed (its history still expires after
//! 24 h), and its limit is changed in place with `set_pool_limit` without dropping history. Removing
//! and re-adding agents therefore cannot reset the pool. A new agent rule starts with an empty
//! per-agent history, but the pool still counts everything spent in the last 24 h.
//!
//! History caps: at most 16 spends per agent and 64 per account (all agents) per rolling 24 h;
//! a further payment is refused (#5217), never dropped.
//!
//! ## Install safety (review F2, F9)
//! The agent rule is safe only while this policy is attached to it. OZ `remove_policy` would leave a
//! Default rule with only the agent key and no policy, i.e. full control. Never detach this policy:
//! change an agent by removing the whole rule and adding a new one (SDK `planAgentReplace`); the
//! scanner reports a policy-less classical rule as unprotected. Installing on a rule without
//! `valid_until` is refused, which also keeps it off the (non-expiring) admin rule.
//!
//! ## Not covered
//! Payments made through the owner's hybrid rule (human-approved) do not count against agent
//! budgets. Combine with the dual-limit policy on per-token agent rules to count agent spends
//! against the owner's everyday allowance as well (tested). The oracle is trusted within its band.
#![no_std]

use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short, xdr::{FromXdr, ToXdr}, Address, Bytes, BytesN, Env, Symbol, TryFromVal, Vec,
};
use stellar_accounts::{
    policies::Policy,
    smart_account::{AuthDigestPreimage, ContextRule, ContextRuleType, Signer},
    verifiers::Verifier,
};

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_account;

pub const POLICY_VERSION: u32 = 8;
/// Most context rule ids an agent signature may cover (one per authorized context).
pub const MAX_SIG_CONTEXTS: u32 = 8;
pub const USD_DECIMALS: u32 = 7;
pub const WINDOW_SECONDS: u64 = 24 * 60 * 60;
pub const MAX_HISTORY: u32 = 64;
/// Spends one agent may record per rolling 24 h, so a single agent cannot fill the shared pool's
/// history and block the other agents (review F3).
pub const MAX_AGENT_SPENDS: u32 = 16;
/// Agents per account. MAX_AGENTS x MAX_AGENT_SPENDS = MAX_HISTORY, so at most 4 concurrent agents within
/// their own quota cannot fill the shared pool history (review N4). Replacing an agent within 24 h keeps the
/// old agent's pool entries, so after churn the pool can fill (HistoryFull, fail closed) before every agent
/// reaches its quota.
pub const MAX_AGENTS: u32 = 4;
pub const MAX_PRICE_AGE_LIMIT: u64 = 3600;
pub const MAX_TOKENS: u32 = 4;
pub const MAX_RECIPIENTS: u32 = 16;
/// Longest delegation that can be granted at once (30 days). Renewal needs the admin rule.
pub const MAX_DELEGATION_SECONDS: u64 = 30 * 24 * 60 * 60;

const DAY_IN_LEDGERS: u32 = 17280;
const TTL_EXTEND: u32 = 30 * DAY_IN_LEDGERS;
/// Long-lived entries are paid for at install. A payment tops them up only when less than a day is left.
const TTL_THRESHOLD: u32 = DAY_IN_LEDGERS;
/// Suspension, revocation and acknowledgement entries are extended at every owner action, as in version 7.
const TTL_SAFETY: u32 = 29 * DAY_IN_LEDGERS;
/// Spend records live 48 h after a write and at least 36 h (at 5 s per ledger) for a 24 h window, so they last long
/// enough down to 3.34 s per ledger. If ledgers close faster still, payments are refused, never under-counted.
const RECORDS_TTL: u32 = 2 * DAY_IN_LEDGERS;
const RECORDS_TTL_MIN: u32 = DAY_IN_LEDGERS * 3 / 2;
/// timestamp u64 | rule id u32 | token index u8 | usd i128 | units i128, big endian.
const RECORD: usize = 45;
const MAX_RECORDS_BYTES: usize = RECORD * MAX_HISTORY as usize;
/// Rule id of records whose agent was uninstalled: they count for the shared pool only (as in version 7).
const DETACHED: u32 = u32::MAX;

// ---------------------------------------------------------------- Reflector (SEP-40)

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
pub struct TokenLimit {
    pub token: Address,
    /// How the oracle names this token, e.g. `Other("XLM")`.
    pub asset: Asset,
    pub decimals: u32,
    /// Largest single payment in the token's smallest units.
    pub max_per_tx_units: i128,
    /// Rolling 24 h cap for this agent and token, in smallest units.
    pub daily_units: i128,
    /// Inclusive sanity band for the oracle price, USD with 7 decimals.
    pub min_price_usd: i128,
    pub max_price_usd: i128,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct AgentParams {
    pub oracle: Address,
    /// Oldest acceptable price in seconds (1..=3600).
    pub max_price_age: u64,
    /// Allowed tokens (1..=4, unique).
    pub tokens: Vec<TokenLimit>,
    /// Allowed recipients (1..=16, unique).
    pub recipients: Vec<Address>,
    /// Largest single payment in USD (7 decimals).
    pub max_per_tx_usd: i128,
    /// Rolling 24 h cap for this agent in USD (7 decimals).
    pub daily_limit_usd: i128,
    /// Rolling 24 h cap shared by every agent of the account (USD, 7 decimals). Used only when the
    /// pool does not exist yet; otherwise it must equal the pool's limit (change it with
    /// `set_pool_limit`).
    pub pool_limit_usd: i128,
    /// Ledger timestamp after which the agent may no longer spend.
    pub expires_at: u64,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct AgentConfig {
    pub params: AgentParams,
    pub revoked: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Spend {
    pub timestamp: u64,
    pub value: i128,
}

/// Shared budget of all agents, as version 7 returned it. Built from the records; only `PoolHead` is stored.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Pool {
    pub limit: i128,
    /// Agent rules currently attached. The pool (and its history) is kept when this reaches 0.
    pub agents: u32,
    pub history: Vec<Spend>,
    pub spent: i128,
    /// v8: see `AgentStatus.history_available`. When false, `history` is empty and `spent` equals the limit.
    pub history_available: bool,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PoolHead {
    pub limit: i128,
    pub agents: u32,
    /// Ledger time of the latest recorded spend (0 = never). See `HistoryUnavailable`.
    pub last_spend: u64,
}

/// One recorded payment (view).
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct SpendRecord {
    pub timestamp: u64,
    /// `u32::MAX` once the agent was uninstalled; `token_index` then refers to parameters that no longer exist.
    pub context_rule_id: u32,
    /// Position in the agent's `params.tokens`.
    pub token_index: u32,
    pub usd: i128,
    pub units: i128,
}

/// Read-only summary of one agent.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct AgentStatus {
    pub revoked: bool,
    pub expired: bool,
    pub suspended: bool,
    pub expires_at: u64,
    pub spent_usd_24h: i128,
    pub remaining_usd: i128,
    pub pool_spent_usd_24h: i128,
    pub pool_remaining_usd: i128,
    /// v8: false when the spend records are missing although the last spend is less than 24 h old. Payments are then
    /// refused (#5229); this view reports the budgets as fully used, never as free.
    pub history_available: bool,
}

#[contracttype]
enum Key {
    Agent(Address, u32),
    Pool(Address),
    /// Temporary: packed spend records of every agent of the account.
    Records(Address),
    Suspended(Address),
    /// Survives uninstall: a revoked (account, rule) can never be installed again (review N5).
    Revoked(Address, u32),
    /// The agent-brake contract (set once by the constructor).
    Brake,
    /// Last agent-brake suspension epoch the owner acknowledged with `resume` (hybrid admin rule).
    Ack(Address),
}

/// The tighten-only emergency brake (contracts/agent-brake). The passkey-only emergency rule targets it,
/// never this policy, so no policy detachment can let the passkey loosen anything (review N3).
#[contractclient(name = "BrakeClient")]
pub trait BrakeView {
    fn state(e: Env, smart_account: Address, context_rule_id: u32) -> (u32, bool);
    fn epoch(e: Env, smart_account: Address) -> u32;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AgentError {
    NotInstalled = 5200,
    AlreadyInstalled = 5201,
    InvalidParams = 5202,
    RuleScope = 5203,
    PoolLimitMismatch = 5204,
    NotAllowed = 5205,
    MissingSigner = 5206,
    PriceUnavailable = 5207,
    InvalidPrice = 5208,
    StalePrice = 5209,
    PriceOutOfBounds = 5210,
    TokenNotAllowed = 5211,
    RecipientNotAllowed = 5212,
    PerTxLimitExceeded = 5213,
    AgentDailyLimitExceeded = 5214,
    AgentUnitLimitExceeded = 5215,
    PoolLimitExceeded = 5216,
    HistoryFull = 5217,
    Overflow = 5218,
    NegativeAmount = 5219,
    Expired = 5220,
    Revoked = 5221,
    Suspended = 5222,
    MissingValidUntil = 5223,
    PerTxUnitLimitExceeded = 5224,
    /// A signer of the agent rule is not this contract's bound agent key for exactly (account, rule).
    UnboundSigner = 5225,
    InvalidKeyData = 5226,
    /// More than MAX_AGENTS agents on one account.
    TooManyAgents = 5227,
    /// v6: the agent signature does not prove that every authorized context uses the key's own rule.
    WrongRule = 5228,
    /// v8: the spend records are gone although the last spend is less than 24 h old. Fails closed.
    HistoryUnavailable = 5229,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct AgentsSuspended {
    #[topic]
    pub smart_account: Address,
    pub suspended: bool,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct AgentRevoked {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contractevent]
#[derive(Clone, Debug)]
pub struct PoolLimitChanged {
    #[topic]
    pub smart_account: Address,
    pub limit: i128,
}

// ---------------------------------------------------------------- contract

#[contract]
pub struct AgentPolicy;

#[contractimpl]
impl Policy for AgentPolicy {
    type AccountParams = AgentParams;

    fn enforce(
        e: &Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        if context_rule.signers.is_empty() || authenticated_signers.len() != context_rule.signers.len() {
            panic_with_error!(e, AgentError::MissingSigner);
        }
        for s in context_rule.signers.iter() {
            if !authenticated_signers.contains(&s) {
                panic_with_error!(e, AgentError::MissingSigner);
            }
        }
        require_bound_signers(e, &context_rule, &smart_account);
        if e.storage().persistent().has(&Key::Suspended(smart_account.clone())) {
            panic_with_error!(e, AgentError::Suspended);
        }
        match brake_state(e, &smart_account, context_rule.id) {
            (_, true) => panic_with_error!(e, AgentError::Revoked),
            (epoch, false) if epoch != ack(e, &smart_account) => panic_with_error!(e, AgentError::Suspended),
            _ => {}
        }
        let cfg = agent(e, &smart_account, context_rule.id);
        if cfg.revoked {
            panic_with_error!(e, AgentError::Revoked);
        }
        let now = e.ledger().timestamp();
        if now >= cfg.params.expires_at {
            panic_with_error!(e, AgentError::Expired);
        }

        let (tl, to, amount) = parse_transfer(e, &context, &cfg.params, &smart_account);
        if !cfg.params.recipients.contains(&to) {
            panic_with_error!(e, AgentError::RecipientNotAllowed);
        }
        if amount == 0 {
            return;
        }
        if amount > tl.max_per_tx_units {
            panic_with_error!(e, AgentError::PerTxUnitLimitExceeded);
        }
        let usd = usd_value(e, &cfg.params, &tl, amount);
        if usd > cfg.params.max_per_tx_usd {
            panic_with_error!(e, AgentError::PerTxLimitExceeded);
        }

        let pkey = Key::Pool(smart_account.clone());
        let mut pool = load_head(e, &pkey);
        let mut rec = Records::load(e, &smart_account, &pool, now);
        let t = rec.totals(e, context_rule.id, index_of(e, &cfg.params, &tl.token));
        if add(e, t.units, amount) > tl.daily_units {
            panic_with_error!(e, AgentError::AgentUnitLimitExceeded);
        }
        if add(e, t.agent_usd, usd) > cfg.params.daily_limit_usd {
            panic_with_error!(e, AgentError::AgentDailyLimitExceeded);
        }
        if add(e, t.pool_usd, usd) > pool.limit {
            panic_with_error!(e, AgentError::PoolLimitExceeded);
        }
        if t.agent_count >= MAX_AGENT_SPENDS || rec.count() >= MAX_HISTORY {
            panic_with_error!(e, AgentError::HistoryFull);
        }
        rec.push(Record { timestamp: now, rule: context_rule.id, token: index_of(e, &cfg.params, &tl.token), usd, units: amount });
        rec.save(e, &smart_account);
        pool.last_spend = now;
        e.storage().persistent().set(&pkey, &pool);

        // v7: no event here. The x402 `exact` scheme on Stellar only settles transactions whose sole contract
        // event is the token's own `transfer`. That event is the record of the payment; `get_pool` and `status`
        // expose the budgets.
    }

    fn install(e: &Env, p: AgentParams, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let now = e.ledger().timestamp();
        validate(e, &p, now);
        // Review N1/N2: every signer must be this contract's agent key bound to exactly (account, rule).
        require_bound_signers(e, &context_rule, &smart_account);
        if e.storage().persistent().has(&Key::Revoked(smart_account.clone(), context_rule.id))
            || brake_state(e, &smart_account, context_rule.id).1
        {
            panic_with_error!(e, AgentError::Revoked);
        }
        // The rule must expire on the OZ side too (defence in depth).
        if context_rule.valid_until.is_none() {
            panic_with_error!(e, AgentError::MissingValidUntil);
        }
        match &context_rule.context_type {
            ContextRuleType::Default => {}
            ContextRuleType::CallContract(t) => {
                if p.tokens.len() != 1 || p.tokens.get_unchecked(0).token != *t {
                    panic_with_error!(e, AgentError::RuleScope);
                }
            }
            _ => panic_with_error!(e, AgentError::RuleScope),
        }
        // Every token must be priced now, with the declared decimals.
        let oracle = PriceOracleClient::new(e, &p.oracle);
        if oracle.decimals() > 18 {
            panic_with_error!(e, AgentError::InvalidParams);
        }
        for tl in p.tokens.iter() {
            if soroban_sdk::token::TokenClient::new(e, &tl.token).decimals() != tl.decimals {
                panic_with_error!(e, AgentError::InvalidParams);
            }
            if oracle.lastprice(&tl.asset).is_none() {
                panic_with_error!(e, AgentError::PriceUnavailable);
            }
        }

        let rkey = Key::Agent(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&rkey) {
            panic_with_error!(e, AgentError::AlreadyInstalled);
        }
        // Join the shared pool, keeping its history.
        let pkey = Key::Pool(smart_account.clone());
        let pool = match e.storage().persistent().get::<_, PoolHead>(&pkey) {
            Some(mut pool) => {
                if pool.limit != p.pool_limit_usd {
                    panic_with_error!(e, AgentError::PoolLimitMismatch);
                }
                pool.agents = pool.agents.checked_add(1).unwrap_or_else(|| overflow(e));
                if pool.agents > MAX_AGENTS {
                    panic_with_error!(e, AgentError::TooManyAgents);
                }
                pool
            }
            None => PoolHead { limit: p.pool_limit_usd, agents: 1, last_spend: 0 },
        };
        e.storage().persistent().set(&pkey, &pool);
        e.storage().persistent().set(&rkey, &AgentConfig { params: p, revoked: false });
        // The owner pays now for the longest delegation (30 days), so that agent payments carry no rent for these.
        e.storage().persistent().extend_ttl(&pkey, TTL_EXTEND, TTL_EXTEND);
        e.storage().persistent().extend_ttl(&rkey, TTL_EXTEND, TTL_EXTEND);
    }

    fn uninstall(e: &Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let rkey = Key::Agent(smart_account.clone(), context_rule.id);
        agent(e, &smart_account, context_rule.id);
        e.storage().persistent().remove(&rkey);
        let pkey = Key::Pool(smart_account.clone());
        let mut pool = load_head(e, &pkey);
        // The pool and its history stay (budget-reset resistance). The agent's own records become pool-only, so an
        // agent installed later on the same rule starts with an empty history of its own, as in version 7.
        // Missing records must never stop the owner from removing an agent: `last_spend` stays, so payments stay refused.
        if e.storage().temporary().has(&Key::Records(smart_account.clone())) {
            let mut rec = Records::load(e, &smart_account, &pool, e.ledger().timestamp());
            if rec.detach(context_rule.id) {
                rec.save(e, &smart_account);
            }
        }
        pool.agents = pool.agents.saturating_sub(1);
        e.storage().persistent().set(&pkey, &pool);
    }
}

#[contractimpl]
impl AgentPolicy {
    /// `brake`: the agent-brake contract this policy obeys (fixed for the life of this deployment).
    pub fn __constructor(e: Env, brake: Address) {
        e.storage().instance().set(&Key::Brake, &brake);
    }

    pub fn get_brake(e: Env) -> Address {
        e.storage().instance().get(&Key::Brake).unwrap()
    }

    pub fn version(_e: Env) -> u32 {
        POLICY_VERSION
    }

    /// Stops every agent of the account at once. Tighten-only: the passkey-only emergency rule
    /// (fn-guard) may call it.
    pub fn suspend(e: Env, smart_account: Address) {
        smart_account.require_auth();
        let key = Key::Suspended(smart_account.clone());
        e.storage().persistent().set(&key, &true);
        e.storage().persistent().extend_ttl(&key, TTL_SAFETY, TTL_EXTEND);
        AgentsSuspended { smart_account, suspended: true }.publish(&e);
    }

    /// Lets agents spend again. Must be authorized by the account's admin (hybrid) rule; the
    /// emergency rule is not allowed to call it.
    pub fn resume(e: Env, smart_account: Address) {
        smart_account.require_auth();
        e.storage().persistent().remove(&Key::Suspended(smart_account.clone()));
        // Also acknowledges every agent-brake suspension so far.
        let k = Key::Ack(smart_account.clone());
        e.storage().persistent().set(&k, &brake(&e).epoch(&smart_account));
        e.storage().persistent().extend_ttl(&k, TTL_SAFETY, TTL_EXTEND);
        AgentsSuspended { smart_account, suspended: false }.publish(&e);
    }

    /// Permanently disables one agent (tighten-only). Restoring it means removing the rule and
    /// adding a new one with the admin rule.
    pub fn revoke(e: Env, smart_account: Address, context_rule_id: u32) {
        smart_account.require_auth();
        let key = Key::Agent(smart_account.clone(), context_rule_id);
        let mut cfg = agent(&e, &smart_account, context_rule_id);
        cfg.revoked = true;
        e.storage().persistent().set(&key, &cfg);
        let rk = Key::Revoked(smart_account.clone(), context_rule_id);
        e.storage().persistent().set(&rk, &true);
        e.storage().persistent().extend_ttl(&rk, TTL_SAFETY, TTL_EXTEND);
        AgentRevoked { smart_account, context_rule_id }.publish(&e);
    }

    /// Changes the shared pool limit in place; the last 24 h of history is kept.
    pub fn set_pool_limit(e: Env, smart_account: Address, limit: i128) {
        smart_account.require_auth();
        if limit <= 0 {
            panic_with_error!(&e, AgentError::InvalidParams);
        }
        let pkey = Key::Pool(smart_account.clone());
        let mut pool = load_head(&e, &pkey);
        pool.limit = limit;
        e.storage().persistent().set(&pkey, &pool);
        PoolLimitChanged { smart_account, limit }.publish(&e);
    }

    /// True while the agent of this rule is installed and not revoked. Read by the policy-bound
    /// agent verifier: once the policy is detached (uninstall deletes the config) or the agent is
    /// revoked, the agent key stops verifying at all (review F2).
    pub fn is_active(e: Env, smart_account: Address, context_rule_id: u32) -> bool {
        active(&e, &smart_account, context_rule_id)
    }

    pub fn is_suspended(e: Env, smart_account: Address) -> bool {
        e.storage().persistent().has(&Key::Suspended(smart_account.clone())) || brake(&e).epoch(&smart_account) != ack(&e, &smart_account)
    }

    pub fn get_agent(e: Env, smart_account: Address, context_rule_id: u32) -> AgentConfig {
        agent(&e, &smart_account, context_rule_id)
    }

    pub fn get_pool(e: Env, smart_account: Address) -> Pool {
        let h = load_head(&e, &Key::Pool(smart_account.clone()));
        let Some(rec) = Records::find(&e, &smart_account, &h, e.ledger().timestamp()) else {
            return Pool { limit: h.limit, agents: h.agents, history: Vec::new(&e), spent: h.limit, history_available: false };
        };
        let mut history = Vec::new(&e);
        let mut spent = 0;
        for i in 0..rec.count() {
            let r = rec.get(i);
            spent = add(&e, spent, r.usd);
            history.push_back(Spend { timestamp: r.timestamp, value: r.usd });
        }
        Pool { limit: h.limit, agents: h.agents, history, spent, history_available: true }
    }

    /// Every spend of the last 24 h, for all agents. Version 7 had no view for an agent's own history.
    pub fn get_spends(e: Env, smart_account: Address) -> Vec<SpendRecord> {
        let h = load_head(&e, &Key::Pool(smart_account.clone()));
        let rec = Records::load(&e, &smart_account, &h, e.ledger().timestamp());
        let mut out = Vec::new(&e);
        for i in 0..rec.count() {
            let r = rec.get(i);
            out.push_back(SpendRecord { timestamp: r.timestamp, context_rule_id: r.rule, token_index: r.token as u32, usd: r.usd, units: r.units });
        }
        out
    }

    pub fn status(e: Env, smart_account: Address, context_rule_id: u32) -> AgentStatus {
        let cfg = agent(&e, &smart_account, context_rule_id);
        let now = e.ledger().timestamp();
        let pool = load_head(&e, &Key::Pool(smart_account.clone()));
        let found = Records::find(&e, &smart_account, &pool, now);
        let history_available = found.is_some();
        let t = match found {
            Some(rec) => rec.totals(&e, context_rule_id, 0),
            None => Totals { agent_usd: cfg.params.daily_limit_usd, agent_count: 0, units: 0, pool_usd: pool.limit },
        };
        AgentStatus {
            revoked: cfg.revoked || brake_state(&e, &smart_account, context_rule_id).1,
            expired: now >= cfg.params.expires_at,
            // Includes agent-brake suspensions not yet acknowledged by `resume`.
            suspended: e.storage().persistent().has(&Key::Suspended(smart_account.clone())) || brake(&e).epoch(&smart_account) != ack(&e, &smart_account),
            expires_at: cfg.params.expires_at,
            spent_usd_24h: t.agent_usd,
            remaining_usd: cfg.params.daily_limit_usd - t.agent_usd,
            pool_spent_usd_24h: t.pool_usd,
            pool_remaining_usd: pool.limit - t.pool_usd,
            history_available,
        }
    }

    /// The USD value (7 decimals, rounded up) the policy would charge for `amount` of `token` now.
    pub fn quote_usd(e: Env, smart_account: Address, context_rule_id: u32, token: Address, amount: i128) -> i128 {
        let cfg = agent(&e, &smart_account, context_rule_id);
        if amount < 0 {
            panic_with_error!(&e, AgentError::NegativeAmount);
        }
        let tl = token_limit(&e, &cfg.params, &token);
        usd_value(&e, &cfg.params, &tl, amount)
    }
}

// ---------------------------------------------------------------- helpers

fn validate(e: &Env, p: &AgentParams, now: u64) {
    let bad = p.max_price_age == 0
        || p.max_price_age > MAX_PRICE_AGE_LIMIT
        || p.tokens.is_empty()
        || p.tokens.len() > MAX_TOKENS
        || p.recipients.is_empty()
        || p.recipients.len() > MAX_RECIPIENTS
        || p.max_per_tx_usd <= 0
        || p.daily_limit_usd < p.max_per_tx_usd
        || p.pool_limit_usd < p.daily_limit_usd
        || p.expires_at <= now
        || p.expires_at - now > MAX_DELEGATION_SECONDS;
    if bad {
        panic_with_error!(e, AgentError::InvalidParams);
    }
    for (i, tl) in p.tokens.iter().enumerate() {
        if tl.decimals > 18
            || tl.max_per_tx_units <= 0
            || tl.daily_units < tl.max_per_tx_units
            || tl.min_price_usd <= 0
            || tl.min_price_usd > tl.max_price_usd
        {
            panic_with_error!(e, AgentError::InvalidParams);
        }
        for (j, other) in p.tokens.iter().enumerate() {
            if j < i && other.token == tl.token {
                panic_with_error!(e, AgentError::InvalidParams);
            }
        }
    }
    for (i, r) in p.recipients.iter().enumerate() {
        if p.recipients.first_index_of(&r) != Some(i as u32) {
            panic_with_error!(e, AgentError::InvalidParams);
        }
    }
}

fn add(e: &Env, a: i128, b: i128) -> i128 {
    a.checked_add(b).unwrap_or_else(|| overflow(e))
}

fn agent(e: &Env, account: &Address, id: u32) -> AgentConfig {
    let key = Key::Agent(account.clone(), id);
    let c: AgentConfig = e
        .storage()
        .persistent()
        .get(&key)
        .unwrap_or_else(|| panic_with_error!(e, AgentError::NotInstalled));
    e.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
    c
}

fn load_head(e: &Env, key: &Key) -> PoolHead {
    let h: PoolHead = e
        .storage()
        .persistent()
        .get(key)
        .unwrap_or_else(|| panic_with_error!(e, AgentError::NotInstalled));
    e.storage().persistent().extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND);
    h
}

// ---------------------------------------------------------------- spend records (v8)

struct Record {
    timestamp: u64,
    rule: u32,
    token: u8,
    usd: i128,
    units: i128,
}

struct Totals {
    agent_usd: i128,
    agent_count: u32,
    units: i128,
    pool_usd: i128,
}

/// The live records of one account, decoded in memory: one host call to read and one to write.
struct Records {
    buf: [u8; MAX_RECORDS_BYTES],
    len: usize,
}

/// True when a spend at `t` still counts at `now` (strictly younger than 24 h, as in version 7).
fn in_window(t: u64, now: u64) -> bool {
    now < WINDOW_SECONDS || t > now - WINDOW_SECONDS
}

impl Records {
    /// For payments: refuses when records are missing that must still exist.
    fn load(e: &Env, account: &Address, head: &PoolHead, now: u64) -> Records {
        Self::find(e, account, head, now).unwrap_or_else(|| panic_with_error!(e, AgentError::HistoryUnavailable))
    }
    /// Loads and drops what is 24 h old or older. `None` = records are missing that must still exist.
    fn find(e: &Env, account: &Address, head: &PoolHead, now: u64) -> Option<Records> {
        let mut r = Records { buf: [0; MAX_RECORDS_BYTES], len: 0 };
        let Some(b) = e.storage().temporary().get::<_, Bytes>(&Key::Records(account.clone())) else {
            return if head.last_spend != 0 && in_window(head.last_spend, now) { None } else { Some(r) };
        };
        let n = b.len() as usize;
        if n > MAX_RECORDS_BYTES || n % RECORD != 0 {
            panic_with_error!(e, AgentError::HistoryUnavailable);
        }
        b.copy_into_slice(&mut r.buf[..n]);
        // Records are in time order: skip the expired prefix.
        let mut from = 0;
        while from < n && !in_window(be64(&r.buf[from..]), now) {
            from += RECORD;
        }
        r.buf.copy_within(from..n, 0);
        r.len = n - from;
        Some(r)
    }
    fn save(&self, e: &Env, account: &Address) {
        let key = Key::Records(account.clone());
        e.storage().temporary().set(&key, &Bytes::from_slice(e, &self.buf[..self.len]));
        e.storage().temporary().extend_ttl(&key, RECORDS_TTL_MIN, RECORDS_TTL);
    }
    fn count(&self) -> u32 {
        (self.len / RECORD) as u32
    }
    fn get(&self, i: u32) -> Record {
        let b = &self.buf[i as usize * RECORD..][..RECORD];
        let mut rule = [0u8; 4];
        rule.copy_from_slice(&b[8..12]);
        Record { timestamp: be64(b), rule: u32::from_be_bytes(rule), token: b[12], usd: be128(&b[13..]), units: be128(&b[29..]) }
    }
    /// The caller has checked `count() < MAX_HISTORY`.
    fn push(&mut self, r: Record) {
        let b = &mut self.buf[self.len..][..RECORD];
        b[..8].copy_from_slice(&r.timestamp.to_be_bytes());
        b[8..12].copy_from_slice(&r.rule.to_be_bytes());
        b[12] = r.token;
        b[13..29].copy_from_slice(&r.usd.to_be_bytes());
        b[29..].copy_from_slice(&r.units.to_be_bytes());
        self.len += RECORD;
    }
    fn detach(&mut self, rule: u32) -> bool {
        let mut changed = false;
        for i in 0..self.count() {
            if self.get(i).rule == rule {
                let at = i as usize * RECORD + 8;
                self.buf[at..at + 4].copy_from_slice(&DETACHED.to_be_bytes());
                changed = true;
            }
        }
        changed
    }
    fn totals(&self, e: &Env, rule: u32, token: u8) -> Totals {
        let mut t = Totals { agent_usd: 0, agent_count: 0, units: 0, pool_usd: 0 };
        for i in 0..self.count() {
            let r = self.get(i);
            t.pool_usd = add(e, t.pool_usd, r.usd);
            if r.rule == rule {
                t.agent_count += 1;
                t.agent_usd = add(e, t.agent_usd, r.usd);
                if r.token == token {
                    t.units = add(e, t.units, r.units);
                }
            }
        }
        t
    }
}

fn be64(b: &[u8]) -> u64 {
    let mut x = [0u8; 8];
    x.copy_from_slice(&b[..8]);
    u64::from_be_bytes(x)
}

fn be128(b: &[u8]) -> i128 {
    let mut x = [0u8; 16];
    x.copy_from_slice(&b[..16]);
    i128::from_be_bytes(x)
}

fn index_of(e: &Env, p: &AgentParams, token: &Address) -> u8 {
    for (i, tl) in p.tokens.iter().enumerate() {
        if tl.token == *token {
            return i as u8;
        }
    }
    panic_with_error!(e, AgentError::TokenNotAllowed)
}

fn token_limit(e: &Env, p: &AgentParams, token: &Address) -> TokenLimit {
    for tl in p.tokens.iter() {
        if tl.token == *token {
            return tl;
        }
    }
    panic_with_error!(e, AgentError::TokenNotAllowed)
}

/// Accepts only `token.transfer(account, to, amount)` on an allowed token.
fn parse_transfer(e: &Env, context: &Context, p: &AgentParams, account: &Address) -> (TokenLimit, Address, i128) {
    let Context::Contract(ContractContext { contract, fn_name, args }) = context else {
        panic_with_error!(e, AgentError::NotAllowed)
    };
    if *fn_name != symbol_short!("transfer") || args.len() != 3 {
        panic_with_error!(e, AgentError::NotAllowed);
    }
    let tl = token_limit(e, p, contract);
    let from = Address::try_from_val(e, &args.get_unchecked(0))
        .unwrap_or_else(|_| panic_with_error!(e, AgentError::NotAllowed));
    if from != *account {
        panic_with_error!(e, AgentError::NotAllowed);
    }
    // Muxed recipients are not accepted: `to` must decode as a plain Address.
    let to = Address::try_from_val(e, &args.get_unchecked(1))
        .unwrap_or_else(|_| panic_with_error!(e, AgentError::NotAllowed));
    let amount = i128::try_from_val(e, &args.get_unchecked(2))
        .unwrap_or_else(|_| panic_with_error!(e, AgentError::NotAllowed));
    if amount < 0 {
        panic_with_error!(e, AgentError::NegativeAmount);
    }
    (tl, to, amount)
}

/// `amount` priced in USD with 7 decimals, rounded up. Rejects missing, bad, stale or out-of-band prices.
fn usd_value(e: &Env, p: &AgentParams, tl: &TokenLimit, amount: i128) -> i128 {
    let oracle = PriceOracleClient::new(e, &p.oracle);
    let oracle_decimals = oracle.decimals();
    if oracle_decimals > 18 {
        panic_with_error!(e, AgentError::InvalidPrice);
    }
    let pd = oracle
        .lastprice(&tl.asset)
        .unwrap_or_else(|| panic_with_error!(e, AgentError::PriceUnavailable));
    if pd.price <= 0 {
        panic_with_error!(e, AgentError::InvalidPrice);
    }
    let now = e.ledger().timestamp();
    if pd.timestamp > now || now - pd.timestamp > p.max_price_age {
        panic_with_error!(e, AgentError::StalePrice);
    }
    let scale_p = 10i128.checked_pow(USD_DECIMALS).unwrap_or_else(|| overflow(e));
    let scale_b = 10i128.checked_pow(oracle_decimals).unwrap_or_else(|| overflow(e));
    let lhs = pd.price.checked_mul(scale_p).unwrap_or_else(|| panic_with_error!(e, AgentError::PriceOutOfBounds));
    let lo = tl.min_price_usd.checked_mul(scale_b).unwrap_or_else(|| overflow(e));
    let hi = tl.max_price_usd.checked_mul(scale_b).unwrap_or_else(|| overflow(e));
    if lhs < lo || lhs > hi {
        panic_with_error!(e, AgentError::PriceOutOfBounds);
    }
    let raw = amount.checked_mul(pd.price).unwrap_or_else(|| overflow(e));
    let exp = tl.decimals as i64 + oracle_decimals as i64 - USD_DECIMALS as i64;
    if exp >= 0 {
        let d = 10i128.checked_pow(exp as u32).unwrap_or_else(|| overflow(e));
        raw / d + if raw % d == 0 { 0 } else { 1 }
    } else {
        let m = 10i128.checked_pow((-exp) as u32).unwrap_or_else(|| overflow(e));
        raw.checked_mul(m).unwrap_or_else(|| overflow(e))
    }
}

fn overflow(e: &Env) -> ! {
    panic_with_error!(e, AgentError::Overflow)
}

// ---------------------------------------------------------------- agent keys (review F2, N1, N2, N6)
//
// This contract is also the OZ `Verifier` of agent keys. Key data: ed25519 public key (32) || context
// rule id (u32 BE) || XDR of the smart account address. A key verifies only while this policy has the
// bound (account, rule) installed and not revoked; `install` and `enforce` refuse any signer of the agent
// rule that is not bound to exactly that rule of that account. Detaching the policy (uninstall deletes the
// config) therefore kills the key, and a key cannot be bound to another rule or account.

pub struct BoundKey {
    pub public_key: BytesN<32>,
    pub context_rule_id: u32,
    pub smart_account: Address,
}

/// Parses key data; refuses any encoding that is not exactly pk || rid || account.to_xdr() (no trailing bytes).
pub fn parse_key(e: &Env, key: &Bytes) -> BoundKey {
    if key.len() < 36 + 8 {
        panic_with_error!(e, AgentError::InvalidKeyData);
    }
    let public_key: BytesN<32> = key.slice(0..32).try_into().unwrap_or_else(|_| panic_with_error!(e, AgentError::InvalidKeyData));
    let mut rid = [0u8; 4];
    key.slice(32..36).copy_into_slice(&mut rid);
    let acc_bytes = key.slice(36..key.len());
    let smart_account = Address::from_xdr(e, &acc_bytes).unwrap_or_else(|_| panic_with_error!(e, AgentError::InvalidKeyData));
    if smart_account.clone().to_xdr(e) != acc_bytes {
        panic_with_error!(e, AgentError::InvalidKeyData);
    }
    BoundKey { public_key, context_rule_id: u32::from_be_bytes(rid), smart_account }
}

fn require_bound_signers(e: &Env, rule: &ContextRule, smart_account: &Address) {
    if rule.signers.is_empty() {
        panic_with_error!(e, AgentError::UnboundSigner);
    }
    let me = e.current_contract_address();
    for s in rule.signers.iter() {
        match s {
            Signer::External(v, kd) if v == me => {
                let k = parse_key(e, &kd);
                if k.smart_account != *smart_account || k.context_rule_id != rule.id {
                    panic_with_error!(e, AgentError::UnboundSigner);
                }
            }
            _ => panic_with_error!(e, AgentError::UnboundSigner),
        }
    }
}

fn active(e: &Env, smart_account: &Address, rule: u32) -> bool {
    match e.storage().persistent().get::<_, AgentConfig>(&Key::Agent(smart_account.clone(), rule)) {
        Some(cfg) => !cfg.revoked && !brake_state(e, smart_account, rule).1,
        None => false,
    }
}

fn brake(e: &Env) -> BrakeClient<'_> {
    BrakeClient::new(e, &e.storage().instance().get::<_, Address>(&Key::Brake).unwrap())
}

fn brake_state(e: &Env, smart_account: &Address, rule: u32) -> (u32, bool) {
    brake(e).state(smart_account, &rule)
}

fn ack(e: &Env, smart_account: &Address) -> u32 {
    e.storage().persistent().get::<_, u32>(&Key::Ack(smart_account.clone())).unwrap_or(0)
}

#[contractimpl]
impl Verifier for AgentPolicy {
    type KeyData = Bytes;
    /// v6: `ed25519 signature (64) || signature_payload (32) || context_rule_ids (u32 BE each, 1..=8)`.
    type SigData = Bytes;

    /// Valid only if:
    /// 1. `hash` is the OpenZeppelin auth digest of (bound account, signature_payload, context_rule_ids)
    ///    given in the signature, so those are the rule ids the account itself is evaluating;
    /// 2. every one of those ids is the key's own bound rule (an agent key copied onto another rule by
    ///    mistake can never authorize there: review v0.3 #1, structural);
    /// 3. the Ed25519 signature over `hash` is correct;
    /// 4. this policy has the bound agent installed and not revoked.
    /// Fails closed (panics) on any malformed input.
    fn verify(e: &Env, hash: Bytes, key_data: Bytes, sig_data: Bytes) -> bool {
        let k = parse_key(e, &key_data);
        let len = sig_data.len();
        if len < 100 || (len - 96) % 4 != 0 || (len - 96) / 4 > MAX_SIG_CONTEXTS {
            panic_with_error!(e, AgentError::WrongRule)
        }
        let sig: BytesN<64> = sig_data.slice(0..64).try_into().unwrap_or_else(|_| panic_with_error!(e, AgentError::WrongRule));
        let payload: BytesN<32> = sig_data.slice(64..96).try_into().unwrap_or_else(|_| panic_with_error!(e, AgentError::WrongRule));
        let mut ids: Vec<u32> = Vec::new(e);
        let mut i = 96;
        while i < len {
            let b = sig_data.slice(i..i + 4);
            let id = ((b.get_unchecked(0) as u32) << 24) | ((b.get_unchecked(1) as u32) << 16) | ((b.get_unchecked(2) as u32) << 8) | (b.get_unchecked(3) as u32);
            if id != k.context_rule_id {
                panic_with_error!(e, AgentError::WrongRule)
            }
            ids.push_back(id);
            i += 4;
        }
        let digest = AuthDigestPreimage { account: k.smart_account.clone(), signature_payload: payload, context_rule_ids: ids }.digest(e);
        if Bytes::from(digest) != hash {
            panic_with_error!(e, AgentError::WrongRule)
        }
        e.crypto().ed25519_verify(&k.public_key, &hash, &sig);
        active(e, &k.smart_account, k.context_rule_id)
    }

    fn canonicalize_key(e: &Env, key_data: Bytes) -> Bytes {
        parse_key(e, &key_data);
        key_data
    }

    fn batch_canonicalize_key(e: &Env, keys: Vec<Bytes>) -> Vec<Bytes> {
        for k in keys.iter() {
            parse_key(e, &k);
        }
        keys
    }
}
