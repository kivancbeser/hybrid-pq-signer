// Unit tests: the policy called directly, as the OZ account calls it from __check_auth, with a
// mock SEP-40 oracle and two Stellar Asset Contracts (XLM, USDC). Integration tests with a real OZ
// account, real signatures and real token transfers are in test_account.rs.
extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl,
    testutils::{Address as _, Ledger},
    vec, Bytes, Env, IntoVal, String, Val,
};

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set_decimals(e: Env, d: u32) {
        e.storage().instance().set(&symbol_short!("d"), &d);
    }
    pub fn set(e: Env, asset: Asset, price: Option<(i128, u64)>) {
        e.storage().instance().set(&asset, &price);
    }
    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&symbol_short!("d")).unwrap()
    }
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        let p: Option<(i128, u64)> = e.storage().instance().get(&asset).unwrap_or(None);
        p.map(|(price, timestamp)| PriceData { price, timestamp })
    }
}

pub const NOW: u64 = 1_797_504_000;
pub const USD: i128 = 10_000_000;
pub const UNIT: i128 = 10_000_000;
pub const D14: i128 = 100_000_000_000_000;

pub fn sym(e: &Env, s: &str) -> Asset {
    Asset::Other(Symbol::new(e, s))
}

struct F {
    e: Env,
    policy: AgentPolicyClient<'static>,
    oracle: MockOracleClient<'static>,
    account: Address,
    xlm: Address,
    usdc: Address,
    shop: Address,
    agent_key: Signer,
    rule: ContextRule,
}

fn signer(e: &Env, tag: u8) -> Signer {
    Signer::External(Address::generate(e), Bytes::from_array(e, &[tag; 32]))
}

std::thread_local! {
    /// (policy, account) of the current test, so agent rules can carry keys bound to them.
    static BIND: core::cell::RefCell<Option<(Address, Address)>> = core::cell::RefCell::new(None);
}

/// An agent key bound to (account, rule id) behind this policy (the policy is the agent-key verifier).
pub fn bound(e: &Env, policy: &Address, account: &Address, id: u32, tag: u8) -> Signer {
    use soroban_sdk::xdr::ToXdr;
    let mut kd = Bytes::from_array(e, &[tag; 32]);
    kd.extend_from_array(&id.to_be_bytes());
    kd.append(&account.clone().to_xdr(e));
    Signer::External(policy.clone(), kd)
}

fn agent_rule(e: &Env, id: u32, s: &Signer) -> ContextRule {
    let tag = match s { Signer::External(_, kd) => kd.get(0).unwrap_or(1), _ => 1 };
    let (policy, account) = BIND.with(|b| b.borrow().clone().expect("setup() first"));
    ContextRule {
        id,
        context_type: ContextRuleType::Default,
        name: String::from_str(e, "agent"),
        signers: vec![e, bound(e, &policy, &account, id, tag)],
        signer_ids: vec![e, id],
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: Some(1_000_000),
    }
}

/// Agent: XLM per-tx 50 XLM / day 200 XLM, USDC per-tx 10 / day 30; per-tx 5 USD, agent day 20 USD,
/// pool 30 USD, one recipient (shop), expires in 7 days.
fn params(f: &F) -> AgentParams {
    AgentParams {
        oracle: f.oracle.address.clone(),
        max_price_age: 900,
        tokens: vec![
            &f.e,
            TokenLimit {
                token: f.xlm.clone(),
                asset: sym(&f.e, "XLM"),
                decimals: 7,
                max_per_tx_units: 50 * UNIT,
                daily_units: 200 * UNIT,
                min_price_usd: USD / 100,
                max_price_usd: 10 * USD,
            },
            TokenLimit {
                token: f.usdc.clone(),
                asset: sym(&f.e, "USDC"),
                decimals: 7,
                max_per_tx_units: 10 * UNIT,
                daily_units: 30 * UNIT,
                min_price_usd: USD * 95 / 100,
                max_price_usd: USD * 105 / 100,
            },
        ],
        recipients: vec![&f.e, f.shop.clone()],
        max_per_tx_usd: 5 * USD,
        daily_limit_usd: 20 * USD,
        pool_limit_usd: 30 * USD,
        expires_at: NOW + 7 * 86_400,
    }
}

