/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { Contract } from './contract.js';

// Every call resolves to { result, hash }.
export class Host extends Contract {
    start({ organizer, attestor, token, prize, placements, grace, rules, terms }) {
        return this.send('start', { organizer, attestor, token, prize, placements, grace, rules, terms });
    }

    reprice(tournament, price) {
        return this.send('reprice', { tournament, price });
    }

    post(tournament, { outcomes, deadline, buffer, resolver, content }) {
        return this.send('post', { tournament, outcomes, deadline, buffer, resolver, content });
    }

    seal(question, tape) {
        return this.send('seal', { question, tape });
    }

    resolve(question, outcome) {
        return this.send('resolve', { question, outcome });
    }

    cancel(question) {
        return this.send('cancel', { question });
    }

    end(tournament, ranking) {
        return this.send('end', { tournament, root: ranking.root, total: ranking.total, proof: ranking.proof });
    }

    // place: { index, value, path } from the ranking.
    claim(tournament, receiver, attestation, place) {
        return this.send('claim', { tournament, receiver, attestation, index: place.index, value: place.value, path: place.path });
    }

    tournament(id) {
        return this.read('Tournament', id);
    }

    question(id) {
        return this.read('Question', id);
    }
}
