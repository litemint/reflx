/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { createHash, randomBytes } from 'crypto';
import { EventEmitter } from 'events';
import { StrKey } from '@stellar/stellar-sdk';
import { Ranking } from './ranking.js';
import { BPS, BUY, TAKE, Market, Refusal } from './market.js';
import { flows, results } from './results.js';
import { tape } from './tape.js';

export { Refusal };

const sha256 = text => createHash('sha256').update(text).digest();
const now = () => Math.floor(Date.now() / 1000);
const LEDGER = 10;
const number = id => BigInt(`0x${id}`);
const open = ({ status }) => status === 'posted' || status === 'sealed';
const among = (outcomes, outcome) => Number.isInteger(outcome) && outcome >= 0 && outcome < outcomes.length;
const whole = amount => Number.isSafeInteger(amount) && amount > 0;
const share = (value, most) => Number.isInteger(value) && value >= 0 && value <= most;

const check = (allowed, reason) => {
    if (!allowed) {
        throw new Refusal(reason);
    }
};

// Emits 'change' with { tournament, question }.
export class Engine extends EventEmitter {
    #store;
    #host;
    #resolver;
    #attestor;
    #markets = new Map();
    #queue = Promise.resolve();

    constructor({ store, host, resolver, attestor }) {
        super();
        this.setMaxListeners(0);
        this.#store = store;
        this.#host = host;
        this.#resolver = resolver;
        this.#attestor = attestor;
    }

    // A store belongs to one host: its ids mean nothing on another.
    static async open(parts) {
        const { store, host } = parts;
        const bound = await store.get('engine', 'host');
        if (bound && bound !== host.id) {
            throw new Error(`the store belongs to host ${bound}`);
        }
        await store.set('engine', 'host', host.id);
        return new Engine(parts);
    }