fn setup() -> F {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(NOW);
    let brake = e.register(agent_brake::AgentBrake, ());
    let policy = AgentPolicyClient::new(&e, &e.register(AgentPolicy, (brake,)));
    let oracle = MockOracleClient::new(&e, &e.register(MockOracle, ()));
    oracle.set_decimals(&14);
    let account = Address::generate(&e);
    let xlm = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let usdc = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let shop = Address::generate(&e);
    BIND.with(|b| *b.borrow_mut() = Some((policy.address.clone(), account.clone())));
    let agent_key = signer(&e, 9);
    let rule = agent_rule(&e, 3, &agent_key);
    let f = F { e, policy, oracle, account, xlm, usdc, shop, agent_key, rule };
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW))); // 0.10 USD
    f.oracle.set(&sym(&f.e, "USDC"), &Some((D14 * 9998 / 10000, NOW)));
    f.policy.install(&params(&f), &f.rule, &f.account);
    f
}

fn ctx(f: &F, token: &Address, fn_name: &str, from: &Address, to: &Address, amount: i128) -> Context {
    let args: Vec<Val> = vec![&f.e, from.into_val(&f.e), to.into_val(&f.e), amount.into_val(&f.e)];
    Context::Contract(ContractContext { contract: token.clone(), fn_name: Symbol::new(&f.e, fn_name), args })
}

fn run(f: &F, rule: &ContextRule, c: Context) -> Result<(), soroban_sdk::Error> {
    f.policy.try_enforce(&c, &rule.signers, rule, &f.account).map(|_| ()).map_err(|e| e.unwrap())
}

fn pay(f: &F, token: &Address, units: i128) -> Result<(), soroban_sdk::Error> {
    run(f, &f.rule, ctx(f, token, "transfer", &f.account, &f.shop, units))
}

fn err(x: AgentError) -> Result<(), soroban_sdk::Error> {
    Err(x.into())
}

#[test]
fn within_limits_passes_and_is_recorded() {
    let f = setup();
    assert_eq!(pay(&f, &f.xlm, 40 * UNIT), Ok(())); // 4 USD
    let s = f.policy.status(&f.account, &3);
    assert_eq!(s.spent_usd_24h, 4 * USD);
    assert_eq!(s.remaining_usd, 16 * USD);
    assert_eq!(s.pool_remaining_usd, 26 * USD);
    assert!(!s.revoked && !s.expired && !s.suspended);
}

#[test]
fn per_tx_unit_cap_and_usd_cap() {
    let f = setup();
    assert_eq!(pay(&f, &f.xlm, 50 * UNIT), Ok(())); // exactly per-tx units, 5 USD exactly per-tx USD
    assert_eq!(pay(&f, &f.xlm, 50 * UNIT + 1), err(AgentError::PerTxUnitLimitExceeded));
    // Price up to 1 USD: 10 XLM = 10 USD > 5 USD per-tx although units are fine.
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW)));
    assert_eq!(pay(&f, &f.xlm, 10 * UNIT), err(AgentError::PerTxLimitExceeded));
}

#[test]
fn splitting_does_not_bypass_daily_limits() {
    let f = setup();
    // 20 USD per agent per day: four payments of 5 USD pass, one stroop more is refused.
    for _ in 0..4 {
        assert_eq!(pay(&f, &f.xlm, 50 * UNIT), Ok(()));
    }
    assert_eq!(pay(&f, &f.xlm, 1), err(AgentError::AgentUnitLimitExceeded)); // 200 XLM units reached first
    // Many tiny payments: each is rounded up, so they can only cost more.
    assert_eq!(f.policy.quote_usd(&f.account, &3, &f.xlm, &1), 1);
}

