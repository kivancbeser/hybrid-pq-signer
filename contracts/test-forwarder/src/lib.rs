//! TEST FIXTURE ONLY (not part of the product). Used by `sdk/test/nested-testnet.mjs` to check that a
//! payment made *through another contract* cannot bypass the USD tier policy.
#![no_std]
use soroban_sdk::{contract, contractimpl, token, Address, Env};

#[contract]
pub struct Forwarder;

#[contractimpl]
impl Forwarder {
    /// Calls `token.transfer(from, to, amount)` without asking `from` to authorize this contract call.
    /// `from`'s authorization is then rooted at the nested `transfer` call.
    pub fn forward(env: Env, token: Address, from: Address, to: Address, amount: i128) {
        token::Client::new(&env, &token).transfer(&from, &to, &amount);
    }

    /// Asks `from` to authorize this call first, then transfers: `from` signs a tree
    /// `forward_authed -> transfer`, so its account sees two contexts.
    pub fn forward_authed(env: Env, token: Address, from: Address, to: Address, amount: i128) {
        from.require_auth();
        token::Client::new(&env, &token).transfer(&from, &to, &amount);
    }
}
