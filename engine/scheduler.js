/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

const REFRESH = 60_000;

export class Scheduler {
    #engine;
    #interval;
    #timer;
    #running = false;
    #busy = new Set();
    #refreshed = new Map();

    constructor({ engine, interval = 15_000 }) {
        this.#engine = engine;
        this.#interval = interval;
    }

    start() {
        this.#running = true;
        this.#run();
    }

    stop() {
        this.#running = false;
        clearTimeout(this.#timer);
    }

    async #run() {
        await this.#attempt(() => this.#pass());
        if (this.#running) {
            this.#timer = setTimeout(() => this.#run(), this.#interval);
        }
    }

    async #pass() {
        for (const { id, ended } of await this.#engine.tournaments()) {
            if (!ended && !this.#busy.has(id)) {
                this.#busy.add(id);
                this.#attempt(() => this.#advance(id)).finally(() => this.#busy.delete(id));
            }
        }
    }

    async #advance(tournament) {
        for (const { id } of await this.#engine.questions(tournament)) {
            await this.#attempt(() => this.#engine.advance(id));
        }
        if (Date.now() - (this.#refreshed.get(tournament) ?? 0) >= REFRESH) {
            this.#refreshed.set(tournament, Date.now());
            await this.#attempt(() => this.#engine.refresh(tournament));
        }
        await this.#attempt(() => this.#engine.end(tournament));
    }

    async #attempt(task) {
        try {
            await task();
        } catch (error) {
            console.error(error);
        }
    }
}
