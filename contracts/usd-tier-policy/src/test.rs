// Unit tests: the policy called directly, as the OZ account calls it from __check_auth, with a
// mock SEP-40 oracle. End-to-end tests through a real smart account run on testnet (scripts/).
extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    vec, Bytes, Env, IntoVal, String, Symbol, Val,
};

// ------------------------------------------------------------ mock oracle

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set(e: Env, price: i128, timestamp: u64, decimals: u32, missing: bool) {
        e.storage().instance().set(&symbol_short!("p"), &(price, timestamp, decimals, missing));
    }
    pub fn decimals(e: Env) -> u32 {
        let (_, _, d, _): (i128, u64, u32, bool) = e.storage().instance().get(&symbol_short!("p")).unwrap();
        d
    }
    pub fn lastprice(e: Env, _asset: Asset) -> Option<PriceData> {
        let (price, timestamp, _, missing): (i128, u64, u32, bool) =
            e.storage().instance().get(&symbol_short!("p")).unwrap();
        if missing { None } else { Some(PriceData { price, timestamp }) }
    }
}

// ------------------------------------------------------------ fixture

const NOW: u64 = 1_797_504_000;
const USD: i128 = 10_000_000; // 1 USD in policy units
const XLM: i128 = 10_000_000; // 1 XLM in stroops
const PRICE_0_10: i128 = 10_000_000_000_000; // 0.10 USD with 14 decimals

struct F {
    e: Env,
    policy: UsdTierPolicyClient<'static>,
    oracle: MockOracleClient<'static>,
    account: Address,
    token: Address,
    token2: Address,
    passkey: Signer,
    rule: ContextRule,
}

fn signer(e: &Env, tag: u8) -> Signer {
    Signer::External(Address::generate(e), Bytes::from_array(e, &[tag; 32]))
}

fn rule(e: &Env, id: u32, token: &Address, signers: Vec<Signer>) -> ContextRule {
    ContextRule {
        id,
        context_type: ContextRuleType::CallContract(token.clone()),
        name: String::from_str(e, "everyday"),
        signers,
        signer_ids: vec![e, 0],
        policies: Vec::new(e),
        policy_ids: Vec::new(e),
        valid_until: None,
    }
}

fn params(f: &F, token: &Address, limit: i128) -> UsdTierParams {
    UsdTierParams {
        oracle: f.oracle.address.clone(),
        token: token.clone(),
        asset: Asset::Other(Symbol::new(&f.e, "XLM")),
        token_decimals: 7,
        daily_limit_usd: limit,
        max_price_age: 900,
    }
}

/// Daily limit 100 USD, XLM at 0.10 USD -> 1000 XLM per 24h.
fn setup() -> F {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(NOW);
    let policy = UsdTierPolicyClient::new(&e, &e.register(UsdTierPolicy, ()));
    let oracle = MockOracleClient::new(&e, &e.register(MockOracle, ()));
    oracle.set(&PRICE_0_10, &NOW, &14, &false);
    let account = Address::generate(&e);
    let token = e.register_stellar_asset_contract_v2(Address::generate(&e)).address(); // 7 decimals
    let token2 = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let passkey = signer(&e, 1);
    let r = rule(&e, 1, &token, vec![&e, passkey.clone()]);
    let f = F { e, policy, oracle, account, token, token2, passkey, rule: r };
    f.policy.install(&params(&f, &f.token, 100 * USD), &f.rule, &f.account);
    f
}

fn transfer_ctx(f: &F, token: &Address, from: &Address, amount: i128) -> Context {
    transfer_fn(f, token, symbol_short!("transfer"), vec![&f.e, from.into_val(&f.e), Address::generate(&f.e).into_val(&f.e), amount.into_val(&f.e)])
}

fn transfer_fn(_f: &F, token: &Address, fn_name: Symbol, args: Vec<Val>) -> Context {
    Context::Contract(ContractContext { contract: token.clone(), fn_name, args })
}

