// hdl-netlist-shiftx.test.mjs -- the `$shiftx` cell of the netlist form (DS-7 step 0, HDL Design Studio roadmap §9.9: Yosys makes it of a
// part-select with a variable offset, `A[B +: W]`; Hazard3's CSR file has three, with a signed offset). The expected values of the CASES
// table are not the evaluator's own output: they were produced by running the `$shiftx` cell of Yosys's own simulation library
// (share/yosys/simlib.v, OSS CAD Suite 2026-10-07, as for test/hdl-netlist-divmod.test.mjs) under Icarus Verilog on constant inputs, one
// instance per row; simlib.v gives x for the bits of Y outside A, which the table records as 0, as the evaluator reads every x (349 of
// the 508 rows have such bits). Shapes: narrow ports, Hazard3's (A 64, 128 and 256 bits, a 32-bit signed offset, Y 32 bits), Y wider than
// 32 bits, A narrower than Y; offsets at the corners (0, 1, the last in range, just outside on either side, the extremes of B) and random.
// The offset is a 32-bit signed integer in simlib.v under Icarus and in Yosys's own `eval` (the own WebAssembly build, checked on
// 2026-11-26 for A = d07818ba with B = ffffffff unsigned and signed, B = 4 and B = -4): an unsigned 32-bit B of ffffffff is offset -1.
// Every row runs on the 32-bit Number path (rows whose ports are all 32 bits or fewer) and on the BigInt path (every row, `wide: true`).
// Rows: A_SIGNED B_SIGNED A_WIDTH B_WIDTH Y_WIDTH A(hex) B(hex) Y(hex).
// Copyright (c) 2026 Sajid Muhaimin Choudhury. Licensed under the Apache License, Version 2.0.
// Rights class: code.

import { test } from 'node:test';
import assert from 'node:assert/strict';

import { Evaluator } from '../src/hdl/evaluator.js';
import { validate, CELL_TYPES, outputPortsOf } from '../src/hdl/netlist.js';

const bin = (n, w = 32) => n.toString(2).padStart(w, '0');
const hex = (h) => BigInt(`0x${h}`);

function oneCell(row) {
  let next = 2;
  const mod = { attributes: {}, ports: {}, cells: {}, netnames: {} };
  const wire = (name, width, dir) => { const bits = Array.from({ length: width }, () => next++); mod.netnames[name] = { hide_name: 0, bits, attributes: {} }; mod.ports[name] = { direction: dir, bits }; return bits; };
  const conns = { A: wire('a', row.aw, 'input'), B: wire('b', row.bw, 'input'), Y: wire('y', row.yw, 'output') };
  const port_directions = Object.fromEntries(Object.keys(conns).map((p) => [p, outputPortsOf('$shiftx').includes(p) ? 'output' : 'input']));
  mod.cells.dut = { hide_name: 0, type: '$shiftx', parameters: { A_SIGNED: bin(row.as), B_SIGNED: bin(row.bs), A_WIDTH: bin(row.aw), B_WIDTH: bin(row.bw), Y_WIDTH: bin(row.yw) }, attributes: {}, port_directions, connections: conns };
  return { creator: 'test', modules: { top: mod } };
}

