// Unit tests: the policy called directly, as the OZ account calls it from __check_auth, with a
// mock SEP-40 oracle (per-asset prices) and two Stellar Asset Contracts standing in for XLM and USDC.
extern crate std;

use super::*;
use soroban_sdk::{
    contract, contractimpl, symbol_short,
    testutils::{Address as _, Ledger},
    vec, Bytes, Env, IntoVal, String, Symbol, Val,
};

// ------------------------------------------------------------ mock oracle (per asset)

#[contract]
pub struct MockOracle;

#[contractimpl]
impl MockOracle {
    pub fn set_decimals(e: Env, d: u32) {
        e.storage().instance().set(&symbol_short!("d"), &d);
    }
    /// price None = the feed has no price for this asset.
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

// ------------------------------------------------------------ fixture

const NOW: u64 = 1_797_504_000;
const USD: i128 = 10_000_000; // 1 USD in policy units (7 decimals)
const UNIT: i128 = 10_000_000; // 1 token (7 decimals)
const D14: i128 = 100_000_000_000_000; // 1.0 with 14 oracle decimals

struct F {
    e: Env,
    policy: DualLimitPolicyClient<'static>,
    oracle: MockOracleClient<'static>,
    account: Address,
    xlm: Address,
    usdc: Address,
    passkey: Signer,
    xlm_rule: ContextRule,
    usdc_rule: ContextRule,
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

fn sym(e: &Env, s: &str) -> Asset {
    Asset::Other(Symbol::new(e, s))
}

/// XLM: band 0.01..10 USD, cap 1000 XLM/24h. USDC: band 0.95..1.05 USD, cap 50 USDC/24h. Shared 100 USD.
fn xlm_params(f: &F) -> DualLimitParams {
    DualLimitParams {
        oracle: f.oracle.address.clone(),
        token: f.xlm.clone(),
        asset: sym(&f.e, "XLM"),
        token_decimals: 7,
        daily_limit_usd: 100 * USD,
        daily_limit_units: 1000 * UNIT,
        max_price_age: 900,
        min_price_usd: USD / 100,
        max_price_usd: 10 * USD,
    }
}
fn usdc_params(f: &F) -> DualLimitParams {
    DualLimitParams {
        oracle: f.oracle.address.clone(),
        token: f.usdc.clone(),
        asset: sym(&f.e, "USDC"),
        token_decimals: 7,
        daily_limit_usd: 100 * USD,
        daily_limit_units: 50 * UNIT,
        max_price_age: 900,
        min_price_usd: USD * 95 / 100,
        max_price_usd: USD * 105 / 100,
    }
}

fn set_price(f: &F, asset: &str, price: i128, ts: u64) {
    f.oracle.set(&sym(&f.e, asset), &Some((price, ts)));
}

fn setup() -> F {
    let e = Env::default();
    e.mock_all_auths();
    e.ledger().set_timestamp(NOW);
    let policy = DualLimitPolicyClient::new(&e, &e.register(DualLimitPolicy, ()));
    let oracle = MockOracleClient::new(&e, &e.register(MockOracle, ()));
    oracle.set_decimals(&14);
    let account = Address::generate(&e);
    let xlm = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let usdc = e.register_stellar_asset_contract_v2(Address::generate(&e)).address();
    let passkey = signer(&e, 1);
    let xlm_rule = rule(&e, 1, &xlm, vec![&e, passkey.clone()]);
    let usdc_rule = rule(&e, 2, &usdc, vec![&e, passkey.clone()]);
    let f = F { e, policy, oracle, account, xlm, usdc, passkey, xlm_rule, usdc_rule };
    set_price(&f, "XLM", D14 / 10, NOW); // 0.10 USD
    set_price(&f, "USDC", D14 * 9998 / 10000, NOW); // 0.9998 USD, not assumed to be 1
    f.policy.install(&xlm_params(&f), &f.xlm_rule, &f.account);
    f.policy.install(&usdc_params(&f), &f.usdc_rule, &f.account);
    f
}

fn ctx(f: &F, token: &Address, fn_name: Symbol, from: &Address, amount: i128) -> Context {
    let args: Vec<Val> = vec![&f.e, from.into_val(&f.e), Address::generate(&f.e).into_val(&f.e), amount.into_val(&f.e)];
    Context::Contract(ContractContext { contract: token.clone(), fn_name, args })
}

fn pay_units(f: &F, token: &Address, rule: &ContextRule, units: i128) -> Result<(), soroban_sdk::Error> {
    let c = ctx(f, token, symbol_short!("transfer"), &f.account, units);
    f.policy.try_enforce(&c, &vec![&f.e, f.passkey.clone()], rule, &f.account).map(|_| ()).map_err(|e| e.unwrap())
}
fn pay_xlm(f: &F, units: i128) -> Result<(), soroban_sdk::Error> {
    pay_units(f, &f.xlm, &f.xlm_rule, units)
}
fn pay_usdc(f: &F, units: i128) -> Result<(), soroban_sdk::Error> {
    pay_units(f, &f.usdc, &f.usdc_rule, units)
}
fn err(x: DualLimitError) -> soroban_sdk::Error {
    x.into()
}

// ------------------------------------------------------------ both limits

#[test]
fn within_both_limits_passes_and_both_are_recorded() {
    let f = setup();
    assert_eq!(pay_xlm(&f, 100 * UNIT), Ok(())); // 10 USD
    assert_eq!(f.policy.remaining_usd(&f.account), 90 * USD);
    assert_eq!(f.policy.remaining_units(&f.account, &f.xlm), 900 * UNIT);
    assert_eq!(f.policy.remaining_units(&f.account, &f.usdc), 50 * UNIT);
    assert_eq!(f.policy.version(), POLICY_VERSION);
}

#[test]
fn unit_cap_holds_when_the_oracle_price_is_wrongly_low() {
    let f = setup();
    // Oracle reports 0.0100 USD (the lowest price in band): 1000 XLM = 10 USD, far within the USD limit.
    set_price(&f, "XLM", D14 / 100, NOW);
    assert_eq!(pay_xlm(&f, 1000 * UNIT), Ok(()));
    // The unit cap is reached even though 90 USD of the USD allowance is left.
    assert_eq!(f.policy.remaining_usd(&f.account), 90 * USD);
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::UnitLimitExceeded)));
}

