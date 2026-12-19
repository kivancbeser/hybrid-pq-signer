// Integration tests: a real OpenZeppelin smart account (`do_check_auth`, the same library code as
// the deployed multisig example), real ed25519 signatures over the OZ auth digest, real Soroban
// authorization entries (nonces, expiration) and real SAC token transfers.
//
// Stand-ins (stated plainly): the owner's passkey and ML-DSA key are ed25519 keys behind the OZ
// ed25519 verifier here. What is tested is the rule and policy logic, not the WebAuthn or ML-DSA
// verifiers (those have their own tests and testnet evidence).
extern crate std;

use core::cell::Cell;
use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl,
    crypto::Hash,
    map,
    testutils::{Address as _, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        Hash as XdrHash, HashIdPreimage, HashIdPreimageSorobanAuthorization, InvokeContractArgs,
        Limits, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry, SorobanAuthorizedFunction,
        SorobanAuthorizedInvocation, SorobanCredentials, WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, TryFromVal, Val, Vec,
};
use stellar_accounts::{
    smart_account::{
        add_context_rule, do_check_auth, AuthDigestPreimage, AuthPayload, ContextRule, ContextRuleType,
        ExecutionEntryPoint, Signer, SmartAccount, SmartAccountError,
    },
    verifiers::{ed25519, Verifier},
};

use crate::test::{sym, MockOracle, MockOracleClient, D14, NOW, UNIT, USD};
use crate::{AgentParams, AgentPolicy, AgentPolicyClient, TokenLimit};

// ------------------------------------------------------------ contracts used by the tests

#[contract]
struct Account;

#[contractimpl]
impl CustomAccountInterface for Account {
    type Error = SmartAccountError;
    type Signature = AuthPayload;
    fn __check_auth(e: Env, payload: Hash<32>, sigs: AuthPayload, ctxs: Vec<Context>) -> Result<(), Self::Error> {
        do_check_auth(&e, &payload, &sigs, &ctxs)
    }
}

#[contractimpl(contracttrait)]
impl SmartAccount for Account {}

#[contractimpl(contracttrait)]
impl ExecutionEntryPoint for Account {}

#[contract]
struct Ed25519Verifier;

#[contractimpl]
impl Verifier for Ed25519Verifier {
    type KeyData = BytesN<32>;
    type SigData = BytesN<64>;
    fn verify(e: &Env, hash: Bytes, key: BytesN<32>, sig: BytesN<64>) -> bool {
        ed25519::verify(e, &hash, &key, &sig)
    }
    fn canonicalize_key(e: &Env, key: BytesN<32>) -> Bytes {
        ed25519::canonicalize_key(e, &key)
    }
    fn batch_canonicalize_key(e: &Env, keys: Vec<BytesN<32>>) -> Vec<Bytes> {
        ed25519::batch_canonicalize_key(e, &keys)
    }
}

/// A dApp-like contract that moves the account's tokens inside its own call (nested transfer).
#[contract]
struct Forwarder;

#[contractimpl]
impl Forwarder {
    /// No auth of its own: the account authorizes only the inner `transfer`.
    pub fn pay(e: Env, token: Address, from: Address, to: Address, amount: i128) {
        TokenClient::new(&e, &token).transfer(&from, &to, &amount);
    }
    /// Requires the account's auth for itself too (outer context + inner transfer).
    pub fn pay_auth(e: Env, token: Address, from: Address, to: Address, amount: i128) {
        from.require_auth();
        TokenClient::new(&e, &token).transfer(&from, &to, &amount);
    }
}

// ------------------------------------------------------------ fixture

const SEQ: u32 = 1_000;

std::thread_local! {
    /// Test-only override: rule ids an agent signature CLAIMS (to forge a mismatch with the real ones).
    static CLAIM_IDS: std::cell::RefCell<Option<std::vec::Vec<u32>>> = std::cell::RefCell::new(None);
}

struct Key {
    signer: Signer,
    sk: SigningKey,
    /// v6 agent key (verified by agent-policy): its signature also carries the payload and rule ids.
    agent: bool,
}

struct F {
    e: Env,
    account: Address,
    policy: AgentPolicyClient<'static>,
    oracle: MockOracleClient<'static>,
    guard: Address,
    xlm: Address,
    xlm_c: TokenClient<'static>,
    shop: Address,
    passkey: Key,
    mldsa: Key,
    agent_a: Key,
    agent_b: Key,
    admin_rule: u32,
    rule_a: u32,
    rule_b: u32,
    emergency_rule: u32,
    brake: agent_brake::AgentBrakeClient<'static>,
    nonce: Cell<i64>,
}

/// An agent key bound to (account, rule id) whose verifier is the agent policy itself.
fn bound_key(e: &Env, policy: &Address, account: &Address, rule: u32, seed: u8) -> Key {
    use soroban_sdk::xdr::ToXdr;
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let mut kd = Bytes::from_array(e, sk.verifying_key().as_bytes());
    kd.extend_from_array(&rule.to_be_bytes());
    kd.append(&account.clone().to_xdr(e));
    Key { signer: Signer::External(policy.clone(), kd), sk, agent: true }
}

fn key(e: &Env, verifier: &Address, seed: u8) -> Key {
    let sk = SigningKey::from_bytes(&[seed; 32]);
    let pk = Bytes::from_array(e, sk.verifying_key().as_bytes());
    Key { signer: Signer::External(verifier.clone(), pk), sk, agent: false }
}

fn agent_params(f_e: &Env, oracle: &Address, xlm: &Address, shop: &Address) -> AgentParams {
    AgentParams {
        oracle: oracle.clone(),
        max_price_age: 900,
        tokens: vec![
            f_e,
            TokenLimit {
                token: xlm.clone(),
                asset: sym(f_e, "XLM"),
                decimals: 7,
                max_per_tx_units: 50 * UNIT,
                daily_units: 200 * UNIT,
                min_price_usd: USD / 100,
                max_price_usd: 10 * USD,
            },
        ],
        recipients: vec![f_e, shop.clone()],
        max_per_tx_usd: 5 * USD,
        daily_limit_usd: 20 * USD,
        pool_limit_usd: 30 * USD,
        expires_at: NOW + 7 * 86_400,
    }
}

