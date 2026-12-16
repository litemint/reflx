/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Usage:
//   circom tests/vectors.circom --wasm -o build
//   node tests/vectors.mjs

import { fileURLToPath } from 'url';
import { wtns } from 'snarkjs';
import { leaf, node } from '../tree.mjs';

const input = {
    a: 0x0102030405060708090a0b0c0d0e0f10n,
    aValue: 96207n,
    b: 0xf0e0d0c0b0a090807060504030201000n,
    bValue: 32279n
};

const hex = (v) => `0x${BigInt(v).toString(16).padStart(64, '0')}`;

const witness = { type: 'mem' };
await wtns.calculate(Object.fromEntries(Object.entries(input).map(([k, v]) => [k, v.toString()])), fileURLToPath(new URL('../build/vectors_js/vectors.wasm', import.meta.url)), witness);
const [, leafA, leafB, parentHash, sum] = await wtns.exportJson(witness);

const [a, b] = [leaf(input.a, input.aValue), leaf(input.b, input.bValue)];
const parent = node(a, b);
const expected = { leafA: a.hash, leafB: b.hash, node: parent.hash, sum: parent.sum };

const circuit = { leafA, leafB, node: parentHash, sum };
for (const key of Object.keys(expected)) {
    const same = BigInt(circuit[key]) === expected[key];
    console.log(`${key.padEnd(6)} ${key === 'sum' ? circuit[key] : hex(circuit[key])} ${same ? 'ok' : 'MISMATCH'}`);
    if (!same) {
        process.exitCode = 1;
    }
}
