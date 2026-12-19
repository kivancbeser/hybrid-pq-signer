// The same random steps on both versions must give the same answer, the same error code and the same budgets.
use crate::{v7, v8};
use std::{collections::BTreeMap, format, string::String};

const HISTORY_UNAVAILABLE: u32 = 5229;
const PRICE: i128 = 100_000_000_000_000;

/// Small deterministic generator (xorshift), so a failure can be repeated from its seed.
struct Rng(u64);
impl Rng {
    fn next(&mut self, n: u64) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0 % n
    }
}

macro_rules! both {
    ($a:expr, $b:expr, $c:ident => $e:expr) => {{
        let x = { let $c = &$a; $e };
        let y = { let $c = &$b; $e };
        assert_eq!(x, y);
        x
    }};
}

/// Runs one sequence and counts every answer by its error code (0 = accepted).
fn sequence(seed: u64, steps: usize, codes: &mut BTreeMap<u32, usize>, changes: &mut usize) {
    let (a, b) = (v7::Run::with_four_agents(), v8::Run::with_four_agents());
    let mut r = Rng(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15) | 1);
    let mut log = String::new();
    let mut revoked = false;
    for i in 0..steps {
        let rule = a.agents[r.next(4) as usize];
        let which = r.next(1000);
        let code = if which < 820 {
            // from dust to just above each limit per payment
            let amount = match r.next(4) { 0 => 1, 1 => r.next(5_000_000) as i128, 2 => r.next(52_000_000) as i128, _ => 10_000_000 + r.next(3) as i128 };
            let (listed, aux) = (r.next(40) != 0, r.next(2) == 0);
            log += &format!("{i}: pay rule {rule} {amount} listed {listed} aux {aux}\n");
            let c = both!(a, b, x => x.enforce_token(rule, listed, amount, aux));
            *codes.entry(c).or_default() += 1;
            c
        } else if which < 940 {
            // seconds to 30 hours, around the edge of the 24 h window too
            let s = match r.next(8) { 0 => 86_399 + r.next(3), 1 => r.next(108_000), 2 => r.next(40_000), _ => r.next(1_200) };
            log += &format!("{i}: advance {s}\n");
            both!(a, b, x => x.advance(s, (s / 5) as u32));
            let p = PRICE / 2 + r.next(PRICE as u64) as i128;
            both!(a, b, x => x.price(p));
            0
        } else {
            *changes += 1;
            log += &format!("{i}: owner step {which} rule {rule}\n");
            if which < 955 { let l = 1 + r.next(500_000_000) as i128; both!(a, b, x => x.pool_limit(l)) }
            else if which < 985 { both!(a, b, x => x.reattach(rule)) }
            else if which < 992 { both!(a, b, x => x.suspend(true)); both!(a, b, x => x.enforce(rule, true, 1)) }
            else if which < 999 { both!(a, b, x => x.suspend(false)) }
            else if !revoked { revoked = true; both!(a, b, x => x.revoke(rule)); both!(a, b, x => x.enforce(rule, true, 1)) }
            else { 0 }
        };
        // an emergency stop does not last for the rest of the run
        if which >= 985 && which < 992 { both!(a, b, x => x.suspend(false)); }
        let (x, y) = (format!("{:?}", a.seen(code)), format!("{:?}", b.seen(code)));
        assert_eq!(x, y, "seed {seed}\n{log}");
    }
}

#[test]
fn random_sequences_give_the_same_decisions_and_budgets() {
    let seeds: u64 = std::env::var("COMPARE_SEEDS").ok().and_then(|s| s.parse().ok()).unwrap_or(10);
    let (mut codes, mut changes) = (BTreeMap::new(), 0);
    for seed in 1..=seeds { sequence(seed, 160, &mut codes, &mut changes); }
    std::println!("payments by answer (0 = accepted) {codes:?}, {changes} owner changes: identical answers");
    // every money rule must really have been the one that decided, otherwise this test proves little
    for c in [0, 5212, 5213, 5214, 5215, 5216, 5224] { assert!(codes.get(&c).copied().unwrap_or(0) >= 5, "answer {c} was hardly reached: {codes:?}"); }
}

#[test]
fn full_histories_are_refused_the_same_way() {
    let (a, b) = (v7::Run::with_four_agents(), v8::Run::with_four_agents());
    for i in 0..80u32 {
        let c = both!(a, b, x => x.enforce(x.agents[(i % 4) as usize], true, 1_000));
        assert_eq!(c, if i < 64 { 0 } else { 5217 });
        both!(a, b, x => x.advance(60, 12));
        both!(a, b, x => x.price(PRICE));
        assert_eq!(format!("{:?}", a.seen(c)), format!("{:?}", b.seen(c)));
    }
    // a replaced agent starts its own count again, but the shared count of 64 stays full
    let r = a.agents[0];
    assert_eq!(both!(a, b, x => x.reattach(r)), 0);
    assert_eq!(both!(a, b, x => x.enforce(r, true, 1_000)), 5217);
}

