/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

#![no_std]

mod host;
mod storage;
mod attestation;
mod circuit;
mod tree;
mod types;
mod zk;

use soroban_sdk::{contract, contractimpl, Address, Bytes, BytesN, Env, Vec, U256};
pub use types::{Entered, Error, Question, Sibling, Status, StorageKey, Terms, Tournament};

#[contract]
pub struct Host;

#[contractimpl]
impl Host {
    pub fn __constructor(env: Env, admin: Address) {
        host::initialize(&env, admin)
    }

    pub fn start(env: Env, organizer: Address, attestor: BytesN<32>, token: Address, prize: i128,
        placements: Vec<u32>, grace: u64, rules: BytesN<32>, terms: Option<Terms>) -> Result<u32, Error> {
        host::start(&env, organizer, attestor, token, prize, placements, grace, rules, terms)
    }

    pub fn reprice(env: Env, tournament: u32, price: i128) -> Result<(), Error> {
        host::reprice(&env, tournament, price)
    }

    pub fn fund(env: Env, tournament: u32, from: Address, amount: i128) -> Result<(), Error> {
        host::fund(&env, tournament, from, amount)
    }

    pub fn buyin(env: Env, tournament: u32, player: Address) -> Result<i128, Error> {
        host::buyin(&env, tournament, player)
    }

    pub fn post(env: Env, tournament: u32, outcomes: u32, deadline: u64, buffer: u64,
        resolver: Address, content: BytesN<32>) -> Result<u32, Error> {
        host::post(&env, tournament, outcomes, deadline, buffer, resolver, content)
    }

    pub fn question(env: Env, question: u32) -> Result<Question, Error> {
        host::question(&env, question)
    }

    pub fn seal(env: Env, question: u32, tape: BytesN<32>) -> Result<(), Error> {
        host::seal(&env, question, tape)
    }

    pub fn resolve(env: Env, question: u32, outcome: Option<u32>) -> Result<(), Error> {
        host::resolve(&env, question, outcome)
    }

    pub fn cancel(env: Env, question: u32) -> Result<(), Error> {
        host::cancel(&env, question)
    }

    pub fn end(env: Env, tournament: u32, root: U256, total: u64, proof: Bytes) -> Result<(), Error> {
        host::end(&env, tournament, root, total, proof)
    }

    pub fn claim(env: Env, tournament: u32, receiver: Address, attestation: Bytes,
        index: u32, value: u64, path: Vec<Sibling>) -> Result<i128, Error> {
        host::claim(&env, tournament, receiver, attestation, index, value, path)
    }

    pub fn upgrade(env: Env, hash: BytesN<32>) {
        host::upgrade(&env, hash)
    }
}
