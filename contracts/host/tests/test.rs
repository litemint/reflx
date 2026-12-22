/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

mod fixtures;

use ed25519_dalek::{Signer, SigningKey};
use fixtures::{DEPTH, LEAVES, PROOF, ROOT, TOTAL};
use host::{Error, Host, HostClient, Question, Sibling, Status, StorageKey, Terms, Tournament};
use soroban_poseidon::poseidon_hash;
use soroban_sdk::{
    crypto::bn254::Bn254Fr,
    testutils::{Address as _, Deployer as _, IssuerFlags, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, xdr::ToXdr, Address, Bytes, BytesN, Env, Vec, U256,
};

const PRIZE: i128 = 20_000_0000000;
const PLACEMENTS: [u32; 3] = [3000, 2000, 1000];
const GRACE: u64 = 30 * 86400;
const PRICE: i128 = 100_0000000;
const RAKE: u32 = 500;
const CUT: u32 = 1000;
const START: u64 = 100;
const DEADLINE: u64 = 1_000;
const BUFFER: u64 = 60;
const YEAR: u64 = 366 * 86400;
// BN254 scalar field size.
const MODULUS: [u8; 32] = [
    0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81, 0x58, 0x5d,
    0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93, 0xf0, 0x00, 0x00, 0x01,
];

struct Setup<'a> {
    env: Env,
    client: HostClient<'a>,
    token: TokenClient<'a>,
    organizer: Address,
    resolver: Address,
    signer: SigningKey,
    tournament: u32,
}

fn setup<'a>() -> Setup<'a> {
    begin(None)
}

fn priced<'a>(rake: u32, cut: u32) -> Setup<'a> {
    begin(Some(Terms { price: PRICE, rake, cut }))
}

fn begin<'a>(terms: Option<Terms>) -> Setup<'a> {
    let env = Env::default();
    env.mock_all_auths();
    env.cost_estimate().budget().reset_unlimited();
    env.ledger().set_timestamp(START);

    let admin = Address::generate(&env);
    let organizer = Address::generate(&env);
    let resolver = Address::generate(&env);
    let asset = env.register_stellar_asset_contract_v2(admin.clone());
    asset.issuer().set_flag(IssuerFlags::RevocableFlag);
    StellarAssetClient::new(&env, &asset.address()).mint(&organizer, &PRIZE);
    let token = TokenClient::new(&env, &asset.address());

    let signer = SigningKey::from_bytes(&[7u8; 32]);
    let attestor = BytesN::from_array(&env, &signer.verifying_key().to_bytes());
    let client = HostClient::new(&env, &env.register(Host, (&admin,)));
    let tournament = client.start(&organizer, &attestor, &asset.address(), &PRIZE,
        &Vec::from_array(&env, PLACEMENTS), &GRACE, &BytesN::from_array(&env, &[1u8; 32]), &terms);

    Setup { env, client, token, organizer, resolver, signer, tournament }
}

fn state(s: &Setup) -> Tournament {
    s.env.as_contract(&s.client.address, || s.env.storage().persistent().get(&StorageKey::Tournament(s.tournament)).unwrap())
}

fn entry(s: &Setup, question: u32) -> Question {
    s.env.as_contract(&s.client.address, || s.env.storage().persistent().get(&StorageKey::Question(question)).unwrap())
}

fn ended<'a>() -> Setup<'a> {
    let s = setup();
    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::from_array(&s.env, &PROOF));
    s
}

fn root(env: &Env) -> U256 {
    U256::from_be_bytes(env, &Bytes::from_array(env, &ROOT))
}

fn field(env: &Env, value: u64) -> U256 {
    U256::from_u128(env, value as u128)
}

type Node = (U256, u64);

fn leaf(env: &Env, id: u128, value: u64) -> Node {
    let inputs = vec![env, U256::from_u128(env, id), field(env, value)];
    (poseidon_hash::<3, Bn254Fr>(env, &inputs), value)
}

fn node(env: &Env, left: &Node, right: &Node) -> Node {
    let inputs = vec![env, left.0.clone(), field(env, left.1), right.0.clone(), field(env, right.1)];
    (poseidon_hash::<5, Bn254Fr>(env, &inputs), left.1 + right.1)
}

