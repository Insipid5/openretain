// Prints the notes of the newest version in CHANGELOG.md ("## X.Y.Z (date)" up to the next version heading).
// With --publish it creates the GitHub release vX.Y.Z with those notes through the gh CLI, unless it exists.
import { readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";

const text = readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8");
const lines = text.split("\n");
const isVersion = (l) => /^## \d+\.\d+\.\d+/.test(l);
const start = lines.findIndex(isVersion);
if (start < 0) throw new Error("no '## X.Y.Z' heading in CHANGELOG.md");
const version = lines[start].slice(3).split(" ")[0];
let end = lines.findIndex((l, i) => i > start && isVersion(l));
if (end < 0) end = lines.length;
const notes = lines.slice(start + 1, end).join("\n").trim() + "\n";

if (!process.argv.includes("--publish")) {
  process.stdout.write(`v${version}\n\n${notes}`);
} else {
  const tag = `v${version}`;
  try {
    execFileSync("gh", ["release", "view", tag], { stdio: "ignore" });
    console.log(`${tag} exists`);
  } catch {
    writeFileSync("release-notes.md", notes);
    execFileSync("gh", ["release", "create", tag, "--target", process.env.GITHUB_SHA ?? "main", "--title", `OpenRetain ${version}`, "--notes-file", "release-notes.md", "--latest"], { stdio: "inherit" });
  }
}
