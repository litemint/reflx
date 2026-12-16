/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

import { contract, rpc, scValToNative, xdr } from '@stellar/stellar-sdk';

export class Contract {
    static #pending = new Map();

    #client;
    #server;
    #fee;

    constructor(id, account, client, fee) {
        this.id = id;
        this.account = account;
        this.#client = client;
        this.#fee = fee;
        this.#server = new rpc.Server(client.options.rpcUrl);
    }

    static async connect(id, keypair, network) {
        return new this(id, keypair.publicKey(), await contract.Client.from({
            contractId: id,
            rpcUrl: network.rpc,
            networkPassphrase: network.passphrase,
            publicKey: keypair.publicKey(),
            ...contract.basicNodeSigner(keypair, network.passphrase)
        }), network.fee);
    }

    send(method, params = {}) {
        const sent = (Contract.#pending.get(this.account) ?? Promise.resolve()).then(() => this.#send(method, params));
        Contract.#pending.set(this.account, sent.catch(() => {}));
        return sent;
    }

    async call(method, params) {
        return (await this.send(method, params)).result;
    }

    async #send(method, params) {
        const transaction = await contract.Client.invoke(this.#client, method, params, { fee: this.#fee });
        const { result, sendTransactionResponse } = await transaction.signAndSend();
        return { result: result?.unwrap ? result.unwrap() : result, hash: sendTransactionResponse.hash };
    }

    async read(name, ...ids) {
        const key = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(name), ...ids.map(id => xdr.ScVal.scvU32(id))]);
        const entry = await this.#server.getContractData(this.id, key, rpc.Durability.Persistent);
        return scValToNative(entry.val.value.val);
    }
}
