/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DOC-UX-01 — leitura documental da revisão contra MySQL REAL (ports reais, órgãos sintéticos; nunca a organização 1).
 *
 *  R1  Revisão DRAFT do BLL 1.0.1 registrada (antes de qualquer aprovação) é lida integralmente pela rota `revisions.reading`,
 *      identificada pelos mesmos id/hash/catálogo persistidos; o conteúdo projetado é o AST PERSISTIDO (fidelidade)
 *  R2  Somente leitura: nenhuma linha muda em revisões, identidades, eventos, decisões, vínculos, manifests ou activity_logs;
 *      status segue DRAFT; nenhuma IA é chamada
 *  R3  RBAC/tenant: viewer lê; outro órgão não enxerga (NOT_FOUND neutro); módulo desligado bloqueia
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const tenant = vi.hoisted(() => ({ org: 1, role: "owner" as string }));
vi.mock("../../services/tenantService", () => ({
  getMembership: vi.fn(async (userId: number, organizationId: number) => ({ id: 1, organizationId, userId, role: tenant.role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() })),
  resolveTenantForUser: vi.fn(async () => ({
    organizationId: tenant.org,
    membership: { id: 1, organizationId: tenant.org, userId: 1, role: tenant.role, invitedBy: null, ativo: true, createdAt: new Date(), updatedAt: new Date() },
  })),
}));
const llm = vi.hoisted(() => ({ calls: 0 }));
vi.mock("../../_core/llm", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: vi.fn(async () => { llm.calls++; throw new Error("a leitura não pode chamar IA"); }) };
});

import { runMigrations, validateSchema } from "../../bootstrap";
import { institutionalTemplatesRouter } from "../../routers/institutionalTemplatesRouter";
import { ModelRegistrationService } from "../../services/institutionalTemplates/modelRegistrationService";
import { createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { FF_INSTITUTIONAL_TEMPLATES_V1, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { buildTemplateReadingView } from "../../domain/institutionalTemplates/readingView";
import { BLL, cleanupOrgs, ctxOf } from "../helpers/institutionalTemplatesE2eWorld";
import { makeContext, mockUser } from "../helpers/fixtures";

const DB = process.env.DATABASE_URL;
const STAMP = Date.now() % 1_000_000;
// Faixa PRÓPRIA deste arquivo ([996.000.000, 998.000.000)).
const BASE_ORG = 996_000_000 + (STAMP % 20_000) * 100;
const RUN = STAMP.toString(36);
const ORGS: number[] = [];
let seq = 0;
let conn: mysql.Connection;
const rows = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await conn.execute(sql, args as never))[0] as T[];
const caller = (org: number, role: string) => {
  tenant.org = org; tenant.role = role;
  return institutionalTemplatesRouter.createCaller({ ...makeContext({ ...mockUser, id: 404 }), correlationId: `corr-docux-${org}`, requestId: `req-docux-${org}` } as any);
};
async function seedOrg(flagOn = true): Promise<number> {
  const org = BASE_ORG + seq++;
  ORGS.push(org);
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, ?, ?, 1) ON DUPLICATE KEY UPDATE nome = VALUES(nome)", [org, `Prefeitura Sintética DOC-UX-01 ${org}`, `docux-${RUN}-${org}`] as never);
  await conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, ?, ?, 100) ON DUPLICATE KEY UPDATE enabled = VALUES(enabled)", [org, FF_INSTITUTIONAL_TEMPLATES_V1, flagOn ? 1 : 0] as never);
  invalidateFlagCache(FF_INSTITUTIONAL_TEMPLATES_V1, org);
  return org;
}
const TABLES: ReadonlyArray<[string, string]> = [
  ["institutional_template_identities", "organization_id"], ["institutional_template_revisions", "organization_id"],
  ["institutional_template_events", "organization_id"], ["institutional_decisions", "organization_id"],
  ["institutional_template_bindings", "organization_id"], ["document_composition_manifests", "organization_id"],
  ["activity_logs", "organizationId"],
];
async function snapshot(org: number): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {};
  for (const [t, c] of TABLES) out[t] = (await rows(`SELECT COUNT(*) AS n FROM ${t} WHERE ${c} = ?`, [org]))[0];
  out.revisions = await rows("SELECT id, status, semantic_hash, ast_json, approval_decision_id, publish_decision_id FROM institutional_template_revisions WHERE organization_id = ? ORDER BY id", [org]);
  return out;
}

