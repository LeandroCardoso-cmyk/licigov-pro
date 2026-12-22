/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CD-PROG-01-REGISTRATION-DESTINATION-FIX — registro técnico da candidata CD-PROG-01 como NOVA revisão DRAFT sobre a identidade CD EXISTENTE, com o
 * DESTINO EXATO do pino, contra MySQL REAL DESCARTÁVEL. Nada aqui é registro em staging (prova técnica ≠ registro real ≠ aprovação humana).
 *
 * A fixture reproduz os sinais REAIS lidos no staging em 17/12/2026 (sem dados reais): APP_ENV=staging; org 3 com slug real
 * `prefeitura-sintetica-homologacao-02`; identidade `ti1009c499134b713c1e84`; rev1 `tr6174c300fd21ae2d3608` PUBLICADA (DR01 1856aad2…) e vinculada;
 * flag de modelos ligada; política M8 de valores demonstrativos NÃO autorizada para a org 3 (fora da configuração; slug ≠ `homologacao-sintetica`).
 * A base da fixture é publicada/vinculada pelo mecanismo de teste (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED; não é ato do órgão).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import path from "node:path";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const env = vi.hoisted(() => ({ appEnv: "staging" as string | undefined }));
vi.mock("../../services/institutionalTemplates/registrationEnvironment", () => ({ registrationAppEnv: () => env.appEnv ?? null }));

import { runMigrations } from "../../bootstrap";
import { createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { planCandidateRegistration, registerCandidateDraft } from "../../services/institutionalTemplates/candidateRegistrationService";
import { findRegistrationPin } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { TemplateGovernanceService } from "../../services/institutionalTemplates/governanceService";
import { homologationDemonstrativeAllowed, parseHomologationOrgIds } from "../../config/homologation";
import { cleanupOrgs, ctxOf, decision, setFlag } from "../helpers/institutionalTemplatesE2eWorld";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { hashPassword } from "../../services/passwordSecurity";
import { main as candidateCli } from "../../../scripts/register-model-candidate";

const DB = process.env.DATABASE_URL;
const ORG = 3;
const OTHER = 996_931;
const SLUG = "prefeitura-sintetica-homologacao-02";
const IDENTITY = "ti1009c499134b713c1e84";
const REV1 = "tr6174c300fd21ae2d3608";
const RUN = Date.now().toString(36);
const U_OP = 1101;
let keySeq = 0;
const key = (p: string) => `${p}-${RUN}-${++keySeq}-cl02`;
let conn: mysql.Connection;
let createdOrg3 = false;
const USERS: number[] = [];
const rows = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await conn.execute(sql, args as never))[0] as T[];
const ports = () => createTemplateWorkflowPorts();
const DR01 = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01")!;
const CDP = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01.cdp1")!;
const expected = { semanticHash: CDP.semanticHash, baselineSemanticHash: CDP.baseline!.semanticHash, sourceSha256: CDP.sourceSha256 };
const req = (org: number, over: Record<string, any> = {}): any => ({
  organizationId: org, identityId: IDENTITY, runId: key("run"), modelKey: CDP.modelKey, packageVersion: CDP.sourceLogicalVersion, actorUserId: U_OP,
  expected, decision: decision({ basisReference: "Execução sintética de teste (MECHANISM_ONLY)" }), ...over,
});
const revs = () => rows<{ id: string; status: string; semantic_hash: string }>("SELECT id, status, semantic_hash FROM institutional_template_revisions WHERE organization_id = ? AND identity_id = ? ORDER BY revision", [ORG, IDENTITY]);
const bindings = () => rows<{ id: string; pinned_revision_id: string; active_scope_key: string | null }>("SELECT id, pinned_revision_id, active_scope_key FROM institutional_template_bindings WHERE organization_id = ? AND identity_id = ?", [ORG, IDENTITY]);
const failed = (plan: { checks: readonly { id: string; ok: boolean }[] }) => plan.checks.filter((c) => !c.ok).map((c) => c.id);
async function withEnv<T>(value: string | undefined, fn: () => Promise<T>): Promise<T> {
  const prev = env.appEnv; env.appEnv = value;
  try { return await fn(); } finally { env.appEnv = prev; }
}

