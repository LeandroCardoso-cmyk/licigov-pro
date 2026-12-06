/**
 * PROMPT 11.6 — gate de dependências FORA do registry npm (tarball/URL) e baseline vazia.
 *
 * O `pnpm audit` não enxerga pacotes instalados por tarball (ex.: `xlsx` pela CDN oficial da
 * SheetJS): o sumiço da advisory do relatório NÃO prova a correção. O gate complementar é
 * fail-closed: origem, integrity e versão mínima segura precisam bater com a política declarada.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import {
  compareVersions,
  evaluateAudit,
  evaluateNonRegistryDependencies,
  findNonRegistryPackages,
  // @ts-expect-error — módulo .mjs sem declaração de tipos (script de CI)
} from "../../../scripts/audit-gate-lib.mjs";

const URL_OK = "https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz";
const INT_OK = "sha512-oLDq3jw7AcLqKWH2AhCpVTZl8mf6X2YReP+Neh0SJUzV/BdZYjth94tG5toiMB1PPrYtxOCfaoUCkvtuH+3AJA==";
const PIN = { name: "xlsx", source: URL_OK, integrity: INT_OK, minSafeVersion: "0.20.2" };

const lock = (resolution: string, version = "0.20.3", name = "xlsx", url = URL_OK) => `lockfileVersion: '9.0'

packages:

  lodash@4.18.1:
    resolution: {integrity: sha512-abc}

  ${name}@${url}:
    resolution: ${resolution}
    version: ${version}
    engines: {node: '>=0.8'}

snapshots:

  ${name}@${url}: {}
`;
const ok = (v: string | null) => () => v;

describe("audit-gate · dependências fora do registry (fail-closed)", () => {
  it("compara versões x.y.z", () => {
    expect(compareVersions("0.20.3", "0.20.2")).toBeGreaterThan(0);
    expect(compareVersions("0.18.5", "0.20.2")).toBeLessThan(0);
    expect(compareVersions("0.20.2", "0.20.2")).toBe(0);
  });

  it("encontra apenas pacotes resolvidos por tarball (ignora o registry)", () => {
    const found = findNonRegistryPackages(lock(`{integrity: ${INT_OK}, tarball: ${URL_OK}}`));
    expect(found).toEqual([{ key: `xlsx@${URL_OK}`, name: "xlsx", tarball: URL_OK, integrity: INT_OK, version: "0.20.3" }]);
  });

  it("aprova origem, integrity e versão conformes", () => {
    expect(evaluateNonRegistryDependencies(lock(`{integrity: ${INT_OK}, tarball: ${URL_OK}}`), [PIN], ok("0.20.3"))).toEqual([]);
  });

  it("recusa tarball sem integrity fixada (conteúdo não verificável)", () => {
    const p = evaluateNonRegistryDependencies(lock(`{tarball: ${URL_OK}}`), [PIN], ok("0.20.3"));
    expect(p.join("\n")).toMatch(/sem integrity/);
  });

  it("recusa integrity divergente da aprovada", () => {
    const p = evaluateNonRegistryDependencies(lock(`{integrity: sha512-OUTRO, tarball: ${URL_OK}}`), [PIN], ok("0.20.3"));
    expect(p.join("\n")).toMatch(/integrity do lockfile difere/);
  });

  it("recusa origem diferente da aprovada (ex.: mirror não oficial)", () => {
    const evil = "https://mirror.example/xlsx-0.20.3.tgz";
    const p = evaluateNonRegistryDependencies(lock(`{integrity: ${INT_OK}, tarball: ${evil}}`, "0.20.3", "xlsx", evil), [PIN], ok("0.20.3"));
    expect(p.join("\n")).toMatch(/difere da origem aprovada/);
  });

  it("recusa versão vulnerável no lockfile ou instalada", () => {
    const p1 = evaluateNonRegistryDependencies(lock(`{integrity: ${INT_OK}, tarball: ${URL_OK}}`, "0.18.5"), [PIN], ok("0.20.3"));
    expect(p1.join("\n")).toMatch(/abaixo da mínima segura/);
    const p2 = evaluateNonRegistryDependencies(lock(`{integrity: ${INT_OK}, tarball: ${URL_OK}}`), [PIN], ok("0.19.0"));
    expect(p2.join("\n")).toMatch(/versão instalada 0\.19\.0/);
    const p3 = evaluateNonRegistryDependencies(lock(`{integrity: ${INT_OK}, tarball: ${URL_OK}}`), [PIN], ok(null));
    expect(p3.join("\n")).toMatch(/não instalado/);
  });

  it("recusa QUALQUER dependência fora do registry não declarada", () => {
    const other = "https://example.com/pkg-1.0.0.tgz";
    const p = evaluateNonRegistryDependencies(lock(`{integrity: sha512-x, tarball: ${other}}`, "1.0.0", "pkg", other), [PIN], ok("1.0.0"));
    expect(p.join("\n")).toMatch(/sem declaração\/aprovação/);
  });

  it("o lockfile e a política reais do repositório estão conformes", () => {
    const policy = JSON.parse(readFileSync("security/non-registry-dependencies.json", "utf8"));
    const lockText = readFileSync("pnpm-lock.yaml", "utf8");
    const installed = JSON.parse(readFileSync("node_modules/xlsx/package.json", "utf8")).version;
    expect(evaluateNonRegistryDependencies(lockText, policy.pins, ok(installed))).toEqual([]);
    expect(compareVersions(installed, "0.20.2")).toBeGreaterThanOrEqual(0);
    expect(lockText).not.toMatch(/\bxlsx@0\.18\./);
  });
});

describe("audit-gate · baseline vazia continua bloqueando high/critical", () => {
  it("baseline do repositório está vazia e uma high nova é reportada como NOVA", () => {
    const baseline = JSON.parse(readFileSync("security/audit-baseline.json", "utf8"));
    expect(baseline.allowed).toEqual([]);
    const audit = { advisories: { "1": { github_advisory_id: "GHSA-new0-new0-new0", severity: "high", module_name: "x" } } };
    expect(evaluateAudit(audit, baseline.allowed).fresh.map((f: { ghsa: string }) => f.ghsa)).toEqual(["GHSA-new0-new0-new0"]);
  });
});

describe("auditoria independente — formas de resolução não-registry", () => {
  it("git, directory e resolução em bloco são detectadas; pré-release nunca é versão segura", () => {
    const lock = "packages:\n\n  foo@https://codeload.github.com/x/foo/tar.gz/abc:\n    resolution: {commit: abc, repo: https://github.com/x/foo, type: git}\n    version: 1.0.0\n\n  bar@file:../bar:\n    resolution: {directory: ../bar, type: directory}\n    version: 1.0.0\n\n  baz@1.0.0:\n    resolution:\n      tarball: https://evil.invalid/baz.tgz\n\n  ok@1.0.0:\n    resolution: {integrity: sha512-abc}\n\nsnapshots:\n";
    expect(findNonRegistryPackages(lock).map((p: { name: string }) => p.name)).toEqual(["foo", "bar", "baz"]);
    expect(evaluateNonRegistryDependencies(lock, [], () => null)).toHaveLength(3);
    expect(compareVersions("0.20.2-beta.1", "0.20.2")).toBeLessThan(0);
    expect(compareVersions("0.20.2", "0.20.2")).toBe(0);
  });
});

describe("PROMPT 11.6.1 · Frente F — versões inválidas nunca são seguras", () => {
  it("versão vazia/inválida no lockfile ou instalada ⇒ problema", () => {
    expect(compareVersions("abc", "0.20.2")).toBeLessThan(0);
    expect(compareVersions("", "0.20.2")).toBeLessThan(0);
    const lock = readFileSync("pnpm-lock.yaml", "utf8");
    const pins = JSON.parse(readFileSync("security/non-registry-dependencies.json", "utf8")).pins;
    expect(evaluateNonRegistryDependencies(lock, pins, () => "abc").some((p: string) => /instalada abc/.test(p))).toBe(true);
    expect(evaluateNonRegistryDependencies(lock, pins, () => "0.20.3-rc.1").some((p: string) => /pré-release/.test(p))).toBe(true);
    expect(evaluateNonRegistryDependencies(lock, pins, () => "0.20.3")).toEqual([]);
  });

  it("versão pré-release ou inválida no LOCKFILE ⇒ problema (mesmo com integridade e origem corretas)", () => {
    for (const v of ["0.20.3-rc.1", "abc"]) {
      const p = evaluateNonRegistryDependencies(lock(`{integrity: ${INT_OK}, tarball: ${URL_OK}}`, v), [PIN], ok("0.20.3"));
      expect(p.some((x: string) => /lockfile/.test(x) && /pré-release|inválida/.test(x))).toBe(true);
    }
  });
});