#[test]
fn agent_usd_limit_across_tokens() {
    let f = setup();
    // 1.0 USD/XLM: 5 XLM = 5 USD per payment.
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW)));
    for _ in 0..3 {
        assert_eq!(pay(&f, &f.xlm, 5 * UNIT), Ok(()));
    }
    // 15 USD spent; USDC 5 units ~ 4.999 USD -> 19.999 total passes; another 1 USDC fails on USD.
    assert_eq!(pay(&f, &f.usdc, 5 * UNIT), Ok(()));
    assert_eq!(pay(&f, &f.usdc, UNIT), err(AgentError::AgentDailyLimitExceeded));
}

#[test]
fn shared_pool_caps_multiple_agents() {
    let f = setup();
    let key2 = signer(&f.e, 10);
    let rule2 = agent_rule(&f.e, 4, &key2);
    f.policy.install(&params(&f), &rule2, &f.account);
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW)));
    // Agent A: 20 USD (its own max). Agent B: 10 USD more reaches the 30 USD pool.
    for _ in 0..4 {
        assert_eq!(pay(&f, &f.xlm, 5 * UNIT), Ok(()));
    }
    for _ in 0..2 {
        assert_eq!(run(&f, &rule2, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, 5 * UNIT)), Ok(()));
    }
    // B is within its own 20 USD but the pool is full.
    assert_eq!(run(&f, &rule2, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, UNIT)), err(AgentError::PoolLimitExceeded));
    assert_eq!(f.policy.get_pool(&f.account).agents, 2);
}

#[test]
fn rolling_window_releases_after_24h_exactly() {
    let f = setup();
    for _ in 0..4 {
        assert_eq!(pay(&f, &f.xlm, 50 * UNIT), Ok(()));
    }
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW + WINDOW_SECONDS - 1)));
    f.e.ledger().set_timestamp(NOW + WINDOW_SECONDS - 1);
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::AgentUnitLimitExceeded));
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW + WINDOW_SECONDS)));
    f.e.ledger().set_timestamp(NOW + WINDOW_SECONDS);
    assert_eq!(pay(&f, &f.xlm, UNIT), Ok(()));
}

#[test]
fn unlisted_recipient_and_token_are_refused() {
    let f = setup();
    let stranger = Address::generate(&f.e);
    assert_eq!(run(&f, &f.rule, ctx(&f, &f.xlm, "transfer", &f.account, &stranger, UNIT)), err(AgentError::RecipientNotAllowed));
    let other_token = f.e.register_stellar_asset_contract_v2(Address::generate(&f.e)).address();
    assert_eq!(run(&f, &f.rule, ctx(&f, &other_token, "transfer", &f.account, &f.shop, UNIT)), err(AgentError::TokenNotAllowed));
    // Zero to a stranger is still refused (no allow-list probing).
    assert_eq!(run(&f, &f.rule, ctx(&f, &f.xlm, "transfer", &f.account, &stranger, 0)), err(AgentError::RecipientNotAllowed));
}

#[test]
fn only_plain_transfer_from_the_account() {
    let f = setup();
    for name in ["approve", "transfer_from", "burn", "set_admin", "add_context_rule", "suspend", "resume"] {
        let c = ctx(&f, &f.xlm, name, &f.account, &f.shop, UNIT);
        assert_eq!(run(&f, &f.rule, c), err(AgentError::NotAllowed), "{name}");
    }
    let other = Address::generate(&f.e);
    assert_eq!(run(&f, &f.rule, ctx(&f, &f.xlm, "transfer", &other, &f.shop, UNIT)), err(AgentError::NotAllowed));
    assert_eq!(pay(&f, &f.xlm, -1), err(AgentError::NegativeAmount));
    // A call to the policy itself (e.g. resume) is refused as an unknown token.
    let c = ctx(&f, &f.policy.address, "transfer", &f.account, &f.shop, UNIT);
    assert_eq!(run(&f, &f.rule, c), err(AgentError::TokenNotAllowed));
}

