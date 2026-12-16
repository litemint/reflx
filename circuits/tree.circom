/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

pragma circom 2.1.9;

include "node_modules/circomlib/circuits/poseidon.circom";

template Leaf() {
    signal input id;
    signal input value;
    signal output out;
    component hasher = Poseidon(2);
    hasher.inputs[0] <== id;
    hasher.inputs[1] <== value;
    out <== hasher.out;
}

template Node() {
    signal input left;
    signal input leftSum;
    signal input right;
    signal input rightSum;
    signal output out;
    signal output sum;
    component hasher = Poseidon(4);
    hasher.inputs[0] <== left;
    hasher.inputs[1] <== leftSum;
    hasher.inputs[2] <== right;
    hasher.inputs[3] <== rightSum;
    out <== hasher.out;
    sum <== leftSum + rightSum;
}
