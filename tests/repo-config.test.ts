import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/* Dependency scanning and the operations runbook (ChatGPT round 3): what the files promise is there. */

const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), "utf8");

describe("dependency and code scanning", () => {
  it("Dependabot checks npm, GitHub Actions and Docker weekly", () => {
    const d = read(".github/dependabot.yml");
    for (const eco of ["npm", "github-actions", "docker"]) expect(d).toMatch(new RegExp(`package-ecosystem: ${eco}\\n\\s+directory: /\\n\\s+schedule:\\n\\s+interval: weekly`));
  });

  it("CodeQL scans javascript-typescript and skips itself on a private repository", () => {
    const c = read(".github/workflows/codeql.yml");
    expect(c).toContain("languages: javascript-typescript");
    expect(c).toContain("if: ${{ !github.event.repository.private }}");
    // A scheduled run carries no repository in its payload, so the private check could not skip it.
    expect(c).not.toMatch(/^\s+schedule:/m);
  });

  it("CI audits production dependencies and all dependencies", () => {
    const ci = read(".github/workflows/ci.yml");
    expect(ci).toContain("npm audit --omit=dev --audit-level=high");
    expect(ci).toContain("npm audit --audit-level=high");
  });
});

describe("operations runbook", () => {
  it("has the upgrade, rollback and incident sections, starting the incident with the brake", () => {
    const ops = read("docs/operations.md");
    for (const h of ["### Upgrade", "### Roll back", "## Incident response checklist"]) expect(ops).toContain(h);
    expect(ops).toContain("/api/health/jobs");
    expect(ops).toMatch(/forward-only/);
    const incident = ops.slice(ops.indexOf("## Incident response checklist"));
    expect(incident.indexOf("shadow mode")).toBeLessThan(incident.indexOf("reconciliation report"));
  });
});
