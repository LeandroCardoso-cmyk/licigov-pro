/** CONTRACTUAL-CLOSURE-01 — a evidência do release é SOMENTE LEITURA e best-effort: nunca bloqueia nem vaza segredo. */
import { describe, it, expect } from "vitest";
import type mysql from "mysql2/promise";
import { logReleaseEvidence } from "../../db/releaseEvidence";

describe("evidência do release de migrations", () => {
  it("falha de leitura vira linha 'indisponível' (sem exceção, sem detalhe sensível)", async () => {
    const conn = { query: async () => { throw Object.assign(new Error("Access denied for user 'x'@'host' mysql://u:p@h/db"), { name: "Error" }); } } as unknown as mysql.Connection;
    const lines: string[] = [];
    expect(await logReleaseEvidence(conn, "antes", (m) => lines.push(m))).toBeNull();
    expect(lines).toEqual(["[evidência antes] indisponível (Error) — release segue sem esta evidência"]);
  });

  it("só emite SELECT", async () => {
    const seen: string[] = [];
    const conn = { query: async (sql: string) => { seen.push(sql); return [[{ n: 0, last: null }]]; } } as unknown as mysql.Connection;
    await logReleaseEvidence(conn, "depois", () => undefined);
    expect(seen.length).toBeGreaterThan(0);
    for (const s of seen) expect(s.trim()).toMatch(/^SELECT\b/i);
  });
});
