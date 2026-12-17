/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * HOM-INTEGRATED-FAST-02-CLOSURE-02 (Escopo B) — registro técnico da candidata CD-PROG-01 como NOVA revisão DRAFT sobre a identidade CD EXISTENTE,
 * contra MySQL REAL DESCARTÁVEL. Nada aqui é registro em staging.
 *
 * Cenário: a identidade `contr_direta/contratacao-direta` da org 3 (SINTÉTICA, só neste banco) tem a DR01 (1856aad2…) PUBLICADA e VINCULADA — preparada
 * pelo mecanismo de teste (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED; não é ato do órgão). Prova:
 *  - plano somente leitura → REGISTER_DRAFT; escrita cria SÓ o DRAFT + procedência; rev1 PUBLISHED/hash/binding intactos; replay converge;
 *    concorrência sem duplicar;
 *  - destino: organização fora do pino, destino não confirmado como homologação sintética (slug real, configuração, ambiente) ⇒ recusa
 *    ANTES de qualquer efeito, inclusive dentro do lock da escrita;
 *  - integridade: hash conferido adulterado, linha de base divergente, identidade de outra natureza ⇒ recusa sem efeito.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

const homolog = vi.hoisted(() => ({ appEnv: "staging" as string, allowedOrgIds: [3] as number[] }));
vi.mock("../../config/homologation", async (orig) => {
  const actual = await orig<typeof import("../../config/homologation")>();
  return { ...actual, HOMOLOGATION_CONFIG: { get appEnv() { return homolog.appEnv; }, get allowedOrgIds() { return homolog.allowedOrgIds; } } };
});

import { runMigrations } from "../../bootstrap";
import { createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { planCandidateRegistration, registerCandidateDraft } from "../../services/institutionalTemplates/candidateRegistrationService";
import { findRegistrationPin } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { TemplateGovernanceService } from "../../services/institutionalTemplates/governanceService";
import { cleanupOrgs, ctxOf, decision, setFlag } from "../helpers/institutionalTemplatesE2eWorld";
import { invalidateFlagCache } from "../../services/featureFlagService";

const DB = process.env.DATABASE_URL;
const ORG = 3;
const OTHER = 996_931;
const RUN = Date.now().toString(36);
const U_OP = 1101;
let keySeq = 0;
const key = (p: string) => `${p}-${RUN}-${++keySeq}-cl02`;
let conn: mysql.Connection;
let createdOrg3 = false;
let identityId = "";
let rev1Id = "";
const rows = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await conn.execute(sql, args as never))[0] as T[];
const ports = () => createTemplateWorkflowPorts();
const DR01 = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01")!;
const CDP = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01.cdp1")!;
const req = (org: number, over: Record<string, any> = {}): any => ({
  organizationId: org, identityId, runId: key("run"), modelKey: CDP.modelKey, packageVersion: CDP.sourceLogicalVersion, actorUserId: U_OP,
  expected: { semanticHash: CDP.semanticHash, baselineSemanticHash: CDP.baseline!.semanticHash, sourceSha256: CDP.sourceSha256 },
  decision: decision({ basisReference: "Execução sintética de teste (MECHANISM_ONLY)" }), ...over,
});
const revs = () => rows<{ id: string; status: string; semantic_hash: string }>("SELECT id, status, semantic_hash FROM institutional_template_revisions WHERE organization_id = ? AND identity_id = ? ORDER BY revision", [ORG, identityId]);
const bindings = () => rows<{ id: string; pinned_revision_id: string; active_scope_key: string | null }>("SELECT id, pinned_revision_id, active_scope_key FROM institutional_template_bindings WHERE organization_id = ? AND identity_id = ?", [ORG, identityId]);
const failed = (plan: { checks: readonly { id: string; ok: boolean }[] }) => plan.checks.filter((c) => !c.ok).map((c) => c.id);

