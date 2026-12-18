//! TEST FIXTURE ONLY. A SEP-40 style price feed whose prices ANYONE can set, deployed on testnet to
//! show that the dual-limit policy fails closed on missing, stale, out-of-band and wrongly low prices.
//! The scanner never trusts this contract (it is not in KNOWN_ORACLES), so accounts using it scan as
//! "review".
#![no_std]
use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Address, Env, Symbol};

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub enum Asset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone, Debug, Eq, PartialEq)]
pub struct PriceData {
    pub price: i128,
    pub timestamp: u64,
}

#[contract]
pub struct TestOracle;

#[contractimpl]
impl TestOracle {
    pub fn __constructor(e: Env, decimals: u32) {
        e.storage().instance().set(&symbol_short!("d"), &decimals);
    }
    /// price None removes the price. timestamp 0 means "now".
    pub fn set(e: Env, asset: Asset, price: Option<i128>, timestamp: u64) {
        let ts = if timestamp == 0 { e.ledger().timestamp() } else { timestamp };
        let v: Option<PriceData> = price.map(|p| PriceData { price: p, timestamp: ts });
        e.storage().persistent().set(&asset, &v);
        e.storage().instance().extend_ttl(100_000, 500_000);
    }
    pub fn decimals(e: Env) -> u32 {
        e.storage().instance().get(&symbol_short!("d")).unwrap()
    }
    pub fn lastprice(e: Env, asset: Asset) -> Option<PriceData> {
        e.storage().persistent().get::<_, Option<PriceData>>(&asset).unwrap_or(None)
    }
}
