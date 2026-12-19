// Storage rent and fee of the same payments on both versions, with testnet's and mainnet's entry lifetimes.
// Resources are metered by the Soroban host (real account code, real signature, real token transfer). Fees are computed
// with testnet's published rates (stellar network settings, 2026-12-19). Not included: the transaction's size and
// inclusion fee, which are the same for both versions. The runs are deterministic: n counts payments, not
// independent samples. Local measurement, not a testnet transaction.
use crate::{v7, v8};
use soroban_env_host::{fees::FeeConfiguration, InvocationResources};
use std::{vec, vec::Vec};

const FEES: FeeConfiguration = FeeConfiguration { fee_per_instruction_increment: 3, fee_per_disk_read_entry: 781, fee_per_write_entry: 1250, fee_per_disk_read_1kb: 223, fee_per_write_1kb: 437, fee_per_historical_1kb: 2029, fee_per_contract_event_1kb: 2500, fee_per_transaction_size_1kb: 203 };
/// Stroops per KB and 1215 ledgers. Derived from the 33 measured version 7 payments of docs/v030/bench-fees.json.
const RENT_1KB: i64 = 6_883;

#[derive(Clone, Debug)]
struct Row { rent: i64, total: i64, instructions: i64, write_bytes: u32, persistent: i64, temporary: i64 }
fn row(r: InvocationResources) -> Row {
    let f = r.estimate_fees(&FEES, RENT_1KB, 1215, 2430);
    Row { rent: f.persistent_entry_rent + f.temporary_entry_rent, total: f.total, instructions: r.instructions, write_bytes: r.write_bytes, persistent: r.persistent_rent_ledger_bytes, temporary: r.temporary_rent_ledger_bytes }
}
fn median(v: &[i64]) -> i64 { let mut s = v.to_vec(); s.sort(); s[(s.len() - 1) / 2] }

macro_rules! measure {
    ($v:ident, $ttl:expr) => {{
        let (mut first, mut later, mut second, mut next_day) = (vec![], vec![], vec![], vec![]);
        let (mut install, mut spaced) = (vec![], vec![]);
        for _ in 0..3 {
            $v::Run::set_min_ttl($ttl.0, $ttl.1);
            let r = $v::Run::new();
            let go = |second_agent: bool, into: &mut Vec<Row>| { let (ok, res) = r.pay(second_agent, 1_000_000); assert!(ok); into.push(row(res)); r.advance(10, 2); };
            go(false, &mut first);
            for _ in 0..11 { go(false, &mut later); }
            go(true, &mut second);
            r.advance(86_400, 17_280);
            r.price(100_000_000_000_000);
            go(false, &mut next_day);
            // the owner's side, and an agent that pays only every 7 hours, on fresh accounts
            install.push(row($v::Run::new().install_cost()));
            let r = $v::Run::new();
            r.pay(false, 1_000_000);
            for _ in 0..8 {
                r.advance(25_200, 5_040);
                r.price(100_000_000_000_000);
                let (ok, res) = r.pay(false, 1_000_000);
                assert!(ok);
                spaced.push(row(res));
            }
        }
        [("first agent payment", first), ("later payments", later), ("second agent, first", second), ("first payment next day", next_day), ("a payment every 7 hours", spaced), ("policy install by the owner", install)]
    }};
}

#[test]
#[ignore]
fn rent_and_fee_before_and_after() {
    assert!(std::env::var("POLICY_WASM_DIR").is_ok(), "set POLICY_WASM_DIR to a folder with both release Wasm files");
    for (net, ttl) in [("testnet lifetimes, testnet rates", (120_960u32, 720u32)), ("mainnet lifetimes, testnet rates", (2_073_600, 17_280))] {
        let (a, b) = (measure!(v7, ttl), measure!(v8, ttl));
        for (x, y) in a.iter().zip(b.iter()) {
            for (v, g) in [("v7", &x.1), ("v8", &y.1)] {
                let m = |f: fn(&Row) -> i64| median(&g.iter().map(f).collect::<Vec<_>>());
                std::println!("{{\"network\":\"{net}\",\"kind\":\"{}\",\"version\":\"{v}\",\"n\":{},\"medianRent\":{},\"maxRent\":{},\"medianFee\":{},\"instructions\":{},\"writeBytes\":{},\"persistentLedgerBytes\":{},\"temporaryLedgerBytes\":{}}}", x.0, g.len(), m(|r| r.rent), g.iter().map(|r| r.rent).max().unwrap(), m(|r| r.total), m(|r| r.instructions), m(|r| r.write_bytes as i64), m(|r| r.persistent), m(|r| r.temporary));
            }
        }
    }
}
