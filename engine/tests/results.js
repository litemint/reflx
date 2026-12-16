/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import test from 'node:test';
import assert from 'node:assert/strict';
import { Market } from '../market.js';
import { flows, results } from '../results.js';

const settings = { seed: 500, fee: 150 };

// a backs the answer of the first and leaves the second early, b backs the wrong side twice, c only plays the void one.
const first = new Market(settings, 2);
const won = first.buy('a', 0, 100);
first.buy('b', 1, 60);
const second = new Market(settings, 2);
second.buy('a', 1, 40);
const { received } = second.take('a', 1, 20);
second.buy('b', 1, 30);
const third = new Market(settings, 2);
third.buy('c', 0, 80);

const questions = [
    { status: 'resolved', outcome: 0, market: first },
    { status: 'resolved', outcome: 0, market: second },
    { status: 'void', market: third }
];

test('a result is what came back minus what was put in', () => {
    const standing = results(questions, 0);
    assert.deepEqual(standing.get('a'), { result: won - 100 + received - 40, played: 2, value: won - 100 + received - 40 });
    assert.deepEqual(standing.get('b'), { result: -90, played: 2, value: 0 });
    assert.equal(standing.get('c'), undefined);
});

test('ranking takes having played enough', () => {
    const alone = new Market(settings, 2);
    const shares = alone.buy('d', 0, 10);
    const all = [...questions, { status: 'resolved', outcome: 0, market: alone }];
    assert.deepEqual(results(all, 3333).get('d'), { result: shares - 10, played: 1, value: shares - 10 });
    assert.equal(results(all, 5000).get('d').value, 0);
    assert.ok(results(all, 5000).get('a').value > 0);
});

test('an open question counts what moved, a void one nothing', () => {
    assert.equal(flows({ status: 'posted', market: first }).get('a'), -100);
    assert.equal(flows({ status: 'sealed', market: second }).get('a'), received - 40);
    assert.equal(flows({ status: 'void', market: third }).get('c'), undefined);
});