#[test]
fn stale_future_missing_and_out_of_band_prices_fail_closed() {
    let f = setup();
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW - 901)));
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::StalePrice));
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW + 1)));
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::StalePrice));
    f.oracle.set(&sym(&f.e, "XLM"), &None);
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::PriceUnavailable));
    f.oracle.set(&sym(&f.e, "XLM"), &Some((0, NOW)));
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::InvalidPrice));
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 1_000_000, NOW)));
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::PriceOutOfBounds));
    // Refused attempts consumed nothing.
    assert_eq!(f.policy.status(&f.account, &3).spent_usd_24h, 0);
}

#[test]
fn expiry_revocation_and_suspension() {
    let f = setup();
    f.policy.suspend(&f.account);
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::Suspended));
    f.policy.resume(&f.account);
    assert_eq!(pay(&f, &f.xlm, UNIT), Ok(()));
    let t = NOW + 7 * 86_400;
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, t)));
    f.e.ledger().set_timestamp(t);
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::Expired));
    f.e.ledger().set_timestamp(t - 1);
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, t - 1)));
    assert_eq!(pay(&f, &f.xlm, UNIT), Ok(()));
    f.policy.revoke(&f.account, &3);
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::Revoked));
    assert!(f.policy.status(&f.account, &3).revoked);
}

#[test]
fn missing_signer_is_refused() {
    let f = setup();
    let c = ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, UNIT);
    let r = f.policy.try_enforce(&c, &Vec::new(&f.e), &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), AgentError::MissingSigner.into());
    let wrong = vec![&f.e, signer(&f.e, 77)];
    let r = f.policy.try_enforce(&c, &wrong, &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), AgentError::MissingSigner.into());
}

#[test]
fn install_validation() {
    let f = setup();
    let base = params(&f);
    let mut n = 10;
    let mut bad = |m: &dyn Fn(&mut AgentParams), code: AgentError| {
        let mut p = base.clone();
        m(&mut p);
        n += 1;
        let r = agent_rule(&f.e, n, &f.agent_key);
        assert_eq!(f.policy.try_install(&p, &r, &f.account).err().unwrap().unwrap(), code.into());
    };
    bad(&|p| p.expires_at = NOW, AgentError::InvalidParams);
    bad(&|p| p.expires_at = NOW + MAX_DELEGATION_SECONDS + 1, AgentError::InvalidParams);
    bad(&|p| p.recipients = Vec::new(&p.recipients.env().clone()), AgentError::InvalidParams);
    bad(&|p| { let r = p.recipients.get(0).unwrap(); p.recipients.push_back(r) }, AgentError::InvalidParams);
    bad(&|p| p.max_per_tx_usd = 0, AgentError::InvalidParams);
    bad(&|p| p.daily_limit_usd = p.max_per_tx_usd - 1, AgentError::InvalidParams);
    bad(&|p| p.pool_limit_usd = p.daily_limit_usd - 1, AgentError::InvalidParams);
    bad(&|p| p.max_price_age = 3601, AgentError::InvalidParams);
    bad(&|p| { let t = p.tokens.get(0).unwrap(); p.tokens.push_back(t) }, AgentError::InvalidParams);
    bad(&|p| { let mut t = p.tokens.get(0).unwrap(); t.daily_units = t.max_per_tx_units - 1; p.tokens.set(0, t) }, AgentError::InvalidParams);
    bad(&|p| { let mut t = p.tokens.get(0).unwrap(); t.decimals = 6; p.tokens.set(0, t) }, AgentError::InvalidParams);
    bad(&|p| p.pool_limit_usd += USD, AgentError::PoolLimitMismatch);
    // Rule without valid_until, rule scoped to another contract, duplicate install.
    let mut r = agent_rule(&f.e, 40, &f.agent_key);
    r.valid_until = None;
    assert_eq!(f.policy.try_install(&base, &r, &f.account).err().unwrap().unwrap(), AgentError::MissingValidUntil.into());
    let mut r = agent_rule(&f.e, 41, &f.agent_key);
    r.context_type = ContextRuleType::CallContract(f.xlm.clone());
    assert_eq!(f.policy.try_install(&base, &r, &f.account).err().unwrap().unwrap(), AgentError::RuleScope.into());
    assert_eq!(f.policy.try_install(&base, &f.rule, &f.account).err().unwrap().unwrap(), AgentError::AlreadyInstalled.into());
}

