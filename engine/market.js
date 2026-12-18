/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

export const BPS = 10_000;
export const BUY = 0;
export const TAKE = 1;

const up = (a, b, c) => Number((BigInt(a) * BigInt(b) + BigInt(c) - 1n) / BigInt(c));

export class Refusal extends Error {}

const check = (allowed, reason) => {
    if (!allowed) {
        throw new Refusal(reason);
    }
};

// A fixed product market maker over whole numbers, every division rounded in its favour.
export class Market {
    #pool;
    #fee;
    #moves = 0;
    #holdings = new Map();

    // seed: shares of each outcome the pool opens with.
    // fee: in bps.
    constructor({ seed, fee }, outcomes) {
        this.#pool = Array(outcomes).fill(seed);
        this.#fee = fee;
    }

    // records: [participant, action, outcome, amount].
    static replay(settings, outcomes, records) {
        const market = new Market(settings, outcomes);
        for (const [participant, action, outcome, amount] of records) {
            action === BUY ? market.buy(participant, outcome, amount) : market.take(participant, outcome, amount);
        }
        return market;
    }

    static at(settings, pool) {
        const market = new Market(settings, pool.length);
        market.#pool = [...pool];
        return market;
    }

    // participant: { shares, put, got, cost }. cost: what the shares still held were bought for.
    get holdings() {
        return this.#holdings;
    }

    get pool() {
        return [...this.#pool];
    }

    get moves() {
        return this.#moves;
    }

    received(amount) {
        return amount - up(amount, this.#fee, BPS);
    }

    odds() {
        const weights = this.#pool.map((_, outcome) => this.#others(outcome).reduce((product, [, balance]) => product * BigInt(balance), 1n));
        const total = weights.reduce((sum, weight) => sum + weight, 0n);
        return weights.map(weight => Number(weight * BigInt(BPS) / total));
    }

    buy(participant, outcome, amount) {
        this.#valid(outcome, amount);
        const left = this.#others(outcome).reduce((balance, [, other]) => up(balance, other, other + amount), this.#pool[outcome]);
        const shares = this.#pool[outcome] + amount - left;
        this.#pool = this.#pool.map((balance, index) => (index === outcome ? left : balance + amount));

        const holding = this.#holding(participant);
        holding.shares[outcome] += shares;
        holding.cost[outcome] += amount;
        holding.put += amount;
        this.#moves++;
        return shares;
    }

    take(participant, outcome, amount) {
        this.#valid(outcome, amount);
        const shares = this.#cost(outcome, amount);
        const holding = this.#holding(participant);
        check(shares <= holding.shares[outcome], 'not enough to take');
        this.#pool = this.#pool.map((balance, index) => (index === outcome ? balance + shares - amount : balance - amount));

        const received = this.received(amount);
        holding.cost[outcome] -= Math.round(holding.cost[outcome] * shares / holding.shares[outcome]);
        holding.shares[outcome] -= shares;
        holding.got += received;
        this.#moves++;
        return { shares, received };
    }

    worth(outcome, shares) {
        let low = 0;
        let high = Math.min(...this.#others(outcome).map(([, balance]) => balance)) - 1;
        while (low < high) {
            const middle = Math.ceil((low + high) / 2);
            if (this.#cost(outcome, middle) <= shares) {
                low = middle;
            } else {
                high = middle - 1;
            }
        }
        return low;
    }

    #cost(outcome, amount) {
        const others = this.#others(outcome);
        check(others.every(([, balance]) => balance > amount), 'more than the market holds');
        const grown = others.reduce((balance, [, other]) => up(balance, other, other - amount), this.#pool[outcome]);
        return amount + grown - this.#pool[outcome];
    }

    #others(outcome) {
        return [...this.#pool.entries()].filter(([index]) => index !== outcome);
    }

    #holding(participant) {
        if (!this.#holdings.has(participant)) {
            this.#holdings.set(participant, { shares: Array(this.#pool.length).fill(0), put: 0, got: 0, cost: Array(this.#pool.length).fill(0) });
        }
        return this.#holdings.get(participant);
    }

    #valid(outcome, amount) {
        check(Number.isInteger(outcome) && outcome >= 0 && outcome < this.#pool.length, 'unknown outcome');
        check(Number.isSafeInteger(amount) && amount > 0, 'amount must be a whole number above zero');
    }
}