fn path(env: &Env, index: usize) -> Vec<Sibling> {
    let mut level: std::vec::Vec<Node> = LEAVES.iter().map(|(id, value)| leaf(env, *id, *value)).collect();
    let mut empty = leaf(env, 0, 0);
    let mut path = Vec::new(env);
    let mut at = index;
    for _ in 0..DEPTH {
        let (hash, sum) = level.get(at ^ 1).unwrap_or(&empty).clone();
        path.push_back(Sibling { hash, sum });
        level = level.chunks(2).map(|pair| node(env, &pair[0], pair.get(1).unwrap_or(&empty))).collect();
        empty = node(env, &empty, &empty);
        at >>= 1;
    }
    assert_eq!(level[0].0, root(env));
    path
}

fn signed(s: &Setup, version: u8, host: &Address, tournament: u32, index: usize, receiver: &Address) -> Bytes {
    let hash = |address: &Address| s.env.crypto().sha256(&address.clone().to_xdr(&s.env)).to_array();
    let mut body = std::vec::Vec::from([version]);
    body.extend_from_slice(&hash(host));
    body.extend_from_slice(&tournament.to_be_bytes());
    body.extend_from_slice(&LEAVES[index].0.to_be_bytes());
    body.extend_from_slice(&hash(receiver));
    let signature = s.signer.sign(&body);
    body.extend_from_slice(&signature.to_bytes());
    Bytes::from_slice(&s.env, &body)
}

fn attestation(s: &Setup, index: usize, receiver: &Address) -> Bytes {
    signed(s, 1, &s.client.address, s.tournament, index, receiver)
}

fn share(index: usize) -> i128 {
    part(PRIZE, index)
}

fn part(prize: i128, index: usize) -> i128 {
    let placed: u32 = PLACEMENTS.iter().sum();
    let placement = PLACEMENTS.get(index).copied().unwrap_or(0);
    prize * (10_000 - placed) as i128 / 10_000 * LEAVES[index].1 as i128 / TOTAL as i128
        + prize * placement as i128 / 10_000
}

fn terms(s: &Setup) -> Terms {
    s.env.as_contract(&s.client.address, || s.env.storage().persistent().get(&StorageKey::Terms(s.tournament)).unwrap())
}

fn player(s: &Setup, amount: i128) -> Address {
    let player = Address::generate(&s.env);
    StellarAssetClient::new(&s.env, &s.token.address).mint(&player, &amount);
    player
}

#[test]
fn start_takes_the_prize() {
    let s = setup();
    assert_eq!(s.token.balance(&s.organizer), 0);
    assert_eq!(s.token.balance(&s.client.address), PRIZE);
    assert_eq!(state(&s).prize, PRIZE);

    let attestor = BytesN::from_array(&s.env, &[0u8; 32]);
    let rules = BytesN::from_array(&s.env, &[1u8; 32]);
    assert_eq!(
        s.client.try_start(&s.organizer, &attestor, &s.token.address, &PRIZE,
            &vec![&s.env, 6000, 5000], &GRACE, &rules, &None),
        Err(Ok(Error::InvalidParams))
    );
    assert_eq!(
        s.client.try_start(&s.organizer, &attestor, &s.token.address, &PRIZE,
            &Vec::from_array(&s.env, PLACEMENTS), &(YEAR + 1), &rules, &None),
        Err(Ok(Error::InvalidParams))
    );
}

