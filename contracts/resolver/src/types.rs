/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use soroban_sdk::{contracterror, contracttype, Address, Vec, U256};

#[derive(Clone, Debug)]
#[contracttype]
pub struct Rule {
    pub feed: Address,
    pub bounds: Vec<U256>,
    pub age: u64,
}

#[derive(Clone)]
#[contracttype]
pub enum StorageKey {
    Admin,
    Host,
    Rule(u32),
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[contracterror]
pub enum Error {
    InvalidParams = 1,
    AlreadySet = 2,
    NotSet = 3,
    Stale = 4,
}