fn pay(f: &F, xlm: i128) -> Result<(), soroban_sdk::Error> {
    let ctx = transfer_ctx(f, &f.token, &f.account, xlm * XLM);
    f.policy
        .try_enforce(&ctx, &vec![&f.e, f.passkey.clone()], &f.rule, &f.account)
        .map(|_| ())
        .map_err(|e| e.unwrap())
}

fn err(x: UsdTierError) -> soroban_sdk::Error {
    x.into()
}

// ------------------------------------------------------------ tests

#[test]
fn within_limit_passes_and_is_recorded() {
    let f = setup();
    assert_eq!(pay(&f, 400), Ok(())); // 40 USD
    assert_eq!(f.policy.remaining_usd(&f.account), 60 * USD);
    let b = f.policy.get_budget(&f.account);
    assert_eq!(b.spent_usd, 40 * USD);
    assert_eq!(b.history.len(), 1);
}

#[test]
fn exactly_at_limit_passes_one_stroop_more_fails() {
    let f = setup();
    assert_eq!(pay(&f, 1000), Ok(())); // exactly 100 USD
    assert_eq!(f.policy.remaining_usd(&f.account), 0);
    // 1 stroop of XLM is worth 1e-8 USD, which rounds UP to 1 policy unit: over the limit.
    let ctx = transfer_ctx(&f, &f.token, &f.account, 1);
    let r = f.policy.try_enforce(&ctx, &vec![&f.e, f.passkey.clone()], &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::DailyLimitExceeded));
}

#[test]
fn single_payment_over_limit_fails() {
    let f = setup();
    assert_eq!(pay(&f, 1001), Err(err(UsdTierError::DailyLimitExceeded)));
    assert_eq!(f.policy.remaining_usd(&f.account), 100 * USD);
}

#[test]
fn splitting_into_small_payments_cannot_exceed_limit() {
    let f = setup();
    for _ in 0..10 {
        assert_eq!(pay(&f, 100), Ok(())); // 10 x 10 USD
    }
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::DailyLimitExceeded)));
}

#[test]
fn budget_is_shared_across_tokens_and_rules() {
    let f = setup();
    let passkey2 = f.passkey.clone();
    let rule2 = rule(&f.e, 2, &f.token2, vec![&f.e, passkey2.clone()]);
    f.policy.install(&params(&f, &f.token2, 100 * USD), &rule2, &f.account);
    assert_eq!(pay(&f, 700), Ok(())); // 70 USD via token
    let ctx = transfer_ctx(&f, &f.token2, &f.account, 400 * XLM); // 40 USD via token2
    let r = f.policy.try_enforce(&ctx, &vec![&f.e, passkey2], &rule2, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::DailyLimitExceeded));
}

#[test]
fn second_rule_with_different_limit_is_rejected() {
    let f = setup();
    let rule2 = rule(&f.e, 2, &f.token2, vec![&f.e, f.passkey.clone()]);
    let r = f.policy.try_install(&params(&f, &f.token2, 500 * USD), &rule2, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::LimitMismatch));
}

#[test]
fn rolling_window_resets_after_exactly_24h() {
    let f = setup();
    assert_eq!(pay(&f, 1000), Ok(()));
    // 1 second before the spend leaves the window: still full
    f.e.ledger().set_timestamp(NOW + WINDOW_SECONDS - 1);
    f.oracle.set(&PRICE_0_10, &(NOW + WINDOW_SECONDS - 1), &14, &false);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::DailyLimitExceeded)));
    // exactly 24h later the spend is evicted
    f.e.ledger().set_timestamp(NOW + WINDOW_SECONDS);
    f.oracle.set(&PRICE_0_10, &(NOW + WINDOW_SECONDS), &14, &false);
    assert_eq!(f.policy.remaining_usd(&f.account), 100 * USD);
    assert_eq!(pay(&f, 1000), Ok(()));
}