const CASES = `0 0 32 5 8 174626 0 26
0 0 32 5 8 f2adbbaf 1 d7
0 0 32 5 8 fed75123 18 fe
0 0 32 5 8 8a94501a 1f 1
0 0 32 5 8 12751a71 f ea
0 0 32 5 8 96573f6c 1a 25
0 0 32 5 8 46ea7191 b 4e
0 0 32 5 8 13d2ea5d c 2e
1 0 32 5 8 268a56bc 0 bc
1 0 32 5 8 e7e1f2d2 1 69
1 0 32 5 8 eec01fef 18 ee
1 0 32 5 8 4a8ca751 1f 0
1 0 32 5 8 12bbe422 f 77
1 0 32 5 8 a9cdf49d 11 e6
1 0 32 5 8 fc95b972 1e 3
0 1 32 5 8 8d219e6f 0 6f
0 1 32 5 8 63680239 1 1c
0 1 32 5 8 6cd666e 1f dc
0 1 32 5 8 ea1e9eae 19 0
0 1 32 5 8 a30b2b 18 0
0 1 32 5 8 590d22c8 17 0
0 1 32 5 8 57dfd022 10 0
0 1 32 5 8 16a31f2f f 46
0 1 32 5 8 dd9e740c 1b 80
1 1 32 5 8 e6cb9168 0 68
1 1 32 5 8 83db87b 1 3d
1 1 32 5 8 59627ba2 1f 44
1 1 32 5 8 d4d02589 19 80
1 1 32 5 8 dc4cda99 18 0
1 1 32 5 8 a4e4fbd6 17 0
1 1 32 5 8 485ae539 10 0
1 1 32 5 8 8b4427a7 f 88
1 1 32 5 8 f9a8cf9f 3 f3
1 1 32 5 8 eb30a9f2 d 85
1 1 32 5 8 3fdc4855 c c4
0 0 32 6 8 960739b8 0 b8
0 0 32 6 8 57302520 1 90
0 0 32 6 8 211591aa 18 21
0 0 32 6 8 f7339f7a 1f 1
0 0 32 6 8 1f4f3f94 20 0
0 0 32 6 8 ef05ba8a 21 0
0 0 32 6 8 52ce02a0 3f 0
0 0 32 6 8 c1d3364d 12 74
0 0 32 6 8 44427dc0 11 21
0 0 32 6 8 74b57f9d 15 a5
1 0 32 6 8 643e98dc 0 dc
1 0 32 6 8 538d2a8e 1 47
1 0 32 6 8 2d4eade0 18 2d
1 0 32 6 8 e6a8e2b9 1f 1
1 0 32 6 8 a5084706 20 0
1 0 32 6 8 10f2efb2 21 0
1 0 32 6 8 ed95af30 3f 0
1 0 32 6 8 5603e229 12 80
1 0 32 6 8 629c364a 9 1b
1 0 32 6 8 6ef58860 c 58
0 1 32 6 8 f21c39b7 0 b7
0 1 32 6 8 d0768762 1 b1
0 1 32 6 8 13c222cf 18 13
0 1 32 6 8 a4e6c942 1f 1
0 1 32 6 8 c4184305 3f a
0 1 32 6 8 43682219 39 80
0 1 32 6 8 a24f100c 38 0
0 1 32 6 8 4998b54b 37 0
0 1 32 6 8 b90ea0b3 20 0
0 1 32 6 8 ce0631df 1c c
0 1 32 6 8 f876de1 10 87
1 1 32 6 8 b5887e50 0 50
1 1 32 6 8 f2064d51 1 a8
1 1 32 6 8 4e226067 18 4e
1 1 32 6 8 47feaf70 1f 0
1 1 32 6 8 d00c2978 3f f0
1 1 32 6 8 f1437ec9 39 80
1 1 32 6 8 4dd82104 38 0
1 1 32 6 8 76e83af8 37 0
1 1 32 6 8 47574643 20 0
1 1 32 6 8 5c71400c 10 71
1 1 32 6 8 fa6fbcb4 5 e5
1 1 32 6 8 b2de7348 f bc
0 0 16 4 4 fc05 0 5
0 0 16 4 4 add8 1 c
0 0 16 4 4 599f c 5
0 0 16 4 4 c858 f 1
0 0 16 4 4 78f0 7 1
0 0 16 4 4 8d6d 3 d
0 0 16 4 4 98d7 b 3
0 0 16 4 4 31e5 6 7
1 0 16 4 4 17ef 0 f
1 0 16 4 4 17ed 1 6
1 0 16 4 4 b4fc c b
1 0 16 4 4 70ef f 0
1 0 16 4 4 297 7 5
1 0 16 4 4 4afe 8 a
1 0 16 4 4 1e16 e 0
0 1 16 4 4 59e7 0 7
0 1 16 4 4 baa 1 5
0 1 16 4 4 f3b0 f 0
0 1 16 4 4 d965 d 8
0 1 16 4 4 5f38 c 0
0 1 16 4 4 5443 b 0
0 1 16 4 4 a049 8 0
0 1 16 4 4 10d7 7 1
0 1 16 4 4 9759 3 b
1 1 16 4 4 927f 0 f
1 1 16 4 4 15e2 1 1
1 1 16 4 4 84a3 f 6
1 1 16 4 4 acc9 d 8
1 1 16 4 4 e8d6 c 0
1 1 16 4 4 6ae b 0
1 1 16 4 4 ff2a 8 0
1 1 16 4 4 3c67 7 8
0 0 8 4 3 b5 0 5
0 0 8 4 3 4d 1 6
0 0 8 4 3 73 5 3
0 0 8 4 3 ff 7 1
0 0 8 4 3 96 8 0
0 0 8 4 3 8a 9 0
0 0 8 4 3 23 f 0
0 0 8 4 3 32 6 0
0 0 8 4 3 b d 0
0 0 8 4 3 97 b 0
1 0 8 4 3 ba 0 2
1 0 8 4 3 41 1 0
1 0 8 4 3 96 5 4
1 0 8 4 3 78 7 0
1 0 8 4 3 f9 8 0
1 0 8 4 3 d2 9 0
1 0 8 4 3 69 f 0
1 0 8 4 3 3c c 0
1 0 8 4 3 b3 d 0
0 1 8 4 3 42 0 2
0 1 8 4 3 74 1 2
0 1 8 4 3 e1 5 7
0 1 8 4 3 81 7 1
0 1 8 4 3 5f f 6
0 1 8 4 3 22 e 0
0 1 8 4 3 d7 d 0
0 1 8 4 3 1b c 0
0 1 8 4 3 25 8 0
0 1 8 4 3 a7 b 0
1 1 8 4 3 80 0 0
1 1 8 4 3 a1 1 0
1 1 8 4 3 1e 5 0
1 1 8 4 3 aa 7 1
1 1 8 4 3 ad f 2
1 1 8 4 3 df e 4
1 1 8 4 3 1d d 0
1 1 8 4 3 b0 c 0
1 1 8 4 3 e8 8 0
1 1 8 4 3 22 6 0
1 1 8 4 3 d1 b 0
0 0 32 32 32 5e842120 0 5e842120
0 0 32 32 32 8ea9c270 1 4754e138
0 0 32 32 32 6a14b963 1f 0
0 0 32 32 32 5a2c581f 20 0
0 0 32 32 32 f4d5c188 21 0
0 0 32 32 32 d07818ba ffffffff a0f03174
0 0 32 32 32 be8910ad 7fffffff 0
0 0 32 32 32 f032283 1a 3
0 0 32 32 32 13d926a 28 0
0 0 32 32 32 dd61f192 42 0
1 0 32 32 32 f2e96bc7 0 f2e96bc7
1 0 32 32 32 2dad65ef 1 16d6b2f7
1 0 32 32 32 a3086987 1f 1
1 0 32 32 32 69230dfb 20 0
1 0 32 32 32 1b115f15 21 0
1 0 32 32 32 2e8f0aec ffffffff 5d1e15d8
1 0 32 32 32 358f4da5 7fffffff 0
1 0 32 32 32 5b4bf4b8 b b697e
1 0 32 32 32 9e402c96 43 0
1 0 32 32 32 e1868e9f 37 0
0 1 32 32 32 e5296080 0 e5296080
0 1 32 32 32 ee19879c 1 770cc3ce
0 1 32 32 32 3a775c9 1f 0
0 1 32 32 32 4eda4b86 20 0
0 1 32 32 32 f2fb8233 21 0
0 1 32 32 32 d509cecd ffffffff aa139d9a
0 1 32 32 32 76d30c05 ffffffe1 80000000
0 1 32 32 32 fd27522c ffffffe0 0
0 1 32 32 32 fb39ea3d ffffffdf 0
0 1 32 32 32 9bb0942 80000000 0
0 1 32 32 32 7afcdc6b 7fffffff 0
0 1 32 32 32 cf4856b3 41 0
0 1 32 32 32 7654dbfc 1d 3
0 1 32 32 32 484e8049 2b 0
1 1 32 32 32 4affa321 0 4affa321
1 1 32 32 32 6de051ec 1 36f028f6
1 1 32 32 32 9c61a242 1f 1
1 1 32 32 32 ad1f7c96 20 0
1 1 32 32 32 133e27d0 21 0
1 1 32 32 32 2f4dca72 ffffffff 5e9b94e4
1 1 32 32 32 567bef13 ffffffe1 80000000
1 1 32 32 32 58aac13f ffffffe0 0
1 1 32 32 32 11290e59 ffffffdf 0
1 1 32 32 32 2ca4f328 80000000 0
1 1 32 32 32 eaf4e348 7fffffff 0
1 1 32 32 32 a526d8c6 a 2949b6
1 1 32 32 32 b9fadcf9 d 5cfd6
1 1 32 32 32 aed434ab 3a 0
0 0 64 32 32 8997d4eddc983001 0 dc983001
0 0 64 32 32 a7943eaf1243e068 1 8921f034
0 0 64 32 32 5928be0528781f6f 20 5928be05
0 0 64 32 32 51a4f5b393ef1751 3f 0
0 0 64 32 32 c796b9eb2d4cb57a 40 0
0 0 64 32 32 1ad964d105d1e67e 41 0
0 0 64 32 32 a8cc4b9bfe28a1f0 ffffffff fc5143e0
0 0 64 32 32 983b6754165853c4 7fffffff 0
0 0 64 32 32 1f0062a66ee23abc 29 f8031
0 0 64 32 32 529d324479c1ca8c 62 0
1 0 64 32 32 a9d0b8e92ce5e929 0 2ce5e929
1 0 64 32 32 f6ae60d36775366f 1 b3ba9b37
1 0 64 32 32 adfacf786c37aca9 20 adfacf78
1 0 64 32 32 ad6f6bd076a31b32 3f 1
1 0 64 32 32 514d4b6d42bc309a 40 0
1 0 64 32 32 d619a869fc3278dd 41 0
1 0 64 32 32 de40fade818bc583 ffffffff 3178b06
1 0 64 32 32 eeb60108e2701033 7fffffff 0
1 0 64 32 32 b182229bfc75de23 42 0
1 0 64 32 32 afb643a94ff63613 4e 0
1 0 64 32 32 248062089fa95948 31 1240
0 1 64 32 32 53ae16a4ee12c9b6 0 ee12c9b6
0 1 64 32 32 2d480cbabe211d39 1 5f108e9c
0 1 64 32 32 d06dc6e8b7340075 20 d06dc6e8
0 1 64 32 32 ed26c42c7eaea4b0 3f 1
0 1 64 32 32 ad8e5c2c81c8815d 40 0
0 1 64 32 32 a0d43b52a7760a09 41 0
0 1 64 32 32 55865646d073792d ffffffff a0e6f25a
0 1 64 32 32 8f99ba377695e5c1 ffffffe1 80000000
0 1 64 32 32 808e252a33fcd58 ffffffe0 0
0 1 64 32 32 726bbd599c17a613 ffffffdf 0
0 1 64 32 32 c8c43fd9bdd36899 80000000 0
0 1 64 32 32 77dc5ba2a8d83086 7fffffff 0
0 1 64 32 32 aa8e28b769a4db36 30 aa8e
0 1 64 32 32 ae0da4799c87101b 9 3cce4388
0 1 64 32 32 dd8287f24ad3ae38 2d 6ec14
1 1 64 32 32 ec72090106ebd362 0 6ebd362
1 1 64 32 32 7f52e00c071d8aa8 1 38ec554
1 1 64 32 32 d22f2cab493d4505 20 d22f2cab
1 1 64 32 32 2f0458f5c0f0b9b6 3f 0
1 1 64 32 32 e7e3b900274ff5f8 40 0
1 1 64 32 32 51a97dab88bddd41 41 0
1 1 64 32 32 d8497a89bd987605 ffffffff 7b30ec0a
1 1 64 32 32 11359d91141c01a5 ffffffe1 80000000
1 1 64 32 32 29a57006f27a7692 ffffffe0 0
1 1 64 32 32 441001cc731b8954 ffffffdf 0
1 1 64 32 32 3ada5ebbc11dd8d8 80000000 0
1 1 64 32 32 fb5caf9250adc19d 7fffffff 0
1 1 64 32 32 6c555af9bb75c065 34 6c5
1 1 64 32 32 12406057264936fc 42 0
1 1 64 32 32 dc92e92cd71b6132 18 92e92cd7
0 0 128 32 32 68c9c07d94d4fe52be02edcf34e5a8d0 0 34e5a8d0
0 0 128 32 32 e2d26e185b7266cd8fefb7e4480f4bde 1 2407a5ef
0 0 128 32 32 1d6ca498cdcf234b04cdfbf24d360b90 60 1d6ca498
0 0 128 32 32 484fe204c18b759b9fe408eb603ec87 7f 0
0 0 128 32 32 2266ebea63304b8a4ffc1473f356c380 80 0
0 0 128 32 32 c30435bd5a1c9230d945c4df1c615887 81 0
0 0 128 32 32 5c23396a5d9ab9704f8700b8f3c55be4 ffffffff e78ab7c8
0 0 128 32 32 171a55aa1ff93453b8802cb85ac2f94d 7fffffff 0
0 0 128 32 32 5932e8c0067e5696b8a33334e84854dd 93 0
0 0 128 32 32 cc1a99f2522e06c9985c52e98177b075 1b b8a5d30
0 0 128 32 32 5e05b175163fdd1bafba41bd7bb65a60 71 2f02
1 0 128 32 32 4210db8a3a79c3ca10ea5f0f07ad103a 0 7ad103a
1 0 128 32 32 5ec3320a1eddc8ae7453a5167557507a 1 3aaba83d
1 0 128 32 32 7c925ce9bca34f6e597f8efe28cfa72b 60 7c925ce9
1 0 128 32 32 3cb97a4e06726e52517537d5d6e38aae 7f 0
1 0 128 32 32 608b89a576cbecaa1c43a5926de6c576 80 0
1 0 128 32 32 b52802d7419d9d2bb411d374265b0e3a 81 0
1 0 128 32 32 46e57fef5a7856561f944fa61b25b5ae ffffffff 364b6b5c
1 0 128 32 32 23a7d3e86e4d095b265e9451ca058703 7fffffff 0
1 0 128 32 32 dade61fe19f593fb6642b839e28d5fa5 7c d
1 0 128 32 32 45f5da44cbc93466e21f2390cad4fb4e 85 0
1 0 128 32 32 405a78f5522b4fbb238b9cd32919865a 83 0
0 1 128 32 32 d3ed9675121063e3f3a75faa56ae6f49 0 56ae6f49
0 1 128 32 32 dde2e69d5a368460ffe7e9034543da64 1 a2a1ed32
0 1 128 32 32 a8d892708dce93ad676001a7a711c6a5 60 a8d89270
0 1 128 32 32 b577794e921fe62a5cd91d9e84f285b 7f 0
0 1 128 32 32 b60c6223a08daca60176d5451152d86 80 0
0 1 128 32 32 d241ed7f3d7dffdce869bbd5673571f0 81 0
0 1 128 32 32 f080458d619500e9dd56342012212b88 ffffffff 24425710
0 1 128 32 32 6e5cda4bf24ddbb6c7ef8e67fe02ab35 ffffffe1 80000000
0 1 128 32 32 749cfb1947db69407a80599957add8e1 ffffffe0 0
0 1 128 32 32 5c4eef32ba51a63993953f21940a7226 ffffffdf 0
0 1 128 32 32 e16846534db00683ccead18eb4b51326 80000000 0
0 1 128 32 32 4eddd31f158e8ed56bb5af5adde802c2 7fffffff 0
0 1 128 32 32 405a7ec46098caa264bbfb0f63776140 3b 1319544c
0 1 128 32 32 62a8a25b2275aeefd9c221f1ffddd9a5 17 8443e3ff
0 1 128 32 32 1129282d369d57b8132118a2aa9cdc6a 70 1129
1 1 128 32 32 33522c5e627ce0aa182345a1ef94204f 0 ef94204f
1 1 128 32 32 f3da96b61709cf02b26f8614ade33172 1 56f198b9
1 1 128 32 32 74018c0b50b3903109d342d5808cc030 60 74018c0b
1 1 128 32 32 3b9a22e9ea133d113aef9fbdf59917ab 7f 0
1 1 128 32 32 daa1b50c0f34a98e019b55de87209c4a 80 0
1 1 128 32 32 814d9b996cd7a0df636b42a06c08228c 81 0
1 1 128 32 32 43e2fa2b2c468db35fe6d57775eaf246 ffffffff ebd5e48c
1 1 128 32 32 38be051ef05e42dc4c7bd24588551b78 ffffffe1 0
1 1 128 32 32 56a42c5c28128b63b1d121f4fbaa9b10 ffffffe0 0
1 1 128 32 32 8c543cef128c515c7104314ab6d77cab ffffffdf 0
1 1 128 32 32 9d56b6726812ea92920e5c1472f2f86b 80000000 0
1 1 128 32 32 132463e6cf0b55fceda71d783882a47e 7fffffff 0
1 1 128 32 32 bf2809ad7ce81709c46d66787445650a 1b 8daccf0e
1 1 128 32 32 782eee3b82033728269289fe7da322c3 39 19b9413
1 1 128 32 32 c3b7fbe4f5e8a7ee5e862f9418d2452f c f9418d24
0 0 256 32 32 6a3ee573a843edec6a49afb3fd63924669aabd8b280473d4fb9b73a317afbbae 0 17afbbae
0 0 256 32 32 82b047996432ce4452cb87dc04393d9956c823e3cc9a50c2f3af2beb648b195b 1 b2458cad
0 0 256 32 32 fb4e67706a732ea338295f253ab7a85b45ce858499626f41be9c1df0c22775b8 e0 fb4e6770
0 0 256 32 32 ddaf10085e60974c35e41568d35a32ebbe727b02511f0b7ae9c5085dc3afe8a0 ff 1
0 0 256 32 32 bed5c4ff121d9767cd82cd9f3ce05996e9ce8f45b0911a0da9e9c72bca6ff43f 100 0
0 0 256 32 32 148b8df2a40390b84086cb4f9fb2dcbdc527c197ba1a9bc6872f4c54cf0edc9a 101 0
0 0 256 32 32 73f4cafd1c2d962953e63d282e782dc8f48d791f335d8723b92d03ebc38a1268 ffffffff 871424d0
0 0 256 32 32 a8a9988daa9d7f9a6dd09b8a5bdd78aeba782afd90042be1f12ac726bfc8eaa8 7fffffff 0
0 0 256 32 32 4d51e2e5f3d030a7c76c92dc7371bb51d6ac3df826d523a8dc447f7decb6df71 c1 f9e81853
0 0 256 32 32 8c12bb6fa7a0b2785d9012998a63bb3bebd3d8314dbef3f1da29fb7250a23603 a0 5d901299
0 0 256 32 32 60ab71f73af35bd39f6a0224d0b30e1cfed5578eda2f214da976a271b499ecd0 112 0
1 0 256 32 32 6b1ff2a9b5f018fe2ca8c5392cf1aacdf6490c81c56e932477c4b735ca02aa37 0 ca02aa37
1 0 256 32 32 cd5eb927897eaf80ff18666ae3bcfd264f6a4274a09a2e5cea2bdd183c19998c 1 1e0cccc6
1 0 256 32 32 8f2cc23aac5e1afa480e092fd80d0c0947bdf5ad0c8f8ae4b4ada6575530d75a e0 8f2cc23a
1 0 256 32 32 2372eb8f8820ecb49a7a077e3c384a0226c3efde62fd2f990ff6d264fa1ab86f ff 0
1 0 256 32 32 a88db00235ef31afc16f4c3ba6d126560e976585a34c119a53406528be65a54e 100 0
1 0 256 32 32 8b3f71821b917339eb3bfa263f0e7e89fdb4fade6c28c3393490f501cf3217c4 101 0
1 0 256 32 32 a83b8351619ba3a4443e9c72afe7fa2b191e57dc93893763be12ae8c4ef63a5 ffffffff 89dec74a
1 0 256 32 32 70dc798b5ed1b08bc5200f834b1c9f940b9e7f299082715db64f41c6cd21f817 7fffffff 0
1 0 256 32 32 7e6d524d0592a7514b5395807adc3b5b48d63beead72c4dad8385e600241a9dd 75 e1dada46
1 0 256 32 32 dcadec88fad155bb5537bfbb183d3b7268166fc5c997da0efac4793f50b793bf 9b a6f7f763
1 0 256 32 32 90ec488369c9fff83b1de34200277454234f69edd75883dc02c4c56846a75ed6 6d a2a11a7b
0 1 256 32 32 30e0ea9e532ce6a2168276cf748d906f7bb3c0534d0866da3b94e633b7f8da0f 0 b7f8da0f
0 1 256 32 32 173c15ee8e743451b084ecfcb55a3a76db33dce105c6aceca54a12e79bd4b4a7 1 cdea5a53
0 1 256 32 32 56478e5853aa0c492ba5ae5ebca3de2d8691b7bee9ad3f5d371e7cb925b27aee e0 56478e58
0 1 256 32 32 193118d787e6efd02c7730e2ef3e38f3f78ba748e6d748ac04285b056176e5e ff 0
0 1 256 32 32 d46a1804174b12016422ea9916ee9f3d71ec371a0b394d1797ac3b9817f28bdc 100 0
0 1 256 32 32 fc529d69b3bc2f6186be8cd33d33d9b15c8aeb625a11dfd7bed4e8d07a30a591 101 0
0 1 256 32 32 cf572e571813ea1f56754a63293b0e793f687d3ec09d1388e60701925002b856 ffffffff a00570ac
0 1 256 32 32 4a48243cb4d5f6bd3caf7c823826f7abfe9e76ea847e89056a182a097926b839 ffffffe1 80000000
0 1 256 32 32 1d4816890fed514bdd4382a0a7bbbe9405bd2c0a0ce4474c2d2f19c7973fe83b ffffffe0 0
0 1 256 32 32 4f89c122a8583ae02f14fe82a919204a10fbf61622cfa7cdfed67224ecbe11e5 ffffffdf 0
0 1 256 32 32 3f2c7b552d91212f9c3adb64453d361bc87e940490d57b5b0c156cfe821ae474 80000000 0
0 1 256 32 32 6f6022d51106269f7616df8c9d7fee564bd5c52e75b3fde9c123fbe6b896edb6 7fffffff 0
0 1 256 32 32 db4136f54885089ef6185d8a05f99fcabd9e33727d6a0b347306aeda0c6c5e48 b1 844f7b0c
0 1 256 32 32 b65259fde9deac7560379f3dec8a93e67420c124cfc431536239713c4e62ef7a 90 9f3dec8a
0 1 256 32 32 80fe5252609177280ed50513cfebd19fb409370bc1476c085e16644750dd6e2b 61 da049b85
1 1 256 32 32 dcbbe9fb55ed660d933a39aaea9d239d8ed48be98ba7254e9c992846133b2329 0 133b2329
1 1 256 32 32 cfe3637f4c3a53b9ca4641a0c1f9050c8b12dcc93bdf488eb541c797911ffe19 1 c88fff0c
1 1 256 32 32 5df36e4ba06c5ef25a5f14d09ff4ab93d01b49684528ca5956113dabd2168599 e0 5df36e4b
1 1 256 32 32 459273d87bc38de7cf16a084e53613a5c27b0219b4103cfeb1ab56833778dc96 ff 0
1 1 256 32 32 2b56c0b733176584d4a1d273af2407fee619edecfd82793e96fc0d5576c7b3ac 100 0
1 1 256 32 32 4295ab8f1a2f7cb3be947e7eb999052025fade3e690b416d7289dc4d9b4b7bf7 101 0
1 1 256 32 32 1f3ef75df528135c325232d8da4b73c11777736cd5cd377ddfae8bb10b623fdd ffffffff 16c47fba
1 1 256 32 32 62fe5b2dac5f6a02dfc0a7dfb2063a95b4f4062db741b758e8757f9bfb73c157 ffffffe1 80000000
1 1 256 32 32 fb6f95bc2f8f72d668199dc6714314e9de16ec028287beef42dd0e899aee53e0 ffffffe0 0
1 1 256 32 32 dca8eb054c031ccce2cf05f94e17a6946a21108718b1958c3b0308832da3b50 ffffffdf 0
1 1 256 32 32 4f24959301a66dffd1ad53f6a3c840df723ed31151d52f29e5856a6ddf88b77e 80000000 0
1 1 256 32 32 18ff5ddc6892cefacec81f2cc29a83dce91eb7a947b62720f89d871f6f45f058 7fffffff 0
1 1 256 32 32 c12a8886b295e77b356186c7e5f8dd0b6eb5f8ba822b71f04a53394d9bd02bbe cc 886b295e
1 1 256 32 32 cd9dba7a919cbe15b5f58ae1d51708c6582bbfeddec4b20f75a63659977a13fb 35 25907bad
1 1 256 32 32 2cece03bae4348f594cbf744622a3d01b41db8a5cb9eb6a0e0aa9b41208a2573 4a 2972e7ad
0 0 96 8 40 c86bbb3bdaeb49b5f1be7482 0 b5f1be7482
0 0 96 8 40 692aa1f2430471225e9c131d 1 912f4e098e
0 0 96 8 40 3cee58c14d09b9fa9f8b1078 38 3cee58c14d
0 0 96 8 40 5b733308729192660936647a 5f 0
0 0 96 8 40 7bbc7604f092f1d09f579da1 60 0
0 0 96 8 40 6c69bd0dcbd6c1535aed1bfa 61 0
0 0 96 8 40 ec41005d0998b03222ce2dc9 ff 0
0 0 96 8 40 e27ca252839c67a645120978 7f 0
0 0 96 8 40 1bd69ee7d2fa3439b0edf069 2 e6c3b7c1a
0 0 96 8 40 c83402bd233bbecc94946a2 12 8ceefb3252
0 0 96 8 40 a83e44ad8a85773cf4445f68 23 95b150aee7
1 0 96 8 40 a1962141b41dcbd2acb487b3 0 d2acb487b3
1 0 96 8 40 dbef7c98940e4187d278405e 1 c3e93c202f
1 0 96 8 40 85b9067f1a38b3b8bbf0b266 38 85b9067f1a
1 0 96 8 40 11e8e3bbcb3dc1500ba02c44 5f 0
1 0 96 8 40 13c6ff93392149fcbe6f2bf4 60 0
1 0 96 8 40 ad503fdd4460dfb64aabc8a9 61 0
1 0 96 8 40 b6a8d29b38da76f9ffd29b88 ff 0
1 0 96 8 40 9a9067334cf91a8733877826 7f 0
1 0 96 8 40 cb5a043782cd2d6758bfcd08 6c 0
1 0 96 8 40 fc513d5681eea532f0489af9 4f 1f8a2
1 0 96 8 40 aafe56ba122555b3a48985cb 2e f95ae84895
0 1 96 8 40 b1ebe21490f25d3e9e86c1a7 0 3e9e86c1a7
0 1 96 8 40 9ed2563f2926904878899cc0 1 243c44ce60
0 1 96 8 40 cc261e6e226a390b56ae5a95 38 cc261e6e22
0 1 96 8 40 a199ddcd16305e9cf290eafb 5f 1
0 1 96 8 40 610c725a72795df9de262b7d 60 0
0 1 96 8 40 ef34bd3fe66072c307affad9 61 0
0 1 96 8 40 84f9044de23008726aff4fb6 ff e4d5fe9f6c
0 1 96 8 40 9486f82343e9238f2a6e38d5 d9 8000000000
0 1 96 8 40 17550ff3e7c086123bd501a2 d8 0
0 1 96 8 40 319dcb422fe07b4663cda066 d7 0
0 1 96 8 40 95773f297a2f123d964c2838 80 0
0 1 96 8 40 93d949594ec8010d20d6ea60 7f 0
0 1 96 8 40 1dbb67af24a1a678e4b4b020 6e 0
0 1 96 8 40 cc3a91bc1854932458995e08 1e f061524c91
0 1 96 8 40 8270d7855da858765fa689fa 2e c35e1576a1
1 1 96 8 40 91a85d9d83005e5893f85937 0 5893f85937
1 1 96 8 40 6668fb37cacd15efd96da290 1 f7ecb6d148
1 1 96 8 40 cae2e8d5d66c90e58cad1b0 38 cae2e8d5d
1 1 96 8 40 ed6c934ed29a0b74e682ac72 5f 1
1 1 96 8 40 456aa77ba1278c4c9fa8f54c 60 0
1 1 96 8 40 357aa92963c63a4e213c3899 61 0
1 1 96 8 40 f2b8e4c46a9cd44e6ba899c6 ff 9cd751338c
1 1 96 8 40 37368154861380d02a226954 d9 0
1 1 96 8 40 48aa850e7588600a0492299a d8 0
1 1 96 8 40 22a6c304d98b69dc1962686b d7 0
1 1 96 8 40 a532d226167ac94fa201f287 80 0
1 1 96 8 40 93b86ecf25f52b6311bbde3d 7f 0
1 1 96 8 40 2920b454dedf32925259fe1f 65 0
1 1 96 8 40 975610d912f606eccaef5ba1 10 f606eccaef
1 1 96 8 40 adbe1c6cfde87891fcee559f 5d 5
0 0 12 5 20 640 0 640
0 0 12 5 20 b6f 1 5b7
0 0 12 5 20 99b b 1
0 0 12 5 20 d52 c 0
0 0 12 5 20 c30 d 0
0 0 12 5 20 f37 1f 0
0 0 12 5 20 c54 f 0
0 0 12 5 20 1e7 15 0
0 0 12 5 20 ebb 1c 0
1 0 12 5 20 36e 0 36e
1 0 12 5 20 f61 1 7b0
1 0 12 5 20 91a b 1
1 0 12 5 20 5f9 c 0
1 0 12 5 20 cbd d 0
1 0 12 5 20 3a5 1f 0
1 0 12 5 20 bd7 f 0
1 0 12 5 20 81 17 0
0 1 12 5 20 999 0 999
0 1 12 5 20 bef 1 5f7
0 1 12 5 20 17b 18 17b00
0 1 12 5 20 78c b 0
0 1 12 5 20 8c5 c 0
0 1 12 5 20 a56 d 0
0 1 12 5 20 bd0 1f 17a0
0 1 12 5 20 8a4 10 40000
0 1 12 5 20 871 f 0
0 1 12 5 20 35f 14 5f000
0 1 12 5 20 b9f 4 b9
1 1 12 5 20 6dc 0 6dc
1 1 12 5 20 8cb 1 465
1 1 12 5 20 34c 18 34c00
1 1 12 5 20 72d b 0
1 1 12 5 20 924 c 0
1 1 12 5 20 773 d 0
1 1 12 5 20 6ab 1f d56
1 1 12 5 20 fcd 10 d0000
1 1 12 5 20 e4b f 0
1 1 12 5 20 64e 9 3
1 1 12 5 20 1af 7 3
1 1 12 5 20 aa1 1b 15420
0 0 1 3 1 0 0 0
0 0 1 3 1 0 1 0
0 0 1 3 1 1 2 0
0 0 1 3 1 1 7 0
0 0 1 3 1 1 3 0
0 0 1 3 1 0 4 0
1 0 1 3 1 0 0 0
1 0 1 3 1 0 1 0
1 0 1 3 1 1 2 0
1 0 1 3 1 0 7 0
1 0 1 3 1 0 3 0
1 0 1 3 1 1 4 0
0 1 1 3 1 0 0 0
0 1 1 3 1 1 1 0
0 1 1 3 1 0 2 0
0 1 1 3 1 0 7 0
0 1 1 3 1 1 6 0
0 1 1 3 1 1 4 0
0 1 1 3 1 1 3 0
1 1 1 3 1 0 0 0
1 1 1 3 1 0 1 0
1 1 1 3 1 0 2 0
1 1 1 3 1 0 7 0
1 1 1 3 1 0 6 0
1 1 1 3 1 0 4 0
1 1 1 3 1 0 3 0
1 1 1 3 1 0 5 0
0 0 33 6 33 17abb1abb 0 17abb1abb
0 0 33 6 33 1007be262 1 803df131
0 0 33 6 33 16d4eeece 20 1
0 0 33 6 33 4114e21b 21 0
0 0 33 6 33 2770bf0e 22 0
0 0 33 6 33 faedc220 3f 0
0 0 33 6 33 1634082c1 1f 2
0 0 33 6 33 1a49add06 1c 1a
0 0 33 6 33 1176ee53f 3b 0
0 0 33 6 33 1afd0bb32 34 0
1 0 33 6 33 12541a7da 0 12541a7da
1 0 33 6 33 1246a012a 1 92350095
1 0 33 6 33 1316e7fb7 20 1
1 0 33 6 33 1fc8f12a0 21 0
1 0 33 6 33 f798f217 22 0
1 0 33 6 33 1b19e962a 3f 0
1 0 33 6 33 1b3bbc242 1f 3
1 0 33 6 33 1a51f3931 1c 1a
1 0 33 6 33 19750679a 3d 0
1 0 33 6 33 15ec1893e 9 af60c4
0 1 33 6 33 7d94bd19 0 7d94bd19
0 1 33 6 33 1c998c4c3 1 e4cc6261
0 1 33 6 33 1ea34554d 3f 1d468aa9a
0 1 33 6 33 12ea43e47 20 100000000
0 1 33 6 33 1f29a97a2 1f 3
0 1 33 6 33 47399 2f e7320000
0 1 33 6 33 1e1beac66 1e 7
0 1 33 6 33 8ca62c38 c 8ca62
1 1 33 6 33 111673746 0 111673746
1 1 33 6 33 178a194d4 1 bc50ca6a
1 1 33 6 33 244fa7e9 3f 489f4fd2
1 1 33 6 33 19ef860dc 20 0
1 1 33 6 33 bff16246 1f 1
1 1 33 6 33 1846381b5 32 e06d4000
1 1 33 6 33 c5c32567 11 62e1
1 1 33 6 33 105805703 9 82c02b
`.trim().split('\n').map((l) => {
  const [as, bs, aw, bw, yw, a, b, y] = l.split(' ');
  return { as: +as, bs: +bs, aw: +aw, bw: +bw, yw: +yw, a, b, y };
});

