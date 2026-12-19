// Updates scripts/browser-test-times.json, how long each browser test took, which SHARD uses
// to give each CI runner about the same share of the work.
//
//   node scripts/browser-test-times.mjs chromium shard1.log shard2.log ...
//   node scripts/browser-test-times.mjs webkit shard1.log ...
//
// Each log is the output of `node --test scripts/browser-tests.mjs` (a CI job's log will do):
// every finished test's line ends in its time, "✔ name (1234.5ms)". Give the logs of several
// runs: a test's time is its median over them, so one slow runner doesn't move it. The
// engine's times are replaced by the ones in the logs; a test not in them keeps its old time.
import { readFileSync, writeFileSync } from "node:fs";

const file = new URL("./browser-test-times.json", import.meta.url);
const [engine, ...logs] = process.argv.slice(2);
if (!engine || !logs.length) {
  console.error("usage: node scripts/browser-test-times.mjs <chromium|webkit> <log>...");
  process.exit(1);
}
let times = {};
try {
  times = JSON.parse(readFileSync(file, "utf8"));
} catch {}
const own = (times[engine] ??= {});
const seen = new Map();
for (const log of logs) {
  for (const m of readFileSync(log, "utf8").matchAll(/[✔✖] (.+?) \(([\d.]+)ms\)\s*$/gm)) {
    if (!seen.has(m[1])) seen.set(m[1], []);
    seen.get(m[1]).push(Number(m[2]) / 1000);
  }
}
for (const [name, t] of seen) {
  t.sort((a, b) => a - b);
  const mid = t.length >> 1;
  own[name] = Math.round(t.length % 2 ? t[mid] : (t[mid - 1] + t[mid]) / 2);
}
const found = [...seen.values()].reduce((n, t) => n + t.length, 0);
// Sorted by name, so an update's diff shows only what changed.
times[engine] = Object.fromEntries(Object.entries(own).sort(([a], [b]) => a.localeCompare(b)));
writeFileSync(file, JSON.stringify(times, null, 1) + "\n");
console.log(`${found} ${engine} times read for ${seen.size} tests; ${Object.keys(times[engine]).length} kept`);
