/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Starts the engine. Everything comes from the environment:
//   RPC, PASSPHRASE, FEE         network
//   HOST, RESOLVER               deployed contracts
//   ORGANIZER_SECRET             signs the host and resolver calls
//   ATTESTOR_SECRET              signs the claims
//   KEY                          for HTTP callers
//   PORT, ADDRESS                127.0.0.1 without ADDRESS
//   STORE                        SQLite file

import { Keypair } from '@stellar/stellar-sdk';
import { Host } from './host.js';
import { Resolver } from './resolver.js';
import { Attestor } from './attestor.js';
import { Engine } from './engine.js';
import { Scheduler } from './scheduler.js';
import { Server } from './server.js';
import { SqliteStore } from './store/sqlite.js';

const names = ['RPC', 'PASSPHRASE', 'FEE', 'HOST', 'RESOLVER', 'ORGANIZER_SECRET', 'ATTESTOR_SECRET', 'KEY', 'PORT', 'STORE'];
const missing = names.filter(name => !process.env[name]);
if (missing.length) {
    throw new Error(`missing ${missing.join(', ')}`);
}
const { RPC, PASSPHRASE, FEE, HOST, RESOLVER, ORGANIZER_SECRET, ATTESTOR_SECRET, KEY, PORT, ADDRESS, STORE } = process.env;

const network = { rpc: RPC, passphrase: PASSPHRASE, fee: FEE };
const organizer = Keypair.fromSecret(ORGANIZER_SECRET);
const engine = await Engine.open({
    store: new SqliteStore(STORE),
    host: await Host.connect(HOST, organizer, network),
    resolver: await Resolver.connect(RESOLVER, organizer, network),
    attestor: new Attestor(Keypair.fromSecret(ATTESTOR_SECRET))
});

new Scheduler({ engine }).start();
console.log(`listening on ${await new Server({ engine, key: KEY }).listen(Number(PORT), ADDRESS || '127.0.0.1')}`);
