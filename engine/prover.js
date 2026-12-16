/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Single thread: slower, but 1/5 memory.

import { groth16 } from 'snarkjs';

process.once('message', async ({ input, wasm, zkey }) => {
    const { proof } = await groth16.fullProve(input, wasm, zkey, undefined, undefined, { singleThread: true });
    process.send(proof, () => process.exit(0));
});