fn setup() -> F {
    let e = Env::default();
    e.ledger().set_timestamp(NOW);
    e.ledger().set_sequence_number(SEQ);
    e.mock_all_auths();

    let account = e.register(Account, ());
    let verifier = e.register(Ed25519Verifier, ());
    let brake = agent_brake::AgentBrakeClient::new(&e, &e.register(agent_brake::AgentBrake, ()));
    let policy = AgentPolicyClient::new(&e, &e.register(AgentPolicy, (brake.address.clone(),)));
    let guard = e.register(fn_guard_policy::FnGuardPolicy, ());
    let oracle = MockOracleClient::new(&e, &e.register(MockOracle, ()));
    oracle.set_decimals(&14);
    oracle.set(&sym(&e, "XLM"), &Some((D14, NOW))); // 1.00 USD per XLM keeps the arithmetic readable
    let issuer = Address::generate(&e);
    let xlm = e.register_stellar_asset_contract_v2(issuer).address();
    StellarAssetClient::new(&e, &xlm).mint(&account, &(10_000 * UNIT));
    let shop = Address::generate(&e);

    let passkey = key(&e, &verifier, 1);
    let mldsa = key(&e, &verifier, 2);
    // Rule ids: 0 admin, 1 agent A, 2 agent B, 3 emergency (OZ NextId starts at 0).
    let agent_a = bound_key(&e, &policy.address, &account, 1, 3);
    let agent_b = bound_key(&e, &policy.address, &account, 2, 4);

    let p = agent_params(&e, &oracle.address, &xlm, &shop);
    let (admin_rule, rule_a, rule_b, emergency_rule) = e.as_contract(&account, || {
        let admin = add_context_rule(
            &e,
            &ContextRuleType::Default,
            &String::from_str(&e, "admin"),
            None,
            &vec![&e, passkey.signer.clone(), mldsa.signer.clone()],
            &Map::new(&e),
        )
        .id;
        let mut pol = Map::new(&e);
        pol.set(policy.address.clone(), p.clone().into_val(&e));
        let a = add_context_rule(&e, &ContextRuleType::Default, &String::from_str(&e, "agent-a"), Some(SEQ + 100_000), &vec![&e, agent_a.signer.clone()], &pol).id;
        let b = add_context_rule(&e, &ContextRuleType::Default, &String::from_str(&e, "agent-b"), Some(SEQ + 100_000), &vec![&e, agent_b.signer.clone()], &pol).id;
        // Emergency rule (review N3 fix): passkey only, scoped to the tighten-only agent-brake. No policy needed:
        // the brake has no function that loosens anything.
        let em = add_context_rule(&e, &ContextRuleType::CallContract(brake.address.clone()), &String::from_str(&e, "emergency"), None, &vec![&e, passkey.signer.clone()], &Map::new(&e)).id;
        (admin, a, b, em)
    });
    let xlm_c = TokenClient::new(&e, &xlm);
    F { e, account, policy, oracle, guard, xlm, xlm_c, shop, passkey, mldsa, agent_a, agent_b, admin_rule, rule_a, rule_b, emergency_rule, brake, nonce: Cell::new(100) }
}

// ------------------------------------------------------------ auth entry construction

fn sv<T: IntoVal<Env, Val>>(e: &Env, v: T) -> ScVal {
    ScVal::try_from_val(e, &v.into_val(e)).unwrap()
}

fn inv(contract: &Address, name: &str, args: std::vec::Vec<ScVal>, subs: std::vec::Vec<SorobanAuthorizedInvocation>) -> SorobanAuthorizedInvocation {
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: name.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: subs.try_into().unwrap(),
    }
}

/// Builds the account's auth entry for `root`, signed by `keys`, selecting `rule_ids` (one per context).
fn entry(f: &F, root: SorobanAuthorizedInvocation, keys: &[&Key], rule_ids: &[u32]) -> SorobanAuthorizationEntry {
    let n = f.nonce.get();
    f.nonce.set(n + 1);
    entry_with_nonce(f, root, keys, rule_ids, n)
}

fn entry_with_nonce(f: &F, root: SorobanAuthorizedInvocation, keys: &[&Key], rule_ids: &[u32], nonce: i64) -> SorobanAuthorizationEntry {
    let e = &f.e;
    let exp = e.ledger().sequence() + 500;
    let pre = HashIdPreimage::SorobanAuthorization(HashIdPreimageSorobanAuthorization {
        network_id: XdrHash(e.ledger().get().network_id),
        nonce,
        signature_expiration_ledger: exp,
        invocation: root.clone(),
    });
    let payload: BytesN<32> = e.crypto().sha256(&Bytes::from_slice(e, &pre.to_xdr(Limits::none()).unwrap())).to_bytes();
    let mut ids = Vec::new(e);
    for id in rule_ids {
        ids.push_back(*id);
    }
    let digest = AuthDigestPreimage { account: f.account.clone(), signature_payload: payload.clone(), context_rule_ids: ids.clone() }.digest(e);
    let mut sigs = map![e];
    for k in keys {
        let mut s = Bytes::from_array(e, &k.sk.sign(&digest.to_array()).to_bytes());
        if k.agent {
            // v6 agent signature: sig || signature_payload || context_rule_ids (u32 BE)
            s.extend_from_array(&payload.to_array());
            let claimed: std::vec::Vec<u32> = CLAIM_IDS.with(|c| c.borrow().clone()).unwrap_or_else(|| rule_ids.to_vec());
            for id in claimed {
                s.extend_from_array(&id.to_be_bytes());
            }
        }
        sigs.set(k.signer.clone(), s);
    }
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: (&f.account).into(),
            nonce,
            signature_expiration_ledger: exp,
            signature: sv(e, AuthPayload { signers: sigs, context_rule_ids: ids }),
        }),
        root_invocation: root,
    }
}

fn transfer_inv(f: &F, token: &Address, to: &Address, amount: i128) -> SorobanAuthorizedInvocation {
    inv(token, "transfer", std::vec![sv(&f.e, f.account.clone()), sv(&f.e, to.clone()), sv(&f.e, amount)], std::vec![])
}

/// The agent (or anyone holding `keys`) asks the account to pay `amount` of XLM to `to`.
fn pay(f: &F, keys: &[&Key], rule: u32, to: &Address, amount: i128) -> bool {
    let en = entry(f, transfer_inv(f, &f.xlm, to, amount), keys, &[rule]);
    f.e.set_auths(&[en]);
    f.xlm_c.try_transfer(&f.account, to, &amount).is_ok()
}

fn policy_call(f: &F, keys: &[&Key], rule: u32, name: &str, args: std::vec::Vec<ScVal>) -> SorobanAuthorizationEntry {
    entry(f, inv(&f.policy.address, name, args, std::vec![]), keys, &[rule])
}

fn brake_call(f: &F, keys: &[&Key], rule: u32, name: &str, args: std::vec::Vec<ScVal>) -> SorobanAuthorizationEntry {
    entry(f, inv(&f.brake.address, name, args, std::vec![]), keys, &[rule])
}

fn bal(f: &F, a: &Address) -> i128 {
    f.xlm_c.balance(a)
}

// ------------------------------------------------------------ tests

#[test]
fn agent_pays_within_limits_with_real_signature() {
    let f = setup();
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, 5 * UNIT));
    assert_eq!(bal(&f, &f.shop), 5 * UNIT);
    assert_eq!(f.policy.status(&f.account, &f.rule_a).spent_usd_24h, 5 * USD);
}

