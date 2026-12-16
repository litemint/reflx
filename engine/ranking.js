/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { readFileSync } from 'fs';
import { fileURLToPath } from 'url';
import { fork } from 'child_process';
import { build } from '../circuits/tree.mjs';

const circuits = relative => fileURLToPath(new URL(`../circuits/${relative}`, import.meta.url));
const depth = Number(readFileSync(circuits('ranking.circom'), 'utf8').match(/Ranking\((\d+)\);/)[1]);

// Final ranking.
export class Ranking {
    static capacity = 2 ** depth;
    static #proving = Promise.resolve();

    #results;
    #tree;

    // results: [participant, value] pairs. A tie keeps the order given.
    constructor(results) {
        this.#results = [...results].sort(([, a], [, b]) => (a > b ? -1 : a < b ? 1 : 0));
    }

    get #built() {
        return this.#tree ??= build(this.#results, depth);
    }

    get results() {
        return this.#results;
    }

    get root() {
        return this.#built.root;
    }

    get total() {
        return this.#built.total;
    }

    prove() {
        const proved = Ranking.#proving.then(() => this.#prove());
        Ranking.#proving = proved.catch(() => {});
        return proved;
    }

    async #prove() {
        const leaves = this.#results.concat(Array(Ranking.capacity - this.#results.length).fill([0n, 0n]));
        const input = {
            root: this.root.toString(),
            total: this.total.toString(),
            id: leaves.map(([id]) => id.toString()),
            value: leaves.map(([, value]) => value.toString())
        };
        const proof = await new Promise((resolve, reject) => {
            const files = { wasm: circuits('build/ranking_js/ranking.wasm'), zkey: circuits('build/ranking.zkey') };
            const prover = fork(fileURLToPath(new URL('./prover.js', import.meta.url)));
            prover.once('message', resolve);
            prover.once('error', reject);
            prover.once('exit', code => reject(new Error(`the prover stopped (${code})`)));
            prover.send({ input, ...files });
        });
        const words = [proof.pi_a[0], proof.pi_a[1], proof.pi_b[0][0], proof.pi_b[0][1], proof.pi_b[1][0], proof.pi_b[1][1], proof.pi_c[0], proof.pi_c[1]];
        this.proof = Buffer.from(words.map(word => BigInt(word).toString(16).padStart(64, '0')).join(''), 'hex');
        return this;
    }

    place(index) {
        const [participant, value] = this.#results[index];
        return { index, participant, value, path: this.#built.path(index) };
    }
}
