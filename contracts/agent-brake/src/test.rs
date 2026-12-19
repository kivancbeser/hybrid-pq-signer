extern crate std;
use super::*;
use soroban_sdk::testutils::Address as _;

#[test]
fn suspend_bumps_epoch_and_revoke_is_recorded() {
    let e = Env::default();
    e.mock_all_auths();
    let id = e.register(AgentBrake, ());
    let c = AgentBrakeClient::new(&e, &id);
    let acc = Address::generate(&e);
    assert_eq!(c.state(&acc, &3), (0, false));
    c.suspend(&acc);
    c.suspend(&acc);
    assert_eq!(c.epoch(&acc), 2);
    c.revoke(&acc, &3);
    assert_eq!(c.state(&acc, &3), (2, true));
    assert_eq!(c.state(&acc, &4), (2, false));
}

#[test]
#[should_panic]
fn suspend_needs_the_account_auth() {
    let e = Env::default();
    let id = e.register(AgentBrake, ());
    AgentBrakeClient::new(&e, &id).suspend(&Address::generate(&e));
}
