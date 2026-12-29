// State codes: X2 (44 letters, every reachable position, with a check) and X1 (read only,
// and written for positions turns can't reach).
import assert from "node:assert/strict";
import { test } from "node:test";
import { CUBE3_ALGORITHMS, KNOWN_ALGORITHMS } from "../src/core/algorithms.ts";
import { axisRotation, NUM_ROT, ROT_DIR, ROT_INV, ROT_MUL, ROTATIONS, type Vec3 } from "../src/core/geometry.ts";
import { parseAlg } from "../src/core/notation.ts";
import { PUZZLES, XCUBE, State, applyTurn, applyTurns, blockedReason } from "../src/core/puzzle.ts";
import { gridOf } from "../src/core/grid.ts";
import {
  decodeState,
  encodeState,
  encodeSlots,
  positionAt,
  positionIndex,
  stateCodePuzzle,
  unreachableReason,
} from "../src/core/serialize.ts";

const X2_POSITIONS = XCUBE.stateCode.ranking.positions;
const X2_CHECK_PRIME = XCUBE.stateCode.index.checkPrime;

test("state codes: every puzzle keeps its index codes and slot-by-slot codes from main", () => {
  // Recorded from main at 639c727 and 9362a8b, before the formats and faces changed.
  const saved: Record<string, {
    turns: [algorithm: string, code: string][];
    slotDraft: { point: Vec3; axis: number; code: string; reason: string };
  }> = {
    xcube: {
      turns: [
        ["", "X2:VLTM DWOP YLQZ OLPZ LVKX ZFBX TLFA QRRS EMBD BWPF EWUS"],
        ["R U R' F2", "X2:GOGH WWGS KTBN NLRH NWGG CDIM QFGF VZPW ITPZ YOGT DYOE"],
        ["x M E' S2 z'", "X2:QNDS FFFK IUEK LHDN KMNN NQFK QHXY WEQJ JLIV EPLW UFVA"],
        ["F f R U r", "X2:ZOYH ERHU EHVY LJWP MWZV NNDJ PTTZ JJHS ATTM MPNX JUUG"],
        ["M E M' U2 M E' M' U2", "X2:ZWVQ APHX XMRW HWIW LUDH ZNKZ LFJK IHIB WLGG TFYZ POYB"],
      ],
      slotDraft: {
        point: [1, 1, 1],
        axis: 0,
        code: "X1:AaBaCaDaEaFaGaHaIa......JaKaLaMaNaOaPaQaRaSaTaUaVaWaXa............YaZaaabacadaeafagahaiajakala............manaoapaqarasatauavawaxayazb0a......1a2a3a4a5a6a7a8a9a",
        reason: "piece in 66 is turned in a way no move turns it",
      },
    },
    cube3: {
      turns: [
        ["", "C2:NKID DJIB PENZ YRJU IMTM WLXQ"],
        ["R U R' F2", "C2:RTAV BPLM RKVX ZCSW SDIK VXSO"],
        ["x M E' S2 z'", "C2:MAOQ JEPY WCLB UHKO LIAQ DSIJ"],
        ["M E M' U2 M E' M' U2", "C2:PCRB ZUXS JLWB DOHZ PVSW FYHX"],
      ],
      slotDraft: {
        point: [0, 1, 0],
        axis: 1,
        code: "C1:AaBaCaDaEaFaGaHaIaJaKaLaMaNaOaPcQaRaSaTaUaVaWaXaYaZa",
        reason: "a core center is turned",
      },
    },
    axis: {
      turns: [
        ["", "A2:NKID DJIB PENZ YRJU IMTM WLXR"],
        ["R U R' F2", "A2:RTAV BPLM RKVX ZCSW SDIK VXSP"],
        ["x M E' S2 z'", "A2:MAOQ JEPY WCLB UHKO LIAQ DSIK"],
        ["M E M' U2 M E' M' U2", "A2:PCRB ZUXS JLWB DOHZ PVSW FYHY"],
      ],
      slotDraft: {
        point: [0, 1, 0],
        axis: 1,
        code: "A1:AaBaCaDaEaFaGaHaIaJaKaLaMaNaOaPcQaRaSaTaUaVaWaXaYaZa",
        reason: "a core center is turned",
      },
    },
    twist: {
      turns: [
        ["", "T2:NKID DJIB PENZ YRJU IMTM WLXS"],
        ["R U R' F2", "T2:RTAV BPLM RKVX ZCSW SDIK VXSQ"],
        ["x M E' S2 z'", "T2:MAOQ JEPY WCLB UHKO LIAQ DSIL"],
        ["M E M' U2 M E' M' U2", "T2:PCRB ZUXS JLWB DOHZ PVSW FYHZ"],
      ],
      slotDraft: {
        point: [0, 1, 0],
        axis: 1,
        code: "T1:AaBaCaDaEaFaGaHaIaJaKaLaMaNaOaPcQaRaSaTaUaVaWaXaYaZa",
        reason: "a core center is turned",
      },
    },
    pyraminx: {
      turns: [["", "P2:WPJX EZWT NIUN J"], ["U L", "P2:DTDF TXRO WUYA X"]],
      slotDraft: {point: [2, 0, 0], axis: 0, code: "P1:AaBaCaDaEaFaGaHaIbJaKaLaMaNa", reason: "an edge does not fit its spot"},
    },
  };

  for (const puzzle of PUZZLES) {
    const { turns, slotDraft } = saved[puzzle.id];
    for (const [algorithm, code] of turns) {
      const state = State.solved(puzzle);
      const label = `${puzzle.name}: ${algorithm || "solved"}`;
      assert.ok(applyTurns(state, parseAlg(algorithm, puzzle)).ok, label);
      assert.equal(encodeState(state), code, label);
      assert.equal(stateCodePuzzle(code), puzzle, label);
      assert.ok(decodeState(code).equals(state), label);
    }
    const state = State.solved(puzzle);
    state.ori[puzzle.slotAt(slotDraft.point)] = axisRotation(slotDraft.axis, 1);
    assert.equal(unreachableReason(state), slotDraft.reason, puzzle.name);
    const code = encodeSlots(state);
    assert.equal(code, slotDraft.code, puzzle.name);
    assert.equal(encodeState(state), code, puzzle.name);
    assert.equal(stateCodePuzzle(slotDraft.code), puzzle, puzzle.name);
    assert.ok(decodeState(code).equals(state), puzzle.name);
    for (const expected of PUZZLES) {
      if (expected === puzzle) assert.ok(decodeState(code, expected).equals(state), puzzle.name);
      else assert.throws(() => decodeState(code, expected), { message: `the state code is for ${puzzle.name}` }, expected.name);
    }
  }
});

