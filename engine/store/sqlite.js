/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { DatabaseSync } from 'node:sqlite';
import { Store } from '../store.js';

export class SqliteStore extends Store {
    #get;
    #set;
    #all;

    // path: a file, or ':memory:'.
    constructor(path) {
        super();
        const database = new DatabaseSync(path);
        database.exec(`CREATE TABLE IF NOT EXISTS entries (
            name TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (name, key)
        ) WITHOUT ROWID`);
        this.#get = database.prepare('SELECT value FROM entries WHERE name = ? AND key = ?');
        this.#set = database.prepare('INSERT INTO entries (name, key, value) VALUES (?, ?, ?) ON CONFLICT (name, key) DO UPDATE SET value = excluded.value');
        this.#all = database.prepare('SELECT key, value FROM entries WHERE name = ?');
    }

    async get(name, key) {
        const row = this.#get.get(name, String(key));
        return row && JSON.parse(row.value);
    }

    async set(name, key, value) {
        this.#set.run(name, String(key), JSON.stringify(value));
    }

    async all(name) {
        return Object.fromEntries(this.#all.all(name).map(({ key, value }) => [key, JSON.parse(value)]));
    }
}