#[test]
fn agent_over_limits_is_refused_and_nothing_moves() {
    let f = setup();
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, 6 * UNIT)); // 6 USD > 5 USD per tx
    for _ in 0..4 {
        assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, 5 * UNIT));
    }
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT)); // agent daily 20 USD reached (split payments)
    assert_eq!(bal(&f, &f.shop), 20 * UNIT);
}

#[test]
fn two_agents_share_the_pool() {
    let f = setup();
    for _ in 0..4 {
        assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, 5 * UNIT));
    }
    assert!(pay(&f, &[&f.agent_b], f.rule_b, &f.shop, 5 * UNIT));
    assert!(pay(&f, &[&f.agent_b], f.rule_b, &f.shop, 5 * UNIT));
    assert!(!pay(&f, &[&f.agent_b], f.rule_b, &f.shop, UNIT)); // pool 30 USD full
    assert_eq!(bal(&f, &f.shop), 30 * UNIT);
}

#[test]
fn unlisted_recipient_is_refused() {
    let f = setup();
    let attacker = Address::generate(&f.e);
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &attacker, UNIT));
    assert_eq!(bal(&f, &attacker), 0);
}

#[test]
fn replayed_authorization_is_refused() {
    let f = setup();
    let en = entry(&f, transfer_inv(&f, &f.xlm, &f.shop, UNIT), &[&f.agent_a], &[f.rule_a]);
    f.e.set_auths(&[en.clone()]);
    assert!(f.xlm_c.try_transfer(&f.account, &f.shop, &UNIT).is_ok());
    f.e.set_auths(&[en]);
    assert!(f.xlm_c.try_transfer(&f.account, &f.shop, &UNIT).is_err());
    assert_eq!(bal(&f, &f.shop), UNIT);
}

#[test]
fn signature_for_one_amount_cannot_be_used_for_another() {
    let f = setup();
    let en = entry(&f, transfer_inv(&f, &f.xlm, &f.shop, UNIT), &[&f.agent_a], &[f.rule_a]);
    f.e.set_auths(&[en]);
    assert!(f.xlm_c.try_transfer(&f.account, &f.shop, &(2 * UNIT)).is_err());
}

#[test]
fn agent_cannot_use_the_admin_emergency_or_other_agent_rules() {
    let f = setup();
    assert!(!pay(&f, &[&f.agent_a], f.admin_rule, &f.shop, UNIT));
    assert!(!pay(&f, &[&f.agent_a], f.rule_b, &f.shop, UNIT));
    let en = policy_call(&f, &[&f.agent_a], f.emergency_rule, "suspend", std::vec![sv(&f.e, f.account.clone())]);
    f.e.set_auths(&[en]);
    assert!(f.policy.try_suspend(&f.account).is_err());
}

