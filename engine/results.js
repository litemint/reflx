/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { BPS } from './market.js';

export function flows({ status, outcome, market }) {
    const settled = status === 'resolved';
    const entries = status === 'void' ? [] : [...market.holdings];
    return new Map(entries.map(([participant, { shares, put, got }]) => (
        [participant, got - put + (settled ? shares[outcome] : 0)]
    )));
}

export function results(questions, minimum) {
    const resolved = questions.filter(({ status }) => status === 'resolved');
    const required = Math.ceil(resolved.length * minimum / BPS);
    const standing = new Map();
    for (const question of resolved) {
        for (const [participant, flow] of flows(question)) {
            const entry = standing.get(participant) ?? { result: 0, played: 0 };
            const played = question.market.holdings.get(participant).put > 0;
            standing.set(participant, { result: entry.result + flow, played: entry.played + played });
        }
    }
    for (const entry of standing.values()) {
        entry.value = entry.played >= required ? Math.max(entry.result, 0) : 0;
    }
    return standing;
}