describe.skipIf(!DB)("CLOSURE-02 — registro DRAFT da CD-PROG-01 sobre a identidade existente (MySQL descartável)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    const existing = await rows("SELECT id FROM organizations WHERE id = ?", [ORG]);
    if (existing.length === 0) {
      await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, 'Prefeitura Sintética (banco descartável)', 'homologacao-sintetica', 1)", [ORG]);
      createdOrg3 = true;
    } else {
      throw new Error("a org 3 já existe neste banco: o teste só roda em banco descartável sem a org 3 (nada foi alterado)");
    }
    await conn.execute("INSERT INTO organizations (id, nome, slug, ativo) VALUES (?, 'Outra org sintética', ?, 1) ON DUPLICATE KEY UPDATE ativo = 1", [OTHER, `cl02-${OTHER}`]);
    for (const o of [ORG, OTHER]) { await setFlag(conn, o, true); invalidateFlagCache("FF_INSTITUTIONAL_TEMPLATES_V1", o); }
    // Linha de base (mecanismo de teste): DR01 registrada, aprovada, publicada e vinculada — como a rev1 da org 3 de staging.
    const first = await registerCandidateDraft(ports(), {
      organizationId: ORG, runId: key("dr01"), modelKey: DR01.modelKey, packageVersion: DR01.sourceLogicalVersion, actorUserId: U_OP,
      expected: { semanticHash: DR01.semanticHash, sourceSha256: DR01.sourceSha256 }, decision: decision({ basisReference: "Base sintética de teste" }),
    } as any);
    rev1Id = first.revisionId!;
    identityId = (await rows<{ identity_id: string }>("SELECT identity_id FROM institutional_template_revisions WHERE id = ?", [rev1Id]))[0].identity_id;
    const wp = ports();
    const neutral = (b: string) => decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: b, reason: "Registro sintético de teste automatizado (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED)." });
    await new TemplateGovernanceService(wp).recordLegalEvidence(ctxOf(ORG), { revisionId: rev1Id, expectedVersion: 0, confirm: true, idempotencyKey: key("ev"), decision: neutral("Evidência sintética — não é parecer"), evidence: { sourceLogicalVersion: DR01.sourceLogicalVersion, sourceSha256: DR01.sourceSha256 } } as any);
    const wf = new InstitutionalTemplatesWorkflow(wp);
    await wf.approve(ctxOf(ORG), { revisionId: rev1Id, expectedStatus: "DRAFT", confirm: true, idempotencyKey: key("ap"), decision: neutral("Aprovação sintética") } as any);
    await wf.publish(ctxOf(ORG), { revisionId: rev1Id, expectedStatus: "APPROVED", confirm: true, idempotencyKey: key("pb"), decision: neutral("Publicação sintética") } as any);
    await wf.setBinding(ctxOf(ORG), { documentKind: "contr_direta", scope: {}, identityId, pinnedRevisionId: rev1Id, effectiveFrom: "2026-01-01T00:00:00Z", confirm: true } as any);
  }, 300_000);

  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, [ORG, OTHER]).catch(() => {});
    if (createdOrg3) await conn.execute("DELETE FROM organizations WHERE id = ?", [ORG]).catch(() => {});
    await conn.execute("DELETE FROM organizations WHERE id = ?", [OTHER]).catch(() => {});
    await conn.end();
  }, 120_000);

  it("pino exato: revisão sobre identidade existente, org 3, homologação sintética, linhagem DR01 → CD-PROG-01", () => {
    expect(CDP).toMatchObject({ mode: "REVISION_ON_EXISTING_IDENTITY", organizations: [3], requiresSyntheticHomologation: true, documentKind: "contr_direta", slug: "contratacao-direta" });
    expect(CDP.baseline).toEqual({ semanticHash: DR01.semanticHash, catalogSha256: DR01.catalogSha256 });   // baseline = DR01 completo (não prefixo)
    expect(CDP.lineage).toEqual({ baseLogicalVersion: "1.0.0-draft.dr01", baseSemanticHash: DR01.semanticHash, patchSetSha256: "b2b7c660d6d2cf0c5fa3d4f56eded3a37c59deae20cbc79ce8bfac3a1e5a14ae" });
  });

  it("destino: org fora do pino, slug real divergente, org fora da configuração e ambiente produtivo ⇒ recusa sem efeito (plano e escrita)", async () => {
    const before = await revs();
    const other = await planCandidateRegistration(ports(), req(OTHER));
    expect(failed(other)).toContain("ORGANIZATION_ALLOWED");
    expect(other.action).toBe("NONE");
    await expect(registerCandidateDraft(ports(), req(OTHER))).rejects.toThrow(/ORGANIZATION_ALLOWED/);

    await conn.execute("UPDATE organizations SET slug = ? WHERE id = ?", [`cl02-nao-sintetica-${RUN}`, ORG]);
    try {
      expect(failed(await planCandidateRegistration(ports(), req(ORG)))).toContain("SYNTHETIC_HOMOLOGATION_DESTINATION");
      await expect(registerCandidateDraft(ports(), req(ORG))).rejects.toThrow(/SYNTHETIC_HOMOLOGATION_DESTINATION/);
    } finally {
      await conn.execute("UPDATE organizations SET slug = 'homologacao-sintetica' WHERE id = ?", [ORG]);
    }
    homolog.allowedOrgIds = [];
    try { expect(failed(await planCandidateRegistration(ports(), req(ORG)))).toContain("SYNTHETIC_HOMOLOGATION_DESTINATION"); } finally { homolog.allowedOrgIds = [3]; }
    homolog.appEnv = "production";
    try { await expect(registerCandidateDraft(ports(), req(ORG))).rejects.toThrow(/SYNTHETIC_HOMOLOGATION_DESTINATION/); } finally { homolog.appEnv = "staging"; }
    expect(await revs()).toEqual(before);
  }, 120_000);

  it("integridade: hash adulterado, linha de base divergente e identidade de outra natureza ⇒ recusa sem efeito", async () => {
    const before = await revs();
    const bad = await planCandidateRegistration(ports(), req(ORG, { expected: { semanticHash: "0".repeat(64), baselineSemanticHash: CDP.baseline!.semanticHash, sourceSha256: CDP.sourceSha256 } }));
    expect(failed(bad)).toContain("SEMANTIC_HASH_EXPECTED");
    const wrongBase = await planCandidateRegistration(ports(), req(ORG, { expected: { semanticHash: CDP.semanticHash, baselineSemanticHash: "1".repeat(64), sourceSha256: CDP.sourceSha256 } }));
    expect(failed(wrongBase)).toEqual(expect.arrayContaining(["BASELINE_EXPECTED", "BASELINE_PUBLISHED"]));
    await expect(registerCandidateDraft(ports(), req(ORG, { expected: { semanticHash: CDP.semanticHash, baselineSemanticHash: "1".repeat(64), sourceSha256: CDP.sourceSha256 } }))).rejects.toThrow(/BASELINE/);
    expect(failed(await planCandidateRegistration(ports(), req(ORG, { identityId: "tif_inexistente_cl02" })))).toContain("IDENTITY_IN_TENANT");
    expect(await revs()).toEqual(before);
  }, 120_000);

  it("plano → DRAFT + procedência; rev1 PUBLISHED/hash/binding intactos; replay e concorrência sem duplicar", async () => {
    const bindBefore = await bindings();
    const plan = await planCandidateRegistration(ports(), req(ORG));
    expect(failed(plan)).toEqual([]);
    expect(plan).toMatchObject({ ok: true, action: "REGISTER_DRAFT", mode: "REVISION_ON_EXISTING_IDENTITY", baselineRevisionId: rev1Id });
    expect(await revs()).toHaveLength(1);                                                     // plano é somente leitura
    const [a, b] = await Promise.all([registerCandidateDraft(ports(), req(ORG)), registerCandidateDraft(ports(), req(ORG))]);
    const all = await revs();
    expect(all).toHaveLength(2);
    expect(all[0]).toMatchObject({ id: rev1Id, status: "PUBLISHED", semantic_hash: DR01.semanticHash });
    expect(all[1]).toMatchObject({ status: "DRAFT", semantic_hash: CDP.semanticHash });
    expect(new Set([a.revisionId, b.revisionId])).toEqual(new Set([all[1].id]));
    expect([a.provenance, b.provenance].sort()).toEqual(expect.arrayContaining(["RECORDED"]));
    expect(await bindings()).toEqual(bindBefore);                                            // vínculo ativo continua na rev1
    expect(bindBefore[0].pinned_revision_id).toBe(rev1Id);
    const replay = await registerCandidateDraft(ports(), req(ORG));
    expect(replay).toMatchObject({ performed: "NONE", provenance: "ALREADY_RECORDED", revisionId: all[1].id });
    expect(await revs()).toHaveLength(2);
    const after = await planCandidateRegistration(ports(), req(ORG));
    expect(after).toMatchObject({ action: "NONE", candidateStatus: "DRAFT", candidateProvenanceRecorded: true });
  }, 180_000);
});