#[test]
fn agent_cannot_escalate_or_change_its_own_restrictions() {
    let f = setup();
    let acc = f.account.clone();
    let e = &f.e;
    let cases: std::vec::Vec<(&str, std::vec::Vec<ScVal>)> = std::vec![
        ("remove_context_rule", std::vec![sv(e, f.rule_a)]),
        ("update_context_rule_valid_until", std::vec![sv(e, f.rule_a), sv(e, Option::<u32>::None)]),
        ("remove_policy", std::vec![sv(e, f.rule_a), sv(e, 0u32)]),
        ("add_signer", std::vec![sv(e, f.admin_rule), sv(e, f.agent_a.signer.clone())]),
    ];
    for (name, args) in cases {
        let en = entry(&f, inv(&acc, name, args.clone(), std::vec![]), &[&f.agent_a], &[f.rule_a]);
        e.set_auths(&[en]);
        let ok = match name {
            "remove_context_rule" => crate::test_account::AccountClient::new(e, &acc).try_remove_context_rule(&f.rule_a).is_ok(),
            "update_context_rule_valid_until" => AccountClient::new(e, &acc).try_update_context_rule_valid_until(&f.rule_a, &None).is_ok(),
            "remove_policy" => AccountClient::new(e, &acc).try_remove_policy(&f.rule_a, &0).is_ok(),
            _ => AccountClient::new(e, &acc).try_add_signer(&f.admin_rule, &f.agent_a.signer).is_ok(),
        };
        assert!(!ok, "{name} must be refused");
    }
    // Positive control: the same entry construction signed by passkey + ML-DSA under the admin
    // rule is accepted, so the refusals above come from the rule/policy, not from a malformed entry.
    let en = entry(&f, inv(&acc, "update_context_rule_valid_until", std::vec![sv(e, f.rule_a), sv(e, Some(SEQ + 50u32))], std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &acc).try_update_context_rule_valid_until(&f.rule_a, &Some(SEQ + 50)).is_ok());
    let en = entry(&f, inv(&acc, "add_signer", std::vec![sv(e, f.rule_b), sv(e, f.agent_a.signer.clone())], std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &acc).try_add_signer(&f.rule_b, &f.agent_a.signer).is_ok());
    // Policy admin functions: resume after a suspension, raise the pool.
    f.e.mock_all_auths();
    f.policy.suspend(&acc);
    let en = policy_call(&f, &[&f.agent_a], f.rule_a, "resume", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    assert!(f.policy.try_resume(&acc).is_err());
    let en = policy_call(&f, &[&f.agent_a], f.rule_a, "set_pool_limit", std::vec![sv(e, acc.clone()), sv(e, 1_000 * USD)]);
    e.set_auths(&[en]);
    assert!(f.policy.try_set_pool_limit(&acc, &(1_000 * USD)).is_err());
    assert!(f.policy.is_suspended(&acc));
    assert_eq!(f.policy.get_pool(&acc).limit, 30 * USD);
}

#[test]
fn agent_cannot_approve_or_execute_arbitrary_calls() {
    let f = setup();
    let e = &f.e;
    let spender = Address::generate(e);
    let args = std::vec![sv(e, f.account.clone()), sv(e, spender.clone()), sv(e, 100 * UNIT), sv(e, SEQ + 1000)];
    let en = entry(&f, inv(&f.xlm, "approve", args, std::vec![]), &[&f.agent_a], &[f.rule_a]);
    e.set_auths(&[en]);
    assert!(f.xlm_c.try_approve(&f.account, &spender, &(100 * UNIT), &(SEQ + 1000)).is_err());
    // account.execute(token, transfer, ...) to an unlisted recipient through the account itself.
    let attacker = Address::generate(e);
    let targs: Vec<Val> = vec![e, f.account.into_val(e), attacker.into_val(e), UNIT.into_val(e)];
    let en = entry(&f, inv(&f.account, "execute", std::vec![sv(e, f.xlm.clone()), sv(e, Symbol::new(e, "transfer")), sv(e, targs.clone())], std::vec![]), &[&f.agent_a], &[f.rule_a]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &f.account).try_execute(&f.xlm, &Symbol::new(e, "transfer"), &targs).is_err());
    assert_eq!(bal(&f, &attacker), 0);
    // Positive controls with the hybrid admin rule.
    let args = std::vec![sv(e, f.account.clone()), sv(e, spender.clone()), sv(e, 100 * UNIT), sv(e, SEQ + 1000)];
    let en = entry(&f, inv(&f.xlm, "approve", args, std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    assert!(f.xlm_c.try_approve(&f.account, &spender, &(100 * UNIT), &(SEQ + 1000)).is_ok());
    let en = entry(&f, inv(&f.account, "execute", std::vec![sv(e, f.xlm.clone()), sv(e, Symbol::new(e, "transfer")), sv(e, targs.clone())], std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &f.account).try_execute(&f.xlm, &Symbol::new(e, "transfer"), &targs).is_ok());
    assert_eq!(bal(&f, &attacker), UNIT);
}

#[test]
fn nested_transfer_is_checked_like_a_direct_one() {
    let f = setup();
    let e = &f.e;
    let fwd = e.register(Forwarder, ());
    let fc = ForwarderClient::new(e, &fwd);
    // Inner transfer authorized on its own: same limits and allow-list apply.
    let en = entry(&f, transfer_inv(&f, &f.xlm, &f.shop, 2 * UNIT), &[&f.agent_a], &[f.rule_a]);
    e.set_auths(&[en]);
    assert!(fc.try_pay(&f.xlm, &f.account, &f.shop, &(2 * UNIT)).is_ok());
    let attacker = Address::generate(e);
    let en = entry(&f, transfer_inv(&f, &f.xlm, &attacker, 2 * UNIT), &[&f.agent_a], &[f.rule_a]);
    e.set_auths(&[en]);
    assert!(fc.try_pay(&f.xlm, &f.account, &attacker, &(2 * UNIT)).is_err());
    // A dApp call that needs the account's auth for itself: the outer context is refused.
    let outer = inv(&fwd, "pay_auth", std::vec![sv(e, f.xlm.clone()), sv(e, f.account.clone()), sv(e, f.shop.clone()), sv(e, UNIT)], std::vec![transfer_inv(&f, &f.xlm, &f.shop, UNIT)]);
    let en = entry(&f, outer, &[&f.agent_a], &[f.rule_a, f.rule_a]);
    e.set_auths(&[en]);
    assert!(fc.try_pay_auth(&f.xlm, &f.account, &f.shop, &UNIT).is_err());
    assert_eq!(bal(&f, &f.shop), 2 * UNIT);
    // Positive control: the same two-context entry under the admin rule is accepted.
    let outer = inv(&fwd, "pay_auth", std::vec![sv(e, f.xlm.clone()), sv(e, f.account.clone()), sv(e, f.shop.clone()), sv(e, UNIT)], std::vec![transfer_inv(&f, &f.xlm, &f.shop, UNIT)]);
    let en = entry(&f, outer, &[&f.passkey, &f.mldsa], &[f.admin_rule, f.admin_rule]);
    e.set_auths(&[en]);
    assert!(fc.try_pay_auth(&f.xlm, &f.account, &f.shop, &UNIT).is_ok());
    assert_eq!(bal(&f, &f.shop), 3 * UNIT);
}

#[test]
fn passkey_alone_can_suspend_and_revoke_but_not_resume() {
    let f = setup();
    let e = &f.e;
    let acc = f.account.clone();
    let en = brake_call(&f, &[&f.passkey], f.emergency_rule, "suspend", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    assert!(f.brake.try_suspend(&acc).is_ok());
    assert!(f.policy.is_suspended(&acc));
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    // Passkey alone cannot resume, through the emergency rule or the admin rule.
    let en = policy_call(&f, &[&f.passkey], f.emergency_rule, "resume", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    assert!(f.policy.try_resume(&acc).is_err());
    let en = policy_call(&f, &[&f.passkey], f.admin_rule, "resume", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    assert!(f.policy.try_resume(&acc).is_err());
    // Passkey + ML-DSA (admin rule) can.
    let en = policy_call(&f, &[&f.passkey, &f.mldsa], f.admin_rule, "resume", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    assert!(f.policy.try_resume(&acc).is_ok());
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    // Passkey alone revokes one agent; the other keeps working.
    let en = brake_call(&f, &[&f.passkey], f.emergency_rule, "revoke", std::vec![sv(e, acc.clone()), sv(e, f.rule_a)]);
    e.set_auths(&[en]);
    assert!(f.brake.try_revoke(&acc, &f.rule_a).is_ok());
    assert!(!f.policy.is_active(&acc, &f.rule_a));
    assert!(f.policy.status(&acc, &f.rule_a).revoked, "status view reports the brake revocation");
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    assert!(pay(&f, &[&f.agent_b], f.rule_b, &f.shop, UNIT));
}

#[test]
fn passkey_alone_cannot_raise_the_pool_or_pay_beyond_agent_limits() {
    let f = setup();
    let e = &f.e;
    let acc = f.account.clone();
    let en = policy_call(&f, &[&f.passkey], f.emergency_rule, "set_pool_limit", std::vec![sv(e, acc.clone()), sv(e, 1_000 * USD)]);
    e.set_auths(&[en]);
    assert!(f.policy.try_set_pool_limit(&acc, &(1_000 * USD)).is_err());
    assert!(!pay(&f, &[&f.passkey], f.admin_rule, &f.shop, UNIT)); // admin rule needs ML-DSA too
}

#[test]
fn human_escalation_uses_the_hybrid_rule() {
    let f = setup();
    let vendor = Address::generate(&f.e);
    // The agent may not pay 100 XLM to a new vendor; the owner approves it with passkey + ML-DSA.
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &vendor, 100 * UNIT));
    assert!(pay(&f, &[&f.passkey, &f.mldsa], f.admin_rule, &vendor, 100 * UNIT));
    assert_eq!(bal(&f, &vendor), 100 * UNIT);
    // Human-approved payments do not consume agent budgets.
    assert_eq!(f.policy.get_pool(&f.account).spent, 0);
}

#[test]
fn oz_valid_until_and_policy_expiry_both_stop_the_agent() {
    let f = setup();
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    // Policy expiry (timestamp).
    let t = NOW + 7 * 86_400;
    f.e.ledger().set_timestamp(t);
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, t)));
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    // OZ valid_until (ledger sequence), even before the policy expiry.
    f.e.ledger().set_timestamp(NOW + 60);
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW + 60)));
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    f.e.ledger().set_sequence_number(SEQ + 100_001);
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
}

#[test]
fn stale_price_refuses_agent_payment_end_to_end() {
    let f = setup();
    f.oracle.set(&sym(&f.e, "XLM"), &Some((D14, NOW - 901)));
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    assert_eq!(bal(&f, &f.shop), 0);
}

