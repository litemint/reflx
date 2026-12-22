/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Model Context Protocol (MCP) server with HTTP and stdio transports.
//   MCP_URL                      engine
//   MCP_PORT, MCP_ADDRESS        every interface without MCP_ADDRESS
//   MCP_PATH                     route
//   CACHE_TTL                    in ms
//   MCP_STDIO                    1 for stdio transport

import { createServer } from 'http';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { BPS, Market } from './market.js';

const { MCP_URL = 'http://127.0.0.1:3010', MCP_PORT = 3011, MCP_ADDRESS, MCP_PATH = '/mcp', MCP_STDIO, CACHE_TTL = 5000 } = process.env;

const NAME = 'reflx';
const VERSION = '0.1.0';
const TIMEOUT_MS = 10000;
const LIMIT = 64 * 1024;
const HISTORY = 50;
const STATES = ['open', 'locked', 'resolved', 'canceled'];

const cache = new Map();

const id = z.number().int().min(1);
const percent = bps => bps / 100;
const date = seconds => new Date(seconds * 1000).toISOString();

const fetched = async path => {
    const response = await fetch(`${MCP_URL}${path}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    const body = await response.json();
    if (!response.ok) {
        throw new Error(body.error ?? 'failed');
    }
    return body;
};

const read = path => {
    const { time, value } = cache.get(path) ?? {};
    if (value && Date.now() - time < Number(CACHE_TTL)) {
        return value;
    }
    const request = fetched(path);
    cache.set(path, { time: Date.now(), value: request });
    request.catch(() => cache.delete(path));
    return request;
};

const state = ({ status, deadline }) => {
    if (status === 'posted') {
        return Date.now() / 1000 < deadline ? 'open' : 'locked';
    }
    return { sealed: 'locked', void: 'canceled' }[status] ?? status;
};

const tournament = ({ placements, fee, minimum, growth, closes, grace, questions, ...entry }) => ({
    ...entry,
    placements: placements.map(percent),
    shared: percent(BPS - placements.reduce((sum, part) => sum + part, 0)),
    fee: percent(fee),
    minimum: percent(minimum),
    growth: percent(growth),
    closes: date(closes),
    grace,
    questions: questions.length
});

const question = ({ id, tournament, text, category, outcomes, deadline, buffer, price, outcome, odds, volume, players, ...entry }) => ({
    id,
    tournament,
    text,
    category,
    state: state({ ...entry, deadline }),
    outcomes: outcomes.map((label, index) => ({ outcome: index, label, percent: percent(odds[index]) })),
    answer: entry.status === 'resolved' ? outcomes[outcome] : undefined,
    deadline: date(deadline),
    resolves: date(deadline + buffer),
    resolver: price ? { feed: price.feed, bounds: price.bounds, age: price.age } : 'organizer',
    volume,
    players
});

const totals = async id => {
    const questions = await read(`/tournaments/${id}/questions`);
    const histories = await Promise.all(questions.map(({ id }) => read(`/questions/${id}/history`)));
    return {
        volume: questions.reduce((sum, { volume }) => sum + volume, 0),
        predictions: histories.reduce((sum, { length }) => sum + length, 0)
    };
};

const find = async question => {
    for (const { id, questions } of await read('/tournaments')) {
        if (questions.includes(question)) {
            return (await read(`/tournaments/${id}/questions`)).find(entry => entry.id === question);
        }
    }
    throw new Error('unknown question');
};

const tools = [{
    name: 'get_tournaments',
    config: {
        title: 'List prediction tournaments',
        description: 'Return every tournament: prize in the token\'s smallest unit, placements, shared, fee and minimum in percent. No new questions after closes; ended once the ranking is proven onchain',
        inputSchema: {}
    },
    callback: async () => (
        (await Promise.all((await read('/tournaments')).map(({ id }) => read(`/tournaments/${id}`)))).map(tournament)
    )
}, {
    name: 'get_tournament',
    config: {
        title: 'Fetch one tournament',
        description: 'Return one tournament with its rules, prize, players, volume, predictions and onchain transactions. No new questions after closes; ended once the ranking is proven onchain',
        inputSchema: { tournament: id }
    },
    callback: async ({ tournament: entry }) => ({ ...tournament(await read(`/tournaments/${entry}`)), ...await totals(entry) })
}, {
    name: 'get_questions',
    config: {
        title: 'List a tournament\'s questions',
        description: 'Return the questions of a tournament with the live percentage of each outcome, filtered by state',
        inputSchema: { tournament: id, state: z.enum(STATES).optional() }
    },
    callback: async ({ tournament, state: wanted }) => (
        (await read(`/tournaments/${tournament}/questions`)).map(question).filter(({ state }) => !wanted || state === wanted)
    )
}, {
    name: 'get_question',
    config: {
        title: 'Fetch one question',
        description: 'Return one question with its outcomes, live percentages, pool, resolver and onchain transactions',
        inputSchema: { question: id }
    },
    callback: async ({ question: entry }) => {
        const { pool, transactions, ...found } = await find(entry);
        return { ...question(found), pool, transactions };
    }
}, {
    name: 'get_history',
    config: {
        title: 'Fetch a question\'s history',
        description: 'Return how the percentage of each outcome moved over time, one entry per prediction, the latest ones',
        inputSchema: { question: id, limit: z.number().int().min(1).max(500).default(HISTORY) }
    },
    callback: async ({ question, limit }) => (
        (await read(`/questions/${question}/history`)).slice(-limit).map(({ time, odds }) => ({ time: date(time), percent: odds.map(percent) }))
    )
}, {
    name: 'get_latest',
    config: {
        title: 'Fetch the latest predictions',
        description: 'Return the most recent predictions of a tournament, newest first',
        inputSchema: { tournament: id }
    },
    callback: async ({ tournament }) => (
        (await read(`/tournaments/${tournament}/latest`)).map(({ time, ...entry }) => ({ ...entry, time: date(time) }))
    )
}, {
    name: 'get_standings',
    config: {
        title: 'Fetch the board',
        description: 'Return the top of the board: value ranks for the prize, result is what resolved questions gave, play is what the positions held on open ones cost, worth is what they would give back now, before the fee',
        inputSchema: { tournament: id }
    },
    callback: async ({ tournament }) => (
        (await read(`/tournaments/${tournament}/standings`)).map((entry, index) => ({ place: index + 1, ...entry }))
    )
}, {
    name: 'get_quote',
    config: {
        title: 'Quote a prediction',
        description: 'Return what an amount on an outcome would pay if it wins and the percentage after it. Nothing is placed',
        inputSchema: { question: id, outcome: z.number().int().min(0), amount: z.number().int().min(1) }
    },
    callback: async ({ question, outcome, amount }) => {
        const entry = await find(question);
        if (state(entry) !== 'open') {
            throw new Error('question not open');
        }
        const market = Market.at(await read(`/tournaments/${entry.tournament}`), entry.pool);
        const payout = market.buy(NAME, outcome, amount);
        return {
            question, outcome, label: entry.outcomes[outcome], amount, payout, gain: payout - amount,
            percent: { before: percent(entry.odds[outcome]), after: percent(market.odds()[outcome]) }
        };
    }
}, {
    name: 'get_tape',
    config: {
        title: 'Fetch a question\'s tape',
        description: 'Return the sealed record of a locked question as hashed onchain: [participant, action, outcome, amount], action 0 put in and 1 taken back',
        inputSchema: { question: id }
    },
    callback: ({ question }) => read(`/questions/${question}/tape`)
}];

const create = () => {
    const server = new McpServer({ name: NAME, version: VERSION });
    for (const { name, config, callback } of tools) {
        server.registerTool(name, { ...config, annotations: { readOnlyHint: true } }, async input => {
            try {
                return { content: [{ type: 'text', text: JSON.stringify(await callback(input)) }] };
            } catch (error) {
                return { isError: true, content: [{ type: 'text', text: String(error.message ?? error) }] };
            }
        });
    }
    return server;
};

const body = async request => {
    const chunks = [];
    let size = 0;
    for await (const chunk of request) {
        size += chunk.length;
        if (size > LIMIT) {
            throw new Error('body too large');
        }
        chunks.push(chunk);
    }
    return JSON.parse(Buffer.concat(chunks).toString() || '{}');
};

const handle = async (request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', '*');
    response.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id');
    if (request.method === 'OPTIONS') {
        return response.writeHead(204).end();
    }
    if (new URL(request.url, 'http://localhost').pathname !== MCP_PATH) {
        return response.writeHead(404).end();
    }
    if (request.method !== 'POST') {
        return response.writeHead(405, { Allow: 'POST' }).end();
    }
    try {
        const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
        response.on('close', () => transport.close());
        await create().connect(transport);
        await transport.handleRequest(request, response, await body(request));
    } catch (error) {
        console.error(error);
        if (!response.headersSent) {
            response.writeHead(500, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify({ jsonrpc: '2.0', error: { code: -32603, message: 'Internal server error' }, id: null }));
        }
    }
};

if (MCP_STDIO === '1') {
    await create().connect(new StdioServerTransport());
} else {
    createServer(handle).listen(Number(MCP_PORT), MCP_ADDRESS, () => console.log(`[reflx-mcp] listening on http://localhost:${MCP_PORT}${MCP_PATH}`));
}