#[test]
fn removing_and_re_adding_agents_does_not_reset_the_pool() {
    let f = setup();
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW)));
    for _ in 0..4 {
        assert_eq!(pay(&f, &f.xlm, 5 * UNIT), Ok(())); // 20 USD
    }
    f.policy.uninstall(&f.rule, &f.account);
    let p = f.policy.get_pool(&f.account);
    assert_eq!((p.agents, p.spent), (0, 20 * USD));
    // A fresh agent rule has a fresh agent budget, but the pool still remembers 20 USD.
    let r = agent_rule(&f.e, 5, &f.agent_key);
    f.policy.install(&params(&f), &r, &f.account);
    for _ in 0..2 {
        assert_eq!(run(&f, &r, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, 5 * UNIT)), Ok(()));
    }
    assert_eq!(run(&f, &r, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, UNIT)), err(AgentError::PoolLimitExceeded));
}

#[test]
fn pool_limit_change_keeps_history() {
    let f = setup();
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW)));
    for _ in 0..4 {
        assert_eq!(pay(&f, &f.xlm, 5 * UNIT), Ok(()));
    }
    f.policy.set_pool_limit(&f.account, &(21 * USD));
    assert_eq!(f.policy.get_pool(&f.account).spent, 20 * USD);
    assert_eq!(f.policy.try_set_pool_limit(&f.account, &0).err().unwrap().unwrap(), AgentError::InvalidParams.into());
}

#[test]
fn admin_functions_need_the_account() {
    let f = setup();
    f.e.set_auths(&[]);
    assert!(f.policy.try_suspend(&f.account).is_err());
    assert!(f.policy.try_resume(&f.account).is_err());
    assert!(f.policy.try_revoke(&f.account, &3).is_err());
    assert!(f.policy.try_set_pool_limit(&f.account, &(100 * USD)).is_err());
    assert!(f.policy.try_install(&params(&f), &agent_rule(&f.e, 60, &f.agent_key), &f.account).is_err());
    assert!(f.policy.try_uninstall(&f.rule, &f.account).is_err());
    assert!(pay(&f, &f.xlm, UNIT).is_err());
}

#[test]
fn per_tx_unit_cap_alone_with_usd_far_below() {
    let f = setup();
    // 0.01 USD/XLM: 51 XLM = 0.51 USD, far under the 5 USD per-tx cap; only the unit cap refuses.
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 100, NOW)));
    assert_eq!(pay(&f, &f.xlm, 50 * UNIT), Ok(()));
    assert_eq!(pay(&f, &f.xlm, 50 * UNIT + 1), err(AgentError::PerTxUnitLimitExceeded));
}

#[test]
fn one_agent_cannot_fill_the_shared_history() {
    let f = setup();
    let key2 = signer(&f.e, 10);
    let rule2 = agent_rule(&f.e, 4, &key2);
    f.policy.install(&params(&f), &rule2, &f.account);
    // Agent A: 16 tiny payments, then its own cap refuses; agent B is unaffected.
    for _ in 0..MAX_AGENT_SPENDS {
        assert_eq!(pay(&f, &f.xlm, 1), Ok(()));
    }
    assert_eq!(pay(&f, &f.xlm, 1), err(AgentError::HistoryFull));
    assert_eq!(run(&f, &rule2, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, UNIT)), Ok(()));
    assert_eq!(f.policy.get_pool(&f.account).history.len(), MAX_AGENT_SPENDS + 1);
}

