// Included once per policy version. The account, signature and token set-up is the one of agent-policy's own
// integration tests (contracts/agent-policy/src/test_account.rs): a real OpenZeppelin account, real ed25519
// signatures, real authorization entries and real token transfers.
use core::cell::Cell;
use ed25519_dalek::{Signer as _, SigningKey};
use soroban_sdk::{
    auth::{Context, ContractContext, CustomAccountInterface},
    contract, contractimpl, symbol_short,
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

use self::ver::{AgentParams, AgentStatus, Pool, AgentPolicy, AgentPolicyClient, Asset, PriceData, TokenLimit};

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

fn token_limit(e: &Env, token: &Address, name: &str, per_tx: i128, daily: i128) -> TokenLimit {
    TokenLimit { token: token.clone(), asset: sym(e, name), decimals: 7, max_per_tx_units: per_tx, daily_units: daily, min_price_usd: USD / 100, max_price_usd: 10 * USD }
}
/// XLM at most 4.8 a payment and 9 a day, AUX at most 4.9 and 12: with prices of 0.50 to 1.50 USD every limit can be the first to stop a payment.
fn agent_params(e: &Env, oracle: &Address, xlm: &Address, shop: &Address) -> AgentParams {
    let aux = AUX.with(|a| a.borrow().clone().expect("setup() first"));
    let mut tokens = vec![e, token_limit(e, xlm, "XLM", 48 * UNIT / 10, 9 * UNIT), token_limit(e, &aux, "AUX", 49 * UNIT / 10, 12 * UNIT)];
    if ONE_TOKEN.with(|o| o.get()) {
        tokens = vec![e, token_limit(e, xlm, "XLM", 50 * UNIT, 200 * UNIT)];
    }
    AgentParams {
        oracle: oracle.clone(), max_price_age: 900, tokens, recipients: vec![e, shop.clone()],
        max_per_tx_usd: 5 * USD, daily_limit_usd: 9 * USD, pool_limit_usd: 30 * USD, expires_at: NOW + 29 * 86_400,
    }
}
std::thread_local! {
    static AUX: core::cell::RefCell<Option<Address>> = const { core::cell::RefCell::new(None) };
    /// The cost test uses one token with wide limits, like the testnet benchmark it is compared with.
    static ONE_TOKEN: Cell<bool> = const { Cell::new(false) };
}

fn setup() -> F {
    let e = Env::default();
    e.ledger().set_timestamp(NOW);
    e.ledger().set_sequence_number(SEQ);
    let (min_persistent, min_temporary) = MIN_TTL.with(|m| m.get());
    e.ledger().set_min_persistent_entry_ttl(min_persistent);
    e.ledger().set_min_temp_entry_ttl(min_temporary);
    e.ledger().set_max_entry_ttl(3_110_400);
    e.mock_all_auths();

    let account = e.register(Account, ());
    let verifier = e.register(Ed25519Verifier, ());
    let brake = agent_brake::AgentBrakeClient::new(&e, &e.register(agent_brake::AgentBrake, ()));
    let policy = AgentPolicyClient::new(&e, &policy_address(&e, &brake.address));
    let guard = e.register(fn_guard_policy::FnGuardPolicy, ());
    let oracle = MockOracleClient::new(&e, &e.register(MockOracle, ()));
    oracle.set_decimals(&14);
    oracle.set(&sym(&e, "XLM"), &Some((D14, NOW))); // 1.00 USD per XLM keeps the arithmetic readable
    let issuer = Address::generate(&e);
    let xlm = e.register_stellar_asset_contract_v2(issuer).address();
    StellarAssetClient::new(&e, &xlm).mint(&account, &(10_000 * UNIT));
    let shop = Address::generate(&e);
    AUX.with(|x| *x.borrow_mut() = Some(e.register_stellar_asset_contract_v2(Address::generate(&e)).address()));
    oracle.set(&sym(&e, "AUX"), &Some((D14, NOW)));
    StellarAssetClient::new(&e, &xlm).mint(&shop, &UNIT); // the shop already holds XLM: no new balance entry is measured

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


pub const NOW: u64 = 1_797_504_000;
pub const USD: i128 = 10_000_000;
pub const UNIT: i128 = 10_000_000;
pub const D14: i128 = 100_000_000_000_000;
pub fn sym(e: &Env, s: &str) -> Asset {
    Asset::Other(Symbol::new(e, s))
}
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


std::thread_local! {
    static MIN_TTL: Cell<(u32, u32)> = const { Cell::new((2_073_600, 17_280)) }; // mainnet, read 2026-12-19
}
/// Registers the compiled Wasm when POLICY_WASM_DIR is set (the cost test insists on it), else the Rust code.
fn policy_address(e: &Env, brake: &Address) -> Address {
    match std::env::var("POLICY_WASM_DIR") {
        Ok(d) => e.register(std::fs::read(std::format!("{d}/{WASM}")).expect(WASM).as_slice(), (brake.clone(),)),
        Err(_) => e.register(AgentPolicy, (brake.clone(),)),
    }
}

/// What one step answered: the contract's own error code (0 = accepted) and every budget figure a client can see.
#[derive(Debug, PartialEq, Clone)]
pub struct Seen {
    code: u32,
    each: std::vec::Vec<std::vec::Vec<i128>>,
    pool: std::vec::Vec<(u64, i128)>,
}

pub struct Run {
    f: F,
    pub agents: std::vec::Vec<u32>,
}
impl Run {
    pub fn new() -> Self {
        let f = setup();
        let agents = std::vec![f.rule_a, f.rule_b];
        Run { f, agents }
    }
    /// Two more agents: the maximum of four.
    pub fn with_four_agents() -> Self {
        let mut r = Self::new();
        for seed in [7u8, 8] {
            let (f, id) = (&r.f, 4 + (seed as u32 - 7));
            let e = &f.e;
            let key = bound_key(e, &f.policy.address, &f.account, id, seed);
            let mut pol: Map<Address, Val> = Map::new(e);
            pol.set(f.policy.address.clone(), agent_params(e, &f.oracle.address, &f.xlm, &f.shop).into_val(e));
            e.mock_all_auths();
            let got = e.as_contract(&f.account, || add_context_rule(e, &ContextRuleType::Default, &String::from_str(e, "more"), Some(SEQ + 100_000), &vec![e, key.signer.clone()], &pol).id);
            assert_eq!(got, id);
            r.agents.push(id);
        }
        r
    }
    fn rule(&self, id: u32) -> ContextRule {
        self.f.e.as_contract(&self.f.account, || stellar_accounts::smart_account::get_context_rule(&self.f.e, id))
    }
    pub fn rules(&self) -> (u32, u32) {
        (self.f.rule_a, self.f.rule_b)
    }
    fn code<T, C>(r: Result<Result<T, C>, Result<soroban_sdk::Error, soroban_sdk::InvokeError>>) -> u32 {
        match r {
            Ok(_) => 0,
            Err(Ok(e)) => e.get_code(),
            Err(Err(x)) => panic!("{x:?}"),
        }
    }
    /// The policy call the account makes for an agent payment, with the answer's error code.
    pub fn enforce(&self, id: u32, to_shop: bool, amount: i128) -> u32 {
        self.enforce_token(id, to_shop, amount, false)
    }
    pub fn enforce_token(&self, id: u32, to_shop: bool, amount: i128, aux: bool) -> u32 {
        let (f, e) = (&self.f, &self.f.e);
        let rule = self.rule(id);
        let to = if to_shop { f.shop.clone() } else { f.oracle.address.clone() };
        let args: Vec<Val> = vec![e, f.account.into_val(e), to.into_val(e), amount.into_val(e)];
        let c = Context::Contract(ContractContext { contract: if aux { AUX.with(|a| a.borrow().clone().unwrap()) } else { f.xlm.clone() }, fn_name: symbol_short!("transfer"), args });
        e.mock_all_auths();
        Self::code(f.policy.try_enforce(&c, &rule.signers, &rule, &f.account))
    }
    pub fn price(&self, p: i128) {
        for s in ["XLM", "AUX"] {
            self.f.oracle.set(&sym(&self.f.e, s), &Some((p, self.f.e.ledger().timestamp())));
        }
    }
    pub fn pool_limit(&self, l: i128) -> u32 {
        self.f.e.mock_all_auths();
        Self::code(self.f.policy.try_set_pool_limit(&self.f.account, &l))
    }
    /// Detaches and attaches the policy on the same rule, as an admin could: the agent's own history starts again,
    /// the shared history stays. The tokens come back in the opposite order, so a stored position must not be trusted.
    pub fn reattach(&self, id: u32) -> u32 {
        let (f, e) = (&self.f, &self.f.e);
        let rule = self.rule(id);
        let p = f.policy.get_agent(&f.account, &id).params;
        if f.policy.get_pool(&f.account).limit < p.daily_limit_usd || e.ledger().timestamp() >= p.expires_at {
            return 1; // install would refuse these parameters
        }
        e.mock_all_auths();
        let x = Self::code(f.policy.try_uninstall(&rule, &f.account));
        if x != 0 {
            return x;
        }
        let mut p = p;
        if p.tokens.len() == 2 {
            p.tokens = vec![e, p.tokens.get_unchecked(1), p.tokens.get_unchecked(0)];
        }
        p.pool_limit_usd = f.policy.get_pool(&f.account).limit;
        Self::code(f.policy.try_install(&p, &rule, &f.account))
    }
    pub fn detach(&self, id: u32) -> u32 {
        let rule = self.rule(id);
        self.f.e.mock_all_auths();
        Self::code(self.f.policy.try_uninstall(&rule, &self.f.account))
    }
    /// Attaches the agent again after `detach`, with the parameters `detach` returned.
    pub fn attach(&self, id: u32, mut p: AgentParams) -> u32 {
        let rule = self.rule(id);
        p.pool_limit_usd = self.f.policy.get_pool(&self.f.account).limit;
        self.f.e.mock_all_auths();
        Self::code(self.f.policy.try_install(&p, &rule, &self.f.account))
    }
    pub fn params(&self, id: u32) -> AgentParams {
        self.f.policy.get_agent(&self.f.account, &id).params
    }
    /// The owner's stop and resume (0), or the final revocation of one agent.
    pub fn suspend(&self, on: bool) -> u32 {
        self.f.e.mock_all_auths();
        if on { Self::code(self.f.policy.try_suspend(&self.f.account)) } else { Self::code(self.f.policy.try_resume(&self.f.account)) }
    }
    pub fn revoke(&self, id: u32) -> u32 {
        self.f.e.mock_all_auths();
        Self::code(self.f.policy.try_revoke(&self.f.account, &id))
    }
    pub fn status(&self, id: u32) -> AgentStatus {
        self.f.policy.status(&self.f.account, &id)
    }
    pub fn pool(&self) -> Pool {
        self.f.policy.get_pool(&self.f.account)
    }
    /// Remaining ledgers of the entries that remember a resume and a revocation.
    pub fn safety_ttls(&self, id: u32) -> std::vec::Vec<u32> {
        use soroban_sdk::testutils::storage::Persistent as _;
        let (f, e) = (&self.f, &self.f.e);
        let ack: Vec<Val> = vec![e, symbol_short!("Ack").into_val(e), f.account.into_val(e)];
        let revoked: Vec<Val> = vec![e, symbol_short!("Revoked").into_val(e), f.account.into_val(e), id.into_val(e)];
        e.as_contract(&f.policy.address, || std::vec![e.storage().persistent().get_ttl(&ack), e.storage().persistent().get_ttl(&revoked)])
    }
    /// The owner's call that installs the policy for one agent (the policy's part only, not the account's rule).
    pub fn install_cost(&self) -> InvocationResources {
        let id = self.f.rule_b;
        let p = self.params(id);
        assert_eq!(self.detach(id), 0);
        assert_eq!(self.attach(id, p), 0);
        self.f.e.cost_estimate().resources()
    }
    pub fn advance(&self, seconds: u64, ledgers: u32) {
        let l = self.f.e.ledger();
        l.set_timestamp(l.timestamp() + seconds);
        l.set_sequence_number(l.sequence() + ledgers);
    }
    pub fn seen(&self, code: u32) -> Seen {
        let f = &self.f;
        let each = self.agents.iter().map(|r| match f.policy.try_status(&f.account, r) {
            Ok(Ok(s)) => std::vec![s.spent_usd_24h, s.remaining_usd, s.pool_spent_usd_24h, s.pool_remaining_usd, s.expired as i128, s.suspended as i128, s.revoked as i128],
            _ => std::vec![],
        }).collect();
        let p = f.policy.get_pool(&f.account);
        Seen { code, each, pool: p.history.iter().map(|s| (s.timestamp, s.value)).collect() }
    }
    /// A complete agent payment: real account, real signature, real token transfer. Returns the metered resources.
    pub fn pay(&self, second_agent: bool, amount: i128) -> (bool, InvocationResources) {
        let f = &self.f;
        let (k, r) = if second_agent { (&f.agent_b, f.rule_b) } else { (&f.agent_a, f.rule_a) };
        let ok = pay(f, &[k], r, &f.shop, amount);
        (ok, f.e.cost_estimate().resources())
    }
    pub fn set_min_ttl(p: u32, t: u32) {
        ONE_TOKEN.with(|o| o.set(true));
        MIN_TTL.with(|m| m.set((p, t)));
    }
    pub fn env(&self) -> &Env {
        &self.f.e
    }
    pub fn status_code(&self) -> u32 {
        Self::code(self.f.policy.try_status(&self.f.account, &self.f.rule_a))
    }
    pub fn policy_and_account(&self) -> (Address, Address) {
        (self.f.policy.address.clone(), self.f.account.clone())
    }
}