#[test]
fn question_life_cycle() {
    let s = setup();
    let content = BytesN::from_array(&s.env, &[2u8; 32]);
    let tape = BytesN::from_array(&s.env, &[3u8; 32]);
    let question = s.client.post(&s.tournament, &4, &DEADLINE, &BUFFER, &s.resolver, &content);
    let unsealed = s.client.post(&s.tournament, &3, &DEADLINE, &BUFFER, &s.resolver, &content);
    let stuck = s.client.post(&s.tournament, &2, &DEADLINE, &BUFFER, &s.resolver, &content);
    assert_eq!(state(&s).pending, 3);
    assert_eq!(
        s.client.try_post(&s.tournament, &9, &DEADLINE, &BUFFER, &s.resolver, &content),
        Err(Ok(Error::InvalidParams))
    );
    assert_eq!(
        s.client.try_post(&s.tournament, &4, &(DEADLINE * 1000 * 1000), &BUFFER, &s.resolver, &content),
        Err(Ok(Error::InvalidParams))
    );
    assert_eq!(
        s.client.try_post(&s.tournament, &4, &DEADLINE, &u64::MAX, &s.resolver, &content),
        Err(Ok(Error::InvalidParams))
    );
    assert_eq!(s.client.question(&question).outcomes, 4);
    assert_eq!(s.client.try_question(&99).err(), Some(Ok(Error::InvalidQuestion)));

    assert_eq!(s.client.try_seal(&question, &tape), Err(Ok(Error::TooEarly)));
    s.env.ledger().set_timestamp(DEADLINE);
    s.client.seal(&question, &tape);
    assert_eq!(s.client.try_seal(&question, &tape), Err(Ok(Error::InvalidQuestion)));
    assert_eq!(s.client.try_resolve(&question, &Some(1)), Err(Ok(Error::TooEarly)));

    s.env.ledger().set_timestamp(DEADLINE + BUFFER);
    assert_eq!(s.client.try_cancel(&stuck), Err(Ok(Error::TooEarly)));

    s.env.ledger().set_timestamp(DEADLINE + BUFFER + 1);
    assert_eq!(s.client.try_seal(&unsealed, &tape), Err(Ok(Error::TooLate)));
    assert_eq!(s.client.try_resolve(&question, &Some(4)), Err(Ok(Error::InvalidParams)));
    s.client.resolve(&question, &Some(1));
    assert_eq!(entry(&s, question).status, Status::Resolved(1));
    assert_eq!(s.client.try_resolve(&question, &Some(1)), Err(Ok(Error::InvalidQuestion)));

    let proof = Bytes::from_array(&s.env, &PROOF);
    assert_eq!(s.client.try_end(&s.tournament, &root(&s.env), &TOTAL, &proof), Err(Ok(Error::Pending)));

    s.client.resolve(&unsealed, &Some(0));
    assert_eq!(entry(&s, unsealed).status, Status::Void);
    assert_eq!(s.client.try_end(&s.tournament, &root(&s.env), &TOTAL, &proof), Err(Ok(Error::Pending)));

    s.client.cancel(&stuck);
    assert_eq!(entry(&s, stuck).status, Status::Void);
    assert_eq!(s.client.try_cancel(&stuck), Err(Ok(Error::InvalidQuestion)));
    assert_eq!(s.client.try_cancel(&question), Err(Ok(Error::InvalidQuestion)));
    assert_eq!(entry(&s, question).status, Status::Resolved(1));
    assert_eq!(state(&s).pending, 0);

    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &proof);
    assert_eq!(
        s.client.try_post(&s.tournament, &4, &(DEADLINE * 2), &BUFFER, &s.resolver, &content),
        Err(Ok(Error::Ended))
    );
}

#[test]
fn end_checks_the_proof() {
    let s = setup();
    let proof = Bytes::from_array(&s.env, &PROOF);
    assert_eq!(s.client.try_end(&s.tournament, &root(&s.env), &(TOTAL + 1), &proof), Err(Ok(Error::InvalidProof)));
    assert_eq!(s.client.try_end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::new(&s.env)), Err(Ok(Error::InvalidProof)));
    let modulus = U256::from_be_bytes(&s.env, &Bytes::from_array(&s.env, &MODULUS));
    assert_eq!(s.client.try_end(&s.tournament, &root(&s.env).add(&modulus), &TOTAL, &proof), Err(Ok(Error::InvalidProof)));

    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &proof);
    assert_eq!(state(&s).total, TOTAL);
    assert_eq!(s.client.try_end(&s.tournament, &root(&s.env), &TOTAL, &proof), Err(Ok(Error::Ended)));
}

#[test]
fn winners_claim_by_path() {
    let s = ended();
    let mut paid = 0;
    for index in 0..5 {
        let receiver = Address::generate(&s.env);
        let amount = s.client.claim(&s.tournament, &receiver, &attestation(&s, index, &receiver),
            &(index as u32), &LEAVES[index].1, &path(&s.env, index));
        assert_eq!(amount, share(index));
        assert_eq!(s.token.balance(&receiver), amount);
        paid += amount;
    }
    assert!(paid <= PRIZE);
    assert_eq!(state(&s).paid, paid);

    let receiver = Address::generate(&s.env);
    assert_eq!(
        s.client.try_claim(&s.tournament, &receiver, &attestation(&s, 0, &receiver), &0, &LEAVES[0].1, &path(&s.env, 0)),
        Err(Ok(Error::AlreadyClaimed))
    );
}

