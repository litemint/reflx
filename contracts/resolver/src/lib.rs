/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

#![no_std]

mod resolver;
mod storage;
mod feed;
mod types;

mod host {
    soroban_sdk::contractimport!(file = "../../target/wasm32v1-none/release/host.wasm");
}

use soroban_sdk::{contract, contractimpl, Address, BytesN, Env, Vec, U256};
pub use types::Error;

#[contract]
pub struct Resolver;

#[contractimpl]
impl Resolver {
    pub fn __constructor(env: Env, admin: Address, host: Address) {
        resolver::initialize(&env, admin, host)
    }

    pub fn set(env: Env, question: u32, feed: Address, bounds: Vec<U256>, age: u64) -> Result<(), Error> {
        resolver::set(&env, question, feed, bounds, age)
    }

    pub fn run(env: Env, question: u32) -> Result<(), Error> {
        resolver::run(&env, question)
    }

    pub fn upgrade(env: Env, hash: BytesN<32>) {
        resolver::upgrade(&env, hash)
    }
}