/// Ledgers that close much faster than planned let the temporary records expire inside the 24 h window.
#[test]
fn records_that_expire_early_stop_payments_instead_of_resetting_the_budget() {
    let b = v8::Run::new();
    let (ra, _) = b.rules();
    for _ in 0..2 { assert_eq!(b.enforce(ra, true, 45_000_000), 0); } // the agent's whole 9 XLM
    b.advance(3_600, 40_000); // one hour, but more ledgers than the records live
    b.price(PRICE);
    assert_eq!(b.enforce(ra, true, 10_000), HISTORY_UNAVAILABLE);
    let s = b.status(ra); // the owner can still read everything; budgets show as used up, not as free
    assert!(!s.history_available && s.remaining_usd == 0 && s.pool_remaining_usd == 0 && !s.revoked && !s.expired);
    let p = b.pool();
    assert!(!p.history_available && p.history.is_empty() && p.spent == p.limit);
    b.advance(82_799, 16_560); // one second before the spends are 24 h old
    b.price(PRICE);
    assert_eq!(b.enforce(ra, true, 10_000), HISTORY_UNAVAILABLE);
    b.advance(1, 0);
    assert_eq!(b.enforce(ra, true, 10_000), 0, "24 h later nothing counts any more, so payments work again");
    assert!(b.status(ra).history_available);
}

/// The longest pause without renewing the records: a second payment just before the renewal point, then nothing for 24 h.
#[test]
fn records_outlive_the_window_at_normal_and_at_fast_ledgers() {
    for (ms_per_ledger, gap) in [(6_000u64, 8_639u32), (5_000, 8_639), (4_000, 8_639), (3_340, 8_639), (3_340, 8_641), (3_340, 12_000), (3_340, 17_279), (5_000, 17_279), (5_000, 0)] {
        let b = v8::Run::new();
        let (ra, _) = b.rules();
        let mut pay = |n| { for _ in 0..n { b.price(PRICE); assert_eq!(b.enforce(ra, true, 45_000_000), 0); } };
        pay(1);
        b.advance(gap as u64 * ms_per_ledger / 1000, gap);
        pay(1);
        for _ in 0..23 {
            b.advance(3_600, (3_600_000 / ms_per_ledger) as u32 + 1);
            b.price(PRICE);
            let s = b.status(ra);
            assert!(s.history_available && s.spent_usd_24h >= 45_000_000, "records lost at {ms_per_ledger} ms");
        }
        b.advance(3_599, (3_599_000 / ms_per_ledger) as u32);
        let last = b.status(ra);
        assert!(last.history_available, "records lost at {ms_per_ledger} ms");
        assert_eq!(last.spent_usd_24h, if gap == 0 { 90_000_000 } else { 45_000_000 });
        b.advance(1, 0);
        assert_eq!(b.status(ra).spent_usd_24h, 0);
    }
}

/// Lost records must not trap the owner: an agent can be removed and attached again, and that does not reopen the budget.
#[test]
fn an_agent_can_be_replaced_while_records_are_missing_but_payments_stay_refused() {
    let b = v8::Run::new();
    let (ra, rb) = b.rules();
    assert_eq!(b.enforce(ra, true, 45_000_000), 0);
    b.advance(3_600, 40_000);
    b.price(PRICE);
    let p = b.params(ra);
    assert_eq!(b.detach(ra), 0);
    assert_eq!(b.attach(ra, p), 0);
    assert_eq!(b.enforce(ra, true, 10_000), HISTORY_UNAVAILABLE);
    assert_eq!(b.enforce(rb, true, 10_000), HISTORY_UNAVAILABLE);
    b.advance(82_800, 16_560);
    b.price(PRICE);
    assert_eq!(b.enforce(ra, true, 10_000), 0);
}

/// A stop by the owner must stay stored as long as in version 7, also where new entries live only a week (testnet).
#[test]
fn safety_entries_live_as_long_as_in_version_7() {
    v7::Run::set_min_ttl(120_960, 720);
    v8::Run::set_min_ttl(120_960, 720);
    let (a, b) = (v7::Run::new(), v8::Run::new());
    for on in [true, false] { assert_eq!(both!(a, b, x => x.suspend(on)), 0); }
    let r = a.rules().0;
    assert_eq!(both!(a, b, x => x.revoke(r)), 0);
    let (x, y) = (a.safety_ttls(r), b.safety_ttls(r));
    assert_eq!(x, y);
    assert!(x.iter().all(|t| *t >= 29 * 17_280), "{x:?}");
}