#[test]
fn removing_an_agent_rule_with_the_hybrid_rule_keeps_the_pool() {
    let f = setup();
    for _ in 0..4 {
        assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, 5 * UNIT));
    }
    let e = &f.e;
    let en = entry(&f, inv(&f.account, "remove_context_rule", std::vec![sv(e, f.rule_a)], std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &f.account).try_remove_context_rule(&f.rule_a).is_ok());
    let p = f.policy.get_pool(&f.account);
    assert_eq!((p.agents, p.spent), (1, 20 * USD));
    assert!(pay(&f, &[&f.agent_b], f.rule_b, &f.shop, 5 * UNIT));
    assert!(pay(&f, &[&f.agent_b], f.rule_b, &f.shop, 5 * UNIT));
    assert!(!pay(&f, &[&f.agent_b], f.rule_b, &f.shop, UNIT));
}

#[test]
fn agent_rule_combined_with_dual_limit_counts_against_the_owner_allowance() {
    let f = setup();
    let e = &f.e;
    use dual_limit_policy::{Asset as DAsset, DualLimitParams, DualLimitPolicy, DualLimitPolicyClient};
    let dual = DualLimitPolicyClient::new(e, &e.register(DualLimitPolicy, ()));
    let dual_oracle = e.register(MockOracle, ());
    let doc = MockOracleClient::new(e, &dual_oracle);
    doc.set_decimals(&14);
    doc.set(&sym(e, "XLM"), &Some((D14, NOW)));
    let next = e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(e));
    let agent_c = bound_key(e, &f.policy.address, &f.account, next, 5);
    let mut ap = agent_params(e, &f.oracle.address, &f.xlm, &f.shop);
    ap.pool_limit_usd = 30 * USD;
    let dp = DualLimitParams {
        oracle: dual_oracle.clone(),
        token: f.xlm.clone(),
        asset: DAsset::Other(Symbol::new(e, "XLM")),
        token_decimals: 7,
        daily_limit_usd: 8 * USD,
        daily_limit_units: 1_000 * UNIT,
        max_price_age: 900,
        min_price_usd: USD / 100,
        max_price_usd: 10 * USD,
    };
    e.mock_all_auths();
    let rule_c = e.as_contract(&f.account, || {
        let mut pol = Map::new(e);
        pol.set(f.policy.address.clone(), ap.into_val(e));
        pol.set(dual.address.clone(), dp.into_val(e));
        add_context_rule(e, &ContextRuleType::CallContract(f.xlm.clone()), &String::from_str(e, "agent-c"), Some(SEQ + 100_000), &vec![e, agent_c.signer.clone()], &pol).id
    });
    // Agent limit 5 USD/tx, 20 USD/day; owner allowance 8 USD/day: the stricter one wins.
    assert!(pay(&f, &[&agent_c], rule_c, &f.shop, 5 * UNIT));
    assert!(!pay(&f, &[&agent_c], rule_c, &f.shop, 4 * UNIT)); // 9 USD > 8 USD owner allowance (#5110)
    assert!(pay(&f, &[&agent_c], rule_c, &f.shop, 3 * UNIT));
    assert_eq!(dual.remaining_usd(&f.account), 0);
    assert_eq!(f.policy.status(&f.account, &rule_c).spent_usd_24h, 8 * USD);
}

#[test]
fn emergency_rule_targets_the_brake_and_has_no_policy() {
    // Keeps the fixture honest: the emergency rule is CallContract(agent-brake), passkey only, no policy.
    let f = setup();
    let rule = f.e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rule(&f.e, f.emergency_rule));
    assert!(rule.policies.is_empty() && rule.signers.len() == 1);
    assert_eq!(rule.context_type, ContextRuleType::CallContract(f.brake.address.clone()));
    let _ = &f.guard;
    let _ = (f.mldsa.signer.clone(), Bytes::new(&f.e));
    let _: Option<TryFromValMarker> = None;
}

type TryFromValMarker = ();

#[test]
fn approval_granted_by_the_owner_bypasses_every_policy_documented() {
    // Not a policy bug, a property of SEP-41 tokens: once the owner (hybrid rule) approves a
    // spender, `transfer_from` needs only the spender's auth. The agent policy cannot see it.
    // The scanner reports such approvals (F1); this test pins the behaviour.
    let f = setup();
    let e = &f.e;
    let spender = Address::generate(e);
    let args = std::vec![sv(e, f.account.clone()), sv(e, spender.clone()), sv(e, 100 * UNIT), sv(e, SEQ + 1000)];
    let en = entry(&f, inv(&f.xlm, "approve", args, std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    f.xlm_c.approve(&f.account, &spender, &(100 * UNIT), &(SEQ + 1000));
    e.mock_all_auths();
    let thief = Address::generate(e);
    f.xlm_c.transfer_from(&spender, &f.account, &thief, &(100 * UNIT));
    assert_eq!(bal(&f, &thief), 100 * UNIT);
    assert_eq!(f.policy.get_pool(&f.account).spent, 0);
}

#[test]
fn plain_agent_key_cannot_get_the_agent_policy() {
    // Review F2/N2: the old hazard (agent policy on a rule with a plain ed25519 key, then detached)
    // can no longer be built: install refuses any signer that is not a key bound to this rule.
    let f = setup();
    let e = &f.e;
    let plain = key(e, &match &f.passkey.signer { Signer::External(v, _) => v.clone(), _ => unreachable!() }, 41);
    assert_eq!(try_add_agent_rule(&f, &plain.signer).err(), Some(()));
    let next = e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(e));
    let good = bound_key(e, &f.policy.address, &f.account, next, 42);
    assert!(try_add_agent_rule(&f, &good.signer).is_ok(), "positive control");
}

// ------------------------------------------------------------ policy-bound agent keys (review F2, N1, N5, N6)

/// Tries to add a Default agent rule with `signer` and the agent policy (mock auth: admin assumed).
fn try_add_agent_rule(f: &F, signer: &Signer) -> Result<u32, ()> {
    let e = &f.e;
    e.mock_all_auths();
    let p = agent_params(e, &f.oracle.address, &f.xlm, &f.shop);
    let mut pol: Map<Address, Val> = Map::new(e);
    pol.set(f.policy.address.clone(), p.into_val(e));
    let r = AccountClient::new(e, &f.account).try_add_context_rule(&ContextRuleType::Default, &String::from_str(e, "agent"), &Some(SEQ + 100_000), &vec![e, signer.clone()], &pol);
    match r { Ok(Ok(rule)) => Ok(rule.id), _ => Err(()) }
}

/// Key data for `seed`, claiming (bind_account, bind_rule).
fn claim(f: &F, seed: u8, bind_rule: u32, bind_account: &Address) -> Key {
    bound_key(&f.e, &f.policy.address, bind_account, bind_rule, seed)
}

#[test]
fn n1_key_bound_to_another_active_rule_is_refused_at_install() {
    let f = setup();
    // Agent A's rule (1) is active: a new rule whose key claims rule 1 must not install.
    assert_eq!(try_add_agent_rule(&f, &claim(&f, 50, f.rule_a, &f.account).signer).err(), Some(()));
    // A key claiming the (wrong) count-based id after a removal is refused too (no silent mis-binding).
    let e = &f.e;
    e.mock_all_auths();
    AccountClient::new(e, &f.account).remove_context_rule(&f.rule_b);
    let count = e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(e));
    assert_eq!(try_add_agent_rule(&f, &claim(&f, 51, count, &f.account).signer).err(), Some(()), "count != next id after a removal");
}