#[test]
fn price_below_band_is_refused_not_used() {
    let f = setup();
    // A broken feed says XLM = 0.000001 USD: without the band, 1000 XLM would cost almost no allowance.
    set_price(&f, "XLM", D14 / 1_000_000, NOW);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::PriceOutOfBounds)));
}

#[test]
fn usd_limit_holds_when_units_are_within_cap() {
    let f = setup();
    set_price(&f, "XLM", D14 * 2, NOW); // 2 USD per XLM
    assert_eq!(pay_xlm(&f, 50 * UNIT), Ok(())); // 100 USD exactly: boundary passes
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::DailyLimitExceeded)));
    assert_eq!(f.policy.remaining_units(&f.account, &f.xlm), 950 * UNIT);
}

#[test]
fn unit_boundary_exact_passes_one_more_fails() {
    let f = setup();
    set_price(&f, "XLM", D14 / 100, NOW);
    assert_eq!(pay_xlm(&f, 999 * UNIT), Ok(()));
    assert_eq!(pay_xlm(&f, UNIT), Ok(())); // exactly 1000
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::UnitLimitExceeded)));
}

#[test]
fn usd_rounds_up_so_splitting_never_saves_allowance() {
    let f = setup();
    // 1 stroop at 0.10 USD = 0.00000001 USD -> charged 0.0000001 (one USD unit), rounded up.
    assert_eq!(f.policy.quote_usd(&f.account, &1, &1), 1);
    assert_eq!(pay_xlm(&f, 1), Ok(()));
    assert_eq!(pay_xlm(&f, 1), Ok(()));
    assert_eq!(f.policy.get_budget(&f.account).spent, 2);
    // One payment of 2 stroops would have cost 1 unit: splitting cost more, never less.
    assert_eq!(f.policy.quote_usd(&f.account, &1, &2), 1);
}

#[test]
fn split_payments_accumulate_in_both_budgets() {
    let f = setup();
    for _ in 0..10 {
        assert_eq!(pay_xlm(&f, 100 * UNIT), Ok(())); // 10 x (100 XLM, 10 USD)
    }
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::UnitLimitExceeded)));
    assert_eq!(f.policy.remaining_usd(&f.account), 0);
}

// ------------------------------------------------------------ multi-asset

#[test]
fn usd_allowance_is_shared_across_assets() {
    let f = setup();
    assert_eq!(pay_xlm(&f, 600 * UNIT), Ok(())); // 60 USD
    // 40.1 USDC at 0.9998 = 40.09198 USD > 40 USD left -> refused although USDC's unit cap allows it.
    assert_eq!(pay_usdc(&f, 401 * UNIT / 10), Err(err(DualLimitError::DailyLimitExceeded)));
    assert_eq!(pay_usdc(&f, 40 * UNIT), Ok(())); // 39.992 USD
    assert_eq!(f.policy.remaining_units(&f.account, &f.usdc), 10 * UNIT);
}

