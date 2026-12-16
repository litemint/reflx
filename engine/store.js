/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Named maps of key to JSON value.
export class Store {
    async get(name, key) {
        throw new Error('not implemented');
    }

    async set(name, key, value) {
        throw new Error('not implemented');
    }

    // Every entry of a map, as an object.
    async all(name) {
        throw new Error('not implemented');
    }
}
