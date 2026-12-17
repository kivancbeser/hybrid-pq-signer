// Tests written for hybrid-pq-signer (not vendored). They check the vendored Manatee verifier
// against signatures produced by @noble/post-quantum 0.7.1, the library our browser client uses.
extern crate std;

use super::*;
use soroban_sdk::{vec, Bytes, Env};

const SETS: [&str; 3] = ["ml_dsa_44", "ml_dsa_65", "ml_dsa_87"];

struct V {
    message: std::vec::Vec<u8>,
    public_key: std::vec::Vec<u8>,
    key_data: std::vec::Vec<u8>,
    signature: std::vec::Vec<u8>,
    signature_empty_context: std::vec::Vec<u8>,
    other_public_key: std::vec::Vec<u8>,
}

fn v(set: &str) -> V {
    let j: serde_json::Value = serde_json::from_str(include_str!("../test_vectors/mldsa.json")).unwrap();
    let s = &j["sets"][set];
    let h = |x: &serde_json::Value| hex::decode(x.as_str().unwrap()).unwrap();
    V {
        message: h(&j["message"]),
        public_key: h(&s["public_key"]),
        key_data: h(&s["key_data"]),
        signature: h(&s["signature"]),
        signature_empty_context: h(&s["signature_empty_context"]),
        other_public_key: h(&s["other_public_key"]),
    }
}

fn b(e: &Env, x: &[u8]) -> Bytes {
    Bytes::from_slice(e, x)
}

fn cat(e: &Env, a: &[u8], c: &[u8]) -> Bytes {
    let mut x = b(e, a);
    x.append(&b(e, c));
    x
}

fn setup() -> (Env, MlDsaVerifierClient<'static>) {
    let e = Env::default();
    let id = e.register(MlDsaVerifier, ());
    let c = MlDsaVerifierClient::new(&e, &id);
    (e, c)
}

#[test]
fn noble_signatures_verify_for_all_parameter_sets() {
    for set in SETS {
        let (e, c) = setup();
        let x = v(set);
        assert!(c.verify(&b(&e, &x.message), &b(&e, &x.key_data), &cat(&e, &x.public_key, &x.signature)));
        std::println!("{set}: verify cpu instructions (native host) = {}", e.cost_estimate().budget().cpu_instruction_cost());
    }
}

#[test]
fn extra_key_data_bytes_are_ignored() {
    let (e, c) = setup();
    let x = v("ml_dsa_44");
    let kd = cat(&e, &x.key_data, b"wallet-metadata");
    assert!(c.verify(&b(&e, &x.message), &kd, &cat(&e, &x.public_key, &x.signature)));
    assert_eq!(c.canonicalize_key(&kd), b(&e, &x.key_data));
}

#[test]
fn empty_context_signature_is_rejected() {
    for set in SETS {
        let (e, c) = setup();
        let x = v(set);
        let r = c.try_verify(&b(&e, &x.message), &b(&e, &x.key_data), &cat(&e, &x.public_key, &x.signature_empty_context));
        assert!(r.is_err(), "{set}: signature without manatee context must fail");
    }
}

#[test]
fn flipped_bit_and_other_message_are_rejected() {
    let (e, c) = setup();
    let x = v("ml_dsa_44");
    let mut sig = x.signature.clone();
    sig[100] ^= 1;
    assert!(c.try_verify(&b(&e, &x.message), &b(&e, &x.key_data), &cat(&e, &x.public_key, &sig)).is_err());
    let mut msg = x.message.clone();
    msg[0] ^= 0xff;
    assert!(c.try_verify(&b(&e, &msg), &b(&e, &x.key_data), &cat(&e, &x.public_key, &x.signature)).is_err());
}

#[test]
fn public_key_mismatch_and_swapped_key_are_rejected() {
    let (e, c) = setup();
    let x = v("ml_dsa_44");
    // key_data of the real key, public key of another
    let r = c.try_verify(&b(&e, &x.message), &b(&e, &x.key_data), &cat(&e, &x.other_public_key, &x.signature));
    assert_eq!(r, Err(Ok(MlDsaVerifierError::PublicKeyMismatch.into())));
    // attacker commits to their own key: hash check passes, signature check must fail
    let other_hash: Bytes = e.crypto().sha256(&b(&e, &x.other_public_key)).to_bytes().into();
    assert!(c.try_verify(&b(&e, &x.message), &other_hash, &cat(&e, &x.other_public_key, &x.signature)).is_err());
}

#[test]
fn malformed_inputs_are_rejected() {
    let (e, c) = setup();
    let x = v("ml_dsa_44");
    let sd = cat(&e, &x.public_key, &x.signature);
    assert_eq!(c.try_verify(&b(&e, &x.message), &b(&e, &x.key_data[..31]), &sd), Err(Ok(MlDsaVerifierError::KeyDataInvalid.into())));
    assert_eq!(c.try_verify(&b(&e, &x.message), &b(&e, &x.key_data), &sd.slice(0..3731)), Err(Ok(MlDsaVerifierError::SigDataInvalid.into())));
    assert!(c.try_canonicalize_key(&b(&e, &[0u8; 31])).is_err());
    let kd = b(&e, &x.key_data);
    assert_eq!(c.batch_canonicalize_key(&vec![&e, kd.clone(), kd.clone()]), vec![&e, kd.clone(), kd]);
}