#[test]
fn claim_rejects_a_wrong_claim() {
    let s = ended();
    let receiver = Address::generate(&s.env);
    let other = Address::generate(&s.env);
    let signed = attestation(&s, 1, &receiver);

    assert_eq!(
        s.client.try_claim(&s.tournament, &other, &signed, &1, &LEAVES[1].1, &path(&s.env, 1)),
        Err(Ok(Error::BadAuth))
    );
    assert_eq!(
        s.client.try_claim(&s.tournament, &receiver, &signed, &0, &LEAVES[1].1, &path(&s.env, 1)),
        Err(Ok(Error::InvalidPath))
    );
    assert_eq!(
        s.client.try_claim(&s.tournament, &receiver, &signed, &1, &(LEAVES[1].1 + 1), &path(&s.env, 1)),
        Err(Ok(Error::InvalidPath))
    );
    assert_eq!(
        s.client.try_claim(&s.tournament, &receiver, &attestation(&s, 5, &receiver), &5, &0, &path(&s.env, 5)),
        Err(Ok(Error::InvalidPath))
    );
}

#[test]
fn claim_rejects_a_wrong_attestation() {
    let s = ended();
    let receiver = Address::generate(&s.env);
    let host = &s.client.address;
    let claim = |attestation: &Bytes| s.client.try_claim(&s.tournament, &receiver, attestation, &1, &LEAVES[1].1, &path(&s.env, 1));

    assert_eq!(claim(&signed(&s, 2, host, s.tournament, 1, &receiver)), Err(Ok(Error::BadAuth)));
    assert_eq!(claim(&signed(&s, 1, &Address::generate(&s.env), s.tournament, 1, &receiver)), Err(Ok(Error::BadAuth)));
    assert_eq!(claim(&signed(&s, 1, host, s.tournament + 1, 1, &receiver)), Err(Ok(Error::BadAuth)));

    let mut forged = attestation(&s, 1, &receiver);
    forged.set(forged.len() - 1, forged.get(forged.len() - 1).unwrap() ^ 1);
    assert!(claim(&forged).is_err());
    assert_eq!(state(&s).paid, 0);

    assert_eq!(claim(&attestation(&s, 1, &receiver)), Ok(Ok(share(1))));
}

#[test]
fn calls_need_their_signer() {
    let s = setup();
    let content = BytesN::from_array(&s.env, &[2u8; 32]);
    let tape = BytesN::from_array(&s.env, &[3u8; 32]);
    let proof = Bytes::from_array(&s.env, &PROOF);
    let empty = Bytes::new(&s.env);
    let none = Vec::new(&s.env);
    let unsigned = |call: &dyn Fn() -> bool| {
        s.env.set_auths(&[]);
        let refused = call();
        s.env.mock_all_auths();
        refused
    };

    assert!(unsigned(&|| s.client.try_post(&s.tournament, &4, &DEADLINE, &BUFFER, &s.resolver, &content).is_err()));
    let question = s.client.post(&s.tournament, &4, &DEADLINE, &BUFFER, &s.resolver, &content);
    let stuck = s.client.post(&s.tournament, &4, &DEADLINE, &BUFFER, &s.resolver, &content);

    s.env.ledger().set_timestamp(DEADLINE);
    assert!(unsigned(&|| s.client.try_seal(&question, &tape).is_err()));
    s.client.seal(&question, &tape);

    s.env.ledger().set_timestamp(DEADLINE + BUFFER + 1);
    assert!(unsigned(&|| s.client.try_resolve(&question, &Some(1)).is_err()));
    assert!(unsigned(&|| s.client.try_cancel(&stuck).is_err()));
    s.client.resolve(&question, &Some(1));
    s.client.cancel(&stuck);

    assert!(unsigned(&|| s.client.try_end(&s.tournament, &root(&s.env), &TOTAL, &proof).is_err()));
    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &proof);

    s.env.ledger().set_timestamp(DEADLINE + BUFFER + GRACE + 2);
    assert!(unsigned(&|| s.client.try_claim(&s.tournament, &s.organizer, &empty, &0, &0, &none).is_err()));
    assert_eq!(s.client.claim(&s.tournament, &s.organizer, &empty, &0, &0, &none), PRIZE);
}

