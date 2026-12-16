/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use soroban_sdk::{
    crypto::bn254::{Bn254Fr, Bn254G1Affine, Bn254G2Affine},
    vec, Bytes, Env, Vec, U256,
};

pub struct VerificationKeys {
    pub alpha: [u8; 64],
    pub beta: [u8; 128],
    pub gamma: [u8; 128],
    pub delta: [u8; 128],
    pub ic: &'static [[u8; 64]],
}

pub fn verify_groth16(env: &Env, vk: &VerificationKeys, proof: &Bytes, inputs: &[U256]) -> bool {
    // snarkjs binary is c0|c1 vs Soroban SDK expecting c1|c0.
    let raw = proof.slice(64..192);
    let mut bytes = Bytes::new(env);
    bytes.append(&raw.slice(32..64));
    bytes.append(&raw.slice(0..32));
    bytes.append(&raw.slice(96..128));
    bytes.append(&raw.slice(64..96));

    let a = Bn254G1Affine::from_bytes(proof.slice(0..64).try_into().unwrap());
    let b = Bn254G2Affine::from_bytes(bytes.try_into().unwrap());
    let c = Bn254G1Affine::from_bytes(proof.slice(192..256).try_into().unwrap());
    let alpha = Bn254G1Affine::from_array(env, &vk.alpha);
    let beta = Bn254G2Affine::from_array(env, &vk.beta);
    let gamma = Bn254G2Affine::from_array(env, &vk.gamma);
    let delta = Bn254G2Affine::from_array(env, &vk.delta);

    // l = ic[0] + sum(inputs[i] * ic[i+1])
    let bn254 = env.crypto().bn254();
    let mut l = Bn254G1Affine::from_array(env, &vk.ic[0]);
    for i in 0..inputs.len() {
        let ic = Bn254G1Affine::from_array(env, &vk.ic[i + 1]);
        let scalar = Bn254Fr::from_u256(inputs[i].clone());
        let term = bn254.g1_mul(&ic, &scalar);
        l = bn254.g1_add(&l, &term);
    }

    // e(-a, b) * e(alpha, beta) * e(l, gamma) * e(c, delta) == 1
    let g1: Vec<Bn254G1Affine> = vec![env, -a, alpha, l, c];
    let g2: Vec<Bn254G2Affine> = vec![env, b, beta, gamma, delta];
    bn254.pairing_check(g1, g2)
}
