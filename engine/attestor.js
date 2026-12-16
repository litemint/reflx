/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { createHash } from 'crypto';
import { Address } from '@stellar/stellar-sdk';

const VERSION = 1;

const hash = address => createHash('sha256').update(Address.fromString(address).toScVal().toXDR()).digest();

// Signs who may claim for a participant.
export class Attestor {
    #keypair;

    constructor(keypair) {
        this.#keypair = keypair;
    }

    get key() {
        return this.#keypair.rawPublicKey();
    }

    // Layout: [version:1][host:32][tournament:4][participant:16][receiver:32]
    // host and receiver are sha256 of the address as XDR.
    attest(host, tournament, participant, receiver) {
        const number = Buffer.alloc(4);
        number.writeUInt32BE(tournament);
        const body = Buffer.concat([
            Buffer.from([VERSION]),
            hash(host),
            number,
            Buffer.from(participant.toString(16).padStart(32, '0'), 'hex'),
            hash(receiver)
        ]);
        return Buffer.concat([body, this.#keypair.sign(body)]);
    }

    sign(receipt) {
        return Buffer.from(this.#keypair.sign(Buffer.from(`reflx receipt ${receipt}`)));
    }
}
