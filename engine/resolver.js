/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { Contract } from './contract.js';

export class Resolver extends Contract {
    set(question, { feed, bounds, age }) {
        return this.send('set', { question, feed, bounds, age });
    }

    run(question) {
        return this.send('run', { question });
    }

    // Rule the resolver holds for a question, if any.
    rule(question) {
        return this.read('Rule', question).catch(() => null);
    }
}
