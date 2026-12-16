/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use soroban_sdk::{contract, contractimpl, contracttype, symbol_short, Env, Symbol, U256};

const DATA: Symbol = symbol_short!("data");

#[derive(Clone, Debug)]
#[contracttype]
pub struct PriceData {
    pub package_timestamp: u64,
    pub price: U256,
    pub write_timestamp: u64,
}

#[contract]
pub struct Feed;

#[contractimpl]
impl Feed {
    pub fn write(env: Env, price: U256, timestamp: u64) {
        env.storage().instance().set(&DATA, &PriceData {
            package_timestamp: timestamp,
            price,
            write_timestamp: timestamp,
        });
    }

    pub fn read_price_data(env: Env) -> PriceData {
        env.storage().instance().get(&DATA).unwrap()
    }
}