#[test]
fn unit_caps_are_independent_per_asset() {
    let f = setup();
    assert_eq!(pay_usdc(&f, 50 * UNIT), Ok(()));
    assert_eq!(pay_usdc(&f, 1), Err(err(DualLimitError::UnitLimitExceeded)));
    assert_eq!(pay_xlm(&f, 100 * UNIT), Ok(())); // XLM cap untouched
}

#[test]
fn usdc_is_priced_by_the_oracle_not_assumed_one_dollar() {
    let f = setup();
    // 10 USDC at 0.9998 -> 9.998 USD
    assert_eq!(f.policy.quote_usd(&f.account, &2, &(10 * UNIT)), 99_980_000);
    // A de-peg to 0.90 leaves the 0.95..1.05 band: classical-only USDC payments stop.
    set_price(&f, "USDC", D14 * 90 / 100, NOW);
    assert_eq!(pay_usdc(&f, UNIT), Err(err(DualLimitError::PriceOutOfBounds)));
    // Band edges are inclusive.
    set_price(&f, "USDC", D14 * 95 / 100, NOW);
    assert_eq!(pay_usdc(&f, UNIT), Ok(()));
    set_price(&f, "USDC", D14 * 105 / 100, NOW);
    assert_eq!(pay_usdc(&f, UNIT), Ok(()));
    set_price(&f, "USDC", D14 * 105 / 100 + 1, NOW);
    assert_eq!(pay_usdc(&f, UNIT), Err(err(DualLimitError::PriceOutOfBounds)));
}

#[test]
fn token_without_a_rule_is_not_payable() {
    let f = setup();
    let other = f.e.register_stellar_asset_contract_v2(Address::generate(&f.e)).address();
    // A rule that targets another token but was never installed with this policy.
    let r = rule(&f.e, 9, &other, vec![&f.e, f.passkey.clone()]);
    assert_eq!(pay_units(&f, &other, &r, UNIT), Err(err(DualLimitError::NotInstalled)));
    // The XLM rule cannot move USDC.
    assert_eq!(pay_units(&f, &f.usdc, &f.xlm_rule, UNIT), Err(err(DualLimitError::NotAllowed)));
}

// ------------------------------------------------------------ oracle failures (fail closed)

#[test]
fn missing_stale_future_zero_negative_prices_are_refused() {
    let f = setup();
    f.oracle.set(&sym(&f.e, "XLM"), &None);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::PriceUnavailable)));
    set_price(&f, "XLM", D14 / 10, NOW - 901);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::StalePrice)));
    set_price(&f, "XLM", D14 / 10, NOW - 900); // exactly max age: accepted
    assert_eq!(pay_xlm(&f, UNIT), Ok(()));
    set_price(&f, "XLM", D14 / 10, NOW + 1);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::StalePrice)));
    set_price(&f, "XLM", 0, NOW);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::InvalidPrice)));
    set_price(&f, "XLM", -1, NOW);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::InvalidPrice)));
}

#[test]
fn extreme_prices_are_refused_without_overflow() {
    let f = setup();
    set_price(&f, "XLM", i128::MAX, NOW);
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::PriceOutOfBounds)));
    set_price(&f, "XLM", D14 * 11, NOW); // 11 USD, above the 10 USD band
    assert_eq!(pay_xlm(&f, UNIT), Err(err(DualLimitError::PriceOutOfBounds)));
}

#[test]
fn huge_amount_is_refused_by_the_unit_cap_before_any_overflow() {
    let f = setup();
    assert_eq!(pay_xlm(&f, i128::MAX), Err(err(DualLimitError::UnitLimitExceeded)));
}

#[test]
fn refused_payment_leaves_both_budgets_unchanged() {
    let f = setup();
    assert_eq!(pay_xlm(&f, 100 * UNIT), Ok(()));
    set_price(&f, "XLM", 0, NOW);
    assert!(pay_xlm(&f, UNIT).is_err());
    assert_eq!(f.policy.remaining_usd(&f.account), 90 * USD);
    assert_eq!(f.policy.remaining_units(&f.account, &f.xlm), 900 * UNIT);
}

// ------------------------------------------------------------ window

