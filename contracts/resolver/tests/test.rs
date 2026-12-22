/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

mod feed;

use feed::{Feed, FeedClient};
use host::{Host, HostClient, Question, Status, StorageKey, Tournament};
use resolver::{Error, Resolver, ResolverClient};
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    token::StellarAssetClient,
    Address, BytesN, Env, Vec, U256,
};

const PRIZE: i128 = 20_000_0000000;
const START: u64 = 100;
const DEADLINE: u64 = 1_000;
const BUFFER: u64 = 60;
const AGE: u64 = 300;
const TARGET: u64 = DEADLINE + BUFFER + 1;
const BOUNDS: [u128; 3] = [11_000_000, 12_000_000, 13_000_000];

struct Setup<'a> {
    env: Env,
    host: HostClient<'a>,
    resolver: ResolverClient<'a>,
    feed: FeedClient<'a>,
    admin: Address,
    tournament: u32,
}

fn setup<'a>() -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.ledger().set_timestamp(START);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(admin.clone());
    StellarAssetClient::new(&env, &asset.address()).mint(&organizer, &PRIZE);

    let host = HostClient::new(&env, &env.register(Host, (&admin,)));
    let resolver = ResolverClient::new(&env, &env.register(Resolver, (&admin, &host.address)));
    let feed = FeedClient::new(&env, &env.register(Feed, ()));
    let tournament = host.start(&organizer, &BytesN::from_array(&env, &[0u8; 32]), &asset.address(), &PRIZE,
        &Vec::new(&env), &86400, &BytesN::from_array(&env, &[1u8; 32]), &None);

    Setup { env, host, resolver, feed, admin, tournament }
}

fn state(s: &Setup) -> Tournament {
    s.env.as_contract(&s.host.address, || s.env.storage().persistent().get(&StorageKey::Tournament(s.tournament)).unwrap())
}

fn entry(s: &Setup, question: u32) -> Question {
    s.env.as_contract(&s.host.address, || s.env.storage().persistent().get(&StorageKey::Question(question)).unwrap())
}

fn bounds(env: &Env, values: &[u128]) -> Vec<U256> {
    Vec::from_iter(env, values.iter().map(|value| U256::from_u128(env, *value)))
}

fn post(s: &Setup) -> u32 {
    s.host.post(&s.tournament, &4, &DEADLINE, &BUFFER, &s.resolver.address, &BytesN::from_array(&s.env, &[2u8; 32]))
}

fn sealed(s: &Setup, values: &[u128]) -> u32 {
    let question = post(s);
    s.resolver.set(&question, &s.feed.address, &bounds(&s.env, values), &AGE);
    let now = s.env.ledger().timestamp();
    s.env.ledger().set_timestamp(DEADLINE);
    s.host.seal(&question, &BytesN::from_array(&s.env, &[3u8; 32]));
    s.env.ledger().set_timestamp(now);
    question
}

fn write(s: &Setup, price: u128, timestamp: u64) {
    s.feed.write(&U256::from_u128(&s.env, price), &(timestamp * 1000));
}

#[test]
fn set_checks_the_rule() {
    let s = setup();
    let question = post(&s);
    let feed = &s.feed.address;

    s.env.set_auths(&[]);
    assert!(s.resolver.try_set(&question, feed, &bounds(&s.env, &BOUNDS), &AGE).is_err());
    s.env.mock_all_auths();

    assert_eq!(s.resolver.try_set(&question, feed, &bounds(&s.env, &[3, 2, 4]), &AGE), Err(Ok(Error::InvalidParams)));
    assert_eq!(s.resolver.try_set(&question, feed, &bounds(&s.env, &BOUNDS), &0), Err(Ok(Error::InvalidParams)));
    assert_eq!(s.resolver.try_set(&question, feed, &bounds(&s.env, &BOUNDS[..2]), &AGE), Err(Ok(Error::InvalidParams)));
    assert_eq!(
        s.resolver.try_set(&question, feed, &bounds(&s.env, &[11_000_000, 12_000_000, 13_000_000, 14_000_000]), &AGE),
        Err(Ok(Error::InvalidParams))
    );
    let other = s.host.post(&s.tournament, &4, &DEADLINE, &BUFFER, &s.admin, &BytesN::from_array(&s.env, &[2u8; 32]));
    assert_eq!(s.resolver.try_set(&other, feed, &bounds(&s.env, &BOUNDS), &AGE), Err(Ok(Error::InvalidParams)));
    assert!(s.resolver.try_set(&99, feed, &bounds(&s.env, &BOUNDS), &AGE).is_err());

    s.resolver.set(&question, feed, &bounds(&s.env, &BOUNDS), &AGE);
    assert_eq!(s.env.auths()[0].0, s.admin);
    assert_eq!(s.resolver.try_set(&question, feed, &bounds(&s.env, &BOUNDS), &AGE), Err(Ok(Error::AlreadySet)));
}

#[test]
fn run_resolves_from_the_price() {
    let s = setup();
    let prices = [10_999_999, 11_000_000, 12_379_755, 99_000_000];
    let questions = prices.map(|_| sealed(&s, &BOUNDS));
    let ageless = post(&s);
    s.resolver.set(&ageless, &s.feed.address, &bounds(&s.env, &BOUNDS), &u64::MAX);
    s.env.ledger().set_timestamp(DEADLINE);
    s.host.seal(&ageless, &BytesN::from_array(&s.env, &[3u8; 32]));

    s.env.ledger().set_timestamp(DEADLINE + BUFFER);
    write(&s, prices[0], DEADLINE);
    assert!(s.resolver.try_run(&questions[0]).is_err());

    s.env.ledger().set_timestamp(TARGET);
    for (index, question) in questions.iter().enumerate() {
        write(&s, prices[index], TARGET - AGE);
        s.resolver.run(question);
        assert_eq!(entry(&s, *question).status, Status::Resolved(index as u32));
    }
    assert!(s.resolver.try_run(&questions[0]).is_err());
    assert_eq!(state(&s).pending, 1);

    write(&s, prices[2], START);
    s.resolver.run(&ageless);
    assert_eq!(entry(&s, ageless).status, Status::Resolved(2));
}

#[test]
fn run_waits_for_a_fresh_price() {
    let s = setup();
    let question = sealed(&s, &BOUNDS);
    let unset = post(&s);

    s.env.ledger().set_timestamp(TARGET);
    assert!(s.resolver.try_run(&question).is_err());
    write(&s, 12_379_755, TARGET - AGE - 1);
    assert_eq!(s.resolver.try_run(&question), Err(Ok(Error::Stale)));
    assert_eq!(s.resolver.try_run(&unset), Err(Ok(Error::NotSet)));
    assert_eq!(entry(&s, question).status, Status::Sealed);
    assert_eq!(entry(&s, unset).status, Status::Posted);

    write(&s, 12_379_755, TARGET);
    s.resolver.run(&question);
    assert_eq!(entry(&s, question).status, Status::Resolved(2));
}

#[test]
fn host_decides_the_rest() {
    let s = setup();
    let unsealed = post(&s);
    s.resolver.set(&unsealed, &s.feed.address, &bounds(&s.env, &BOUNDS), &AGE);
    let kept = sealed(&s, &BOUNDS);

    s.env.ledger().set_timestamp(TARGET);
    write(&s, 99_000_000, TARGET);
    s.resolver.run(&unsealed);
    assert_eq!(entry(&s, unsealed).status, Status::Void);

    s.host.cancel(&kept);
    assert_eq!(entry(&s, kept).status, Status::Void);
    assert_eq!(state(&s).pending, 0);
}