#[test]
fn rolling_window_has_no_double_spend_at_midnight() {
    let f = setup();
    // spend 100 USD at 23:59, try again at 00:01 of the next calendar day: still blocked
    let t = NOW - (NOW % 86400) + 86400 - 60;
    f.e.ledger().set_timestamp(t);
    f.oracle.set(&PRICE_0_10, &t, &14, &false);
    assert_eq!(pay(&f, 1000), Ok(()));
    f.e.ledger().set_timestamp(t + 120);
    f.oracle.set(&PRICE_0_10, &(t + 120), &14, &false);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::DailyLimitExceeded)));
}

#[test]
fn price_increase_is_reflected_in_usd() {
    let f = setup();
    f.oracle.set(&(PRICE_0_10 * 2), &NOW, &14, &false); // 0.20 USD
    assert_eq!(pay(&f, 500), Ok(())); // 100 USD
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::DailyLimitExceeded)));
}

#[test]
fn missing_zero_negative_future_and_stale_prices_fail_closed() {
    let f = setup();
    f.oracle.set(&PRICE_0_10, &NOW, &14, &true);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::PriceUnavailable)));
    f.oracle.set(&0, &NOW, &14, &false);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::InvalidPrice)));
    f.oracle.set(&-5, &NOW, &14, &false);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::InvalidPrice)));
    f.oracle.set(&PRICE_0_10, &(NOW + 1), &14, &false);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::StalePrice)));
    f.oracle.set(&PRICE_0_10, &(NOW - 901), &14, &false);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::StalePrice)));
    f.oracle.set(&PRICE_0_10, &(NOW - 900), &14, &false); // exactly max age: accepted
    assert_eq!(pay(&f, 1), Ok(()));
}

#[test]
fn only_transfer_from_the_account_on_the_configured_token_is_allowed() {
    let f = setup();
    let pk = vec![&f.e, f.passkey.clone()];
    let try_ctx = |ctx: Context| f.policy.try_enforce(&ctx, &pk, &f.rule, &f.account).err().unwrap().unwrap();
    let to: Val = Address::generate(&f.e).into_val(&f.e);
    let acc: Val = f.account.clone().into_val(&f.e);
    let amt: Val = (10 * XLM).into_val(&f.e);
    // approve would let a passkey-only signer grant an unlimited allowance
    let approve = vec![&f.e, acc.clone(), to.clone(), amt.clone(), 1000u32.into_val(&f.e)];
    assert_eq!(try_ctx(transfer_fn(&f, &f.token, symbol_short!("approve"), approve)), err(UsdTierError::NotAllowed));
    // transfer_from / burn
    let tf = vec![&f.e, acc.clone(), acc.clone(), to.clone(), amt.clone()];
    assert_eq!(try_ctx(transfer_fn(&f, &f.token, Symbol::new(&f.e, "transfer_from"), tf)), err(UsdTierError::NotAllowed));
    let burn = vec![&f.e, acc.clone(), amt.clone()];
    assert_eq!(try_ctx(transfer_fn(&f, &f.token, symbol_short!("burn"), burn)), err(UsdTierError::NotAllowed));
    // a different token contract
    assert_eq!(try_ctx(transfer_ctx(&f, &f.token2, &f.account, 10 * XLM)), err(UsdTierError::NotAllowed));
    // `from` is somebody else
    assert_eq!(try_ctx(transfer_ctx(&f, &f.token, &Address::generate(&f.e), 10 * XLM)), err(UsdTierError::NotAllowed));
    // malformed args
    let bad = vec![&f.e, acc.clone(), to.clone(), 5u32.into_val(&f.e)];
    assert_eq!(try_ctx(transfer_fn(&f, &f.token, symbol_short!("transfer"), bad)), err(UsdTierError::NotAllowed));
    // negative amount
    assert_eq!(try_ctx(transfer_ctx(&f, &f.token, &f.account, -1)), err(UsdTierError::NegativeAmount));
    // nothing was charged
    assert_eq!(f.policy.remaining_usd(&f.account), 100 * USD);
}

