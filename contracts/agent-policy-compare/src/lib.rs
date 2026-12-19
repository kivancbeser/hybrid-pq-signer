//! Tests only. Runs agent-policy version 7 (deployed on testnet) and version 8 (not deployed) through the same steps.
//!   cargo test                                       same decisions and figures; lost records fail closed
//!   cargo test --release -- --ignored --nocapture    storage rent and fee of the same payments, before and after
#![cfg(test)]
extern crate std;

#[allow(dead_code)]
mod v7 {
    mod ver {
        pub use agent_policy::{AgentParams, AgentStatus, Pool, AgentPolicy, AgentPolicyClient, Asset, PriceData, TokenLimit};
    }
    const WASM: &str = "agent_policy.wasm";
    use soroban_env_host::InvocationResources;
    include!("fixture.rs");
}
#[allow(dead_code)]
mod v8 {
    mod ver {
        pub use agent_policy_v8::{AgentParams, AgentStatus, Pool, AgentPolicy, AgentPolicyClient, Asset, PriceData, TokenLimit};
    }
    const WASM: &str = "agent_policy_v8.wasm";
    use soroban_env_host::InvocationResources;
    include!("fixture.rs");
}

mod compare;
mod cost;
