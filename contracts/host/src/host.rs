/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

use crate::attestation::verify_attestation;
use crate::circuit;
use crate::storage;
use crate::tree;
use crate::types::{Entered, Error, Question, Sibling, Status, Terms, Tournament, BPS, MAX_DELAY, MAX_OUTCOMES, MAX_PLACEMENTS, MIN_OUTCOMES};
use crate::zk::verify_groth16;
use soroban_sdk::{crypto::bn254::Bn254Fr, token, xdr::ToXdr, Address, Bytes, BytesN, ContractExecutable, Env, Vec, U256};

pub fn initialize(env: &Env, admin: Address) {
    storage::set_admin(env, &admin);
}

pub fn start(env: &Env, organizer: Address, attestor: BytesN<32>, token: Address, prize: i128,
    placements: Vec<u32>, grace: u64, rules: BytesN<32>, terms: Option<Terms>) -> Result<u32, Error> {
    organizer.require_auth();

    if prize < 0 || grace > MAX_DELAY || placements.len() > MAX_PLACEMENTS || placements.iter().sum::<u32>() > BPS {
        return Err(Error::InvalidParams);
    }
    if terms.as_ref().is_some_and(|terms| terms.price < 0 || terms.rake > BPS || terms.cut > BPS) {
        return Err(Error::InvalidParams);
    }

    if prize > 0 {
        token::Client::new(env, &token).transfer(&organizer, &env.current_contract_address(), &prize);
    }

    let id = storage::next_tournament(env);
    storage::set_tournament(env, id, &Tournament {
        organizer, attestor, token, prize, placements, grace, rules,
        pending: 0,
        ended: 0,
        root: U256::from_u32(env, 0),
        total: 0,
        paid: 0,
    });
    if let Some(terms) = terms {
        storage::set_terms(env, id, &terms);
    }
    storage::extend_ttl(env);

    Ok(id)
}

pub fn reprice(env: &Env, tournament: u32, price: i128) -> Result<(), Error> {
    let entry = storage::get_tournament(env, tournament).ok_or(Error::InvalidTournament)?;
    entry.organizer.require_auth();

    if entry.ended != 0 {
        return Err(Error::Ended);
    }
    let mut terms = storage::get_terms(env, tournament).ok_or(Error::NoTerms)?;
    if price < 0 {
        return Err(Error::InvalidParams);
    }

    terms.price = price;
    storage::set_terms(env, tournament, &terms);

    Ok(())
}

pub fn fund(env: &Env, tournament: u32, from: Address, amount: i128) -> Result<(), Error> {
    let mut entry = storage::get_tournament(env, tournament).ok_or(Error::InvalidTournament)?;
    from.require_auth();

    if entry.ended != 0 {
        return Err(Error::Ended);
    }
    if amount <= 0 {
        return Err(Error::InvalidParams);
    }

    token::Client::new(env, &entry.token).transfer(&from, &env.current_contract_address(), &amount);
    entry.prize += amount;
    storage::set_tournament(env, tournament, &entry);

    Ok(())
}

pub fn buyin(env: &Env, tournament: u32, player: Address) -> Result<i128, Error> {
    let mut entry = storage::get_tournament(env, tournament).ok_or(Error::InvalidTournament)?;
    player.require_auth();

    if entry.ended != 0 {
        return Err(Error::Ended);
    }
    let terms = storage::get_terms(env, tournament).ok_or(Error::NoTerms)?;
    if storage::has_entered(env, tournament, &player) {
        return Err(Error::AlreadyEntered);
    }
    storage::set_entered(env, tournament, &player);

    let rake = terms.price * terms.rake as i128 / BPS as i128;
    let pooled = terms.price - rake;
    let token = token::Client::new(env, &entry.token);
    if rake > 0 {
        token.transfer(&player, &entry.organizer, &rake);
    }
    if pooled > 0 {
        token.transfer(&player, &env.current_contract_address(), &pooled);
        entry.prize += pooled;
        storage::set_tournament(env, tournament, &entry);
    }
    Entered { tournament, player, paid: terms.price }.publish(env);

    Ok(terms.price)
}

