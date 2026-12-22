/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { createServer } from 'http';
import { createHash, timingSafeEqual } from 'crypto';
import { Refusal } from './engine.js';

const LIMIT = 64 * 1024;
const STREAMS = 1000;

const digest = text => createHash('sha256').update(text).digest();

// The engine over HTTP, JSON in and out. Public reads are open; an account's and the rest need "Authorization: Bearer <key>".
// The key belongs to the organizer's backend.
export class Server {
    #key;
    #engine;
    #routes;
    #server;

    constructor({ engine, key }) {
        this.#key = digest(key);
        this.#routes = [
            ['POST', '/tournaments', (_, settings) => engine.start(settings)],
            ['POST', '/tournaments/:tournament/price', ({ tournament }, { price }) => engine.reprice(tournament, price)],
            ['POST', '/tournaments/:tournament/questions', ({ tournament }, question) => engine.post(tournament, question)],
            ['POST', '/tournaments/:tournament/grants', ({ tournament }, { account, amount }) => engine.grant(tournament, account, amount)],
            ['POST', '/questions/:question/buys', ({ question }, { account, outcome, amount }) => engine.buy(question, account, outcome, amount)],
            ['POST', '/questions/:question/takes', ({ question }, { account, outcome, amount }) => engine.take(question, account, outcome, amount)],
            ['POST', '/questions/:question/resolve', ({ question }, { outcome }) => engine.resolve(question, outcome)],
            ['POST', '/questions/:question/cancel', ({ question }) => engine.cancel(question)],
            ['POST', '/tournaments/:tournament/claims', ({ tournament }, { account, receiver }) => engine.claim(tournament, account, receiver)],
            ['GET', '/tournaments/:tournament/accounts/:account', ({ tournament, account }) => engine.account(tournament, account), true],
            ['GET', '/tournaments', () => engine.tournaments()],
            ['GET', '/tournaments/:tournament', ({ tournament }) => engine.summary(tournament)],
            ['GET', '/tournaments/:tournament/questions', ({ tournament }) => engine.questions(tournament)],
            ['GET', '/tournaments/:tournament/standings', ({ tournament }) => engine.standings(tournament)],
            ['GET', '/tournaments/:tournament/latest', ({ tournament }) => engine.latest(tournament)],
            ['GET', '/questions/:question/history', ({ question }) => engine.history(question)],
            ['GET', '/questions/:question/tape', ({ question }) => engine.tape(question)]
        ].map(([method, path, handler, locked = method !== 'GET']) => ({
            method, handler, locked,
            pattern: new RegExp(`^${path.replace(':account', '(?<account>[^/]+)').replace(/:(\w+)/g, '(?<$1>\\d+)')}$`)
        }));
        this.#engine = engine;
        this.#server = createServer((request, response) => this.#handle(request, response));
    }

    listen(port, address) {
        return new Promise(resolve => this.#server.listen(port, address, () => resolve(this.#server.address().port)));
    }

    close() {
        this.#server.close();
        this.#server.closeAllConnections();
    }

    async #handle(request, response) {
        const send = (status, body) => {
            response.writeHead(status, { 'Content-Type': 'application/json' });
            response.end(JSON.stringify(body));
        };
        const [pathname] = request.url.split('?');
        const stream = request.method === 'GET' && pathname.match(/^\/tournaments\/(\d+)\/stream$/);
        if (stream) {
            if (this.#engine.listenerCount('change') >= STREAMS) {
                return send(503, { error: 'too many streams' });
            }
            return this.#stream(Number(stream[1]), request, response);
        }
        const route = this.#routes.find(({ method, pattern }) => method === request.method && pattern.test(pathname));
        if (!route) {
            return send(404, { error: 'not found' });
        }
        const { locked } = route;
        if (locked && !this.#allowed(request)) {
            return send(401, { error: 'key required' });
        }

        try {
            const params = Object.entries(pathname.match(route.pattern).groups ?? {}).map(([name, value]) => (
                [name, name === 'account' ? decodeURIComponent(value) : Number(value)]
            ));
            const result = await route.handler(Object.fromEntries(params), route.method === 'POST' ? await this.#body(request) : undefined);
            send(200, result ?? {});
        } catch (error) {
            if (error instanceof Refusal) {
                return send(400, { error: error.message });
            }
            console.error(error);
            send(500, { error: locked ? String(error.message ?? error) : 'failed' });
        }
    }

    // Server-sent events.
    #stream(tournament, request, response) {
        const forward = change => change.tournament === tournament && response.write(`data: ${JSON.stringify(change)}\n\n`);
        response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        response.write('\n');
        this.#engine.on('change', forward);
        request.on('close', () => this.#engine.off('change', forward));
    }

    #allowed(request) {
        const [scheme, key = ''] = (request.headers.authorization ?? '').split(' ');
        return scheme === 'Bearer' && timingSafeEqual(digest(key), this.#key);
    }

    async #body(request) {
        const chunks = [];
        let size = 0;
        for await (const chunk of request) {
            size += chunk.length;
            if (size > LIMIT) {
                throw new Refusal('body too large');
            }
            chunks.push(chunk);
        }
        try {
            return JSON.parse(Buffer.concat(chunks).toString() || '{}');
        } catch {
            throw new Refusal('body is not JSON');
        }
    }
}
