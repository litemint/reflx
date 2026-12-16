/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use crate::types::{Attestation, Error};
use soroban_sdk::{Bytes, BytesN, Env, U256};

// Layout: [version:1][host:32][tournament:4][participant:16][receiver:32]
// host and receiver are sha256 of the address as XDR.
// ed25519 signature covers 85 bytes.

const VERSION: u8 = 1;
const HOST_OFFSET: u32 = 1;
const TOURNAMENT_OFFSET: u32 = 33;
const PARTICIPANT_OFFSET: u32 = 37;
const RECEIVER_OFFSET: u32 = 53;
const BODY_LEN: u32 = 85;

pub(crate) fn verify_attestation(env: &Env, attestor: &BytesN<32>, data: &Bytes) -> Result<Attestation, Error> {
    if data.len() != BODY_LEN + 64 || data.get(0) != Some(VERSION) {
        return Err(Error::BadAuth);
    }
    let body = data.slice(0..BODY_LEN);
    let signature: BytesN<64> = data.slice(BODY_LEN..BODY_LEN + 64).try_into().unwrap();
    env.crypto().ed25519_verify(attestor, &body, &signature);

    let host: BytesN<32> = data.slice(HOST_OFFSET..TOURNAMENT_OFFSET).try_into().unwrap();
    let mut tournament = [0u8; 4];
    data.slice(TOURNAMENT_OFFSET..PARTICIPANT_OFFSET).copy_into_slice(&mut tournament);
    let mut participant = [0u8; 32];
    data.slice(PARTICIPANT_OFFSET..RECEIVER_OFFSET).copy_into_slice(&mut participant[16..]);
    let receiver: BytesN<32> = data.slice(RECEIVER_OFFSET..BODY_LEN).try_into().unwrap();

    Ok(Attestation {
        host,
        tournament: u32::from_be_bytes(tournament),
        participant: U256::from_be_bytes(env, &Bytes::from_array(env, &participant)),
        receiver,
    })
}