function rng(seed: number) {
  let s = seed >>> 0;
  return () => ((s = (Math.imul(s, 1103515245) + 12345) >>> 0) / 4294967296);
}
const pick = (rand: () => number, n: number) => Math.floor(rand() * n);

/** Random legal turns of every kind, rotations included. */
function scrambled(rand: () => number, n: number): State {
  const st = State.solved(XCUBE);
  for (let i = 0; i < n; i++) {
    let t;
    do t = { def: pick(rand, XCUBE.moves.length), amount: (1 + pick(rand, 3)) as 1 | 2 | 3 };
    while (blockedReason(st, t));
    applyTurn(st, t);
  }
  return st;
}
const after = (alg: string) => {
  const st = State.solved(XCUBE);
  assert.ok(applyTurns(st, parseAlg(alg, st.puzzle)).ok);
  return st;
};
const randomIndex = (rand: () => number) => {
  let r = 0n;
  for (let k = 0; k < 6; k++) r = (r << 32n) | BigInt(pick(rand, 2 ** 32));
  return r % X2_POSITIONS;
};
/** An X2 code's 44 letters alone. */
const letters = (code: string) => code.replace(/^X2:| /g, "");
const withLetter = (code: string, i: number, ch: string) => code.slice(0, i) + ch + code.slice(i + 1);
/** Whether the check refuses these letters as a typo, or their number. */
const refused = (code: string) => {
  try {
    decodeState("X2:" + code);
    return false;
  } catch (e) {
    assert.match((e as Error).message, /typo|has 44 letters/);
    return true;
  }
};

test("state codes: X2 is 44 letters in groups of 4, and every scrambled position comes back exactly", () => {
  const rand = rng(11);
  for (let i = 0; i < 150; i++) {
    const st = scrambled(rand, 1 + pick(rand, 300));
    const code = encodeState(st);
    assert.match(code, /^X2:[A-Z]{4}( [A-Z]{4}){10}$/);
    assert.ok(decodeState(code).equals(st), code);
  }
});

test("state codes: the X2 index is a one-to-one numbering of positions, solved is 0", () => {
  assert.equal(positionIndex(State.solved(XCUBE)), 0n);
  assert.ok(positionAt(0n, XCUBE).equals(State.solved(XCUBE)));
  const rand = rng(12);
  for (let i = 0; i < 150; i++) {
    const n = randomIndex(rand);
    assert.equal(positionIndex(positionAt(n, XCUBE)), n);
  }
  assert.throws(() => positionAt(X2_POSITIONS, XCUBE), RangeError);
});