pub fn post(env: &Env, tournament: u32, outcomes: u32, deadline: u64, buffer: u64,
    resolver: Address, content: BytesN<32>) -> Result<u32, Error> {
    let mut entry = storage::get_tournament(env, tournament).ok_or(Error::InvalidTournament)?;
    entry.organizer.require_auth();

    if entry.ended != 0 {
        return Err(Error::Ended);
    }
    let now = env.ledger().timestamp();
    if outcomes < MIN_OUTCOMES || outcomes > MAX_OUTCOMES || deadline <= now || deadline - now > MAX_DELAY || buffer > MAX_DELAY {
        return Err(Error::InvalidParams);
    }

    let id = storage::next_question(env);
    storage::set_question(env, id, &Question {
        tournament, outcomes, deadline, buffer, resolver, content,
        tape: None,
        status: Status::Posted,
    });
    entry.pending += 1;
    storage::set_tournament(env, tournament, &entry);
    storage::extend_ttl(env);

    Ok(id)
}

pub fn question(env: &Env, question: u32) -> Result<Question, Error> {
    storage::get_question(env, question).ok_or(Error::InvalidQuestion)
}

pub fn seal(env: &Env, question: u32, tape: BytesN<32>) -> Result<(), Error> {
    let mut entry = storage::get_question(env, question).ok_or(Error::InvalidQuestion)?;
    let tournament = storage::get_tournament(env, entry.tournament).ok_or(Error::InvalidTournament)?;
    tournament.organizer.require_auth();

    if entry.status != Status::Posted {
        return Err(Error::InvalidQuestion);
    }
    let now = env.ledger().timestamp();
    if now < entry.deadline {
        return Err(Error::TooEarly);
    }
    if now > entry.deadline + entry.buffer {
        return Err(Error::TooLate);
    }

    entry.tape = Some(tape);
    entry.status = Status::Sealed;
    storage::set_question(env, question, &entry);

    Ok(())
}

pub fn resolve(env: &Env, question: u32, outcome: Option<u32>) -> Result<(), Error> {
    let mut entry = storage::get_question(env, question).ok_or(Error::InvalidQuestion)?;
    let mut tournament = storage::get_tournament(env, entry.tournament).ok_or(Error::InvalidTournament)?;
    entry.resolver.require_auth();

    if entry.status != Status::Posted && entry.status != Status::Sealed {
        return Err(Error::InvalidQuestion);
    }
    if env.ledger().timestamp() <= entry.deadline + entry.buffer {
        return Err(Error::TooEarly);
    }

    entry.status = match outcome {
        Some(index) if entry.status == Status::Sealed => {
            if index >= entry.outcomes {
                return Err(Error::InvalidParams);
            }
            Status::Resolved(index)
        }
        _ => Status::Void,
    };
    storage::set_question(env, question, &entry);
    tournament.pending -= 1;
    storage::set_tournament(env, entry.tournament, &tournament);

    Ok(())
}

pub fn cancel(env: &Env, question: u32) -> Result<(), Error> {
    let mut entry = storage::get_question(env, question).ok_or(Error::InvalidQuestion)?;
    let mut tournament = storage::get_tournament(env, entry.tournament).ok_or(Error::InvalidTournament)?;
    tournament.organizer.require_auth();

    if entry.status != Status::Posted && entry.status != Status::Sealed {
        return Err(Error::InvalidQuestion);
    }
    if env.ledger().timestamp() <= entry.deadline + entry.buffer {
        return Err(Error::TooEarly);
    }

    entry.status = Status::Void;
    storage::set_question(env, question, &entry);
    tournament.pending -= 1;
    storage::set_tournament(env, entry.tournament, &tournament);

    Ok(())
}