const run = (ev, row, a, b) => {
  ev.poke('a', row.aw > 32 ? a : Number(a));
  ev.poke('b', row.bw > 32 ? b : Number(b));
  ev.settle();
  return BigInt(ev.read('y'));
};

test('$shiftx is an accepted cell type of the netlist form', () => {
  assert.ok(CELL_TYPES.includes('$shiftx'));
  assert.deepEqual(validate(oneCell(CASES[0])), []);
});

for (const wide of [false, true]) {
  test(`${CASES.length} $shiftx cells of the simlib.v table give the values of simlib.v, x read as 0 (${wide ? 'BigInt path' : 'Number path where all ports are 32 bits or fewer'})`, () => {
    const bad = [];
    for (const row of CASES) {
      const got = run(new Evaluator(oneCell(row), 'top', { wide }), row, hex(row.a), hex(row.b));
      if (got !== hex(row.y)) bad.push(`as=${row.as} bs=${row.bs} A[${row.aw}]=${row.a} B[${row.bw}]=${row.b} Y[${row.yw}]: want ${row.y}, got ${got.toString(16)}`);
    }
    assert.deepEqual(bad.slice(0, 10), [], `${bad.length} of ${CASES.length} differ`);
  });
}

test('the table covers both offset kinds, a negative offset, Hazard3\'s shapes, Y wider than 32 bits and offsets past A', () => {
  for (const bs of [0, 1]) assert.ok(CASES.some((c) => c.bs === bs && c.aw <= 32 && c.yw <= 32) && CASES.some((c) => c.bs === bs && c.aw > 32), `B_SIGNED=${bs}`);
  const neg = (c) => c.bs === 1 && (hex(c.b) >> BigInt(c.bw - 1)) === 1n;
  assert.ok(CASES.some((c) => neg(c) && hex(c.y) !== 0n), 'a negative offset that keeps some bits of A');
  for (const aw of [64, 128, 256]) assert.ok(CASES.some((c) => c.aw === aw && c.bw === 32 && c.bs === 1 && c.yw === 32), `A ${aw}, B 32 signed, Y 32`);
  assert.ok(CASES.some((c) => c.yw > 32) && CASES.some((c) => c.aw < c.yw));
  assert.ok(CASES.some((c) => c.bs === 0 && hex(c.b) >= BigInt(c.aw)), 'an offset past A');
});