#[test]
fn n1_key_bound_to_an_attacker_account_is_refused_at_install() {
    let f = setup();
    let e = &f.e;
    // The attacker "account" X installs its own config at Agent(X, 7) (it can authorize for itself).
    let x = Address::generate(e);
    let rule_x = crate::test::bound(e, &f.policy.address, &x, 7, 60);
    let cr = ContextRule { id: 7, context_type: ContextRuleType::Default, name: String::from_str(e, "x"), signers: vec![e, rule_x], signer_ids: vec![e, 7], policies: Vec::new(e), policy_ids: Vec::new(e), valid_until: Some(SEQ + 10) };
    e.mock_all_auths();
    f.policy.install(&agent_params(e, &f.oracle.address, &f.xlm, &f.shop), &cr, &x);
    assert!(f.policy.is_active(&x, &7));
    // The victim adds a rule with a key that claims (X, 7): refused.
    assert_eq!(try_add_agent_rule(&f, &claim(&f, 61, 7, &x).signer).err(), Some(()));
}

#[test]
fn n5_revoke_is_permanent_even_after_detach_and_reattach() {
    let f = setup();
    let e = &f.e;
    let acc = f.account.clone();
    e.mock_all_auths();
    f.policy.revoke(&acc, &f.rule_a);
    let pid = e.as_contract(&acc, || stellar_accounts::smart_account::get_policy_id(e, &f.policy.address));
    AccountClient::new(e, &acc).remove_policy(&f.rule_a, &pid);
    let p = agent_params(e, &f.oracle.address, &f.xlm, &f.shop);
    assert!(AccountClient::new(e, &acc).try_add_policy(&f.rule_a, &f.policy.address, &p.into_val(e)).is_err(), "re-install of a revoked rule");
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
}

#[test]
fn n6_key_data_with_trailing_bytes_is_refused() {
    let f = setup();
    let next = f.e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(&f.e));
    let mut k = bound_key(&f.e, &f.policy.address, &f.account, next, 70);
    if let Signer::External(v, kd) = &k.signer { let mut kd2 = kd.clone(); kd2.push_back(0); k.signer = Signer::External(v.clone(), kd2); }
    assert_eq!(try_add_agent_rule(&f, &k.signer).err(), Some(()));
}

#[test]
fn n3_fixed_passkey_emergency_rule_can_never_reach_agent_policy() {
    // The emergency rule is scoped to agent-brake and carries no policy, so there is nothing to detach.
    // The passkey alone cannot call resume or set_pool_limit on agent-policy through it, and agent-brake
    // has no loosening function at all.
    let f = setup();
    let e = &f.e;
    let acc = f.account.clone();
    let en = brake_call(&f, &[&f.passkey], f.emergency_rule, "suspend", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    f.brake.suspend(&acc);
    for (name, args) in [("resume", std::vec![sv(e, acc.clone())]), ("set_pool_limit", std::vec![sv(e, acc.clone()), sv(e, 1_000 * USD)])] {
        let en = policy_call(&f, &[&f.passkey], f.emergency_rule, name, args);
        e.set_auths(&[en]);
        let r = if name == "resume" { f.policy.try_resume(&acc).is_err() } else { f.policy.try_set_pool_limit(&acc, &(1_000 * USD)).is_err() };
        assert!(r, "{name} via the emergency rule must fail");
    }
    assert!(f.policy.is_suspended(&acc));
    assert!(f.policy.status(&acc, &f.rule_a).suspended, "status view reports the brake suspension");
    assert!(!pay(&f, &[&f.passkey], f.emergency_rule, &f.shop, UNIT), "cannot move funds");
    // Only the hybrid admin rule resumes (acknowledging the brake epoch).
    let en = policy_call(&f, &[&f.passkey, &f.mldsa], f.admin_rule, "resume", std::vec![sv(e, acc.clone())]);
    e.set_auths(&[en]);
    f.policy.resume(&acc);
    assert!(!f.policy.is_suspended(&acc));
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    // A later brake suspension stops agents again (epoch moved past the acknowledgement).
    e.mock_all_auths();
    f.brake.suspend(&acc);
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
}

#[test]
fn brake_revoke_is_permanent_across_detach_and_reattach() {
    let f = setup();
    let e = &f.e;
    let acc = f.account.clone();
    e.mock_all_auths();
    f.brake.revoke(&acc, &f.rule_a);
    let pid = e.as_contract(&acc, || stellar_accounts::smart_account::get_policy_id(e, &f.policy.address));
    AccountClient::new(e, &acc).remove_policy(&f.rule_a, &pid);
    let p = agent_params(e, &f.oracle.address, &f.xlm, &f.shop);
    assert!(AccountClient::new(e, &acc).try_add_policy(&f.rule_a, &f.policy.address, &p.into_val(e)).is_err());
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
}

#[test]
fn n4_at_most_four_agents_so_quotas_cannot_fill_the_shared_history() {
    let f = setup(); // agents A and B installed
    let (_c, _) = add_bound_agent(&f, 80, None, None);
    let (_d, _) = add_bound_agent(&f, 81, None, None);
    let next = f.e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(&f.e));
    let fifth = bound_key(&f.e, &f.policy.address, &f.account, next, 82);
    assert!(try_add_agent_rule(&f, &fifth.signer).is_err(), "5th agent refused (TooManyAgents)");
    assert_eq!(crate::MAX_AGENTS * crate::MAX_AGENT_SPENDS, crate::MAX_HISTORY);
}

/// The id OZ will give the next rule. Like the SDK, never the rule count (ids are not reused after a removal):
/// adds and removes a probe rule (which uses up one id) and returns the id after it.
fn next_rule_id(f: &F) -> u32 {
    let e = &f.e;
    e.mock_all_auths();
    let c = AccountClient::new(e, &f.account);
    let probe = c.add_context_rule(&ContextRuleType::Default, &String::from_str(e, "probe"), &None, &vec![e, Signer::Delegated(Address::generate(e))], &Map::new(e)).id;
    c.remove_context_rule(&probe);
    probe + 1
}