#[test]
fn organizer_claims_the_rest() {
    let s = ended();
    let empty = Bytes::new(&s.env);
    let none = Vec::new(&s.env);
    let receiver = Address::generate(&s.env);
    let amount = s.client.claim(&s.tournament, &receiver, &attestation(&s, 0, &receiver), &0, &LEAVES[0].1, &path(&s.env, 0));

    assert_eq!(s.client.try_claim(&s.tournament, &s.organizer, &empty, &0, &0, &none), Err(Ok(Error::TooEarly)));

    s.env.ledger().set_timestamp(START + GRACE + 1);
    let late = Address::generate(&s.env);
    assert_eq!(
        s.client.try_claim(&s.tournament, &late, &attestation(&s, 1, &late), &1, &LEAVES[1].1, &path(&s.env, 1)),
        Err(Ok(Error::TooLate))
    );
    assert_eq!(s.client.claim(&s.tournament, &s.organizer, &empty, &0, &0, &none), PRIZE - amount);
    assert_eq!(s.token.balance(&s.client.address), 0);
    assert_eq!(s.client.try_claim(&s.tournament, &s.organizer, &empty, &0, &0, &none), Err(Ok(Error::NothingToClaim)));
}

#[test]
fn start_takes_no_prize() {
    let s = setup();
    let attestor = BytesN::from_array(&s.env, &[0u8; 32]);
    let rules = BytesN::from_array(&s.env, &[1u8; 32]);
    let placements = Vec::from_array(&s.env, PLACEMENTS);
    assert_eq!(
        s.client.try_start(&s.organizer, &attestor, &s.token.address, &-1, &placements, &GRACE, &rules, &None),
        Err(Ok(Error::InvalidParams))
    );

    let empty = Setup { tournament: s.client.start(&s.organizer, &attestor, &s.token.address, &0, &placements, &GRACE, &rules, &None), ..s };
    assert_eq!(state(&empty).prize, 0);
    assert_eq!(empty.token.balance(&empty.client.address), PRIZE);
}

#[test]
fn terms_are_set_at_start() {
    let s = setup();
    assert_eq!(s.client.try_reprice(&s.tournament, &PRICE), Err(Ok(Error::NoTerms)));
    assert_eq!(s.client.try_buyin(&s.tournament, &player(&s, PRICE)), Err(Ok(Error::NoTerms)));

    let attestor = BytesN::from_array(&s.env, &[0u8; 32]);
    let rules = BytesN::from_array(&s.env, &[1u8; 32]);
    let placements = Vec::from_array(&s.env, PLACEMENTS);
    for (price, rake, cut) in [(-1, RAKE, CUT), (PRICE, 10_001, CUT), (PRICE, RAKE, 10_001)] {
        assert_eq!(
            s.client.try_start(&s.organizer, &attestor, &s.token.address, &0, &placements, &GRACE, &rules,
                &Some(Terms { price, rake, cut })),
            Err(Ok(Error::InvalidParams))
        );
    }

    let s = priced(RAKE, CUT);
    assert_eq!(s.client.try_reprice(&s.tournament, &-1), Err(Ok(Error::InvalidParams)));
    s.client.reprice(&s.tournament, &(PRICE / 2));
    let saved = terms(&s);
    assert_eq!((saved.price, saved.rake, saved.cut), (PRICE / 2, RAKE, CUT));
}

#[test]
fn buyin_pays_the_pool() {
    let s = priced(RAKE, 0);
    let rake = PRICE * RAKE as i128 / 10_000;

    let first = player(&s, PRICE);
    assert_eq!(s.client.buyin(&s.tournament, &first), PRICE);
    assert_eq!(s.token.balance(&first), 0);
    assert_eq!(s.token.balance(&s.organizer), rake);
    assert_eq!(s.token.balance(&s.client.address), PRIZE + PRICE - rake);
    assert_eq!(state(&s).prize, PRIZE + PRICE - rake);
    assert_eq!(s.client.try_buyin(&s.tournament, &first), Err(Ok(Error::AlreadyEntered)));

    s.client.reprice(&s.tournament, &0);
    let free = Address::generate(&s.env);
    assert_eq!(s.client.buyin(&s.tournament, &free), 0);
    assert_eq!(state(&s).prize, PRIZE + PRICE - rake);
    assert_eq!(s.client.try_buyin(&s.tournament, &free), Err(Ok(Error::AlreadyEntered)));

    s.client.reprice(&s.tournament, &PRICE);
    let short = player(&s, PRICE - 1);
    assert!(s.client.try_buyin(&s.tournament, &short).is_err());
    assert_eq!(s.token.balance(&short), PRICE - 1);

    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::from_array(&s.env, &PROOF));
    assert_eq!(s.client.try_buyin(&s.tournament, &player(&s, PRICE)), Err(Ok(Error::Ended)));
    assert_eq!(s.client.try_reprice(&s.tournament, &PRICE), Err(Ok(Error::Ended)));
}

