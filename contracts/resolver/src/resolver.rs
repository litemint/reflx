/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use crate::feed::FeedClient;
use crate::host::Client as HostClient;
use crate::storage;
use crate::types::{Error, Rule};
use soroban_sdk::{Address, BytesN, ContractExecutable, Env, Vec, U256};

pub fn initialize(env: &Env, admin: Address, host: Address) {
    storage::set_admin(env, &admin);
    storage::set_host(env, &host);
}

pub fn set(env: &Env, question: u32, feed: Address, bounds: Vec<U256>, age: u64) -> Result<(), Error> {
    storage::get_admin(env).require_auth();

    if storage::get_rule(env, question).is_some() {
        return Err(Error::AlreadySet);
    }
    let entry = HostClient::new(env, &storage::get_host(env)).question(&question);
    let ascending = bounds.iter().zip(bounds.iter().skip(1)).all(|(low, high)| low < high);
    if age == 0 || !ascending || bounds.len() + 1 != entry.outcomes || entry.resolver != env.current_contract_address() {
        return Err(Error::InvalidParams);
    }

    storage::set_rule(env, question, &Rule { feed, bounds, age });
    storage::extend_ttl(env);

    Ok(())
}

pub fn run(env: &Env, question: u32) -> Result<(), Error> {
    let rule = storage::get_rule(env, question).ok_or(Error::NotSet)?;
    let data = FeedClient::new(env, &rule.feed).read_price_data();
    if (data.package_timestamp / 1000).saturating_add(rule.age) < env.ledger().timestamp() {
        return Err(Error::Stale);
    }
    let outcome = rule.bounds.iter().filter(|bound| data.price >= *bound).count() as u32;
    HostClient::new(env, &storage::get_host(env)).resolve(&question, &Some(outcome));

    Ok(())
}

pub fn upgrade(env: &Env, hash: BytesN<32>) {
    storage::get_admin(env).require_auth();
    env.deployer().update_current_contract(ContractExecutable::Wasm(hash));
}
