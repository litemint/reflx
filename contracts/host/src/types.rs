/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use soroban_sdk::{contracterror, contractevent, contracttype, Address, BytesN, Vec, U256};

pub const BPS: u32 = 10_000;
pub const MAX_PLACEMENTS: u32 = 100;
pub const MIN_OUTCOMES: u32 = 2;
pub const MAX_OUTCOMES: u32 = 8;
pub const MAX_DELAY: u64 = 366 * 86400;

pub struct Attestation {
    pub host: BytesN<32>,
    pub tournament: u32,
    pub participant: U256,
    pub receiver: BytesN<32>,
}

#[derive(Clone, Debug)]
#[contracttype]
pub struct Tournament {
    pub organizer: Address,
    pub attestor: BytesN<32>,
    pub token: Address,
    pub prize: i128,
    pub placements: Vec<u32>,
    pub grace: u64,
    pub rules: BytesN<32>,
    pub pending: u32,
    pub ended: u64,
    pub root: U256,
    pub total: u64,
    pub paid: i128,
}

#[derive(Clone, Debug)]
#[contracttype]
pub struct Terms {
    pub price: i128,
    pub rake: u32,
    pub cut: u32,
}

#[contractevent]
pub struct Entered {
    #[topic]
    pub tournament: u32,
    #[topic]
    pub player: Address,
    pub paid: i128,
}

#[derive(Clone, Debug, PartialEq)]
#[contracttype]
pub enum Status {
    Posted,
    Sealed,
    Resolved(u32),
    Void,
}

#[derive(Clone, Debug)]
#[contracttype]
pub struct Question {
    pub tournament: u32,
    pub outcomes: u32,
    pub deadline: u64,
    pub buffer: u64,
    pub resolver: Address,
    pub content: BytesN<32>,
    pub tape: Option<BytesN<32>>,
    pub status: Status,
}

#[derive(Clone, Debug)]
#[contracttype]
pub struct Sibling {
    pub hash: U256,
    pub sum: u64,
}

#[derive(Clone)]
#[contracttype]
pub enum StorageKey {
    Admin,
    Tournaments,
    Questions,
    Tournament(u32),
    Question(u32),
    Claimed(u32, u32),
    Terms(u32),
    Entered(u32, Address),
}

#[derive(Clone, Copy, Debug, PartialEq)]
#[contracterror]
pub enum Error {
    InvalidTournament = 1,
    InvalidQuestion = 2,
    InvalidParams = 3,
    TooEarly = 4,
    TooLate = 5,
    Pending = 6,
    Ended = 7,
    NotEnded = 8,
    InvalidProof = 9,
    InvalidPath = 10,
    BadAuth = 11,
    AlreadyClaimed = 12,
    NothingToClaim = 13,
    NoTerms = 14,
    AlreadyEntered = 15,
}
