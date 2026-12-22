/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MODEL-ENABLEMENT-FAST-01 — MySQL REAL, tenants SINTÉTICOS descartáveis. Só roda com DATABASE_URL. Nada aqui é registro em staging.
 *
 * Frente A (DEC-ME01): primeiro registro governado (identidade + 1ª revisão DRAFT + procedência) de pacotes da allowlist — CD DR01 com
 * hash exato e um representante por natureza documental —; replay; concorrência; recuperação de falha parcial de procedência; recusas
 * (fora da allowlist, hash divergente, identidade existente, flag desligada, tenant); CLI com executor AUTENTICADO e papel; nunca aprova,
 * publica ou vincula.
 * Frente B (OWN-03): forma de adjudicação confirmada UMA vez (ponto único), RBAC/tenant/CAS/idempotência/evento, reutilização pelo TR e
 * pelo Edital (preparação), pendência sem decisão. Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";
import path from "node:path";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

const tenant = vi.hoisted(() => ({ org: 1, role: "owner" as string }));
vi.mock("../../services/tenantService", () => ({
  getMembership: vi.fn(async (userId: number, organizationId: number) => ({ id: 1, organizationId, userId, role: tenant.role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() })),
  resolveTenantForUser: vi.fn(async () => ({
    organizationId: tenant.org,
    membership: { id: 1, organizationId: tenant.org, userId: 1, role: tenant.role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
  })),
}));

import { runMigrations, validateSchema } from "../../bootstrap";
import { createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { planCandidateRegistration, registerCandidateDraft } from "../../services/institutionalTemplates/candidateRegistrationService";
import { CANDIDATE_REGISTRATION_ALLOWLIST, findRegistrationPin, type CandidateRegistrationPin } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { procurementProcessRouter } from "../../routers/procurementProcessRouter";
import { makeContext, mockUser } from "../helpers/fixtures";
import { cleanupOrgs, ctxOf, decision, seedWorld, setFlag } from "../helpers/institutionalTemplatesE2eWorld";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { hashPassword } from "../../services/passwordSecurity";
import { main as candidateCli } from "../../../scripts/register-model-candidate";
import { buildContextReuse, loadItemStructure } from "../../services/institutionalTemplates/editalContextReuse";
import { listContextFacts } from "../../db/procurementContext";
import { BLL_CATALOG } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const STAMP = Date.now() % 1_000_000;
const BASE_ORG = 966_000_000 + (STAMP % 20_000) * 100;
const RUN = STAMP.toString(36);
let orgSeq = 0;
let keySeq = 0;
const key = (p: string) => `${p}-${RUN}-${++keySeq}-mef`;
const ORGS: number[] = [];
const USERS: number[] = [];
const newOrg = () => { const o = BASE_ORG + orgSeq++; ORGS.push(o); return o; };
const U_OP = 1101;

let conn: mysql.Connection;
const rows = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await conn.execute(sql, args as never))[0] as T[];
const ctx = (org: number, role: string, userId: number) => {
  tenant.org = org; tenant.role = role;
  return { ...makeContext({ ...mockUser, id: userId }), correlationId: `corr-mef-${org}-${userId}-${++keySeq}`, requestId: `req-mef-${org}` } as any;
};
const proc = (org: number, role = "operator", userId = U_OP) => procurementProcessRouter.createCaller(ctx(org, role, userId));
const ports = () => createTemplateWorkflowPorts();
const pinOf = (modelKey: string): CandidateRegistrationPin => CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.modelKey === modelKey && p.mode === "FIRST_REGISTRATION")!;
const req = (org: number, p: CandidateRegistrationPin, over: Record<string, unknown> = {}): any => ({
  organizationId: org, runId: key("run"), modelKey: p.modelKey, packageVersion: p.sourceLogicalVersion, actorUserId: U_OP,
  expected: { semanticHash: p.semanticHash, sourceSha256: p.sourceSha256 }, decision: decision({ basisReference: "Execução sintética de teste (MECHANISM_ONLY)" }), ...over,
});
const identitiesOf = (org: number, kind: string, slug: string) => rows("SELECT id FROM institutional_template_identities WHERE organization_id = ? AND document_kind = ? AND slug = ?", [org, kind, slug]);
const revisionsOfOrg = (org: number) => rows<{ id: string; status: string; semantic_hash: string }>("SELECT id, status, semantic_hash FROM institutional_template_revisions WHERE organization_id = ?", [org]);
const bindingsOfOrg = (org: number) => rows("SELECT id FROM institutional_template_bindings WHERE organization_id = ?", [org]);
const flagOrg = async (on = true) => { const org = newOrg(); await setFlag(conn, org, on); invalidateFlagCache("FF_INSTITUTIONAL_TEMPLATES_V1", org); return org; };

