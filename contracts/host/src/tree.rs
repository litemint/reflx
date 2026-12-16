/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use crate::types::Sibling;
use soroban_poseidon::{poseidon_hash, PoseidonSponge};
use soroban_sdk::{crypto::bn254::Bn254Fr, vec, Env, Vec, U256};

pub fn leaf(env: &Env, id: &U256, value: u64) -> U256 {
    poseidon_hash::<3, Bn254Fr>(env, &vec![env, id.clone(), field(env, value)])
}

pub fn root(env: &Env, leaf: U256, value: u64, index: u32, path: &Vec<Sibling>) -> (U256, u64) {
    let mut sponge = PoseidonSponge::<5, Bn254Fr>::new(env);
    let mut hash = leaf;
    let mut sum = value;
    for (level, sibling) in path.iter().enumerate() {
        let inputs = if (index >> level) & 1 == 0 {
            vec![env, hash, field(env, sum), sibling.hash, field(env, sibling.sum)]
        } else {
            vec![env, sibling.hash, field(env, sibling.sum), hash, field(env, sum)]
        };
        hash = sponge.compute_hash(&inputs);
        sum += sibling.sum;
    }
    (hash, sum)
}

fn field(env: &Env, value: u64) -> U256 {
    U256::from_u128(env, value as u128)
}
