/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Runs three tournaments at once on testnet through the engine's HTTP routes, the scheduler making every call:
// a full one with live markets, a second one sharing an account and a deadline with it, and one nobody enters.
// FEED is a stand-in price feed the organizer can write to.
// Usage:
//   HOST=C... RESOLVER=C... FEED=C... RECEIVER=G... ORGANIZER_SECRET=S... ATTESTOR_SECRET=S... node tests/engine.js

import assert from 'node:assert/strict';
import { randomBytes } from 'crypto';
import { Asset, Keypair, Networks } from '@stellar/stellar-sdk';
import { Contract } from '../contract.js';
import { Host } from '../host.js';
import { Resolver } from '../resolver.js';
import { Attestor } from '../attestor.js';
import { Engine } from '../engine.js';
import { Market } from '../market.js';
import { results } from '../results.js';
import { Scheduler } from '../scheduler.js';
import { Server } from '../server.js';
import { SqliteStore } from '../store/sqlite.js';

const network = { rpc: 'https://soroban-testnet.stellar.org', passphrase: Networks.TESTNET };
const { HOST, RESOLVER, FEED, RECEIVER, ORGANIZER_SECRET, ATTESTOR_SECRET } = process.env;

const BPS = 10_000n;
const PRIZE = 100_0000000n;
const SMALL = 10_0000000n;
const PLACEMENTS = [3000, 2000, 1000];
const BUFFER = 60;
const OUTCOMES = ['A', 'B', 'C', 'D'];
const GRANT = 100;
const MARKET = { seed: 500, growth: 0, fee: 150 };
const MINIMUM = 3333;

// [account, outcome, amount] in order, for the price and the manual question. The price lands in outcome 2, the answer is 1.
const stakes = [
    [['a1', 2, 40], ['a2', 2, 30], ['a3', 1, 50], ['a4', 2, 20], ['a5', 0, 60], ['a6', 3, 10]],
    [['a1', 1, 30], ['a2', 1, 20], ['a3', 1, 10], ['a4', 0, 40], ['a5', 3, 20], ['a6', 2, 30]]
];

const organizer = Keypair.fromSecret(ORGANIZER_SECRET);
const host = await Host.connect(HOST, organizer, network);
const feed = await Contract.connect(FEED, organizer, network);
const store = new SqliteStore(':memory:');
const parts = {
    store,
    host,
    resolver: await Resolver.connect(RESOLVER, organizer, network),
    attestor: new Attestor(Keypair.fromSecret(ATTESTOR_SECRET))
};
const engine = await Engine.open(parts);
await assert.rejects(Engine.open({ ...parts, host: { id: FEED } }));

const key = randomBytes(16).toString('hex');
const server = new Server({ engine, key });
const scheduler = new Scheduler({ engine, interval: 5000 });
const url = `http://localhost:${await server.listen(0)}`;
scheduler.start();

const now = () => Math.floor(Date.now() / 1000);
const pause = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000));
const until = async (time) => {
    while (now() < time) {
        await pause(1);
    }
};
const request = async (method, path, body, headers = { Authorization: `Bearer ${key}` }) => {
    const response = await fetch(url + path, { method, headers, body: body && JSON.stringify(body) });
    return [response.status, await response.json()];
};
const post = async (path, body) => {
    const [status, result] = await request('POST', path, body);
    assert.equal(status, 200, JSON.stringify(result));
    return result;
};
const get = async (path) => (await request('GET', path, undefined, {}))[1];
const mine = async (tournament, account) => (await request('GET', `/tournaments/${tournament.id}/accounts/${account}`))[1];
const refused = async (path, body, status = 400) => assert.equal((await request('POST', path, body))[0], status);

assert.equal((await request('POST', '/tournaments', {}, {}))[0], 401);

const deadline = now() + 120;
const start = (prize, closes, grace = 3600) => post('/tournaments', {
    token: Asset.native().contractId(network.passphrase),
    prize: String(prize),
    placements: PLACEMENTS,
    grace,
    rules: 'testnet rules',
    closes,
    ...MARKET,
    minimum: MINIMUM,
    board: 5
});
const full = await start(PRIZE, deadline);
const second = await start(SMALL, deadline);
const empty = await start(SMALL, now() + 15, 0);
console.log(`tournaments ${full.id} ${second.id} ${empty.id}`);

