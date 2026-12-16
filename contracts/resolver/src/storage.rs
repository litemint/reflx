/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use crate::types::{Rule, StorageKey};
use soroban_sdk::{Address, Env};

const TTL_THRESHOLD: u32 = 30 * 17280;
const TTL_EXTEND: u32 = 120 * 17280;

pub fn get_admin(env: &Env) -> Address {
    env.storage().instance().get(&StorageKey::Admin).unwrap()
}

pub fn set_admin(env: &Env, admin: &Address) {
    env.storage().instance().set(&StorageKey::Admin, admin);
}

pub fn get_host(env: &Env) -> Address {
    env.storage().instance().get(&StorageKey::Host).unwrap()
}

pub fn set_host(env: &Env, host: &Address) {
    env.storage().instance().set(&StorageKey::Host, host);
}

pub fn get_rule(env: &Env, question: u32) -> Option<Rule> {
    env.storage().persistent().get(&StorageKey::Rule(question))
}

pub fn set_rule(env: &Env, question: u32, rule: &Rule) {
    let key = StorageKey::Rule(question);
    env.storage().persistent().set(&key, rule);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn extend_ttl(env: &Env) {
    let max_ttl = env.storage().max_ttl();
    let threshold = max_ttl.saturating_sub(120_960);
    env.storage().instance().extend_ttl(threshold, max_ttl);
}
