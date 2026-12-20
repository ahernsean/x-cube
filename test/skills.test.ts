// Every skill in .agents/skills is a directory with a SKILL.md whose frontmatter names it
// and says when to use it, and every repository path it names exists, so a skill doesn't
// go on pointing at a file that has moved.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";

const root = ".agents/skills";
const skills = readdirSync(root, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);

test("skills: each has its own name and a description", () => {
  assert.ok(skills.length > 1);
  for (const name of skills) {
    const text = readFileSync(`${root}/${name}/SKILL.md`, "utf8");
    const front = /^---\nname: (.+)\ndescription: (.+)\n---\n/.exec(text);
    assert.ok(front, `${name}: frontmatter`);
    assert.equal(front[1], name);
    assert.ok(front[2].length >= 40 && front[2].length <= 1024, `${name}: description length`);
    // A plain YAML scalar ends at ": " or " #", and can't start with an indicator, so
    // loaders that parse the frontmatter as YAML would refuse or cut the description.
    assert.doesNotMatch(front[2], /: | #|^[-?:,[\]{}#&*!|>'"%@`]/, `${name}: description must be a plain YAML scalar`);
  }
});

test("skills: the files they name exist, and AGENTS.md lists every one", () => {
  const agents = readFileSync("AGENTS.md", "utf8");
  for (const name of skills) {
    const text = readFileSync(`${root}/${name}/SKILL.md`, "utf8");
    for (const [, path] of text.matchAll(/`((?:src|scripts|test|\.github|\.claude|\.agents)\/[\w./-]+\.\w+|[A-Z]+\.md)`/g)) {
      assert.ok(existsSync(path), `${name} names ${path}`);
    }
    for (const [, other] of text.matchAll(/the `([a-z-]+)` skill/g)) assert.ok(skills.includes(other), `${name} names ${other}`);
    assert.match(agents, new RegExp("^- `" + name + "`: ", "m"), `AGENTS.md lists ${name}`);
  }
});
