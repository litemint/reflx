/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

// Makes the keys of a deployment: the proving key the engine uses and the verification key the host contract is built with.
// Usage:
//   npm run setup

import { execFileSync } from 'child_process';
import { randomBytes } from 'crypto';
import { createWriteStream, existsSync, mkdirSync, renameSync, rmSync, writeFileSync } from 'fs';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';
import { fileURLToPath } from 'url';
import { r1cs, zKey } from 'snarkjs';

const HERMEZ = 'https://circom.info';

const path = (relative) => fileURLToPath(new URL(relative, import.meta.url));
const run = (command, args) => execFileSync(command, args, { cwd: path('.'), stdio: 'inherit' });

if (existsSync(path('build/ranking.zkey'))) {
    console.error('Keys exist. New keys mean a new host contract: delete build/ranking.zkey to make them.');
    process.exit(1);
}

mkdirSync(path('build'), { recursive: true });
run('circom', ['ranking.circom', '--r1cs', '--wasm', '--O2', '-o', 'build']);

const { nConstraints, nPubInputs, nOutputs } = await r1cs.info(path('build/ranking.r1cs'));
const power = Math.ceil(Math.log2(nConstraints + nPubInputs + nOutputs + 1));
const name = `powersOfTau28_hez_final_${String(power).padStart(2, '0')}.ptau`;
if (!existsSync(path(`build/${name}`))) {
    console.log(`downloading ${name}`);
    const response = await fetch(`${HERMEZ}/${name}`);
    if (!response.ok) {
        throw new Error(`${name}: ${response.status}`);
    }
    await pipeline(Readable.fromWeb(response.body), createWriteStream(path(`build/${name}.part`)));
    renameSync(path(`build/${name}.part`), path(`build/${name}`));
}

await zKey.newZKey(path('build/ranking.r1cs'), path(`build/${name}`), path('build/ranking_0000.zkey'), console);
await zKey.contribute(path('build/ranking_0000.zkey'), path('build/ranking.zkey'), 'setup', randomBytes(32).toString('hex'), console);
rmSync(path('build/ranking_0000.zkey'));
writeFileSync(path('ranking_vkey.json'), `${JSON.stringify(await zKey.exportVerificationKey(path('build/ranking.zkey')), null, 1)}\n`);

run(process.execPath, ['keys.mjs']);
run(process.execPath, ['tests/ranking.mjs']);
process.exit(0);