#[test]
fn pool_history_cap_across_agents_refuses_instead_of_dropping() {
    // setup() installed one agent (rule 3); three more make MAX_AGENTS. Each fills its own quota: the
    // shared history is then exactly full, and a fifth agent cannot even be installed (review N4).
    let f = setup();
    let mut rules = std::vec![f.rule.clone()];
    for i in 0..3u32 {
        let k = signer(&f.e, 20 + i as u8);
        let r = agent_rule(&f.e, 10 + i, &k);
        f.policy.install(&params(&f), &r, &f.account);
        rules.push(r);
    }
    for r in &rules {
        for _ in 0..MAX_AGENT_SPENDS {
            assert_eq!(run(&f, r, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, 1)), Ok(()));
        }
        assert_eq!(run(&f, r, ctx(&f, &f.xlm, "transfer", &f.account, &f.shop, 1)), err(AgentError::HistoryFull)); // own quota
    }
    assert_eq!(f.policy.get_pool(&f.account).history.len(), MAX_HISTORY);
    let fifth = agent_rule(&f.e, 20, &signer(&f.e, 30));
    assert_eq!(f.policy.try_install(&params(&f), &fifth, &f.account).err().map(|e| e.ok()), Some(Some(AgentError::TooManyAgents.into())));
}

#[test]
fn create_contract_and_non_contract_contexts_are_refused() {
    use soroban_sdk::auth::CreateContractHostFnContext;
    use soroban_sdk::BytesN;
    let f = setup();
    let c = Context::CreateContractHostFn(CreateContractHostFnContext {
        executable: soroban_sdk::auth::ContractExecutable::Wasm(BytesN::from_array(&f.e, &[1; 32])),
        salt: BytesN::from_array(&f.e, &[2; 32]),
    });
    assert_eq!(run(&f, &f.rule, c), err(AgentError::NotAllowed));
}

#[test]
fn non_address_recipient_value_is_refused() {
    // A recipient that does not decode as a plain Address (e.g. a muxed address) is refused.
    let f = setup();
    let args: Vec<Val> = vec![&f.e, f.account.into_val(&f.e), 42u64.into_val(&f.e), UNIT.into_val(&f.e)];
    let c = Context::Contract(ContractContext { contract: f.xlm.clone(), fn_name: symbol_short!("transfer"), args });
    assert_eq!(run(&f, &f.rule, c), err(AgentError::NotAllowed));
}

#[test]
fn revoke_or_pool_change_without_install_is_refused() {
    let f = setup();
    let other = Address::generate(&f.e);
    assert_eq!(f.policy.try_revoke(&f.account, &99).err().unwrap().unwrap(), AgentError::NotInstalled.into());
    assert_eq!(f.policy.try_set_pool_limit(&other, &USD).err().unwrap().unwrap(), AgentError::NotInstalled.into());
}

#[test]
fn price_age_boundary_is_inclusive_and_one_second_more_is_stale() {
    let f = setup();
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW - 900)));
    assert_eq!(pay(&f, &f.xlm, UNIT), Ok(()), "age == max_price_age is accepted");
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14 / 10, NOW - 901)));
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::StalePrice));
}

#[test]
fn oracle_decimals_changing_after_install_never_widens_the_budget() {
    let f = setup();
    f.oracle.set_decimals(&18);
    assert_eq!(pay(&f, &f.xlm, UNIT), err(AgentError::PriceOutOfBounds), "a decimals change is refused, not mispriced");
    f.oracle.set_decimals(&14);
    assert_eq!(pay(&f, &f.xlm, UNIT), Ok(()), "positive control");
}

/// v7: the x402 `exact` scheme on Stellar refuses a payment that emits any contract event besides the token's own
/// `transfer`, so an accepted agent payment must not add one. The budgets are still recorded.
#[test]
fn accepted_payment_emits_no_policy_event() {
    use soroban_sdk::testutils::Events;
    let f = setup();
    assert_eq!(pay(&f, &f.xlm, UNIT), Ok(()));
    assert_eq!(f.e.events().all().filter_by_contract(&f.policy.address).events().len(), 0);
    assert!(f.policy.get_pool(&f.account).spent > 0, "the spend is recorded in the shared pool");
}