#[test]
fn fund_grows_the_prize() {
    let s = setup();
    let sponsor = player(&s, PRIZE);
    assert_eq!(s.client.try_fund(&s.tournament, &sponsor, &0), Err(Ok(Error::InvalidParams)));
    assert_eq!(s.client.try_fund(&(s.tournament + 1), &sponsor, &PRIZE), Err(Ok(Error::InvalidTournament)));

    s.client.fund(&s.tournament, &sponsor, &PRIZE);
    assert_eq!(s.token.balance(&sponsor), 0);
    assert_eq!(state(&s).prize, 2 * PRIZE);

    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::from_array(&s.env, &PROOF));
    assert_eq!(s.client.try_fund(&s.tournament, &player(&s, PRIZE), &PRIZE), Err(Ok(Error::Ended)));

    let receiver = Address::generate(&s.env);
    assert_eq!(
        s.client.claim(&s.tournament, &receiver, &attestation(&s, 0, &receiver), &0, &LEAVES[0].1, &path(&s.env, 0)),
        part(2 * PRIZE, 0)
    );
}

#[test]
fn end_takes_the_cut() {
    let s = priced(0, CUT);
    let empty = Bytes::new(&s.env);
    let none = Vec::new(&s.env);
    s.client.buyin(&s.tournament, &player(&s, PRICE));
    let pool = PRIZE + PRICE;
    let cut = pool * CUT as i128 / 10_000;

    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::from_array(&s.env, &PROOF));
    assert_eq!(s.token.balance(&s.organizer), cut);
    assert_eq!(state(&s).prize, pool - cut);

    let receiver = Address::generate(&s.env);
    let amount = s.client.claim(&s.tournament, &receiver, &attestation(&s, 0, &receiver), &0, &LEAVES[0].1, &path(&s.env, 0));
    assert_eq!(amount, part(pool - cut, 0));

    s.env.ledger().set_timestamp(START + GRACE + 1);
    assert_eq!(s.client.claim(&s.tournament, &s.organizer, &empty, &0, &0, &none), pool - cut - amount);
    assert_eq!(s.token.balance(&s.client.address), 0);
}

#[test]
fn end_survives_a_refused_cut() {
    let s = priced(0, CUT);
    let asset = StellarAssetClient::new(&s.env, &s.token.address);
    let cut = PRIZE * CUT as i128 / 10_000;

    asset.set_authorized(&s.organizer, &false);
    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::from_array(&s.env, &PROOF));
    assert_eq!(s.token.balance(&s.client.address), PRIZE);
    assert_eq!(state(&s).prize, PRIZE - cut);

    let receiver = Address::generate(&s.env);
    let amount = s.client.claim(&s.tournament, &receiver, &attestation(&s, 0, &receiver), &0, &LEAVES[0].1, &path(&s.env, 0));
    assert_eq!(amount, part(PRIZE - cut, 0));

    asset.set_authorized(&s.organizer, &true);
    s.env.ledger().set_timestamp(START + GRACE + 1);
    assert_eq!(s.client.claim(&s.tournament, &s.organizer, &Bytes::new(&s.env), &0, &0, &Vec::new(&s.env)), PRIZE - amount);
    assert_eq!(s.token.balance(&s.client.address), 0);
}

#[test]
fn end_renews_the_contract() {
    let s = setup();
    let claims = (GRACE / 5) as u32;
    let left = || s.env.deployer().get_contract_instance_ttl(&s.client.address);

    s.env.ledger().set_sequence_number(91 * 17280);
    assert!(left() < claims);
    s.client.end(&s.tournament, &root(&s.env), &TOTAL, &Bytes::from_array(&s.env, &PROOF));
    assert!(left() >= claims);
}

#[test]
fn entries_need_their_signer() {
    let s = priced(RAKE, CUT);
    let entrant = player(&s, PRICE);
    let unsigned = |call: &dyn Fn() -> bool| {
        s.env.set_auths(&[]);
        let refused = call();
        s.env.mock_all_auths();
        refused
    };

    assert!(unsigned(&|| s.client.try_reprice(&s.tournament, &0).is_err()));
    assert!(unsigned(&|| s.client.try_fund(&s.tournament, &entrant, &PRICE).is_err()));
    assert!(unsigned(&|| s.client.try_buyin(&s.tournament, &entrant).is_err()));
    assert_eq!(terms(&s).price, PRICE);
    assert_eq!(s.token.balance(&entrant), PRICE);
}