test("state codes: in X2, twins and center spins that look the same get different codes", () => {
  // The up center turned half way and everything else home: looks solved.
  const spun = after("(U R L U2 R' L')2");
  assert.equal(spun.appearanceKey(), State.solved(XCUBE).appearanceKey());
  assert.ok(!spun.equals(State.solved(XCUBE)));
  assert.notEqual(encodeState(spun), encodeState(State.solved(XCUBE)));
  assert.ok(decodeState(encodeState(spun)).equals(spun));
});

// Schreier-Sims: the order of a permutation group given by generators.
function groupOrder(deg: number, gens: Int32Array[]): bigint {
  const ident = () => Int32Array.from({ length: deg }, (_, i) => i);
  const mul = (a: Int32Array, b: Int32Array) => a.map((x) => b[x]);
  const inv = (a: Int32Array) => {
    const r = new Int32Array(deg);
    a.forEach((x, i) => (r[x] = i));
    return r;
  };
  const isId = (a: Int32Array) => a.every((x, i) => x === i);
  interface Level {
    base: number;
    orbit: number[];
    transv: Map<number, Int32Array>;
    gens: Int32Array[];
    done: Set<number>;
  }
  const levels: Level[] = [];
  const sift = (g: Int32Array, from: number) => {
    for (let l = from; l < levels.length; l++) {
      const t = levels[l].transv.get(g[levels[l].base]);
      if (!t) return { g, l };
      g = mul(g, inv(t));
    }
    return { g, l: levels.length };
  };
  const update = (l: number) => {
    const L = levels[l];
    for (let i = 0; i < L.orbit.length; i++)
      for (const s of L.gens) {
        const q = s[L.orbit[i]];
        if (!L.transv.has(q)) {
          L.transv.set(q, mul(L.transv.get(L.orbit[i])!, s));
          L.orbit.push(q);
        }
      }
    for (let i = 0; i < L.orbit.length; i++)
      L.gens.forEach((s, gi) => {
        const p = L.orbit[i];
        if (L.done.has(p * 4096 + gi)) return;
        L.done.add(p * 4096 + gi);
        const sg = mul(mul(L.transv.get(p)!, s), inv(L.transv.get(s[p])!));
        if (!isId(sg)) add(sg, l + 1);
      });
  };
  const add = (g: Int32Array, from: number) => {
    const r = sift(g, from);
    if (isId(r.g)) return;
    if (r.l === levels.length) {
      const b = r.g.findIndex((x, i) => x !== i);
      levels.push({ base: b, orbit: [b], transv: new Map([[b, ident()]]), gens: [], done: new Set() });
    }
    for (let k = r.l; k >= from; k--) {
      levels[k].gens.push(r.g);
      update(k);
    }
  };
  for (const g of gens) add(g, 0);
  return levels.reduce((o, L) => o * BigInt(L.orbit.length), 1n);
}