/// Adds a correctly bound agent rule (key bound to the rule's own id on this account).
fn add_bound_agent(f: &F, seed: u8, _r: Option<u32>, _a: Option<Address>) -> (Key, u32) {
    let next = next_rule_id(f);
    let k = bound_key(&f.e, &f.policy.address, &f.account, next, seed);
    let id = try_add_agent_rule(f, &k.signer).expect("bound agent rule installs");
    assert_eq!(id, next);
    (k, id)
}

#[test]
fn bound_agent_key_dies_when_the_policy_is_detached() {
    let f = setup();
    let e = &f.e;
    let acc = f.account.clone();
    let (agent, rule) = add_bound_agent(&f, 31, None, None);
    assert!(pay(&f, &[&agent], rule, &f.shop, 2 * UNIT), "positive control: bound agent pays within limits");
    // Admin detaches the policy (the F2 mistake).
    let pid = e.as_contract(&acc, || stellar_accounts::smart_account::get_policy_id(e, &f.policy.address));
    let en = entry(&f, inv(&acc, "remove_policy", std::vec![sv(e, rule), sv(e, pid)], std::vec![]), &[&f.passkey, &f.mldsa], &[f.admin_rule]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &acc).try_remove_policy(&rule, &pid).is_ok());
    assert!(!f.policy.is_active(&acc, &rule));
    // The agent key no longer verifies at all: no admin change, no payment.
    let en = entry(&f, inv(&acc, "add_signer", std::vec![sv(e, f.admin_rule), sv(e, agent.signer.clone())], std::vec![]), &[&agent], &[rule]);
    e.set_auths(&[en]);
    assert!(AccountClient::new(e, &acc).try_add_signer(&f.admin_rule, &agent.signer).is_err());
    assert!(!pay(&f, &[&agent], rule, &f.shop, UNIT));
    assert!(!pay(&f, &[&agent], rule, &f.shop, 1_000 * UNIT));
    assert!(pay(&f, &[&f.passkey, &f.mldsa], f.admin_rule, &f.shop, UNIT), "positive control: owner still pays");
}

#[test]
fn bound_agent_key_stops_verifying_after_revoke() {
    let f = setup();
    let e = &f.e;
    let (agent, rule) = add_bound_agent(&f, 32, None, None);
    assert!(pay(&f, &[&agent], rule, &f.shop, UNIT));
    let en = brake_call(&f, &[&f.passkey], f.emergency_rule, "revoke", std::vec![sv(e, f.account.clone()), sv(e, rule)]);
    e.set_auths(&[en]);
    f.brake.revoke(&f.account, &rule);
    assert!(!f.policy.is_active(&f.account, &rule));
    assert!(!pay(&f, &[&agent], rule, &f.shop, UNIT));
}

#[test]
fn bound_key_claiming_an_inactive_rule_or_another_account_is_refused() {
    let f = setup();
    let next = f.e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(&f.e));
    assert!(try_add_agent_rule(&f, &claim(&f, 33, 99, &f.account).signer).is_err());
    assert!(try_add_agent_rule(&f, &claim(&f, 34, next, &Address::generate(&f.e)).signer).is_err());
    let (ok, r3) = add_bound_agent(&f, 35, None, None);
    assert!(pay(&f, &[&ok], r3, &f.shop, UNIT), "positive control");
}

#[test]
fn bound_agent_key_with_a_wrong_signature_is_refused() {
    let f = setup();
    let (agent, rule) = add_bound_agent(&f, 36, None, None);
    let impostor = Key { signer: agent.signer.clone(), sk: SigningKey::from_bytes(&[99; 32]), agent: true };
    assert!(!pay(&f, &[&impostor], rule, &f.shop, UNIT));
    assert!(pay(&f, &[&agent], rule, &f.shop, UNIT));
}

#[test]
fn rule_deletion_and_recreation_never_revives_the_old_key() {
    // Remove agent A's whole rule, then add a new rule: it gets a NEW id, so A's key (bound to the old id)
    // cannot be installed on it and does not verify on it.
    let f = setup();
    let e = &f.e;
    e.mock_all_auths();
    AccountClient::new(e, &f.account).remove_context_rule(&f.rule_a);
    assert!(!f.policy.is_active(&f.account, &f.rule_a));
    assert!(try_add_agent_rule(&f, &f.agent_a.signer).is_err(), "old key bound to the removed id is refused");
    let (_new_key, new_rule) = add_bound_agent(&f, 90, None, None);
    assert_ne!(new_rule, f.rule_a);
    assert!(!pay(&f, &[&f.agent_a], new_rule, &f.shop, UNIT));
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
}

#[test]
fn policy_replacement_by_rule_swap_kills_the_old_key() {
    // planAgentReplace: remove the agent's rule, add a new rule with a new bound key. The old key is dead,
    // the new one works, and the shared pool keeps its history (no budget reset).
    let f = setup();
    let e = &f.e;
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, 2 * UNIT));
    let spent = f.policy.get_pool(&f.account).spent;
    e.mock_all_auths();
    AccountClient::new(e, &f.account).remove_context_rule(&f.rule_a);
    let (k2, r2) = add_bound_agent(&f, 91, None, None);
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT));
    assert!(pay(&f, &[&k2], r2, &f.shop, UNIT));
    assert!(f.policy.get_pool(&f.account).spent > spent, "pool history kept across the replacement");
}

#[test]
fn agent_rule_with_an_extra_unknown_verifier_signer_is_refused() {
    // Every signer of an agent rule must be a bound agent key: an extra signer with any other verifier
    // (unknown configuration) makes install fail.
    let f = setup();
    let e = &f.e;
    let next = e.as_contract(&f.account, || stellar_accounts::smart_account::get_context_rules_count(e));
    let good = bound_key(e, &f.policy.address, &f.account, next, 92);
    let unknown = Signer::External(Address::generate(e), Bytes::from_array(e, &[7; 32]));
    e.mock_all_auths();
    let p = agent_params(e, &f.oracle.address, &f.xlm, &f.shop);
    let mut pol: Map<Address, Val> = Map::new(e);
    pol.set(f.policy.address.clone(), p.into_val(e));
    let r = AccountClient::new(e, &f.account).try_add_context_rule(&ContextRuleType::Default, &String::from_str(e, "mixed"), &Some(SEQ + 100_000), &vec![e, good.signer.clone(), unknown], &pol);
    assert!(!matches!(r, Ok(Ok(_))));
}

#[test]
fn installing_twice_on_the_same_rule_is_refused() {
    // Two concurrent installs for one rule: the second sees the first's record (AlreadyInstalled); OZ also
    // refuses adding the same policy twice to a rule.
    let f = setup();
    let e = &f.e;
    e.mock_all_auths();
    let p = agent_params(e, &f.oracle.address, &f.xlm, &f.shop);
    assert!(AccountClient::new(e, &f.account).try_add_policy(&f.rule_a, &f.policy.address, &p.into_val(e)).is_err());
}