test('the offset is a 32-bit signed integer, as in Yosys\'s eval: B = ffffffff (unsigned or signed) is -1, B = fffffffc signed is -4', () => {
  for (const wide of [false, true]) {
    for (const bs of [0, 1]) {
      const row = { as: 0, bs, aw: 32, bw: 32, yw: 32 };
      assert.equal(run(new Evaluator(oneCell(row), 'top', { wide }), row, 0xd07818ban, 0xffffffffn), 0xa0f03174n, `bs=${bs} wide=${wide}`);
    }
    const row = { as: 0, bs: 1, aw: 32, bw: 32, yw: 32 };
    assert.equal(run(new Evaluator(oneCell(row), 'top', { wide }), row, 0xd07818ban, 0xfffffffcn), 0x07818ba0n, `-4 wide=${wide}`);
    const u = { as: 0, bs: 0, aw: 32, bw: 32, yw: 32 };
    assert.equal(run(new Evaluator(oneCell(u), 'top', { wide }), u, 0xd07818ban, 4n), 0x0d07818bn, `4 wide=${wide}`);
  }
});

test('random operands against A[B +: Y_WIDTH] with zeros outside A (BigInt reference), both paths', () => {
  let s = 0x9e3779b9;
  const rnd = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s; };
  const rbig = (w) => { let v = 0n; for (let i = 0; i < w; i += 32) v |= BigInt(rnd()) << BigInt(i); return v & ((1n << BigInt(w)) - 1n); };
  let n = 0;
  for (const wide of [false, true]) for (const [aw, bw, yw] of [[32, 6, 8], [20, 5, 7], [64, 32, 32], [128, 8, 32], [40, 7, 48]]) for (const bs of [0, 1]) {
    const row = { as: 0, bs, aw, bw, yw };
    const ev = new Evaluator(oneCell(row), 'top', { wide });
    for (let k = 0; k < 60; k++) {
      const a = rbig(aw);
      const o = BigInt((rnd() % (aw + 2 * yw + 2)) - yw - 1); // around A, both sides
      const sgn = bs ? o : (o < 0n ? -o : o);
      const lim = 1n << BigInt(bw - (bs ? 1 : 0));
      if (sgn >= lim || sgn < -lim) continue;
      const b = BigInt.asUintN(bw, sgn);
      let want = 0n;
      for (let i = 0n; i < BigInt(yw); i++) { const j = sgn + i; if (j >= 0n && j < BigInt(aw)) want |= ((a >> j) & 1n) << i; }
      assert.equal(run(ev, row, a, b), want, `wide=${wide} bs=${bs} A[${aw}]=${a.toString(16)} B[${bw}]=${b.toString(16)} Y[${yw}]`);
      n++;
    }
  }
  assert.ok(n > 800, String(n));
});