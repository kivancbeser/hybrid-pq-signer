//! EXPERIMENTAL (v0.3.0): policy-bound agent verifier.
//!
//! Review F2: OZ `remove_policy` keeps a rule that still has a signer. An agent rule whose policy is
//! detached would leave the agent key with no restriction at all. This verifier closes that gap
//! structurally: an agent signature is valid only while the agent policy reports the bound
//! (account, rule) as installed and not revoked. When the policy is detached, OZ calls its
//! `uninstall`, which deletes the agent's configuration, so every later signature of that key fails.
//!
//! Key data (bytes): ed25519 public key (32) || context rule id (u32 big-endian, 4) || XDR of the
//! smart account address. The agent policy contract is fixed at deployment (constructor).
//!
//! The signature itself is plain Ed25519 (soroban host `ed25519_verify`); no new cryptography.
#![no_std]

use soroban_sdk::{
    contract, contractclient, contracterror, contractimpl, contracttype, panic_with_error, xdr::FromXdr, Address, Bytes,
    BytesN, Env, Vec,
};
use stellar_accounts::verifiers::Verifier;

#[contractclient(name = "AgentPolicyView")]
pub trait AgentPolicyViewTrait {
    fn is_active(e: Env, smart_account: Address, context_rule_id: u32) -> bool;
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq, PartialOrd, Ord)]
#[repr(u32)]
pub enum AgentVerifierError {
    InvalidKeyData = 5400,
}

#[contracttype]
enum Key {
    Policy,
}

/// The parts of the key data.
pub struct BoundKey {
    pub public_key: BytesN<32>,
    pub context_rule_id: u32,
    pub smart_account: Address,
}

pub fn parse_key(e: &Env, key: &Bytes) -> BoundKey {
    if key.len() < 36 + 8 {
        panic_with_error!(e, AgentVerifierError::InvalidKeyData);
    }
    let pk: BytesN<32> = key.slice(0..32).try_into().unwrap_or_else(|_| panic_with_error!(e, AgentVerifierError::InvalidKeyData));
    let mut rid = [0u8; 4];
    key.slice(32..36).copy_into_slice(&mut rid);
    let smart_account = Address::from_xdr(e, &key.slice(36..key.len()))
        .unwrap_or_else(|_| panic_with_error!(e, AgentVerifierError::InvalidKeyData));
    BoundKey { public_key: pk, context_rule_id: u32::from_be_bytes(rid), smart_account }
}

#[contract]
pub struct AgentVerifier;

#[contractimpl]
impl AgentVerifier {
    pub fn __constructor(e: Env, agent_policy: Address) {
        e.storage().instance().set(&Key::Policy, &agent_policy);
    }

    pub fn agent_policy(e: Env) -> Address {
        e.storage().instance().get(&Key::Policy).unwrap()
    }
}

#[contractimpl]
impl Verifier for AgentVerifier {
    type KeyData = Bytes;
    type SigData = BytesN<64>;

    /// Valid only if the Ed25519 signature is correct AND the agent policy still has this agent
    /// installed and not revoked on the bound account rule. Panics (fails closed) on a bad signature.
    fn verify(e: &Env, hash: Bytes, key_data: Bytes, sig_data: BytesN<64>) -> bool {
        let k = parse_key(e, &key_data);
        e.crypto().ed25519_verify(&k.public_key, &hash, &sig_data);
        let policy: Address = e.storage().instance().get(&Key::Policy).unwrap();
        AgentPolicyView::new(e, &policy).is_active(&k.smart_account, &k.context_rule_id)
    }

    /// The whole key data is the identity: the same Ed25519 key bound to another rule or account is
    /// a different signer.
    fn canonicalize_key(e: &Env, key_data: Bytes) -> Bytes {
        parse_key(e, &key_data);
        key_data
    }

    fn batch_canonicalize_key(e: &Env, keys: Vec<Bytes>) -> Vec<Bytes> {
        let mut out = Vec::new(e);
        for k in keys.iter() {
            parse_key(e, &k);
            out.push_back(k);
        }
        out
    }
}