const question = (tournament, text, price) => post(`/tournaments/${tournament.id}/questions`, { text, outcomes: OUTCOMES, deadline, buffer: BUFFER, price });
const price = await question(full, 'XLM price', { feed: feed.id, bounds: ['11000000', '12000000', '13000000'], age: 300 });
const manual = await question(full, 'manual');
const other = await question(second, 'other');
const stuck = await question(full, 'stuck');
console.log(`questions ${price.id} ${manual.id} ${other.id} ${stuck.id}`);

const events = [];
const stream = await fetch(`${url}/tournaments/${full.id}/stream`);
(async () => {
    for await (const chunk of stream.body) {
        events.push(...Buffer.from(chunk).toString().split('\n').filter(line => line.startsWith('data: ')));
    }
})().catch(() => {});

for (const account of ['a1', 'a2', 'a3', 'a4', 'a5', 'a6']) {
    await post(`/tournaments/${full.id}/grants`, { account, amount: GRANT });
}
await post(`/tournaments/${second.id}/grants`, { account: 'a1', amount: GRANT });
await post(`/tournaments/${second.id}/grants`, { account: 'b1', amount: GRANT });
await refused(`/tournaments/${full.id}/grants`, { account: 'a1', amount: -1 });

// Every move goes through the engine and through a market kept here, which must agree at the end.
const ids = {};
const attestor = Keypair.fromSecret(ATTESTOR_SECRET);
const move = async (kind, { id }, account, outcome, amount) => {
    const { receipt: { signature, ...receipt }, balance } = await post(`/questions/${id}/${kind}`, { account, outcome, amount });
    assert.ok(attestor.verify(Buffer.from(`reflx receipt ${JSON.stringify(receipt)}`), Buffer.from(signature, 'hex')));
    ids[account] ??= receipt.participant;
    return { ...receipt, balance };
};
const buy = (...parts) => move('buys', ...parts);
const take = (...parts) => move('takes', ...parts);

for (const [index, entry] of [price, manual].entries()) {
    for (const [account, outcome, amount] of stakes[index]) {
        await buy(entry, account, outcome, amount);
    }
}
const part = await take(price, 'a1', 2, 10);
const whole = await take(price, 'a3', 1);
assert.equal(part.received, 9);
assert.equal(whole.balance, GRANT - 50 - 10 + whole.received);
await buy(stuck, 'a1', 0, 20);
await buy(other, 'b1', 1, 50);
await buy(other, 'a1', 0, 50);
assert.equal((await mine(full, 'a1')).balance, GRANT - 40 - 30 - 20 + 9);
assert.equal((await mine(second, 'a1')).balance, GRANT - 50);
assert.equal((await request('GET', `/tournaments/${full.id}/accounts/a1`, undefined, {}))[0], 401);

await refused(`/questions/${price.id}/buys`, { account: 'a6', outcome: 1, amount: 1000 });
await refused(`/questions/${price.id}/buys`, { account: 'a1', outcome: 4, amount: 1 });
await refused(`/questions/${price.id}/buys`, { account: 'a1', outcome: 2, amount: '1' });
await refused(`/questions/${price.id}/buys`, { account: 'a1', outcome: 2, amount: 0 });
await refused(`/questions/${price.id}/buys`, { account: 'nobody', outcome: 2, amount: 1 });
await refused(`/questions/${price.id}/takes`, { account: 'b1', outcome: 2 });
await refused(`/questions/${price.id}/takes`, { account: 'a1', outcome: 2, amount: 1000 });
await refused('/questions/999999/buys', { account: 'a1', outcome: 0, amount: 1 });
await refused(`/questions/${price.id}/resolve`, { outcome: 1 });
await refused(`/questions/${manual.id}/resolve`, { outcome: 1 });
await post(`/questions/${stuck.id}/cancel`);
await refused(`/tournaments/${full.id}/claims`, { account: 'a1', receiver: RECEIVER });
assert.equal((await request('GET', `/questions/${price.id}/tape`, undefined, {}))[0], 400);
assert.equal((await get(`/questions/${price.id}/history`)).length, stakes[0].length + 2);
assert.ok(events.length >= stakes[0].length + stakes[1].length + 3, 'the stream missed changes');

await until(deadline);
await refused(`/questions/${price.id}/buys`, { account: 'a1', outcome: 1, amount: 1 });
await refused(`/questions/${price.id}/takes`, { account: 'a1', outcome: 2 });
await refused(`/tournaments/${full.id}/questions`, { text: 'late', outcomes: OUTCOMES, deadline: deadline + 100, buffer: BUFFER });
console.log('markets closed');
await post(`/questions/${manual.id}/resolve`, { outcome: 1 });
await post(`/questions/${other.id}/resolve`, { outcome: 0 });