pub fn end(env: &Env, tournament: u32, root: U256, total: u64, proof: Bytes) -> Result<(), Error> {
    let mut entry = storage::get_tournament(env, tournament).ok_or(Error::InvalidTournament)?;
    entry.organizer.require_auth();

    if entry.ended != 0 {
        return Err(Error::Ended);
    }
    if entry.pending != 0 {
        return Err(Error::Pending);
    }

    // The proof check reduces its inputs, so a root outside the field is refused here.
    let inputs = [root.clone(), U256::from_u128(env, total as u128)];
    if proof.len() != 256 || Bn254Fr::from_u256(root.clone()).to_u256() != root
        || !verify_groth16(env, &circuit::KEYS, &proof, &inputs) {
        return Err(Error::InvalidProof);
    }

    let cut = storage::get_terms(env, tournament).map_or(0, |terms| entry.prize * terms.cut as i128 / BPS as i128);
    entry.prize -= cut;
    entry.ended = env.ledger().timestamp();
    entry.root = root;
    entry.total = total;
    if cut > 0 {
        let token = token::Client::new(env, &entry.token);
        let host = env.current_contract_address();
        // Read first, or simulation misses the write of a refused transfer and the call fails onchain.
        token.balance(&host);
        // A cut the organizer cannot receive waits for their claim, it never blocks the end.
        if token.try_transfer(&host, &entry.organizer, &cut).is_err() {
            entry.paid = -cut;
        }
    }
    storage::set_tournament(env, tournament, &entry);
    storage::extend_ttl(env);

    Ok(())
}

pub fn claim(env: &Env, tournament: u32, receiver: Address, attestation: Bytes,
    index: u32, value: u64, path: Vec<Sibling>) -> Result<i128, Error> {
    let mut entry = storage::get_tournament(env, tournament).ok_or(Error::InvalidTournament)?;
    if entry.ended == 0 {
        return Err(Error::NotEnded);
    }

    let expired = env.ledger().timestamp() > entry.ended + entry.grace;
    let amount = if receiver == entry.organizer {
        entry.organizer.require_auth();
        if !expired {
            return Err(Error::TooEarly);
        }
        entry.prize - entry.paid
    } else {
        if expired {
            return Err(Error::TooLate);
        }
        if storage::has_claimed(env, tournament, index) {
            return Err(Error::AlreadyClaimed);
        }

        let verified = verify_attestation(env, &entry.attestor, &attestation)?;
        let hash = |address: Address| -> BytesN<32> { env.crypto().sha256(&address.to_xdr(env)).into() };
        if verified.host != hash(env.current_contract_address()) || verified.tournament != tournament
            || verified.receiver != hash(receiver.clone()) {
            return Err(Error::BadAuth);
        }

        if value == 0 || path.len() >= 32 || index >> path.len() != 0 {
            return Err(Error::InvalidPath);
        }
        let leaf = tree::leaf(env, &verified.participant, value);
        let (root, total) = tree::root(env, leaf, value, index, &path);
        if root != entry.root || total != entry.total {
            return Err(Error::InvalidPath);
        }
        storage::set_claimed(env, tournament, index);

        let placed: u32 = entry.placements.iter().sum();
        let shared = entry.prize * (BPS - placed) as i128 / BPS as i128;
        let placement = entry.placements.get(index).unwrap_or(0);
        shared * value as i128 / entry.total as i128 + entry.prize * placement as i128 / BPS as i128
    };

    if amount <= 0 {
        return Err(Error::NothingToClaim);
    }
    entry.paid += amount;
    storage::set_tournament(env, tournament, &entry);
    token::Client::new(env, &entry.token).transfer(&env.current_contract_address(), &receiver, &amount);

    Ok(amount)
}

pub fn upgrade(env: &Env, hash: BytesN<32>) {
    storage::get_admin(env).require_auth();
    env.deployer().update_current_contract(ContractExecutable::Wasm(hash));
}