// ---------------------------------------------------------------- v6: agent signature is bound to its own rule
/// Calls agent-policy's `verify` directly with the digest OZ would compute for (`used_ids`, `account`) and a signature
/// that claims `claimed` ids and `payload`. Returns the exact contract error, which `__check_auth` hides.
fn verify_code(f: &F, k: &Key, account: &Address, used_ids: &[u32], claimed: &[u32], tamper_payload: bool) -> Result<bool, crate::AgentError> {
    use stellar_accounts::smart_account::AuthDigestPreimage;
    let e = &f.e;
    let payload = BytesN::from_array(e, &[7; 32]);
    let mut ids: Vec<u32> = Vec::new(e);
    for i in used_ids { ids.push_back(*i); }
    let digest = AuthDigestPreimage { account: account.clone(), signature_payload: payload.clone(), context_rule_ids: ids }.digest(e).to_array();
    let mut sig = Bytes::from_array(e, &k.sk.sign(&digest).to_bytes());
    sig.extend_from_array(&if tamper_payload { [8; 32] } else { payload.to_array() });
    for i in claimed { sig.extend_from_array(&i.to_be_bytes()); }
    let Signer::External(_, kd) = k.signer.clone() else { panic!("agent key is External") };
    match f.policy.try_verify(&Bytes::from_array(e, &digest), &kd, &sig) {
        Ok(r) => Ok(r.unwrap()),
        Err(r) => Err(r.unwrap().try_into().unwrap()),
    }
}

#[test]
fn v6_verify_refuses_with_the_exact_wrong_rule_error() {
    let f = setup();
    let (a, r) = (&f.agent_a, f.rule_a);
    assert_eq!(verify_code(&f, a, &f.account, &[r], &[r], false), Ok(true), "positive control");
    assert_eq!(verify_code(&f, a, &f.account, &[r, r], &[r, r], false), Ok(true), "two contexts, own rule");
    assert_eq!(verify_code(&f, a, &f.account, &[99], &[99], false), Err(crate::AgentError::WrongRule), "honest ids, other rule");
    assert_eq!(verify_code(&f, a, &f.account, &[99], &[r], false), Err(crate::AgentError::WrongRule), "forged ids");
    assert_eq!(verify_code(&f, a, &f.account, &[r, 99], &[r, 99], false), Err(crate::AgentError::WrongRule), "mixed rules");
    assert_eq!(verify_code(&f, a, &f.account, &[r, r], &[r], false), Err(crate::AgentError::WrongRule), "fewer ids than used");
    assert_eq!(verify_code(&f, a, &f.account, &[], &[], false), Err(crate::AgentError::WrongRule), "no ids");
    assert_eq!(verify_code(&f, a, &f.account, &[r; 9], &[r; 9], false), Err(crate::AgentError::WrongRule), "more than 8");
    assert_eq!(verify_code(&f, a, &f.account, &[r], &[r], true), Err(crate::AgentError::WrongRule), "tampered payload");
    assert_eq!(verify_code(&f, a, &Address::generate(&f.e), &[r], &[r], false), Err(crate::AgentError::WrongRule), "digest of another account");
}

fn add_plain_rule(f: &F, signers: std::vec::Vec<Signer>) -> u32 {
    let e = &f.e;
    e.mock_all_auths();
    let mut sv: Vec<Signer> = Vec::new(e);
    for s in signers { sv.push_back(s); }
    AccountClient::new(e, &f.account).add_context_rule(&ContextRuleType::Default, &String::from_str(e, "copy"), &None, &sv, &Map::new(e)).id
}

#[test]
fn v6_agent_key_copied_onto_another_rule_cannot_authorize_there() {
    let f = setup();
    // Admin mistake: the agent key is added, without agent-policy, to a policy-less Default rule (alone, and with the passkey).
    let alone = add_plain_rule(&f, std::vec![f.agent_a.signer.clone()]);
    let with_pk = add_plain_rule(&f, std::vec![f.passkey.signer.clone(), f.agent_a.signer.clone()]);
    assert!(!pay(&f, &[&f.agent_a], alone, &f.shop, UNIT), "agent key alone on a copied rule");
    assert!(!pay(&f, &[&f.passkey, &f.agent_a], with_pk, &f.shop, UNIT), "agent key + passkey on a copied rule");
    assert!(!pay(&f, &[&f.agent_a], alone, &Address::generate(&f.e), UNIT), "no limits apply there, so it must not verify at all");
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT), "positive control: own rule still works");
}

#[test]
fn v6_agent_signature_claiming_its_own_rule_while_another_rule_is_used_is_refused() {
    let f = setup();
    let copy = add_plain_rule(&f, std::vec![f.agent_a.signer.clone()]);
    CLAIM_IDS.with(|c| *c.borrow_mut() = Some(std::vec![f.rule_a]));
    let r = pay(&f, &[&f.agent_a], copy, &f.shop, UNIT);
    CLAIM_IDS.with(|c| *c.borrow_mut() = None);
    assert!(!r, "claimed ids do not reproduce the account digest");
}

#[test]
fn v6_agent_signature_with_the_wrong_number_of_rule_ids_is_refused() {
    let f = setup();
    for claim in [std::vec![], std::vec![f.rule_a, f.rule_a], (0..9).map(|_| f.rule_a).collect::<std::vec::Vec<u32>>()] {
        CLAIM_IDS.with(|c| *c.borrow_mut() = Some(claim));
        let r = pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT);
        CLAIM_IDS.with(|c| *c.borrow_mut() = None);
        assert!(!r);
    }
    assert!(pay(&f, &[&f.agent_a], f.rule_a, &f.shop, UNIT), "positive control");
}

#[test]
fn brake_revoke_issued_before_install_blocks_the_install() {
    let f = setup();
    // Positive control in a twin fixture: the same key and id install when nothing was revoked.
    let twin = setup();
    let n = next_rule_id(&twin);
    let k = bound_key(&twin.e, &twin.policy.address, &twin.account, n, 61);
    assert_eq!(try_add_agent_rule(&twin, &k.signer), Ok(n), "positive control");
    let next = next_rule_id(&f);
    f.e.mock_all_auths();
    f.brake.revoke(&f.account, &next);
    let k = bound_key(&f.e, &f.policy.address, &f.account, next, 61);
    assert!(try_add_agent_rule(&f, &k.signer).is_err(), "pre-revoked rule id cannot get an agent");
}

#[test]
fn zero_amount_transfer_to_an_unlisted_recipient_is_refused() {
    let f = setup();
    assert!(!pay(&f, &[&f.agent_a], f.rule_a, &Address::generate(&f.e), 0));
}
