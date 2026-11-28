// Joins the browser test coverage of several shards into one report, as one unsharded run
// would make it. Each shard, run with COVERAGE_DIR, keeps its raw data in COVERAGE_DIR/raw.
//
//   node scripts/merge-browser-coverage.mjs <output dir> <raw dir>...

import { createRequire } from "node:module";
import { existsSync } from "node:fs";

const [outputDir, ...rawDirs] = process.argv.slice(2);
if (!outputDir || !rawDirs.length) throw new Error("usage: node scripts/merge-browser-coverage.mjs <output dir> <raw dir>...");
const inputDir = rawDirs.filter((d) => existsSync(d));
if (!inputDir.length) throw new Error(`no raw coverage in ${rawDirs.join(", ")}`);
console.log(`merging the coverage of ${inputDir.length} shards`);

const MCR = createRequire(import.meta.url)("monocart-coverage-reports");
await MCR({
  name: "X-Cube Lab: browser test coverage (Chromium)",
  inputDir,
  outputDir,
  reports: ["v8", "console-details", "markdown-summary"],
  // As in scripts/browser-tests.mjs.
  entryFilter: (entry) => entry.url.startsWith("file:") && entry.url.endsWith(".html"),
  sourceFilter: (path) => path.includes("src/"),
}).generate();