test("state codes: the number of X2 indexes is exactly the number of reachable positions", () => {
  // Reachable positions = core positions (inner turns, slices, rotations) times the
  // arrangements of outer pieces on their sites (outer turns), since inner turns leave
  // sites alone. Both groups are built from the engine's own turns.
  const isCore = (s: number) => XCUBE.slotPos[s].every((c) => Math.abs(c) < 2);
  const core = [...Array(XCUBE.numSlots).keys()].filter(isCore);
  const coreIdx = new Map(core.map((s, i) => [s, i]));
  const coreGens = XCUBE.moves.filter((d) => d.kind !== "outer").map((d) => {
    const g = new Int32Array(core.length * NUM_ROT);
    for (const s of core)
      for (let r = 0; r < NUM_ROT; r++) {
        const st = State.solved(XCUBE);
        const id = st.occ[s];
        st.ori[s] = r;
        applyTurn(st, { def: XCUBE.moves.indexOf(d), amount: 1 });
        const to = st.occ.indexOf(id);
        g[coreIdx.get(s)! * NUM_ROT + r] = coreIdx.get(to)! * NUM_ROT + st.ori[to];
      }
    return g;
  });
  const coreOrder = groupOrder(core.length * NUM_ROT, coreGens);

  // Outer pieces as (site, rotation relative to the core piece behind it).
  const sites = (st: State) => {
    const m = new Map<number, { site: number; rel: number }>();
    for (let s = 0; s < XCUBE.numSlots; s++) {
      const id = st.occ[s];
      if (id < 0 || isCore(s)) continue;
      const axis = XCUBE.slotPos[s].findIndex((c) => Math.abs(c) === 2);
      const d = axis * 2 + (XCUBE.slotPos[s][axis] > 0 ? 0 : 1);
      const inward = gridOf(XCUBE).slotNeighbor[s * 6 + (d ^ 1)];
      const k = st.occ[inward];
      const q = st.ori[inward];
      const local = ROT_DIR[ROT_INV[q] * 6 + d];
      m.set(id, { site: k * 6 + local, rel: ROT_MUL[ROT_INV[q] * NUM_ROT + st.ori[s]] });
    }
    return m;
  };
  const home = sites(State.solved(XCUBE));
  const siteList = [...new Set([...home.values()].map((v) => v.site))];
  const siteIdx = new Map(siteList.map((k, i) => [k, i]));
  const deg = siteList.length * NUM_ROT;
  const outerGens = new Map<string, Int32Array>();
  const rand = rng(13);
  for (let w = 0; w < 60; w++) {
    const st = State.solved(XCUBE);
    for (let i = 0; i < 300; i++) {
      let t;
      do t = { def: pick(rand, XCUBE.moves.length), amount: (1 + pick(rand, 3)) as 1 | 2 | 3 };
      while (blockedReason(st, t));
      const before = XCUBE.moves[t.def].kind === "outer" ? sites(st) : null;
      applyTurn(st, t);
      if (!before) continue;
      const now = sites(st);
      const g = new Int32Array(deg);
      for (const [id, b] of before) {
        const a = now.get(id)!;
        const m = ROT_MUL[a.rel * NUM_ROT + ROT_INV[b.rel]];
        for (let r = 0; r < NUM_ROT; r++) g[siteIdx.get(b.site)! * NUM_ROT + r] = siteIdx.get(a.site)! * NUM_ROT + ROT_MUL[m * NUM_ROT + r];
      }
      outerGens.set(g.join(), g);
    }
  }
  const outerOrder = groupOrder(deg, [...outerGens.values()]);
  assert.equal(coreOrder * outerOrder, X2_POSITIONS);
});


test("state codes: the X2 check's prime is the largest that fits, and its guarantees hold", () => {
  const isPrime = (n: bigint) => {
    for (let d = 2n; d * d <= n; d++) if (n % d === 0n) return false;
    return n > 1n;
  };
  assert.ok(isPrime(X2_CHECK_PRIME));
  for (let p = X2_CHECK_PRIME + 1n; p <= 26n ** 44n / X2_POSITIONS; p++) assert.ok(!isPrime(p), `${p} is a larger prime that fits`);
  assert.ok((X2_POSITIONS - 1n) * X2_CHECK_PRIME + X2_CHECK_PRIME - 1n < 26n ** 44n, "every value fits in 44 letters");
  // Any change confined to 6 neighboring letters alters the value by less than 26^6 < p
  // times a power of 26, which p can't divide.
  assert.ok(26n ** 6n < X2_CHECK_PRIME);
  // A swap of letters d apart alters it by a multiple of 26^d - 1; p divides none for d < 44.
  let x = 1n;
  for (let d = 1; d < 44; d++) {
    x = (x * 26n) % X2_CHECK_PRIME;
    assert.notEqual(x, 1n, `26^${d} = 1 mod p`);
  }
});

test("state codes: the X2 check refuses typos", () => {
  const rand = rng(14);
  const code = letters(encodeState(scrambled(rand, 80)));
  for (let i = 0; i < 44; i++)
    for (let c = 65; c < 91; c++) {
      const ch = String.fromCharCode(c);
      if (ch !== code[i]) assert.ok(refused(withLetter(code, i, ch)), `one wrong letter at ${i}`);
    }
  for (let i = 0; i < 44; i++)
    for (let j = i + 1; j < 44; j++) {
      if (code[i] === code[j]) continue;
      assert.ok(refused(withLetter(withLetter(code, i, code[j]), j, code[i])), `swap of letters ${i} and ${j}`);
    }
  for (let n = 0; n < 3000; n++) {
    const start = pick(rand, 39);
    let bad = code;
    for (let i = start; i < start + 6; i++) if (rand() < 0.6) bad = withLetter(bad, i, String.fromCharCode(65 + pick(rand, 26)));
    if (bad !== code) assert.ok(refused(bad), "changes within 6 neighboring letters");
  }
  assert.ok(refused(code.slice(1)) && refused(code + "A"), "a missing or extra letter");
});

