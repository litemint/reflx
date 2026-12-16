/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { buildPoseidon } from 'circomlibjs';

const poseidon = await buildPoseidon();
const hash = (values) => poseidon.F.toObject(poseidon(values));

export const leaf = (id, value) => ({ hash: hash([id, value]), sum: value });

export const node = (left, right) => ({ hash: hash([left.hash, left.sum, right.hash, right.sum]), sum: left.sum + right.sum });

export function build(results, depth) {
    const empty = Array(2 ** depth - results.length).fill([0n, 0n]);
    const levels = [results.concat(empty).map(([id, value]) => leaf(id, value))];
    while (levels.at(-1).length > 1) {
        const level = levels.at(-1);
        levels.push(Array.from({ length: level.length / 2 }, (_, i) => node(level[2 * i], level[2 * i + 1])));
    }
    const [{ hash: root, sum: total }] = levels.at(-1);
    const path = (index) => levels.slice(0, -1).map((level, i) => level[(index >> i) ^ 1]);
    return { root, total, path };
}
