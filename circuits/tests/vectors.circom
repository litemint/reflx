/*
    Copyright (c) 2026 LITEMINT LLC

    This file is part of REFLX project.
    Licensed under the MIT License.
    Author: Fred Kyung-jin Rezeau (오경진 吳景振) <hello@kyungj.in>
*/

pragma circom 2.1.9;

include "../tree.circom";

template Vectors() {
    signal input a;
    signal input aValue;
    signal input b;
    signal input bValue;
    signal output leafA;
    signal output leafB;
    signal output node;
    signal output sum;

    component la = Leaf();
    component lb = Leaf();
    component parent = Node();

    la.id <== a;
    la.value <== aValue;
    lb.id <== b;
    lb.value <== bValue;
    parent.left <== la.out;
    parent.leftSum <== aValue;
    parent.right <== lb.out;
    parent.rightSum <== bValue;

    leafA <== la.out;
    leafB <== lb.out;
    node <== parent.out;
    sum <== parent.sum;
}

component main = Vectors();
