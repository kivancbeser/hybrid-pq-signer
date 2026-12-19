extern crate std;

use super::*;
use soroban_sdk::{testutils::Address as _, vec, Bytes, Env, IntoVal, String, Val};

struct F {
    e: Env,
    policy: FnGuardPolicyClient<'static>,
    account: Address,
    target: Address,
    passkey: Signer,
    rule: ContextRule,
}

fn setup() -> F {
    let e = Env::default();
    e.mock_all_auths();
    let policy = FnGuardPolicyClient::new(&e, &e.register(FnGuardPolicy, ()));
    let account = Address::generate(&e);
    let target = Address::generate(&e);
    let passkey = Signer::External(Address::generate(&e), Bytes::from_array(&e, &[1; 32]));
    let rule = ContextRule {
        id: 7,
        context_type: ContextRuleType::CallContract(target.clone()),
        name: String::from_str(&e, "emergency"),
        signers: vec![&e, passkey.clone()],
        signer_ids: vec![&e, 0],
        policies: Vec::new(&e),
        policy_ids: Vec::new(&e),
        valid_until: None,
    };
    let p = GuardParams {
        target: target.clone(),
        functions: vec![&e, Symbol::new(&e, "suspend"), Symbol::new(&e, "revoke")],
        first_arg_is_account: true,
    };
    policy.install(&p, &rule, &account);
    F { e, policy, account, target, passkey, rule }
}

fn call(f: &F, fn_name: &str, first: &Address) -> Result<(), soroban_sdk::Error> {
    let args: Vec<Val> = vec![&f.e, first.into_val(&f.e)];
    let c = Context::Contract(ContractContext { contract: f.target.clone(), fn_name: Symbol::new(&f.e, fn_name), args });
    f.policy.try_enforce(&c, &vec![&f.e, f.passkey.clone()], &f.rule, &f.account).map(|_| ()).map_err(|e| e.unwrap())
}

#[test]
fn listed_function_on_own_account_passes() {
    let f = setup();
    assert_eq!(call(&f, "suspend", &f.account), Ok(()));
    assert_eq!(call(&f, "revoke", &f.account), Ok(()));
}

#[test]
fn unlisted_function_is_refused() {
    let f = setup();
    assert_eq!(call(&f, "resume", &f.account), Err(GuardError::NotAllowed.into()));
    assert_eq!(call(&f, "set_pool_limit", &f.account), Err(GuardError::NotAllowed.into()));
}

#[test]
fn other_account_as_first_argument_is_refused() {
    let f = setup();
    let other = Address::generate(&f.e);
    assert_eq!(call(&f, "suspend", &other), Err(GuardError::NotAllowed.into()));
}

#[test]
fn other_contract_is_refused() {
    let f = setup();
    let args: Vec<Val> = vec![&f.e, f.account.into_val(&f.e)];
    let c = Context::Contract(ContractContext { contract: Address::generate(&f.e), fn_name: Symbol::new(&f.e, "suspend"), args });
    let r = f.policy.try_enforce(&c, &vec![&f.e, f.passkey.clone()], &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::NotAllowed.into());
}

#[test]
fn missing_signer_is_refused() {
    let f = setup();
    let args: Vec<Val> = vec![&f.e, f.account.into_val(&f.e)];
    let c = Context::Contract(ContractContext { contract: f.target.clone(), fn_name: Symbol::new(&f.e, "suspend"), args });
    let r = f.policy.try_enforce(&c, &Vec::new(&f.e), &f.rule, &f.account);
    assert_eq!(r.err().unwrap().unwrap(), GuardError::MissingSigner.into());
}

#[test]
fn install_validates_params_and_rule_scope() {
    let f = setup();
    let mut r2 = f.rule.clone();
    r2.id = 8;
    let empty = GuardParams { target: f.target.clone(), functions: Vec::new(&f.e), first_arg_is_account: true };
    assert_eq!(f.policy.try_install(&empty, &r2, &f.account).err().unwrap().unwrap(), GuardError::InvalidParams.into());
    let dup = GuardParams {
        target: f.target.clone(),
        functions: vec![&f.e, Symbol::new(&f.e, "suspend"), Symbol::new(&f.e, "suspend")],
        first_arg_is_account: true,
    };
    assert_eq!(f.policy.try_install(&dup, &r2, &f.account).err().unwrap().unwrap(), GuardError::InvalidParams.into());
    let mut default_rule = r2.clone();
    default_rule.context_type = ContextRuleType::Default;
    let ok = GuardParams { target: f.target.clone(), functions: vec![&f.e, Symbol::new(&f.e, "suspend")], first_arg_is_account: true };
    assert_eq!(
        f.policy.try_install(&ok, &default_rule, &f.account).err().unwrap().unwrap(),
        GuardError::RuleMustTargetContract.into()
    );
    assert_eq!(f.policy.try_install(&ok, &f.rule, &f.account).err().unwrap().unwrap(), GuardError::AlreadyInstalled.into());
}

#[test]
fn only_the_account_can_install_or_enforce() {
    let f = setup();
    f.e.set_auths(&[]);
    assert!(call(&f, "suspend", &f.account).is_err());
    let mut r2 = f.rule.clone();
    r2.id = 9;
    let ok = GuardParams { target: f.target.clone(), functions: vec![&f.e, Symbol::new(&f.e, "suspend")], first_arg_is_account: true };
    assert!(f.policy.try_install(&ok, &r2, &f.account).is_err());
}

#[test]
fn uninstall_removes_the_rule() {
    let f = setup();
    f.policy.uninstall(&f.rule, &f.account);
    assert_eq!(call(&f, "suspend", &f.account), Err(GuardError::NotInstalled.into()));
}