describe.skipIf(!DB)("CD-PROG-01 — destino EXATO do registro DRAFT (MySQL descartável, sinais reais do staging)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    if ((await rows("SELECT id FROM organizations WHERE id = ?", [ORG])).length > 0) {
      throw new Error("a org 3 já existe neste banco: o teste só roda em banco descartável sem a org 3 (nada foi alterado)");
    }
    await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, 'Prefeitura Sintética — Homologação 02 (banco descartável)', ?, 1)", [ORG, SLUG]);
    createdOrg3 = true;
    await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, 'Outra org sintética', ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [OTHER, `cl02-${OTHER}`]);
    for (const o of [ORG, OTHER]) { await setFlag(conn, o, true); invalidateFlagCache("FF_INSTITUTIONAL_TEMPLATES_V1", o); }
    // Fixture com os ids EXATOS do staging: a porta de ids devolve a identidade e a rev1 reais nas primeiras gerações.
    const fixed: Record<string, string[]> = { ti: [IDENTITY], tr: [REV1] };
    const base = createTemplateWorkflowPorts();
    const fixturePorts = { ...base, ids: { newId: (prefix: "ti" | "tr" | "tb" | "td") => fixed[prefix]?.shift() ?? base.ids.newId(prefix) } };
    await registerCandidateDraft(fixturePorts as any, {
      organizationId: ORG, runId: key("dr01"), modelKey: DR01.modelKey, packageVersion: DR01.sourceLogicalVersion, actorUserId: U_OP,
      expected: { semanticHash: DR01.semanticHash, sourceSha256: DR01.sourceSha256 }, decision: decision({ basisReference: "Base sintética de teste" }),
    } as any);
    const neutral = (b: string) => decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: b, reason: "Registro sintético de teste automatizado (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED)." });
    await new TemplateGovernanceService(base).recordLegalEvidence(ctxOf(ORG), { revisionId: REV1, expectedVersion: 0, confirm: true, idempotencyKey: key("ev"), decision: neutral("Evidência sintética — não é parecer"), evidence: { sourceLogicalVersion: DR01.sourceLogicalVersion, sourceSha256: DR01.sourceSha256 } } as any);
    const wf = new InstitutionalTemplatesWorkflow(base);
    await wf.approve(ctxOf(ORG), { revisionId: REV1, expectedStatus: "DRAFT", confirm: true, idempotencyKey: key("ap"), decision: neutral("Aprovação sintética") } as any);
    await wf.publish(ctxOf(ORG), { revisionId: REV1, expectedStatus: "APPROVED", confirm: true, idempotencyKey: key("pb"), decision: neutral("Publicação sintética") } as any);
    await wf.setBinding(ctxOf(ORG), { documentKind: "contr_direta", scope: {}, identityId: IDENTITY, pinnedRevisionId: REV1, effectiveFrom: "2026-01-01T00:00:00Z", confirm: true } as any);
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, OTHER]).catch(() => {});
    await conn.query("DELETE FROM organization_members WHERE organizationId IN (?, ?)", [ORG, OTHER]).catch(() => {});
    if (USERS.length) await conn.query(`DELETE FROM users WHERE id IN (${USERS.join(",")})`).catch(() => {});
    if (createdOrg3) await conn.execute("DELETE FROM organizations WHERE id = ?", [ORG]).catch(() => {});
    await conn.execute("DELETE FROM organizations WHERE id = ?", [OTHER]).catch(() => {});
    await conn.end();
  }, 120_000);

  it("fixture = staging: ids exatos, rev1 PUBLISHED vinculada; política M8 NÃO autoriza a org 3 (intacta e não usada pelo registro)", async () => {
    expect(await revs()).toEqual([{ id: REV1, status: "PUBLISHED", semantic_hash: DR01.semanticHash }]);
    expect((await bindings()).map((b) => b.pinned_revision_id)).toEqual([REV1]);
    expect(CDP.destination).toEqual({ appEnv: "staging", organizationId: 3, organizationSlug: SLUG, identityId: IDENTITY, baselineRevisionId: REV1 });
    // Condições REAIS do staging para a M8: org 3 fora da configuração e slug ≠ `homologacao-sintetica` ⇒ recusa (inalterada).
    expect(homologationDemonstrativeAllowed({ appEnv: "staging", allowedOrgIds: parseHomologationOrgIds(""), organization: { id: 3, slug: SLUG } })).toBe(false);
    expect(homologationDemonstrativeAllowed({ appEnv: "staging", allowedOrgIds: [3], organization: { id: 3, slug: SLUG } })).toBe(false);
  });

  it("ambiente: production, development e ausente ⇒ recusa no plano e na escrita, sem efeito", async () => {
    const before = await revs();
    for (const e of ["production", "development", undefined]) {
      await withEnv(e, async () => {
        expect(failed(await planCandidateRegistration(ports(), req(ORG))), String(e)).toContain("DESTINATION_APP_ENV");
        await expect(registerCandidateDraft(ports(), req(ORG)), String(e)).rejects.toThrow(/DESTINATION_APP_ENV/);
      });
    }
    expect(await revs()).toEqual(before);
  }, 120_000);

  it("organização: outra org e org 1 ⇒ recusa; slug real divergente (inclusive o slug da M8) ⇒ recusa no plano e na escrita", async () => {
    const before = await revs();
    const other = await planCandidateRegistration(ports(), req(OTHER));
    expect(failed(other)).toEqual(expect.arrayContaining(["ORGANIZATION_ALLOWED", "DESTINATION_ORGANIZATION"]));
    await expect(registerCandidateDraft(ports(), req(OTHER))).rejects.toThrow(/ORGANIZATION_ALLOWED/);
    expect(failed(await planCandidateRegistration(ports(), req(1)))).toEqual(expect.arrayContaining(["ORGANIZATION_ALLOWED", "DESTINATION_ORGANIZATION"]));
    for (const slug of ["homologacao-sintetica", `${SLUG}-x`, "prefeitura-sintetica-homologacao"]) {
      await conn.execute("UPDATE organizations SET slug = ? WHERE id = ?", [slug, ORG]);
      try {
        expect(failed(await planCandidateRegistration(ports(), req(ORG))), slug).toContain("DESTINATION_ORGANIZATION_SLUG");
        await expect(registerCandidateDraft(ports(), req(ORG)), slug).rejects.toThrow(/DESTINATION_ORGANIZATION_SLUG/);
      } finally {
        await conn.execute("UPDATE organizations SET slug = ? WHERE id = ?", [SLUG, ORG]);
      }
    }
    expect(await revs()).toEqual(before);
  }, 120_000);

  it("identidade, linha de base divergente/não publicada e hash adulterado ⇒ recusa sem efeito", async () => {
    const before = await revs();
    expect(failed(await planCandidateRegistration(ports(), req(ORG, { identityId: "ti0000000000000000000x" })))).toEqual(expect.arrayContaining(["DESTINATION_IDENTITY", "IDENTITY_IN_TENANT"]));
    const wrongBase = { ...expected, baselineSemanticHash: "1".repeat(64) };
    expect(failed(await planCandidateRegistration(ports(), req(ORG, { expected: wrongBase })))).toEqual(expect.arrayContaining(["BASELINE_EXPECTED", "BASELINE_PUBLISHED", "DESTINATION_BASELINE_REVISION"]));
    await expect(registerCandidateDraft(ports(), req(ORG, { expected: wrongBase }))).rejects.toThrow(/DESTINATION_BASELINE_REVISION/);
    expect(failed(await planCandidateRegistration(ports(), req(ORG, { expected: { ...expected, semanticHash: "0".repeat(64) } })))).toContain("SEMANTIC_HASH_EXPECTED");
    // Linha de base NÃO publicada (estado simulado SÓ neste banco descartável, restaurado em seguida).
    await conn.execute("UPDATE institutional_template_revisions SET status = 'APPROVED' WHERE id = ?", [REV1]);
    try {
      expect(failed(await planCandidateRegistration(ports(), req(ORG)))).toEqual(expect.arrayContaining(["BASELINE_PUBLISHED", "DESTINATION_BASELINE_REVISION"]));
      await expect(registerCandidateDraft(ports(), req(ORG))).rejects.toThrow(/BASELINE_PUBLISHED/);
    } finally {
      await conn.execute("UPDATE institutional_template_revisions SET status = 'PUBLISHED' WHERE id = ?", [REV1]);
    }
    expect(await revs()).toEqual(before);
  }, 120_000);

  it("CLI sem autorização: executor sem membership ou viewer ⇒ recusado antes de escrever", async () => {
    const dbName = new URL(DB!).pathname.slice(1);
    const user = async (role: string | null) => {
      const email = `cl02-${RUN}-${++keySeq}@orgao-sintetico.test`;
      const [r] = await conn.execute("INSERT INTO users (openId, name, email, passwordHash, loginMethod) VALUES (?, ?, ?, ?, 'password')", [`cl02-${RUN}-${keySeq}`, `Executor ${keySeq}`, email, await hashPassword("Senha-Sintetica-1!")]) as any;
      USERS.push(r.insertId);
      if (role) await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [ORG, r.insertId, role]);
      return email;
    };
    const authority = path.join(mkdtempSync(path.join(tmpdir(), "cl02-auth-")), "authority.json");
    writeFileSync(authority, JSON.stringify({ decidedByName: "Executor Sintético", decidedByRole: "Operador", decidedAt: "2026-12-17", basisReference: "Execução sintética de teste", reason: "Registro DRAFT (MECHANISM_ONLY)" }));
    const run = async (email: string) => {
      const saved = { e: process.env.CANDIDATE_EXECUTOR_EMAIL, p: process.env.CANDIDATE_EXECUTOR_PASSWORD, argv: process.argv };
      try {
        process.env.CANDIDATE_EXECUTOR_EMAIL = email; process.env.CANDIDATE_EXECUTOR_PASSWORD = "Senha-Sintetica-1!";
        process.argv = ["node", "register-model-candidate.ts", "--mode=execute", `--organization-id=${ORG}`, `--identity-id=${IDENTITY}`, `--model-key=${CDP.modelKey}`,
          `--package-version=${CDP.sourceLogicalVersion}`, `--expect-semantic-hash=${CDP.semanticHash}`, `--expect-baseline-hash=${CDP.baseline!.semanticHash}`,
          `--expect-source-sha256=${CDP.sourceSha256}`, `--authority-file=${authority}`, `--confirm=REGISTER_CANDIDATE_DRAFT:${ORG}:${IDENTITY}:${CDP.semanticHash.slice(0, 12)}`,
          `--expect-database=${dbName}`, "--allow-production"];
        return await candidateCli();
      } finally {
        if (saved.e === undefined) delete process.env.CANDIDATE_EXECUTOR_EMAIL; else process.env.CANDIDATE_EXECUTOR_EMAIL = saved.e;
        if (saved.p === undefined) delete process.env.CANDIDATE_EXECUTOR_PASSWORD; else process.env.CANDIDATE_EXECUTOR_PASSWORD = saved.p;
        process.argv = saved.argv;
      }
    };
    const before = await revs();
    await expect(run(await user(null))).rejects.toThrow(/EXECUTOR_AUTH_FAILED/);
    await expect(run(await user("viewer"))).rejects.toThrow(/EXECUTOR_AUTH_FAILED/);
    expect(await revs()).toEqual(before);
  }, 120_000);

  it("destino exato: PLAN APTO → DRAFT + procedência; rev1 PUBLISHED/hash/binding intactos; replay e concorrência sem duplicar", async () => {
    const bindBefore = await bindings();
    const plan = await planCandidateRegistration(ports(), req(ORG));
    expect(failed(plan)).toEqual([]);
    expect(plan).toMatchObject({ ok: true, action: "REGISTER_DRAFT", mode: "REVISION_ON_EXISTING_IDENTITY", identityId: IDENTITY, baselineRevisionId: REV1 });
    expect(await revs()).toHaveLength(1);                                                     // plano é somente leitura
    const [a, b] = await Promise.all([registerCandidateDraft(ports(), req(ORG)), registerCandidateDraft(ports(), req(ORG))]);
    const all = await revs();
    expect(all).toHaveLength(2);
    expect(all[0]).toEqual({ id: REV1, status: "PUBLISHED", semantic_hash: DR01.semanticHash });
    expect(all[1]).toMatchObject({ status: "DRAFT", semantic_hash: CDP.semanticHash });
    expect(new Set([a.revisionId, b.revisionId])).toEqual(new Set([all[1].id]));
    expect([a.provenance, b.provenance]).toContain("RECORDED");
    expect(await bindings()).toEqual(bindBefore);                                            // vínculo ativo continua na rev1
    const replay = await registerCandidateDraft(ports(), req(ORG));
    expect(replay).toMatchObject({ performed: "NONE", provenance: "ALREADY_RECORDED", revisionId: all[1].id });
    expect(await revs()).toHaveLength(2);
    const after = await planCandidateRegistration(ports(), req(ORG));
    expect(after).toMatchObject({ action: "NONE", candidateStatus: "DRAFT", candidateProvenanceRecorded: true });
    // Nenhuma aprovação/publicação: só a rev1 está PUBLISHED; nenhuma revisão APPROVED.
    expect((await revs()).filter((r) => r.status !== "DRAFT").map((r) => r.id)).toEqual([REV1]);
  }, 180_000);
});
