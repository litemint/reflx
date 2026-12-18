/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import test from 'node:test';
import assert from 'node:assert/strict';
import { BUY, TAKE, Market, Refusal } from '../market.js';

const settings = { seed: 500, fee: 150 };
const percent = bps => Math.round(bps / 10) / 10;

test('a stake, then part of it taken out', () => {
    const market = new Market(settings, 2);
    assert.deepEqual(market.odds(), [5000, 5000]);

    assert.equal(market.buy('a', 0, 100), 183);
    assert.equal(percent(market.odds()[0]), 59);

    assert.deepEqual(market.take('a', 0, 50), { shares: 88, received: 49 });
    assert.deepEqual(market.holdings.get('a'), { shares: [95, 0], put: 100, got: 49, cost: [52, 0] });
    assert.equal(market.moves, 2);
});

test('how far one stake moves a fresh question', () => {
    const moved = { 100: 25.1, 1000: 26.5, 10000: 40.9, 20000: 56.1, 100000: 96.4 };
    for (const [stake, expected] of Object.entries(moved)) {
        const market = new Market({ ...settings, seed: 50_000 }, 4);
        market.buy('a', 0, Number(stake));
        assert.equal(percent(market.odds()[0]), expected);
    }
});

test('worth is what a take can get', () => {
    const market = new Market(settings, 3);
    const shares = market.buy('a', 1, 200);
    market.buy('b', 2, 300);
    const worth = market.worth(1, shares);
    assert.ok(worth > 0 && worth < 200);
    assert.throws(() => market.take('a', 1, worth + 1), Refusal);
    assert.throws(() => market.take('b', 1, 1), Refusal);
    assert.ok(market.take('a', 1, worth).shares <= shares);
});

test('what it refuses', () => {
    const market = new Market(settings, 2);
    assert.throws(() => market.buy('a', 2, 10), Refusal);
    assert.throws(() => market.buy('a', 0, 0), Refusal);
    assert.throws(() => market.buy('a', 0, 1.5), Refusal);
    assert.throws(() => market.buy('a', 0, '10'), Refusal);
    assert.equal(market.moves, 0);
});

test('a replay gives the same market', () => {
    const live = new Market(settings, 4);
    const records = [];
    let state = 7;
    const random = (below) => (state = state * 1103515245 + 12345 & 0x7fffffff) % below;
    for (let step = 0; step < 500; step++) {
        const participant = `p${random(5)}`;
        const outcome = random(4);
        const worth = live.worth(outcome, live.holdings.get(participant)?.shares[outcome] ?? 0);
        const record = worth > 0 && random(3) === 0
            ? [participant, TAKE, outcome, 1 + random(worth)]
            : [participant, BUY, outcome, 1 + random(400)];
        record[1] === BUY ? live.buy(participant, outcome, record[3]) : live.take(participant, outcome, record[3]);
        records.push(record);
    }
    const replayed = Market.replay(settings, 4, records);
    assert.deepEqual(replayed.odds(), live.odds());
    assert.deepEqual([...replayed.holdings], [...live.holdings]);
    assert.ok(records.some(([, action]) => action === TAKE));
});