await until(deadline + BUFFER - 20);
await feed.call('write', { price: 12_379_755n, timestamp: BigInt(now()) * 1000n });

const limit = now() + 600;
const ended = async ({ id }) => (await get(`/tournaments/${id}`)).ended;
while (!(await ended(full) && await ended(second) && await ended(empty))) {
    assert.ok(now() < limit, 'the tournaments did not end');
    await pause(5);
}
scheduler.stop();
console.log('ended');

const listed = async ({ id }) => get(`/tournaments/${id}/questions`);
const status = async (tournament) => (await listed(tournament)).map(({ id, status, outcome }) => [id, status, outcome]);
const standings = async ({ id }) => (await get(`/tournaments/${id}/standings`)).map(({ account, value }) => [account, value]);
assert.deepEqual(await status(full), [[price.id, 'resolved', 2], [manual.id, 'resolved', 1], [stuck.id, 'void', undefined]]);
assert.deepEqual(await status(second), [[other.id, 'resolved', 0]]);

// Anyone can do this: replay the public tapes and get the standings.
const replayed = await Promise.all((await listed(full)).map(async ({ id, status, outcome, odds, pool, players, transactions }) => {
    const market = Market.replay(MARKET, OUTCOMES.length, await get(`/questions/${id}/tape`));
    assert.deepEqual(market.odds(), odds);
    assert.deepEqual(market.pool, pool);
    assert.equal(players, market.holdings.size);
    assert.deepEqual(Object.keys(transactions), ['post', 'seal', 'settle']);
    assert.ok(Object.values(transactions).every(hash => /^[0-9a-f]{64}$/.test(hash)));
    return { status, outcome, market };
}));
const standing = results(replayed, MINIMUM);
const expected = Object.entries(ids).filter(([account]) => account !== 'b1')
    .map(([account, id]) => [account, standing.get(id)?.value ?? 0])
    .sort(([, a], [, b]) => b - a)
    .slice(0, 5);
assert.deepEqual(await standings(full), expected);
assert.ok(expected[0][1] > 0);
assert.deepEqual((await standings(second)).map(([account]) => account), ['a1', 'b1']);
assert.deepEqual(await standings(empty), []);
assert.deepEqual(Object.keys((await get(`/tournaments/${full.id}`)).transactions), ['start', 'end']);
console.log(`standings ${JSON.stringify(expected)}`);

const [winner, top] = expected[0];
const total = expected.reduce((sum, [, value]) => sum + value, 0);
const account = await mine(full, winner);
assert.equal(account.rank, 1);
assert.equal(account.value, top);
assert.equal(account.balance, GRANT + account.result);
await refused(`/tournaments/${full.id}/claims`, { account: 'nobody', receiver: RECEIVER });
await refused(`/tournaments/${full.id}/claims`, { account: 'b1', receiver: RECEIVER });
await refused(`/tournaments/${full.id}/claims`, { account: 'a6', receiver: RECEIVER });
assert.equal((await mine(full, 'a6')).rank, undefined);
await refused(`/tournaments/${full.id}/claims`, { account: winner, receiver: 'nowhere' });

// What a first place is due: its share of what the placements leave, plus the first placement.
const placed = BigInt(PLACEMENTS.reduce((sum, share) => sum + share, 0));
const due = (prize, value, total) => prize * (BPS - placed) / BPS * value / total + prize * BigInt(PLACEMENTS[0]) / BPS;
const claim = async ({ id }, account) => {
    const { attestation, index, value, path } = await post(`/tournaments/${id}/claims`, { account, receiver: RECEIVER });
    const { result } = await host.claim(id, RECEIVER, Buffer.from(attestation, 'hex'), {
        index,
        value: BigInt(value),
        path: path.map(({ hash, sum }) => ({ hash: BigInt(hash), sum: BigInt(sum) }))
    });
    return result;
};
const paid = [await claim(full, winner), await claim(second, 'a1')];
const owed = [due(PRIZE, BigInt(top), BigInt(total)), due(SMALL, 1n, 1n)];
assert.equal(account.prize, String(owed[0]));
console.log(`first places paid ${paid}, expected ${owed}`);

// Nobody entered the last one, so the organizer takes its prize back once the grace is over.
await pause(10);
const { result: back } = await host.claim(empty.id, organizer.publicKey(), Buffer.alloc(0), { index: 0, value: 0n, path: [] });
console.log(`organizer took back ${back}, expected ${SMALL}`);

server.close();
process.exit(String(paid) === String(owed) && back === SMALL ? 0 : 1);