#[test]
fn zero_amount_transfer_is_free() {
    let f = setup();
    assert_eq!(pay(&f, 1000), Ok(()));
    assert_eq!(pay(&f, 0), Ok(()));
}

#[test]
fn all_rule_signers_must_be_authenticated() {
    let f = setup();
    let other = signer(&f.e, 2);
    let ctx = transfer_ctx(&f, &f.token, &f.account, XLM);
    // nobody
    let r = f.policy.try_enforce(&ctx, &Vec::new(&f.e), &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::MissingSigner));
    // a two-signer rule where only one signed
    let mut two = f.rule.clone();
    two.signers = vec![&f.e, f.passkey.clone(), other.clone()];
    let r = f.policy.try_enforce(&ctx, &vec![&f.e, f.passkey.clone()], &two, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::MissingSigner));
    // a signer that is not in the rule
    let r = f.policy.try_enforce(&ctx, &vec![&f.e, other], &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::MissingSigner));
}

#[test]
fn enforce_requires_the_account_auth() {
    let f = setup();
    f.e.set_auths(&[]); // turn off mock_all_auths
    let ctx = transfer_ctx(&f, &f.token, &f.account, XLM);
    assert!(f.policy.try_enforce(&ctx, &vec![&f.e, f.passkey.clone()], &f.rule, &f.account).is_err());
}

#[test]
fn install_validates_params_and_rule_scope() {
    let f = setup();
    let acc2 = Address::generate(&f.e);
    let r = f.policy.try_install(&params(&f, &f.token, 0), &f.rule, &acc2);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::InvalidParams));
    let mut p = params(&f, &f.token, USD);
    p.token_decimals = 18; // does not match the token on chain
    assert_eq!(f.policy.try_install(&p, &f.rule, &acc2).err().unwrap().unwrap(), err(UsdTierError::InvalidParams));
    let mut p = params(&f, &f.token, USD);
    p.max_price_age = 3601;
    assert_eq!(f.policy.try_install(&p, &f.rule, &acc2).err().unwrap().unwrap(), err(UsdTierError::InvalidParams));
    // the rule must be scoped to the token: a Default rule would let the policy sit on admin calls
    let mut default_rule = f.rule.clone();
    default_rule.context_type = ContextRuleType::Default;
    let r = f.policy.try_install(&params(&f, &f.token, USD), &default_rule, &acc2);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::RuleMustTargetToken));
    // twice on the same rule
    let r = f.policy.try_install(&params(&f, &f.token, 100 * USD), &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::AlreadyInstalled));
}

#[test]
fn uninstall_removes_config_and_last_rule_removes_budget() {
    let f = setup();
    assert_eq!(pay(&f, 100), Ok(()));
    f.policy.uninstall(&f.rule, &f.account);
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::NotInstalled)));
    assert_eq!(f.policy.try_remaining_usd(&f.account).err().unwrap().unwrap(), err(UsdTierError::NotInstalled));
}

#[test]
fn history_cap_fails_closed() {
    let f = setup();
    for _ in 0..MAX_HISTORY {
        assert_eq!(pay(&f, 1), Ok(()));
    }
    assert_eq!(pay(&f, 1), Err(err(UsdTierError::HistoryFull)));
}

#[test]
fn rounding_is_up_and_overflow_fails_closed() {
    let f = setup();
    assert_eq!(f.policy.quote_usd(&f.account, &1, &1), 1); // 1e-8 USD -> 1 unit (1e-7)
    assert_eq!(f.policy.quote_usd(&f.account, &1, &(10 * XLM)), USD);
    let r = f.policy.try_quote_usd(&f.account, &1, &i128::MAX);
    assert_eq!(r.err().unwrap().unwrap(), err(UsdTierError::Overflow));
}