test("state codes: X2 input ignores case, spaces and dashes; other errors say what is wrong", () => {
  const st = after("F f U R");
  const code = encodeState(st);
  for (const form of [code.toLowerCase(), "X2:" + letters(code), code.replace(/ /g, "-"), code.replace("X2:", "x2: "), `\n  ${code}  \n`])
    assert.ok(decodeState(form).equals(st), form);
  assert.throws(() => decodeState(code.slice(0, -1)), /has 44 letters, this has 43/);
  assert.throws(() => decodeState(withLetter(code, 3, "1")), /"1" is not a letter/);
  const wrong = withLetter(code, 3, code[3] === "A" ? "B" : "A");
  assert.throws(() => decodeState(wrong), /typo/);
  assert.throws(() => decodeState("Y1:" + code.slice(3)), /starts with its puzzle, one of X2: C2: A2: P2:/);
});

test("state codes: every puzzle's codes start with its prefix, and a code without one is refused", () => {
  for (const puzzle of PUZZLES) {
    const solved = State.solved(puzzle);
    const { index, slots } = puzzle.stateCode;
    for (const [code, prefix] of [[encodeState(solved), index.prefix], [encodeSlots(solved), slots.prefix]]) {
      assert.ok(code.startsWith(prefix), code);
      assert.ok(decodeState(prefix.toLowerCase() + code.slice(prefix.length)).equals(solved), "the prefix in lowercase");
      const bare = code.slice(prefix.length);
      assert.equal(stateCodePuzzle(bare), null, bare);
      assert.throws(() => decodeState(bare), /starts with its puzzle/, bare);
      assert.throws(() => decodeState(bare, puzzle), /starts with its puzzle/, "even where the puzzle is known");
    }
  }
});

test("state codes: X1 codes still read, and convert to X2 when turns can reach them", () => {
  // The owner's saved position "One edge flipped".
  const owner = decodeState(
    "X1:7k4qIb6h5hYwwc2kTc......qhphZcMaNalsskthukFm0hzhkrWaXa............chbhaaor8pgefeendsDjVrjcihhh........vb..GvnaLdKh1rOkPkQqRcHfAjUryaxr3p......9e..CoBqEhScmmruJm",
  );
  assert.equal(unreachableReason(owner), null);
  assert.ok(decodeState(encodeState(owner)).equals(owner));
  const st = scrambled(rng(15), 120);
  assert.ok(decodeState(encodeSlots(st)).equals(st));
  assert.equal(encodeState(decodeState(encodeSlots(st))), encodeState(st));
});

test("state codes: positions turns can't reach are refused by X2 with a reason, kept as X1", () => {
  const swapTwins = State.solved(XCUBE);
  const [a, b] = XCUBE.pieces.filter((c) => c.kind === "coreCorner" && c.stickers[2]).slice(0, 2).map((c) => swapTwins.occ.indexOf(c.id));
  [swapTwins.occ[a], swapTwins.occ[b]] = [swapTwins.occ[b], swapTwins.occ[a]];
  // Each keeps white up: turned about the vertical axis onto the other's spot.
  for (const s of [a, b]) {
    const from = XCUBE.slotPos[XCUBE.pieces[swapTwins.occ[s]].home];
    swapTwins.ori[s] = [0, 1, 2, 3].map((k) => axisRotation(1, k)).find((r) => positionsMatchTo(r, from, XCUBE.slotPos[s]))!;
  }
  assert.match(unreachableReason(swapTwins)!, /swapped/);
  assert.throws(() => positionIndex(swapTwins), /swapped/);
  assert.equal(encodeState(swapTwins), encodeSlots(swapTwins));
  assert.ok(decodeState(encodeState(swapTwins)).equals(swapTwins));

  const twisted = State.solved(XCUBE);
  const s = XCUBE.pieces.find((c) => c.kind === "coreCorner")!.home;
  twisted.ori[s] = [...Array(NUM_ROT).keys()].find((r) => r !== 0 && positionsMatch(r, s))!;
  assert.match(unreachableReason(twisted)!, /twisted/);
});

/** Does rotation r carry position p to q? */
function positionsMatchTo(r: number, p: readonly number[], q: readonly number[]): boolean {
  const m = ROTATIONS[r];
  return [0, 1, 2].every((i) => m[i * 3] * p[0] + m[i * 3 + 1] * p[1] + m[i * 3 + 2] * p[2] === q[i]);
}
const positionsMatch = (r: number, s: number) => positionsMatchTo(r, XCUBE.slotPos[s], XCUBE.slotPos[s]);

test("state codes: every known algorithm starts from a position turns can reach, so it has an X2 code", () => {
  for (const a of [...KNOWN_ALGORITHMS, ...Object.values(CUBE3_ALGORITHMS)]) assert.equal(unreachableReason(a.start()), null, a.name);
});
