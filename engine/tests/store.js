/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Every backend passes the same checks.

import test from 'node:test';
import assert from 'node:assert/strict';
import { SqliteStore } from '../store/sqlite.js';

const stores = { SqliteStore: () => new SqliteStore(':memory:') };

for (const [name, open] of Object.entries(stores)) {
    test(name, async () => {
        const store = await open();
        const map = 'tests';

        assert.equal(await store.get(map, 1), undefined);
        assert.deepEqual(await store.all(map), {});

        await store.set(map, 1, { text: 'one', list: [1, 2] });
        await store.set(map, 'two', 2);
        await store.set(`${map}:other`, 1, 'elsewhere');
        assert.deepEqual(await store.get(map, 1), { text: 'one', list: [1, 2] });
        assert.deepEqual(await store.all(map), { 1: { text: 'one', list: [1, 2] }, two: 2 });

        await store.set(map, 1, 'replaced');
        assert.equal(await store.get(map, '1'), 'replaced');
        assert.equal(await store.get(`${map}:other`, 1), 'elsewhere');
    });
}