#[test]
fn rolling_window_boundary() {
    let f = setup();
    set_price(&f, "XLM", D14 / 100, NOW);
    assert_eq!(pay_xlm(&f, 1000 * UNIT), Ok(()));
    f.e.ledger().set_timestamp(NOW + WINDOW_SECONDS - 1);
    set_price(&f, "XLM", D14 / 100, NOW + WINDOW_SECONDS - 1);
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::UnitLimitExceeded)));
    f.e.ledger().set_timestamp(NOW + WINDOW_SECONDS);
    set_price(&f, "XLM", D14 / 100, NOW + WINDOW_SECONDS);
    assert_eq!(pay_xlm(&f, 1000 * UNIT), Ok(()));
}

#[test]
fn history_is_bounded() {
    let f = setup();
    for _ in 0..MAX_HISTORY {
        assert_eq!(pay_xlm(&f, 1), Ok(()));
    }
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::HistoryFull)));
}

// ------------------------------------------------------------ authorization and context

#[test]
fn every_rule_signer_must_sign() {
    let f = setup();
    let other = signer(&f.e, 2);
    let r = rule(&f.e, 1, &f.xlm, vec![&f.e, f.passkey.clone(), other]);
    let c = ctx(&f, &f.xlm, symbol_short!("transfer"), &f.account, UNIT);
    let res = f.policy.try_enforce(&c, &vec![&f.e, f.passkey.clone()], &r, &f.account);
    assert_eq!(res.err().unwrap().unwrap(), err(DualLimitError::MissingSigner));
}

#[test]
fn only_transfer_from_the_account_is_allowed() {
    let f = setup();
    let approve = ctx(&f, &f.xlm, symbol_short!("approve"), &f.account, UNIT);
    let r = f.policy.try_enforce(&approve, &vec![&f.e, f.passkey.clone()], &f.xlm_rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(DualLimitError::NotAllowed));
    let foreign = ctx(&f, &f.xlm, symbol_short!("transfer"), &Address::generate(&f.e), UNIT);
    let r = f.policy.try_enforce(&foreign, &vec![&f.e, f.passkey.clone()], &f.xlm_rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), err(DualLimitError::NotAllowed));
    assert_eq!(pay_xlm(&f, -1), Err(err(DualLimitError::NegativeAmount)));
    assert_eq!(pay_xlm(&f, 0), Ok(())); // moves nothing, records nothing
    assert_eq!(f.policy.get_budget(&f.account).history.len(), 0);
}

// ------------------------------------------------------------ install / configuration changes

#[test]
fn install_validates_parameters() {
    let f = setup();
    let r = rule(&f.e, 5, &f.xlm, vec![&f.e, f.passkey.clone()]);
    let bad = |m: &dyn Fn(&mut DualLimitParams)| {
        let mut p = xlm_params(&f);
        m(&mut p);
        f.policy.try_install(&p, &r, &f.account).err().unwrap().unwrap()
    };
    assert_eq!(bad(&|p| p.daily_limit_units = 0), err(DualLimitError::InvalidParams));
    assert_eq!(bad(&|p| p.daily_limit_usd = -1), err(DualLimitError::InvalidParams));
    assert_eq!(bad(&|p| p.max_price_age = 3601), err(DualLimitError::InvalidParams));
    assert_eq!(bad(&|p| p.min_price_usd = 0), err(DualLimitError::InvalidParams));
    assert_eq!(bad(&|p| { p.min_price_usd = 2 * USD; p.max_price_usd = USD; }), err(DualLimitError::InvalidParams));
    assert_eq!(bad(&|p| p.token_decimals = 6), err(DualLimitError::InvalidParams));
    assert_eq!(bad(&|p| p.asset = sym(&f.e, "NOPE")), err(DualLimitError::PriceUnavailable));
    assert_eq!(bad(&|p| p.daily_limit_usd = 99 * USD), err(DualLimitError::LimitMismatch));
    assert_eq!(bad(&|p| p.daily_limit_units = 999 * UNIT), err(DualLimitError::LimitMismatch));
    // Same limits on a second XLM rule: accepted and shares both budgets.
    f.policy.install(&xlm_params(&f), &r, &f.account);
    assert_eq!(pay_units(&f, &f.xlm, &r, 600 * UNIT), Ok(()));
    assert_eq!(pay_xlm(&f, 401 * UNIT), Err(err(DualLimitError::UnitLimitExceeded)));
}

#[test]
fn rule_must_target_its_token() {
    let f = setup();
    let r = rule(&f.e, 6, &f.usdc, vec![&f.e, f.passkey.clone()]);
    let e = f.policy.try_install(&xlm_params(&f), &r, &f.account).err().unwrap().unwrap();
    assert_eq!(e, err(DualLimitError::RuleMustTargetToken));
}

