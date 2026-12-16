/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Runs one whole tournament on testnet and prints every transaction. The price question is answered by RedStone's BTC/USD feed.
// Usage:
//   HOST=C... RESOLVER=C... RECEIVER=G... ORGANIZER_SECRET=S... ATTESTOR_SECRET=S... node tests/tournament.js

import { createHash } from 'crypto';
import { Asset, Keypair, Networks } from '@stellar/stellar-sdk';
import { Host } from '../host.js';
import { Resolver } from '../resolver.js';
import { Ranking } from '../ranking.js';
import { Attestor } from '../attestor.js';
import { tape } from '../tape.js';
import { BUY } from '../market.js';

const network = { rpc: 'https://soroban-testnet.stellar.org', passphrase: Networks.TESTNET };
const { HOST, RESOLVER, RECEIVER, ORGANIZER_SECRET, ATTESTOR_SECRET } = process.env;
const FEED = 'CA4ANRUJLWRNEY6JT46LP2O7YM2R7HJWYWWIQUPW3WQEYXTV7GHIPC3L';

const BPS = 10_000n;
const PRIZE = 100_0000000n;
const PLACEMENTS = [3000, 2000, 1000];
const BUFFER = 120n;

// [participant, value, outcome backed on the price and on the manual question]
const participants = [
    [0x0102030405060708090a0b0c0d0e0f10n, 500n, [2, 1]],
    [0xf0e0d0c0b0a090807060504030201000n, 96207n, [2, 1]],
    [0x11111111111111111111111111111111n, 32279n, [1, 1]],
    [0x22222222222222222222222222222222n, 32279n, [2, 0]],
    [0x33333333333333333333333333333333n, 1n, [0, 3]],
    [0x44444444444444444444444444444444n, 0n, [3, 2]]
];
const STAKE = 100;

const organizer = Keypair.fromSecret(ORGANIZER_SECRET);
const attestor = new Attestor(Keypair.fromSecret(ATTESTOR_SECRET));
const host = await Host.connect(HOST, organizer, network);
const resolver = await Resolver.connect(RESOLVER, organizer, network);

const now = () => BigInt(Math.floor(Date.now() / 1000));
const until = async (time) => {
    while (now() < time) {
        await new Promise(resolve => setTimeout(resolve, 2000));
    }
};
const sha256 = text => createHash('sha256').update(text).digest();
const said = (step, { hash }, note = '') => console.log(`${step.padEnd(8)} https://stellar.expert/explorer/testnet/tx/${hash}${note && `  ${note}`}`);

const started = await host.start({
    organizer: organizer.publicKey(),
    attestor: attestor.key,
    token: Asset.native().contractId(network.passphrase),
    prize: PRIZE,
    placements: PLACEMENTS,
    grace: 3600n,
    rules: sha256('testnet rules')
});
const tournament = started.result;
said('start', started, `tournament ${tournament}, prize escrowed`);

const deadline = now() + 60n;
const post = async (address, text) => {
    const posted = await host.post(tournament, { outcomes: 4, deadline, buffer: BUFFER, resolver: address, content: sha256(text) });
    said('post', posted, `question ${posted.result}: ${text}`);
    return posted.result;
};
const price = await post(resolver.id, 'BTC price, answered by the feed');
const manual = await post(organizer.publicKey(), 'answered by the organizer');
const stuck = await post(RECEIVER, 'never answered, canceled');
said('set', await resolver.set(price, { feed: FEED, bounds: [30_000_00000000n, 60_000_00000000n, 90_000_00000000n], age: 86_400n }), 'price ranges bound to the feed');

await until(deadline + 8n);
for (const [index, question] of [price, manual].entries()) {
    said('seal', await host.seal(question, tape(participants.map(([id, , outcomes]) => [id, BUY, outcomes[index], STAKE]))), `question ${question}, tape hash committed`);
}

await until(deadline + BUFFER + 10n);
said('run', await resolver.run(price), `question ${price} resolved from the feed`);
said('resolve', await host.resolve(manual, 1), `question ${manual}`);
said('cancel', await host.cancel(stuck), `question ${stuck}`);

const ranking = await new Ranking(participants.map(([id, value]) => [id, value])).prove();
said('end', await host.end(tournament, ranking), `proof verified, root 0x${ranking.root.toString(16)} total ${ranking.total}`);

const first = ranking.place(0);
const claimed = await host.claim(tournament, RECEIVER, attestor.attest(host.id, tournament, first.participant, RECEIVER), first);
const paid = claimed.result;
const placed = BigInt(PLACEMENTS.reduce((sum, share) => sum + share, 0));
const expected = PRIZE * (BPS - placed) / BPS * first.value / ranking.total + PRIZE * BigInt(PLACEMENTS[0]) / BPS;
said('claim', claimed, `first place paid ${paid}, expected ${expected}`);
process.exit(paid === expected ? 0 : 1);
