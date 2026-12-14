// Bundle the browser viewer into one self-contained HTML file, in two forms:
// - dist/x-cube-lab.html: the page body for the claude.ai artifact, which supplies the
//   document skeleton (doctype, charset, viewport) when it is published;
// - dist/index.html: the same page as a complete document, for any other web server
//   (GitHub Pages). Without the viewport tag a phone would lay it out 980 px wide.
// With --sourcemap the script carries an inline source map, so browser test coverage can
// be reported against the TypeScript sources; the published pages are built without it.
import { build } from "esbuild";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";

// The step guide's planning worker, bundled on its own and put into the page's script as a
// string (src/web/planner.ts starts it from that), so the page stays one file.
const worker = await build({
  entryPoints: ["src/web/plan-worker.ts"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  define: { PLAN_WORKER_JS: '""' },
  write: false,
});
const out = await build({
  entryPoints: ["src/web/main.ts"],
  bundle: true,
  format: "iife",
  target: "es2020",
  minify: true,
  sourcemap: process.argv.includes("--sourcemap") ? "inline" : false,
  define: { PLAN_WORKER_JS: JSON.stringify(worker.outputFiles[0].text) },
  write: false,
});
const js = out.outputFiles[0].text.replace(/<\/script/gi, "<\\/script");
const page = readFileSync("src/web/page.html", "utf8").replace("/*__APP__*/", () => js);
mkdirSync("dist", { recursive: true });
writeFileSync("dist/x-cube-lab.html", page);
const standalone =
  '<!doctype html>\n<html lang="en">\n<meta charset="utf-8">\n' +
  '<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">\n' +
  page +
  "\n</html>\n";
if (process.argv.includes("--reflection-timing")) {
  if (!page.includes("<!-- preview frame rate -->")) throw new Error("The preview frame rate marker is missing from the Lab page");
  // Cloudflare serves a single static file. The timing tool is opt-in on that test
  // page, and the embedded Lab uses temporary storage so its turns stay separate.
  const timing = readFileSync("scripts/reflection-timing.html", "utf8");
  const timingStorage = `<script>
const saved = new Map();
Object.defineProperty(window, "localStorage", { value: {
  getItem: key => saved.get(key) ?? null,
  setItem: (key, value) => saved.set(key, String(value)),
  removeItem: key => saved.delete(key),
} });
</script>`;
  // Escape markup even inside JSON strings, which the HTML parser scans as script.
  const literal = (html: string) => JSON.stringify(html).replace(/</g, "\\u003c");
  const preview = `<!doctype html>
<meta charset="utf-8">
<script>
{
  const params = new URLSearchParams(location.search);
  const lab = ${literal(standalone)};
  const content = params.has("measure-reflections") ? ${literal(timing)} :
    params.has("reflection-timing-lab") ? lab.replace('<meta charset="utf-8">', '<meta charset="utf-8">' + ${literal(timingStorage)}) :
    lab.replace("<!-- preview frame rate -->", params.has("motion-resolution")
      ? '<output id="frame-rate" data-motion-resolution>— FPS</output>'
      : '<output id="frame-rate">— FPS</output>');
  document.write(content);
}
</script>
`;
  writeFileSync("dist/index.html", preview);
} else writeFileSync("dist/index.html", standalone);
console.log(`dist/x-cube-lab.html: ${(page.length / 1024).toFixed(1)} KiB; dist/index.html: standalone copy`);