#[test]
fn uninstall_keeps_shared_history_until_the_last_rule() {
    let f = setup();
    assert_eq!(pay_xlm(&f, 100 * UNIT), Ok(()));
    f.policy.uninstall(&f.usdc_rule, &f.account);
    // Removing the USDC rule does not reset the shared USD budget.
    assert_eq!(f.policy.remaining_usd(&f.account), 90 * USD);
    assert_eq!(pay_usdc(&f, UNIT), Err(err(DualLimitError::NotInstalled)));
    f.policy.uninstall(&f.xlm_rule, &f.account);
    assert!(f.policy.try_get_budget(&f.account).is_err());
}

// ------------------------------------------------------------ storage archival

#[test]
fn archival_does_not_reset_the_budgets() {
    // Persistent entries are never deleted: once archived they are restored on access (CAP-0066,
    // automatic restoration since Protocol 23). So archival cannot be used to reset a budget or
    // drop a rule: after the jump the rules, limits and caps are exactly as before.
    let f = setup();
    assert_eq!(pay_xlm(&f, UNIT), Ok(()));
    let seq = f.e.ledger().sequence();
    f.e.ledger().set_sequence_number(seq + TTL_EXTEND + 10);
    let t = NOW + 40 * WINDOW_SECONDS;
    f.e.ledger().set_timestamp(t);
    set_price(&f, "XLM", D14 / 100, t);
    assert_eq!(f.policy.get_rule_config(&f.account, &1).max_price_age, 900);
    assert_eq!(f.policy.get_budget(&f.account).limit, 100 * USD);
    assert_eq!(pay_xlm(&f, 1000 * UNIT), Ok(()));
    assert_eq!(pay_xlm(&f, 1), Err(err(DualLimitError::UnitLimitExceeded)));
}

#[test]
fn use_extends_ttl() {
    let f = setup();
    let seq = f.e.ledger().sequence();
    for i in 1..=3u32 {
        f.e.ledger().set_sequence_number(seq + i * (TTL_EXTEND - DAY_IN_LEDGERS));
        f.e.ledger().set_timestamp(NOW + i as u64 * 29 * WINDOW_SECONDS);
        set_price(&f, "XLM", D14 / 10, NOW + i as u64 * 29 * WINDOW_SECONDS);
        assert_eq!(pay_xlm(&f, UNIT), Ok(()));
    }
}

// ------------------------------------------------------------ review L2 / L3 (2026-12-18)

#[test]
fn only_the_account_itself_can_install_enforce_or_uninstall() {
    // Without the account's authorization (no mocks), every state-changing entry point refuses.
    // From the account, this authorization only comes from its own __check_auth under an admin rule.
    let f = setup();
    f.e.set_auths(&[]);
    let c = ctx(&f, &f.xlm, symbol_short!("transfer"), &f.account, UNIT);
    assert!(f.policy.try_enforce(&c, &vec![&f.e, f.passkey.clone()], &f.xlm_rule, &f.account).is_err());
    let r3 = rule(&f.e, 3, &f.xlm, vec![&f.e, f.passkey.clone()]);
    assert!(f.policy.try_install(&xlm_params(&f), &r3, &f.account).is_err());
    assert!(f.policy.try_uninstall(&f.xlm_rule, &f.account).is_err());
    // nothing changed
    assert_eq!(f.policy.get_budget(&f.account).spent, 0);
    assert_eq!(f.policy.get_budget(&f.account).rules, 2);
}

#[test]
fn enforce_records_the_account_auth() {
    let f = setup();
    assert_eq!(pay_xlm(&f, UNIT), Ok(()));
    let auths = f.e.auths();
    assert!(auths.iter().any(|(a, _)| *a == f.account), "enforce must require the account's auth");
}

#[test]
fn archival_inside_the_window_keeps_the_spend() {
    // Ledger sequence jumps past the TTL (entries archived) while the clock stays inside the 24 h window:
    // the spend must still count, so archival cannot reset a budget early.
    let f = setup();
    assert_eq!(pay_xlm(&f, 400 * UNIT), Ok(()));
    let seq = f.e.ledger().sequence();
    f.e.ledger().set_sequence_number(seq + TTL_EXTEND + 10);
    let t = NOW + 3600;
    f.e.ledger().set_timestamp(t);
    set_price(&f, "XLM", D14 / 10, t);
    assert_eq!(f.policy.get_unit_budget(&f.account, &f.xlm).spent, 400 * UNIT);
    assert_eq!(pay_xlm(&f, 601 * UNIT), Err(err(DualLimitError::UnitLimitExceeded)));
    assert_eq!(pay_xlm(&f, 600 * UNIT), Ok(()));
}