describe.skipIf(!DB)("MODEL-ENABLEMENT-FAST-01 (MySQL real, tenants sintéticos)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await validateSchema(conn);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS).catch(() => {});
    if (ORGS.length) {
      const q = ORGS.join(",");
      for (const t of ["procurement_context_facts", "process_timeline", "idempotency_keys"]) await conn.query(`DELETE FROM ${t} WHERE ${t === "idempotency_keys" ? "organizationId" : "organization_id"} IN (${q})`).catch(() => {});
      await conn.query(`DELETE FROM organization_members WHERE organizationId IN (${q})`).catch(() => {});
    }
    if (USERS.length) await conn.query(`DELETE FROM users WHERE id IN (${USERS.join(",")})`).catch(() => {});
    await conn.end();
  }, 120_000);

  // ─────────────────────────────── Frente A ───────────────────────────────
  it("A1 — CD DR01 (hash exato): plano → primeiro registro DRAFT + procedência; nenhuma aprovação, publicação ou vínculo; replay converge", async () => {
    const org = await flagOrg();
    const p = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01")!;
    expect(p.semanticHash).toBe("1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62");
    const plan = await planCandidateRegistration(ports(), req(org, p));
    expect(plan.checks.filter((c) => !c.ok)).toEqual([]);
    expect(plan).toMatchObject({ ok: true, action: "REGISTER_FIRST", mode: "FIRST_REGISTRATION", identityId: null, target: { documentKind: "contr_direta", slug: "contratacao-direta" } });
    expect(await revisionsOfOrg(org)).toHaveLength(0);                                  // plano é somente leitura
    const done = await registerCandidateDraft(ports(), req(org, p));
    expect(done).toMatchObject({ performed: "REGISTER_FIRST", provenance: "RECORDED" });
    const revs = await revisionsOfOrg(org);
    expect(revs).toHaveLength(1);
    expect(revs[0]).toMatchObject({ status: "DRAFT", semantic_hash: p.semanticHash });
    expect(await identitiesOf(org, "contr_direta", "contratacao-direta")).toHaveLength(1);
    expect(await bindingsOfOrg(org)).toHaveLength(0);
    const again = await registerCandidateDraft(ports(), req(org, p));
    expect(again).toMatchObject({ performed: "NONE", provenance: "ALREADY_RECORDED", revisionId: done.revisionId });
    expect(await revisionsOfOrg(org)).toHaveLength(1);
  }, 120_000);

  it("A2 — um representante de cada natureza documental registra como 1ª revisão DRAFT (sem aprovação/publicação/vínculo)", async () => {
    const org = await flagOrg();
    // MODEL-DISTRIBUTION-BATCH-01: DFD, ETP, PP DR01 e TR DR01 são distribuídos (adoção pelo fluxo normal) — a rota de registro de CANDIDATA os recusa (CANDIDATE_FLAG)
    const reps = ["PB_PROJETO_BASICO_ENGENHARIA",
      "EDITAL_PREGAO_PRESENCIAL", "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", "CT_CONTRATO_PRESTACAO_SERVICOS", "TA_TERMO_ADITIVO", "AP_TERMO_APOSTILAMENTO",
      "EX_TERMO_EXTINCAO_CONTRATUAL", "PJ_PARECER_JURIDICO_CONTRATACOES"];
    for (const mk of reps) {
      const p = pinOf(mk);
      const r = await registerCandidateDraft(ports(), req(org, p));
      expect(r, mk).toMatchObject({ performed: "REGISTER_FIRST", provenance: "RECORDED" });
      expect(await identitiesOf(org, p.documentKind, p.slug), mk).toHaveLength(1);
    }
    const revs = await revisionsOfOrg(org);
    expect(revs).toHaveLength(reps.length);
    expect(revs.every((r) => r.status === "DRAFT")).toBe(true);
    expect(await bindingsOfOrg(org)).toHaveLength(0);
  }, 300_000);

  it("A2b — os 4 pacotes do lote 1 distribuídos NÃO registram pela rota de candidata (fechada; a adoção usa o fluxo normal) e nada é escrito", async () => {
    const org = await flagOrg();
    for (const mk of ["DFD_FORMALIZACAO_DEMANDA", "ETP_ESTUDO_TECNICO_PRELIMINAR", "TR_TERMO_REFERENCIA_BENS_SERVICOS", "PP_PESQUISA_PRECOS"]) {
      const p = pinOf(mk);
      await expect(registerCandidateDraft(ports(), req(org, p)), mk).rejects.toThrow(/CANDIDATE_FLAG/);
    }
    expect(await revisionsOfOrg(org)).toHaveLength(0);
  }, 120_000);

  it("A3 — concorrência com o mesmo pacote: exatamente UMA identidade e UMA revisão", async () => {
    const org = await flagOrg();
    const p = pinOf("TA_TERMO_ADITIVO");
    const out = await Promise.allSettled(Array.from({ length: 5 }, () => registerCandidateDraft(ports(), req(org, p))));
    expect(out.filter((o) => o.status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    expect(await identitiesOf(org, p.documentKind, p.slug)).toHaveLength(1);
    expect(await revisionsOfOrg(org)).toHaveLength(1);
  }, 120_000);

  it("A4 — falha parcial de procedência: DRAFT persistido sem procedência é RETOMADO (sem 2ª revisão nem 2ª identidade)", async () => {
    const org = await flagOrg();
    const p = pinOf("CT_CONTRATO_AQUISICAO_BENS");
    const real = createTemplateWorkflowPorts();
    const failing = { ...real, governance: { ...real.governance!, recordGovernanceDecision: async () => { throw new Error("falha injetada na procedência"); } } } as any;
    const bad = await registerCandidateDraft(failing, req(org, p));
    expect(bad.provenance).toBe("FAILED");
    expect(await revisionsOfOrg(org)).toHaveLength(1);
    const plan = await planCandidateRegistration(ports(), req(org, p));
    expect(plan.action).toBe("RECORD_PROVENANCE");
    const ok = await registerCandidateDraft(ports(), req(org, p));
    expect(ok).toMatchObject({ performed: "RECORD_PROVENANCE", provenance: "RECORDED", revisionId: bad.revisionId });
    expect(await revisionsOfOrg(org)).toHaveLength(1);
    expect(await identitiesOf(org, p.documentKind, p.slug)).toHaveLength(1);
  }, 120_000);

  it("A5 — recusas sem escrita: fora da allowlist, hash divergente, identidade já existente, --identity-id no 1º registro, flag desligada, outro tenant", async () => {
    const org = await flagOrg();
    const p = pinOf("PJ_PARECER_JURIDICO_CONTRATACOES");
    await expect(registerCandidateDraft(ports(), req(org, p, { modelKey: "RP_ATA_REGISTRO_PRECOS", packageVersion: "1.0.0-draft" }))).rejects.toThrow(/recusado|MODEL_SUPPORTED|identidade/);
    await expect(registerCandidateDraft(ports(), req(org, p, { expected: { semanticHash: "0".repeat(64), sourceSha256: p.sourceSha256 } }))).rejects.toThrow(/SEMANTIC_HASH_EXPECTED/);
    await expect(registerCandidateDraft(ports(), req(org, p, { identityId: "ti-qualquer" }))).rejects.toThrow(/FIRST_REGISTRATION_TARGET/);
    expect(await revisionsOfOrg(org)).toHaveLength(0);
    // identidade do órgão com o mesmo identificador e revisão PRÓPRIA (modelo do tenant): não é primeiro registro
    await new InstitutionalTemplatesWorkflow(ports()).createIdentity(ctxOf(org, U_OP), { documentKind: "parecer", slug: p.slug, displayName: "Parecer próprio do órgão (sintético)" });
    const blocked = await planCandidateRegistration(ports(), req(org, p));
    expect(blocked.ok).toBe(false);                                                    // identidade do órgão (mesmo identificador) ⇒ não é primeiro registro
    expect(blocked.checks.find((c) => c.id === "IDENTITY_UNIQUE_FIRST")!.ok).toBe(false);
    await expect(registerCandidateDraft(ports(), req(org, p))).rejects.toThrow(/IDENTITY_UNIQUE_FIRST/);
    expect(await revisionsOfOrg(org)).toHaveLength(0);
    const off = await flagOrg(false);
    await expect(registerCandidateDraft(ports(), req(off, p))).rejects.toThrow(/MODULE_DISABLED/);
    expect(await revisionsOfOrg(off)).toHaveLength(0);
    const other = await flagOrg();
    expect((await planCandidateRegistration(ports(), req(other, p))).action).toBe("REGISTER_FIRST");   // nada do órgão A vaza para o B
  }, 120_000);

  it("A6 — CLI: executor AUTENTICADO com papel ≥ operador; leitor/não membro recusados; confirmação exata com 'new:<slug>'", async () => {
    const org = await flagOrg();
    const p = pinOf("TA_TERMO_ADITIVO");
    const dbName = new URL(DB!).pathname.slice(1);
    const user = async (role: string | null) => {
      const email = `mef-${RUN}-${++keySeq}@orgao-sintetico.test`;
      const [r] = await conn.execute("INSERT INTO users (openId, name, email, passwordHash, loginMethod) VALUES (?, ?, ?, ?, 'password')", [`mef-${RUN}-${keySeq}`, `Executor ${keySeq}`, email, await hashPassword("Senha-Sintetica-1!")]) as any;
      USERS.push(r.insertId);
      if (role) await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
      return { id: r.insertId as number, email };
    };
    const authority = path.join(mkdtempSync(path.join(tmpdir(), "mef-auth-")), "authority.json");
    writeFileSync(authority, JSON.stringify({ decidedByName: "Executor Sintético", decidedByRole: "Operador", decidedAt: "2026-12-16", basisReference: "Execução sintética de teste", reason: "Registro DRAFT (MECHANISM_ONLY)" }));
    const run = async (email: string, extra: string[] = []) => {
      const saved = { e: process.env.CANDIDATE_EXECUTOR_EMAIL, p: process.env.CANDIDATE_EXECUTOR_PASSWORD, argv: process.argv };
      try {
        process.env.CANDIDATE_EXECUTOR_EMAIL = email; process.env.CANDIDATE_EXECUTOR_PASSWORD = "Senha-Sintetica-1!";
        process.argv = ["node", "register-model-candidate.ts", "--mode=execute", `--organization-id=${org}`, `--model-key=${p.modelKey}`, `--package-version=${p.sourceLogicalVersion}`,
          `--expect-semantic-hash=${p.semanticHash}`, `--expect-source-sha256=${p.sourceSha256}`, `--authority-file=${authority}`,
          `--confirm=REGISTER_CANDIDATE_DRAFT:${org}:new:${p.slug}:${p.semanticHash.slice(0, 12)}`, `--expect-database=${dbName}`, "--allow-production", ...extra];
        return await candidateCli();
      } finally {
        if (saved.e === undefined) delete process.env.CANDIDATE_EXECUTOR_EMAIL; else process.env.CANDIDATE_EXECUTOR_EMAIL = saved.e;
        if (saved.p === undefined) delete process.env.CANDIDATE_EXECUTOR_PASSWORD; else process.env.CANDIDATE_EXECUTOR_PASSWORD = saved.p;
        process.argv = saved.argv;
      }
    };
    const viewer = await user("viewer"); const stranger = await user(null); const op = await user("operator");
    await expect(run(viewer.email)).rejects.toThrow(/EXECUTOR_AUTH_FAILED/);
    await expect(run(stranger.email)).rejects.toThrow(/EXECUTOR_AUTH_FAILED/);
    await expect(run(op.email, ["--identity-id=ti-x"])).rejects.toThrow(/não aceita --identity-id/);
    expect(await revisionsOfOrg(org)).toHaveLength(0);
    expect(await run(op.email)).toBe(0);
    const revs = await revisionsOfOrg(org);
    expect(revs).toHaveLength(1);
    const dec = await rows("SELECT recorded_by_user_id u FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [org, revs[0].id]);
    expect(dec.length).toBeGreaterThan(0);
    expect(dec.every((d: any) => Number(d.u) === op.id)).toBe(true);                    // ator = usuário AUTENTICADO
  }, 180_000);

  // ─────────────────────────────── Frente B ───────────────────────────────
  it("B1 — forma de adjudicação: pendente com sugestão → confirmação única (RBAC, tenant, CAS, idempotência, evento) → reutilizada pelo Edital", async () => {
    const org = newOrg();
    const w = await seedWorld(conn, org, "adj", { flagOn: true, adjudication: null });
    const st0: any = await proc(org).adjudicationForm({ processId: w.processId });
    expect(st0.selection.form).toBeNull();
    expect(st0.suggestion.form).toBe("item");                                           // itens sem lote ⇒ só SUGESTÃO
    const reuse = async () => buildContextReuse({ catalog: BLL_CATALOG, orgRecord: null, trAssertions: await listContextFacts(org, w.processId), asOf: "2026-12-16", items: await loadItemStructure(org, w.processId) });
    expect((await reuse()).problems.get("decisao.formaJulgamento")).toMatchObject({ code: "ADJUDICATION_PENDING" });
    expect((await reuse()).values.has("decisao.formaJulgamento")).toBe(false);

    await expect(proc(org, "viewer").recordAdjudicationForm({ processId: w.processId, form: "item", expectedValueHash: null })).rejects.toMatchObject({ code: "FORBIDDEN" });
    const other = newOrg(); await seedWorld(conn, other, "adj-b", { flagOn: true, adjudication: null });
    await expect(proc(other).recordAdjudicationForm({ processId: w.processId, form: "item", expectedValueHash: null })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await expect(proc(other).adjudicationForm({ processId: w.processId })).rejects.toMatchObject({ code: "NOT_FOUND" });

    const r1: any = await proc(org).recordAdjudicationForm({ processId: w.processId, form: "item", expectedValueHash: null });
    expect(r1).toMatchObject({ recorded: true, selection: { form: "item", actorUserId: U_OP, conflict: false } });
    const r2: any = await proc(org).recordAdjudicationForm({ processId: w.processId, form: "item", expectedValueHash: r1.selection.valueHash });
    expect(r2.recorded).toBe(false);                                                    // mesmo valor ⇒ idempotente
    await expect(proc(org).recordAdjudicationForm({ processId: w.processId, form: "lote", expectedValueHash: null })).rejects.toMatchObject({ code: "CONFLICT" }); // CAS
    const facts = await rows("SELECT COUNT(*) n FROM procurement_context_facts WHERE organization_id = ? AND process_id = ? AND path = 'selection.adjudicationForm'", [org, w.processId]);
    expect(Number((facts[0] as any).n)).toBe(1);
    const ev = await rows("SELECT summary FROM process_timeline WHERE organization_id = ? AND process_id = ? AND summary LIKE 'Forma de adjudicação confirmada%'", [org, w.processId]);
    expect(ev).toHaveLength(1);

    const ok = await reuse();
    expect(ok.values.get("decisao.formaJulgamento")).toMatchObject({ value: "item", origin: { ref: { actorUserId: U_OP } } });
    // decisão alterada conscientemente (CAS sobre o valor visto) e incompatível com a estrutura ⇒ conflito explícito no Edital
    await proc(org).recordAdjudicationForm({ processId: w.processId, form: "lote", expectedValueHash: r1.selection.valueHash });
    expect((await reuse()).problems.get("decisao.formaJulgamento")).toMatchObject({ code: "ADJUDICATION_CONFLICT" });
    expect((await reuse()).values.has("decisao.formaJulgamento")).toBe(false);
  }, 180_000);
});
