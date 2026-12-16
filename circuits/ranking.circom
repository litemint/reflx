/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

pragma circom 2.1.9;

include "node_modules/circomlib/circuits/bitify.circom";
include "node_modules/circomlib/circuits/comparators.circom";
include "tree.circom";

template Ranking(DEPTH) {
    var MAX_LEAVES = 1 << DEPTH;

    signal input root;
    signal input total;
    signal input id[MAX_LEAVES];
    signal input value[MAX_LEAVES];

    signal hash[2 * MAX_LEAVES - 1];
    signal sum[2 * MAX_LEAVES - 1];

    component range[MAX_LEAVES];
    component ordered[MAX_LEAVES - 1];
    component leaf[MAX_LEAVES];
    component node[MAX_LEAVES - 1];

    for (var i = 0; i < MAX_LEAVES; i++) {
        // GreaterEqThan(64) is only sound for inputs below 2^64.
        range[i] = Num2Bits(64);
        range[i].in <== value[i];
        leaf[i] = Leaf();
        leaf[i].id <== id[i];
        leaf[i].value <== value[i];
        hash[MAX_LEAVES - 1 + i] <== leaf[i].out;
        sum[MAX_LEAVES - 1 + i] <== value[i];
    }

    for (var i = 0; i < MAX_LEAVES - 1; i++) {
        ordered[i] = GreaterEqThan(64);
        ordered[i].in[0] <== value[i];
        ordered[i].in[1] <== value[i + 1];
        ordered[i].out === 1;
    }

    for (var i = MAX_LEAVES - 2; i >= 0; i--) {
        node[i] = Node();
        node[i].left <== hash[2 * i + 1];
        node[i].leftSum <== sum[2 * i + 1];
        node[i].right <== hash[2 * i + 2];
        node[i].rightSum <== sum[2 * i + 2];
        hash[i] <== node[i].out;
        sum[i] <== node[i].sum;
    }

    root === hash[0];
    total === sum[0];
}

component main {public [root, total]} = Ranking(9);