describe.skipIf(!DB)("DOC-UX-01 — leitura documental da revisão (MySQL real)", () => {
  let orgA = 0; let orgB = 0; let revisionId = "";

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await validateSchema(conn);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    orgA = await seedOrg(); orgB = await seedOrg();
    const reg = await new ModelRegistrationService(createTemplateWorkflowPorts()).register(ctxOf(orgA), {
      target: { kind: "NEW_IDENTITY", documentKind: "edital", slug: BLL.slug }, templateKey: BLL.modelKey, displayName: BLL.displayName,
      declaredScope: BLL.declaredScope, source: { kind: "MODEL_PACKAGE", modelKey: BLL.modelKey },
      sourceLogicalVersion: BLL.provenance.sourceLogicalVersion, sourceSha256: BLL.provenance.sourceSha256,
      confirm: true, idempotencyKey: `docux-reg-${RUN}`,
      decision: { decidedByName: "Fixture sintética", decidedByRole: "Teste automatizado", decidedAt: "2026-12-11", basisReference: "Fixture DOC-UX-01", reason: "Registro sintético para teste de leitura." },
    } as never);
    revisionId = reg.revision.id;
  }, 300_000);
  afterAll(async () => { if (conn) { await cleanupOrgs(conn, ORGS).catch(() => {}); await conn.query(`DELETE FROM organizations WHERE id IN (${ORGS.join(",")})`).catch(() => {}); await conn.end(); } }, 60_000);

  it("R1+R2 — DRAFT lida integralmente, identificada pelo registro persistido, sem nenhuma escrita e sem IA", async () => {
    const before = await snapshot(orgA);
    const out = await caller(orgA, "viewer").revisions.reading({ revisionId });
    const after = await snapshot(orgA);

    const [persisted] = await rows("SELECT id, status, semantic_hash AS h, variable_catalog_version AS cv, ast_json AS ast FROM institutional_template_revisions WHERE id = ?", [revisionId]);
    expect(out.revision).toMatchObject({ id: revisionId, status: "DRAFT", semanticHash: persisted.h, catalogVersion: persisted.cv, astSchema: "tpl-ast/2" });
    const ast = typeof persisted.ast === "string" ? JSON.parse(persisted.ast) : persisted.ast;
    // Fidelidade: a leitura é a projeção do AST PERSISTIDO (não de outra versão nem de pacote externo).
    expect(out.view).toEqual(buildTemplateReadingView(ast, BLL.catalog));
    expect(out.view.counts.annexes).toBe(5);
    expect(out.sideEffects).toMatchObject({ persisted: false, composed: false, aiCalled: false, issued: false, published: false });

    expect(after).toEqual(before);
    expect(persisted.status).toBe("DRAFT");
    expect(llm.calls).toBe(0);
  });

  it("R3 — isolamento e autorização: outro órgão não enxerga; módulo desligado bloqueia", async () => {
    await expect(caller(orgB, "owner").revisions.reading({ revisionId })).rejects.toMatchObject({ code: "NOT_FOUND" });
    await conn.execute("UPDATE tenant_feature_flags SET enabled = 0 WHERE organizationId = ? AND flagName = ?", [orgA, FF_INSTITUTIONAL_TEMPLATES_V1] as never);
    invalidateFlagCache(FF_INSTITUTIONAL_TEMPLATES_V1, orgA);
    try {
      const e = await caller(orgA, "owner").revisions.reading({ revisionId }).then(() => null, (x) => x);
      expect(e).not.toBeNull();
      expect(String(e.message)).toMatch(/não estão habilitados/);
    } finally {
      await conn.execute("UPDATE tenant_feature_flags SET enabled = 1 WHERE organizationId = ? AND flagName = ?", [orgA, FF_INSTITUTIONAL_TEMPLATES_V1] as never);
      invalidateFlagCache(FF_INSTITUTIONAL_TEMPLATES_V1, orgA);
    }
  });
});
