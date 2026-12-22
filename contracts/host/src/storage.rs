/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use crate::types::{Question, StorageKey, Terms, Tournament};
use soroban_sdk::{Address, Env};

const TTL_THRESHOLD: u32 = 30 * 17280;
const TTL_EXTEND: u32 = 120 * 17280;

pub fn get_admin(env: &Env) -> Address {
    env.storage().instance().get(&StorageKey::Admin).unwrap()
}

pub fn set_admin(env: &Env, admin: &Address) {
    env.storage().instance().set(&StorageKey::Admin, admin);
}

pub fn next_tournament(env: &Env) -> u32 {
    next(env, &StorageKey::Tournaments)
}

pub fn next_question(env: &Env) -> u32 {
    next(env, &StorageKey::Questions)
}

fn next(env: &Env, key: &StorageKey) -> u32 {
    let id: u32 = env.storage().instance().get(key).unwrap_or(0) + 1;
    env.storage().instance().set(key, &id);
    id
}

pub fn get_tournament(env: &Env, id: u32) -> Option<Tournament> {
    env.storage().persistent().get(&StorageKey::Tournament(id))
}

pub fn set_tournament(env: &Env, id: u32, tournament: &Tournament) {
    let key = StorageKey::Tournament(id);
    env.storage().persistent().set(&key, tournament);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn get_question(env: &Env, id: u32) -> Option<Question> {
    env.storage().persistent().get(&StorageKey::Question(id))
}

pub fn set_question(env: &Env, id: u32, question: &Question) {
    let key = StorageKey::Question(id);
    env.storage().persistent().set(&key, question);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn has_claimed(env: &Env, tournament: u32, index: u32) -> bool {
    env.storage().persistent().has(&StorageKey::Claimed(tournament, index))
}

pub fn set_claimed(env: &Env, tournament: u32, index: u32) {
    let key = StorageKey::Claimed(tournament, index);
    env.storage().persistent().set(&key, &true);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn get_terms(env: &Env, tournament: u32) -> Option<Terms> {
    env.storage().persistent().get(&StorageKey::Terms(tournament))
}

pub fn set_terms(env: &Env, tournament: u32, terms: &Terms) {
    let key = StorageKey::Terms(tournament);
    env.storage().persistent().set(&key, terms);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn has_entered(env: &Env, tournament: u32, player: &Address) -> bool {
    env.storage().persistent().has(&StorageKey::Entered(tournament, player.clone()))
}

pub fn set_entered(env: &Env, tournament: u32, player: &Address) {
    let key = StorageKey::Entered(tournament, player.clone());
    env.storage().persistent().set(&key, &true);
    env.storage().persistent().extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND);
}

pub fn extend_ttl(env: &Env) {
    env.storage().instance().extend_ttl(TTL_THRESHOLD, TTL_EXTEND);
}