    async start({ token, prize, placements, grace, rules, closes, seed, growth, fee, minimum, board, terms }) {
        check(Number.isInteger(closes) && closes > now(), 'closes must be ahead');
        check(!terms || share(terms.rake, BPS) && share(terms.cut, BPS), 'rake and cut are in bps');
        check(whole(seed), 'seed must be a whole number above zero');
        check(growth === 0, 'growth must be 0');
        check(share(fee, BPS - 1) && share(minimum, BPS), 'fee and minimum are in bps');
        check(whole(board) && board <= Ranking.capacity, `board is at most ${Ranking.capacity}`);
        const { result: id, hash } = await this.#host.start({
            organizer: this.#host.account,
            attestor: this.#attestor.key,
            token,
            prize: BigInt(prize),
            placements,
            grace: BigInt(grace),
            rules: sha256(JSON.stringify([rules, seed, growth, fee, minimum, board])),
            terms: terms && { ...terms, price: BigInt(terms.price) }
        });
        const tournament = {
            id, host: this.#host.id, token, prize: String(prize), placements, grace, rules, closes, seed, growth, fee, minimum, board,
            ...(terms ? { terms: { ...terms, price: String(terms.price) } } : {}),
            questions: [], ended: false, transactions: { start: hash }
        };
        await this.#store.set('tournaments', id, tournament);
        return tournament;
    }

    async reprice(tournament, price) {
        const { terms, ended } = await this.tournament(tournament);
        check(terms, 'no terms');
        check(!ended, 'tournament ended');
        await this.#host.reprice(tournament, BigInt(price));
        await this.#update('tournaments', tournament, () => ({ terms: { ...terms, price: String(price) } }));
        return { ...terms, price: String(price) };
    }

    // The prize onchain grows with buy-ins and funding.
    async refresh(tournament) {
        const prize = String((await this.#host.tournament(tournament)).prize);
        if (prize !== (await this.tournament(tournament)).prize) {
            await this.#update('tournaments', tournament, () => ({ prize }));
        }
    }

    async post(tournament, { text, outcomes, deadline, buffer, price, category }) {
        const { closes } = await this.tournament(tournament);
        check(now() < closes, 'tournament closed');
        check(!price || price.bounds.length + 1 === outcomes.length, 'one outcome per price range');
        const { result: id, hash } = await this.#host.post(tournament, {
            outcomes: outcomes.length,
            deadline: BigInt(deadline),
            buffer: BigInt(buffer),
            resolver: price ? this.#resolver.id : this.#host.account,
            content: sha256(JSON.stringify([text, ...outcomes]))
        });
        const question = { id, tournament, text, outcomes, deadline, buffer, price, category, status: 'posted', transactions: { post: hash } };
        await this.#store.set('questions', id, question);
        await this.#update('tournaments', tournament, ({ questions }) => ({ questions: [...questions, id] }));
        await this.#rule(question).catch(error => console.error(error));
        return question;
    }

    grant(tournament, account, amount) {
        return this.#serial(async () => {
            check(!(await this.tournament(tournament)).ended, 'tournament ended');
            check(account && typeof account === 'string', 'account missing');
            check(whole(amount), 'amount must be a whole number above zero');
            const name = `grants:${tournament}`;
            await this.#store.set(name, account, (await this.#store.get(name, account) ?? 0) + amount);
            return { balance: await this.#balance(tournament, account) };
        });
    }

    buy(question, account, outcome, amount) {
        return this.#act(question, account, async (entry, market) => {
            check(among(entry.outcomes, outcome), 'unknown outcome');
            check(whole(amount), 'amount must be a whole number above zero');
            check(amount <= await this.#balance(entry.tournament, account), 'not enough to put in');
            const { id } = await this.#enter(entry.tournament, account);
            return { participant: id, action: BUY, outcome, amount, shares: market.buy(id, outcome, amount) };
        });
    }

    take(question, account, outcome, amount) {
        return this.#act(question, account, async (entry, market) => {
            check(among(entry.outcomes, outcome), 'unknown outcome');
            const { id } = await this.#store.get(`participants:${entry.tournament}`, account) ?? {};
            const held = market.holdings.get(id)?.shares[outcome] ?? 0;
            const taken = amount ?? market.worth(outcome, held);
            check(held > 0 && taken > 0, 'nothing to take');
            return { participant: id, action: TAKE, outcome, amount: taken, ...market.take(id, outcome, taken) };
        });
    }

    async resolve(question, outcome) {
        const entry = await this.#question(question);
        check(open(entry), 'question closed');
        check(!entry.price, 'resolved from its price');
        check(now() >= entry.deadline, 'market open');
        check(among(entry.outcomes, outcome), 'unknown outcome');
        await this.#update('questions', question, () => ({ answer: outcome }));
    }

    async cancel(question) {
        check(open(await this.#question(question)), 'question closed');
        await this.#update('questions', question, () => ({ cancelled: true }));
    }

    async claim(tournament, account, receiver) {
        const { ended } = await this.tournament(tournament);
        check(ended, 'tournament not ended');
        check(StrKey.isValidEd25519PublicKey(receiver) || StrKey.isValidContract(receiver), 'unknown receiver');
        const participant = await this.#store.get(`participants:${tournament}`, account);
        check(participant, 'unknown account');

        const id = number(participant.id);
        const { ranking } = await this.#ranking(tournament);
        const place = ranking.results.findIndex(([entry]) => entry === id);
        check(place >= 0 && ranking.results[place][1] > 0n, 'not on the prize board');
        const { index, value, path } = ranking.place(place);
        return {
            attestation: this.#attestor.attest(this.#host.id, tournament, id, receiver).toString('hex'),
            index,
            value: String(value),
            path: path.map(({ hash, sum }) => ({ hash: String(hash), sum: String(sum) }))
        };
    }

    async summary(tournament) {
        const players = (await this.#participants(tournament)).length;
        return { ...await this.tournament(tournament), players };
    }

    async standings(tournament) {
        const { ranking, standing } = await this.#ranking(tournament);
        const values = new Map(ranking.results.map(([id, value]) => [id, Number(value)]));
        const play = await this.#play(tournament);
        const { board } = await this.tournament(tournament);
        const rows = (await this.#participants(tournament))
            .map(([account, { id }]) => ({
                account, value: values.get(number(id)) ?? 0, result: standing.get(id)?.result ?? 0, ...(play.get(id) ?? { play: 0, worth: 0 })
            }))
            .filter(({ value, result, play }) => value > 0 || result !== 0 || play > 0)
            .sort((a, b) => b.value - a.value || b.play - a.play)
            .slice(0, board);
        return Promise.all(rows.map(async row => ({ ...row, granted: await this.#store.get(`grants:${tournament}`, row.account) ?? 0 })));
    }

    async latest(tournament, count = 20) {
        const accounts = new Map((await this.#participants(tournament)).map(([account, { id }]) => [id, account]));
        const records = [];
        for (const { id: question } of await this.#questions(tournament)) {
            for (const { participant, action, outcome, amount, time } of Object.values(await this.#store.all(`tape:${question}`))) {
                if (action === BUY) {
                    records.push({ question, account: accounts.get(participant), outcome, amount, time });
                }
            }
        }
        return records.sort((a, b) => b.time - a.time).slice(0, count);
    }

    async account(tournament, account) {
        const { prize: pool, placements, terms, ended } = await this.tournament(tournament);
        // The cut leaves the prize at the end.
        const prize = BigInt(pool) - (ended ? 0n : BigInt(pool) * BigInt(terms?.cut ?? 0) / BigInt(BPS));
        const { id } = await this.#store.get(`participants:${tournament}`, account) ?? {};
        const { ranking, standing } = await this.#ranking(tournament);
        const { result = 0, played = 0 } = standing.get(id) ?? {};
        const index = id ? ranking.results.findIndex(([entry]) => entry === number(id)) : -1;
        const value = Number(ranking.results[index]?.[1] ?? 0);
        const placed = placements.reduce((sum, part) => sum + part, 0);
        const total = ranking.results.reduce((sum, [, entry]) => sum + entry, 0n);
        const due = prize * BigInt(BPS - placed) / BigInt(BPS) * BigInt(value) / (total || 1n)
            + prize * BigInt(placements[index] ?? 0) / BigInt(BPS);

        const positions = [];
        for (const entry of await this.#questions(tournament)) {
            const market = await this.#market(entry);
            const holding = market.holdings.get(id);
            if (holding) {
                const live = entry.status === 'posted' && now() < entry.deadline;
                const worth = holding.shares.map((shares, outcome) => (live ? market.received(market.worth(outcome, shares)) : 0));
                positions.push({ question: entry.id, ...holding, worth });
            }
        }
        return {
            granted: await this.#store.get(`grants:${tournament}`, account) ?? 0,
            balance: await this.#balance(tournament, account),
            result, played, value,
            rank: value > 0 ? index + 1 : undefined,
            prize: String(value > 0 ? due : 0n),
            positions
        };
    }

    async tournaments() {
        return Object.values(await this.#store.all('tournaments'));
    }

    async tournament(id) {
        const tournament = await this.#store.get('tournaments', id);
        check(tournament, 'unknown tournament');
        return tournament;
    }

    async questions(tournament) {
        const questions = await this.#questions(tournament);
        return Promise.all(questions.map(async entry => ({ ...entry, ...this.#state(await this.#market(entry)) })));
    }

    async history(question) {
        await this.#question(question);
        return Object.values(await this.#store.all(`tape:${question}`)).map(({ time, odds }) => ({ time, odds }));
    }

    async tape(question) {
        check((await this.#question(question)).status !== 'posted', 'tape not sealed');
        return this.#records(question);
    }

    async advance(question) {
        const entry = await this.#question(question);
        if (!open(entry)) {
            return;
        }
        await this.#rule(entry).catch(error => console.error(error));
        if (now() - LEDGER < entry.deadline) {
            return;
        }
        const [step, call] = this.#next(entry, await this.#record(question)) ?? [];
        if (call) {
            const { hash } = await call();
            await this.#update('questions', question, ({ transactions }) => ({ transactions: { ...transactions, [step]: hash } }));
            await this.#record(question);
        }
    }

    async end(tournament) {
        const entry = await this.tournament(tournament);
        if (entry.ended || now() < entry.closes || (await this.#questions(tournament)).some(open)) {
            return;
        }
        const transactions = { ...entry.transactions };
        if (!(await this.#host.tournament(tournament)).ended) {
            const { ranking } = await this.#ranking(tournament);
            transactions.end = (await this.#host.end(tournament, await ranking.prove())).hash;
        }
        const prize = String((await this.#host.tournament(tournament)).prize);
        await this.#update('tournaments', tournament, () => ({ ended: true, prize, transactions }));
    }

    #next({ id, deadline, buffer, price, answer, cancelled }, status) {
        const late = now() - LEDGER > deadline + buffer;
        if (status === 'posted') {
            return late ? ['settle', () => this.#host.cancel(id)] : ['seal', () => this.#seal(id)];
        }
        if (status !== 'sealed' || !late) {
            return;
        }
        if (cancelled) {
            return ['settle', () => this.#host.cancel(id)];
        }
        if (price) {
            return ['settle', () => this.#resolver.run(id)];
        }
        if (answer !== undefined) {
            return ['settle', () => this.#host.resolve(id, answer)];
        }
    }

    async #rule({ id, price, ruled }) {
        if (!price || ruled) {
            return;
        }
        if (!await this.#resolver.rule(id)) {
            await this.#resolver.set(id, { feed: price.feed, bounds: price.bounds.map(BigInt), age: BigInt(price.age) });
        }
        await this.#update('questions', id, () => ({ ruled: true }));
    }

    async #seal(question) {
        const records = await this.#serial(() => this.#records(question));
        return this.#host.seal(question, tape(records.map(([id, ...record]) => [number(id), ...record])));
    }

    async #record(question) {
        const { status: [name, outcome] } = await this.#host.question(question);
        const status = name.toLowerCase();
        const entry = await this.#question(question);
        if (entry.status !== status) {
            await this.#update('questions', question, () => ({ status, outcome }));
            this.emit('change', { tournament: entry.tournament, question, status, outcome });
        }
        return status;
    }

    #act(question, account, action) {
        return this.#serial(async () => {
            const entry = await this.#question(question);
            check(now() < entry.deadline, 'market closed');
            check(account && typeof account === 'string', 'account missing');
            const market = await this.#market(entry);
            const sequence = market.moves;
            const { shares, received, ...record } = await action(entry, market);
            const time = now();
            const state = this.#state(market);
            const { odds } = state;
            try {
                await this.#store.set(`tape:${question}`, sequence, { ...record, time, odds });
            } catch (error) {
                this.#markets.delete(question);
                throw error;
            }
            const move = record.action === BUY ? { account, outcome: record.outcome, amount: record.amount } : undefined;
            this.emit('change', { tournament: entry.tournament, question, time, ...state, ...(move ? { move } : {}) });

            const receipt = { host: this.#host.id, question, sequence, ...record, shares, received, time };
            const signature = this.#attestor.sign(JSON.stringify(receipt)).toString('hex');
            return { receipt: { ...receipt, signature }, odds, balance: await this.#balance(entry.tournament, account) };
        });
    }

    #state(market) {
        const holdings = [...market.holdings.values()].filter(({ put }) => put > 0);
        return { odds: market.odds(), pool: market.pool, volume: holdings.reduce((sum, { put }) => sum + put, 0), players: holdings.length };
    }

    async #balance(tournament, account) {
        const { id } = await this.#store.get(`participants:${tournament}`, account) ?? {};
        let balance = await this.#store.get(`grants:${tournament}`, account) ?? 0;
        for (const entry of await this.#questions(tournament)) {
            balance += flows({ ...entry, market: await this.#market(entry) }).get(id) ?? 0;
        }
        return balance;
    }

    #market({ id, tournament, outcomes }) {
        if (!this.#markets.has(id)) {
            this.#markets.set(id, (async () => (
                Market.replay(await this.tournament(tournament), outcomes.length, await this.#records(id))
            ))());
        }
        return this.#markets.get(id);
    }

    // [participant, action, outcome, amount], participant as stored.
    async #records(question) {
        const records = Object.entries(await this.#store.all(`tape:${question}`)).sort(([a], [b]) => a - b);
        return records.map(([, { participant, action, outcome, amount }]) => [participant, action, outcome, amount]);
    }

    // { ranking, standing }.
    async #ranking(tournament) {
        const { minimum, board } = await this.tournament(tournament);
        const questions = await Promise.all((await this.#questions(tournament)).map(async entry => (
            { ...entry, market: await this.#market(entry) }
        )));
        const standing = results(questions, minimum);
        const participants = await this.#participants(tournament);
        const ranked = new Ranking(participants.map(([, { id }]) => [number(id), BigInt(standing.get(id)?.value ?? 0)]));
        return { ranking: new Ranking(ranked.results.slice(0, board)), standing };
    }

    // Per participant, over the questions not settled: `play` is what the shares held were bought for, `worth` what
    // they would give back now, before the fee.
    async #play(tournament) {
        const play = new Map();
        for (const entry of await this.#questions(tournament)) {
            if (entry.status === 'resolved' || entry.status === 'void') {
                continue;
            }
            const market = await this.#market(entry);
            for (const [participant, { shares, cost }] of market.holdings) {
                const held = play.get(participant) ?? { play: 0, worth: 0 };
                play.set(participant, {
                    play: held.play + cost.reduce((sum, part) => sum + part, 0),
                    worth: held.worth + shares.reduce((sum, part, outcome) => sum + (part && market.worth(outcome, part)), 0)
                });
            }
        }
        return play;
    }

    async #questions(tournament) {
        const { questions } = await this.tournament(tournament);
        return Promise.all(questions.map(id => this.#store.get('questions', id)));
    }

    // [account, { id, joined }].
    async #participants(tournament) {
        const participants = Object.entries(await this.#store.all(`participants:${tournament}`));
        return participants.sort(([, a], [, b]) => a.joined - b.joined);
    }

    async #enter(tournament, account) {
        const name = `participants:${tournament}`;
        const known = await this.#store.get(name, account);
        if (known) {
            return known;
        }
        const joined = Object.keys(await this.#store.all(name)).length;
        const participant = { id: randomBytes(16).toString('hex'), joined };
        await this.#store.set(name, account, participant);
        return participant;
    }

    async #question(id) {
        const question = await this.#store.get('questions', id);
        check(question, 'unknown question');
        return question;
    }

    #update(name, id, change) {
        return this.#serial(async () => {
            const entry = await this.#store.get(name, id);
            await this.#store.set(name, id, { ...entry, ...change(entry) });
        });
    }

    #serial(task) {
        const result = this.#queue.then(task);
        this.#queue = result.catch(() => {});
        return result;
    }
}
