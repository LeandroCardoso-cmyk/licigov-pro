/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * MODEL-ONBOARDING-FAST-01 — adoção coordenada de modelos da plataforma contra MySQL REAL DESCARTÁVEL (tenants SINTÉTICOS, rotas reais tRPC).
 * Nada aqui toca staging. Os pacotes "elegíveis" extras de MO-03/MO-07 existem SÓ neste teste (fonte injetada) e nunca no runtime.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (confirmações sintéticas; não são atos de órgão real nem aprovação jurídica).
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
vi.mock("../../_core/llm", async (orig) => ({ ...(await orig<typeof import("../../_core/llm")>()), invokeLLM: vi.fn(async () => { llm.calls++; throw new Error("adoção não chama IA"); }) }));

import { institutionalTemplatesRouter } from "../../routers/institutionalTemplatesRouter";
import { runMigrations, validateSchema } from "../../bootstrap";
import { createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateWorkflowPorts, getTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { TemplateAdoptionCoordinator } from "../../services/institutionalTemplates/adoptionCoordinatorService";
import { TemplateAdoptionService } from "../../services/institutionalTemplates/adoptionService";
import { MODEL_PACKAGES, distributablePackages, getModelPackage, getModelPackageVersion, type ModelPackage, type PackageSource } from "../../services/institutionalTemplates/modelPackages";
import { ModelRegistrationService } from "../../services/institutionalTemplates/modelRegistrationService";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { makeContext, mockUser } from "../helpers/fixtures";
import { BLL, U_MANAGER, cleanupOrgs, ctxOf, seedWorld } from "../helpers/institutionalTemplatesE2eWorld";
import { createHash } from "node:crypto";
import { originalStorageKey } from "../../services/institutionalTemplates/adapters/originalStoreAdapter";

const DB = process.env.DATABASE_URL;
/** Armazenamento de originais em memória (o envio por Markdown exige a preservação do original; nenhum S3 real é tocado). */
const fakeStore = {
  put: async (i: any) => ({ storageKey: originalStorageKey(i.organizationId, i.sha256, i.filename), verifiedSha256: i.sha256, verifiedSizeBytes: i.bytes.length }),
  verify: async () => ({ status: "VERIFIED" }),
};
const STAMP = Date.now() % 1_000_000;
const BASE_ORG = 977_000_000 + (STAMP % 20_000) * 100;
const RUN = STAMP.toString(36);
let orgSeq = 0; let keySeq = 0;
const key = (p: string) => `${p}-${RUN}-${++keySeq}`.slice(0, 40);
const ORGS: number[] = [];
let conn: mysql.Connection;
const rows = async <T = any>(sql: string, args: unknown[] = []): Promise<T[]> => (await conn.execute(sql, args as never))[0] as T[];
const count = async (sql: string, args: unknown[] = []): Promise<number> => Number((await rows<{ n: number }>(sql, args))[0].n);
const newOrg = async (label: string, flagOn = true) => { const o = BASE_ORG + orgSeq++; ORGS.push(o); await seedWorld(conn, o, label, { flagOn }); return o; };
const tpl = (org: number, role = "manager", userId = U_MANAGER) => {
  tenant.org = org; tenant.role = role;
  return institutionalTemplatesRouter.createCaller({ ...makeContext({ ...mockUser, id: userId }), correlationId: `corr-mo-${org}-${userId}`, requestId: `req-mo-${org}` } as any);
};
const wports = () => getTemplateWorkflowPorts();
const neutral = { decidedByName: "Gestor sintético", decidedByRole: "Perfil sintético de teste", decidedAt: "2026-12-18", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real." };
const EFFECTS_ALL = { makeAvailable: true, bind: true } as const;
const EFFECTS_NONE = { makeAvailable: false, bind: false } as const;
const revs = (org: number) => rows<{ id: string; identity_id: string; status: string; semantic_hash: string }>("SELECT id, identity_id, status, semantic_hash FROM institutional_template_revisions WHERE organization_id = ? ORDER BY revision", [org]);
const binds = (org: number) => rows<{ id: string; identity_id: string; pinned_revision_id: string; active: number; scope_modality: string; scope_form: string; scope_platform: string; scope_nature: string }>("SELECT * FROM institutional_template_bindings WHERE organization_id = ? AND active = 1", [org]);
const decisionsOf = (org: number, type: string) => count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = ?", [org, type]);
const err = async (p: Promise<unknown>) => { try { await p; return null; } catch (e: any) { return { code: e?.code as string, message: String(e?.message ?? "") }; } };

/** Pacotes elegíveis SÓ NESTE TESTE: clones de candidatos (catálogo já registrado) com modelKey/slug próprios e `candidate:false`. */
const clone = (slug: string, modelKey: string, newSlug: string): ModelPackage => {
  const base = MODEL_PACKAGES.find((p) => p.slug === slug && p.provenance.sourceLogicalVersion === "1.0.0-draft")!;
  return Object.freeze({ ...base, modelKey, slug: newSlug, displayName: `${base.displayName} (fixture de teste)`, candidate: false });
};
const FIX_DFD = clone("dfd", "MO_TEST_DFD", "mo-teste-dfd");
const FIX_CT = clone("contrato-aquisicao-bens", "MO_TEST_CONTRATO_BENS", "mo-teste-contrato-bens");
const FIX = [BLL, FIX_DFD, FIX_CT];
const fixtureSource: PackageSource = {
  current: (k) => FIX.find((p) => p.modelKey === k) ?? null,
  version: (k, v) => FIX.find((p) => p.modelKey === k && p.provenance.sourceLogicalVersion === v) ?? getModelPackageVersion(k, v),
  distributable: () => FIX,
};
const coordinator = () => new TemplateAdoptionCoordinator(wports(), fixtureSource);
const svcAdopt = async (org: number, modelKeys: string[], effects = EFFECTS_ALL) => {
  const pv = await coordinator().preview(ctxOf(org), { modelKeys, effects });
  return { pv, res: await coordinator().adopt(ctxOf(org), { modelKeys, effects, expectedDigest: pv.digest, confirm: true, idempotencyKey: key("svc"), decisions: { prepare: neutral, available: effects.makeAvailable ? neutral : null } }) };
};
const routeAdopt = async (org: number, role: string, effects: { makeAvailable: boolean; bind: boolean }, idem = key("rt")) => {
  const pv: any = await tpl(org, role).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects });
  const res: any = await tpl(org, role).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects, expectedDigest: pv.digest, confirm: true, idempotencyKey: idem, decision: neutral });
  return { pv, res, idem };
};

describe.skipIf(!DB)("MODEL-ONBOARDING-FAST-01 — adoção coordenada (MySQL descartável)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn); await validateSchema(conn);
    configureTemplateWorkflowPorts({ ...createTemplateWorkflowPorts(), originals: fakeStore as any });
    llm.calls = 0;
  }, 300_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS).catch(() => {});
    if (ORGS.length) await conn.query(`DELETE FROM idempotency_keys WHERE organizationId IN (${ORGS.join(",")})`).catch(() => {});
    await conn.end();
  }, 120_000);

  it("MO-08 — elegibilidade: runtime distribui SÓ BLL 1.0.1 + lote 1 (pinos exatos); demais candidatos e pacotes de teste recusados em todas as entradas", async () => {
    const ELIGIBLE = ["EDITAL_PREGAO_ELETRONICO_BLL@1.0.1-draft", "DFD_FORMALIZACAO_DEMANDA@1.0.0-draft", "PP_PESQUISA_PRECOS@1.0.0-draft.dr01", "ETP_ESTUDO_TECNICO_PRELIMINAR@1.0.0-draft", "TR_TERMO_REFERENCIA_BENS_SERVICOS@1.0.0-draft.dr01"];
    expect(distributablePackages().map((p) => `${p.modelKey}@${p.provenance.sourceLogicalVersion}`).sort()).toEqual([...ELIGIBLE].sort());
    expect(getModelPackage("CD_INSTRUCAO_CONTRATACAO_DIRETA")).toBeNull();
    expect(getModelPackage(FIX_DFD.modelKey)).toBeNull();
    const org = await newOrg("mo8");
    for (const k of ["CD_INSTRUCAO_CONTRATACAO_DIRETA", "RP_ATA_REGISTRO_PRECOS", "PB_PROJETO_BASICO_ENGENHARIA", "EDITAL_PREGAO_PRESENCIAL", FIX_DFD.modelKey]) {
      expect((await err(tpl(org).derivation.adoptionPreview({ modelKeys: [k], effects: EFFECTS_ALL })))?.code, k).toBe("BAD_REQUEST");
      expect((await err(tpl(org).derivation.adoptCoordinated({ modelKeys: [k], effects: EFFECTS_ALL, expectedDigest: "a".repeat(64), confirm: true, idempotencyKey: key("x"), decision: neutral })))?.code, k).toBe("BAD_REQUEST");
    }
    // derivação direta por pacote: candidato não é fonte (a versão 1.0.2 do BLL não é alcançável pela chave — a chave resolve SÓ a 1.0.1)
    for (const k of ["CD_INSTRUCAO_CONTRATACAO_DIRETA", "RP_ATA_REGISTRO_PRECOS"]) {
      expect(await err(tpl(org, "operator").derivation.derive({ source: { kind: "PLATFORM_PACKAGE", modelKey: k }, slug: `x-${k.toLowerCase()}`.slice(0, 60), displayName: "x", confirm: true, idempotencyKey: key("d") })), k).not.toBeNull();
    }
    const bllPreview: any = await tpl(org).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects: EFFECTS_NONE });
    expect(bllPreview.items[0].version).toBe("1.0.1-draft");
    const presets: any = (await tpl(org).getCapabilities() as any).registrationPresets;
    expect(JSON.stringify(presets)).not.toMatch(/CD_INSTRUCAO|RP_ATA|1\.0\.2-draft|MO_TEST/);
    const plan: any = await tpl(org).derivation.adoptionPlan();
    expect(plan.map((i: any) => `${i.package.modelKey}@${i.package.version}`).sort()).toEqual([...ELIGIBLE].sort());
    expect(plan.every((i: any) => i.state === "NOT_ADOPTED")).toBe(true); // só prévia/plano: nenhuma adoção real nesta missão
    expect(await revs(org)).toHaveLength(0);
  }, 120_000);

  it("MO-02/MO-05 — BLL real pelas rotas: prévia → DRAFT+procedência → aprovação e publicação (decisões distintas) → vínculo exato → motor resolve; replay e payload divergente", async () => {
    const org = await newOrg("mo2");
    const bllHashBefore = revisionSemanticHash({ ast: getModelPackage(BLL.modelKey)!.ast as any, variableCatalogVersion: BLL.catalog.version });
    const { pv, res, idem } = await routeAdopt(org, "manager", EFFECTS_ALL);
    expect(pv.items[0]).toMatchObject({ state: "NOT_PREPARED", plannedEffects: ["PREPARE", "MAKE_AVAILABLE", "BIND"], blockers: [] });
    expect(res.items[0]).toMatchObject({ outcome: "READY_BOUND", performed: ["PREPARED", "APPROVED_AND_PUBLISHED", "BOUND"] });
    const r = await revs(org);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ status: "PUBLISHED", semantic_hash: bllHashBefore });
    expect(await decisionsOf(org, "institutional_template.import_provenance")).toBe(1);
    expect(await decisionsOf(org, "institutional_template.approval")).toBe(1);
    expect(await decisionsOf(org, "institutional_template.publication")).toBe(1);
    const b = await binds(org);
    expect(b).toHaveLength(1);
    expect(b[0]).toMatchObject({ identity_id: r[0].identity_id, pinned_revision_id: r[0].id, scope_modality: "pregao", scope_form: "eletronica", scope_platform: "bll" });
    const resolved = await new InstitutionalTemplatesWorkflow(wports()).resolveBinding(ctxOf(org), { documentKind: "edital", scope: { ...BLL.declaredScope } as any });
    expect(resolved.status === "RESOLVED" && resolved.revision.id).toBe(r[0].id);
    // replay do MESMO comando: resposta anterior, nada novo
    const again: any = await tpl(org).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL, expectedDigest: pv.digest, confirm: true, idempotencyKey: idem, decision: neutral });
    expect(again.replayed).toBe(true);
    expect(again.items[0].outcome).toBe("READY_BOUND");
    // mesma chave, payload diferente ⇒ CONFLICT
    expect((await err(tpl(org).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects: EFFECTS_NONE, expectedDigest: pv.digest, confirm: true, idempotencyKey: idem, decision: neutral })))?.code).toBe("CONFLICT");
    // nova confirmação sobre estado já ativo ⇒ no-op verificável
    const noop = await routeAdopt(org, "manager", EFFECTS_ALL);
    expect(noop.pv.items[0].state).toBe("ACTIVE");
    expect(noop.res.items[0]).toMatchObject({ outcome: "ALREADY_ACTIVE", performed: [] });
    expect((await revs(org)).length + (await binds(org)).length).toBe(2);
    expect(await decisionsOf(org, "institutional_template.publication")).toBe(1);
    // pacote da plataforma intacto
    expect(revisionSemanticHash({ ast: getModelPackage(BLL.modelKey)!.ast as any, variableCatalogVersion: BLL.catalog.version })).toBe(bllHashBefore);
  }, 300_000);

  it("MO-04 — só preparação: nenhum efeito além do DRAFT; publicado sem vínculo NÃO é pronto; política REQUIRED sem evidência ⇒ APROVADO pendente, sem vínculo", async () => {
    const org = await newOrg("mo4a");
    const only = await routeAdopt(org, "operator", EFFECTS_NONE);
    expect(only.res.items[0]).toMatchObject({ outcome: "PREPARED", performed: ["PREPARED"] });
    expect((await revs(org)).map((r) => r.status)).toEqual(["DRAFT"]);
    expect(await decisionsOf(org, "institutional_template.approval")).toBe(0);
    expect(await binds(org)).toHaveLength(0);
    const avail = await routeAdopt(org, "manager", { makeAvailable: true, bind: false });
    expect(avail.pv.items[0]).toMatchObject({ state: "DRAFT_PREPARED", plannedEffects: ["MAKE_AVAILABLE"] });
    expect(avail.res.items[0]).toMatchObject({ outcome: "AVAILABLE_UNBOUND", revisionStatus: "PUBLISHED" });
    expect(await binds(org)).toHaveLength(0);
    // sem confirmação ⇒ nada
    const pv: any = await tpl(org).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL });
    expect((await err(tpl(org).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL, expectedDigest: pv.digest, confirm: false, idempotencyKey: key("nc"), decision: neutral })))?.message).toMatch(/CONFIRMATION_REQUIRED/);
    expect(await binds(org)).toHaveLength(0);

    const legacy = await newOrg("mo4b");
    await tpl(legacy, "owner").governance.policy.record({ expectedVersion: 0, confirm: true, idempotencyKey: key("req"), policy: { legalEvidence: "REQUIRED", approveMinRole: "manager", publishMinRole: "manager" } } as any);
    const lr = await routeAdopt(legacy, "manager", EFFECTS_ALL);
    expect(lr.pv.items[0].blockers.map((b: any) => b.code)).toContain("LEGAL_EVIDENCE_REQUIRED");
    expect(lr.res.items[0]).toMatchObject({ outcome: "APPROVED_PENDING", revisionStatus: "APPROVED" });
    expect(lr.res.items[0].message).toMatch(/LEGAL_APPROVAL_EVIDENCE|PUBLICATION_BLOCKED/);
    expect((await revs(legacy)).map((r) => r.status)).toEqual(["APPROVED"]);
    expect(await decisionsOf(legacy, "institutional_template.publication")).toBe(0);
    expect(await binds(legacy)).toHaveLength(0);
  }, 300_000);

  it("MO-06 — autoridade por efeito ANTES de qualquer escrita: viewer, operator disponibilizando, piso owner da política; flag desligada; .strict()", async () => {
    const org = await newOrg("mo6");
    // a prévia é calculada ANTES de montar o caller do papel testado (o papel simulado do tenant é global no teste)
    const dg = async (effects: any) => (await tpl(org, "manager").derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects }) as any).digest as string;
    const attempt = async (role: string, effects: any) => { const d = await dg(effects); return err(tpl(org, role).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects, expectedDigest: d, confirm: true, idempotencyKey: key(role.slice(0, 2)), decision: neutral })); };
    expect((await attempt("viewer", EFFECTS_NONE))?.code).toBe("FORBIDDEN");
    expect((await attempt("operator", EFFECTS_ALL))?.code).toBe("FORBIDDEN");
    expect((await attempt("operator", { makeAvailable: true, bind: false }))?.code).toBe("FORBIDDEN");
    expect((await attempt("operator", { makeAvailable: false, bind: true }))?.code).toBe("FORBIDDEN");
    await tpl(org, "owner").governance.policy.record({ expectedVersion: 0, confirm: true, idempotencyKey: key("pol"), policy: { legalEvidence: "OPTIONAL", approveMinRole: "manager", publishMinRole: "owner" } } as any);
    expect((await attempt("manager", EFFECTS_ALL))?.code).toBe("FORBIDDEN");
    expect(await revs(org)).toHaveLength(0);                                                       // nenhuma escrita nas recusas
    expect((await err(tpl(org).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL, organizationId: 999 } as any)))?.code).toBe("BAD_REQUEST");
    expect((await err(tpl(org).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects: { ...EFFECTS_ALL, ready: true }, expectedDigest: "a".repeat(64), confirm: true, idempotencyKey: key("s"), decision: neutral } as any)))?.code).toBe("BAD_REQUEST");
    const off = await newOrg("mo6off", false);
    expect((await err(tpl(off).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL })))?.message).toMatch(/MODULE_DISABLED|desligada/);
  }, 300_000);

  it("MO-09 — prévia desatualizada (STALE) ⇒ recusa sem efeito; MO-05 concorrência sem duplicar revisão/decisão/vínculo", async () => {
    const org = await newOrg("mo9");
    const pv: any = await tpl(org).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL });
    await tpl(org, "operator").derivation.deriveBatch({ modelKeys: [BLL.modelKey], confirm: true, idempotencyKey: key("db") });   // terceiro muda o estado
    const stale = await err(tpl(org).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL, expectedDigest: pv.digest, confirm: true, idempotencyKey: key("st"), decision: neutral }));
    expect(stale?.code).toBe("CONFLICT");
    expect(stale?.message).toMatch(/STALE_SELECTION/);
    expect((await revs(org)).map((r) => r.status)).toEqual(["DRAFT"]);
    expect(await binds(org)).toHaveLength(0);

    const c = await newOrg("mo5c");
    const pvc: any = await tpl(c).derivation.adoptionPreview({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL });
    const run = (k: string) => (tpl(c).derivation.adoptCoordinated({ modelKeys: [BLL.modelKey], effects: EFFECTS_ALL, expectedDigest: pvc.digest, confirm: true, idempotencyKey: k, decision: neutral }) as Promise<any>).catch((e) => ({ error: e }));
    const results = await Promise.all([run(key("c1")), run(key("c2"))]);
    expect(results.some((r: any) => r.items?.[0]?.outcome === "READY_BOUND")).toBe(true);
    expect(await revs(c)).toHaveLength(1);
    expect(await decisionsOf(c, "institutional_template.approval")).toBe(1);
    expect(await decisionsOf(c, "institutional_template.publication")).toBe(1);
    expect(await binds(c)).toHaveLength(1);
  }, 300_000);

  it("MO-03 — lote multi-item com pacotes elegíveis SÓ no teste (DFD escopo não declarado + Contrato por natureza): resultado por item; motor resolve cada revisão fixada", async () => {
    const org = await newOrg("mo3");
    const { pv, res } = await svcAdopt(org, [FIX_DFD.modelKey, FIX_CT.modelKey]);
    expect(pv.items.map((i) => i.plannedEffects)).toEqual([["PREPARE", "MAKE_AVAILABLE", "BIND"], ["PREPARE", "MAKE_AVAILABLE", "BIND"]]);
    expect(res.items.map((i) => [i.modelKey, i.outcome])).toEqual([[FIX_CT.modelKey, "READY_BOUND"], [FIX_DFD.modelKey, "READY_BOUND"]].sort((a, b) => (a[0] < b[0] ? -1 : 1)));
    const wf = new InstitutionalTemplatesWorkflow(wports());
    const ct = await wf.resolveBinding(ctxOf(org), { documentKind: "contrato", scope: { nature: "bens" } as any });
    const dfd = await wf.resolveBinding(ctxOf(org), { documentKind: "dfd", scope: {} as any });
    expect(ct.status).toBe("RESOLVED"); expect(dfd.status).toBe("RESOLVED");
    // escopo vazio NÃO é curinga: um pedido de contrato sem natureza não resolve o vínculo por natureza
    expect((await wf.resolveBinding(ctxOf(org), { documentKind: "contrato", scope: {} as any })).status).toBe("NOT_BOUND");
    // seleção parcial: só preparar o BLL num lote misto, os demais itens intactos
    const partial = await svcAdopt(org, [BLL.modelKey], EFFECTS_NONE);
    expect(partial.res.items[0].outcome).toBe("PREPARED");
    expect((await binds(org)).length).toBe(2);
  }, 300_000);

  it("MO-07 — proteção: slug ocupado por modelo próprio e vínculo alheio no mesmo escopo ⇒ CONFLICT, nada sobrescrito/substituído", async () => {
    const org = await newOrg("mo7");
    // modelo PRÓPRIO do órgão (DFD por Markdown) com o MESMO identificador do pacote de teste, publicado e vinculado no escopo do DFD ({})
    const md = "# DFD próprio\n\nTexto do órgão.\n";
    const own: any = await new ModelRegistrationService(wports()).register(ctxOf(org), {
      target: { kind: "NEW_IDENTITY", documentKind: "dfd", slug: FIX_DFD.slug }, templateKey: "DFD_PROPRIO", displayName: "DFD próprio", declaredScope: {},
      source: { kind: "MARKDOWN", markdown: md, filename: "dfd.md" }, sourceLogicalVersion: "1.0.0", sourceSha256: createHash("sha256").update(md).digest("hex"),
      confirm: true, idempotencyKey: key("own"), decision: neutral,
    } as any);
    const wf = new InstitutionalTemplatesWorkflow(wports());
    await wf.makeAvailable(ctxOf(org), { revisionId: own.revision.id, expectedStatus: "DRAFT", confirm: true, idempotencyKey: key("oa"), decision: neutral } as any);
    const ownBinding = await wf.setBinding(ctxOf(org), { documentKind: "dfd", scope: {} as any, identityId: own.identity.id, pinnedRevisionId: own.revision.id, confirm: true });
    const before = { revs: await revs(org), binds: await binds(org) };
    const { pv, res } = await svcAdopt(org, [FIX_DFD.modelKey]);
    expect(pv.items[0].state).toBe("IDENTITY_CONFLICT");
    expect(res.items[0]).toMatchObject({ outcome: "CONFLICT", performed: [] });
    expect({ revs: await revs(org), binds: await binds(org) }).toEqual(before);
    // CT por natureza: outro vínculo já ativo no escopo {nature:"bens"} ⇒ adota/disponibiliza, mas NÃO substitui o vínculo
    const ctOwn: any = await new ModelRegistrationService(wports()).register(ctxOf(org), {
      target: { kind: "NEW_IDENTITY", documentKind: "contrato", slug: "contrato-proprio" }, templateKey: "CT_PROPRIO", displayName: "Contrato próprio", declaredScope: {},
      source: { kind: "MARKDOWN", markdown: "# Contrato próprio\n", filename: "ct.md" }, sourceLogicalVersion: "1.0.0", sourceSha256: createHash("sha256").update("# Contrato próprio\n").digest("hex"),
      confirm: true, idempotencyKey: key("cto"), decision: neutral,
    } as any);
    await wf.makeAvailable(ctxOf(org), { revisionId: ctOwn.revision.id, expectedStatus: "DRAFT", confirm: true, idempotencyKey: key("cta"), decision: neutral } as any);
    const ctBinding = await wf.setBinding(ctxOf(org), { documentKind: "contrato", scope: { nature: "bens" } as any, identityId: ctOwn.identity.id, pinnedRevisionId: ctOwn.revision.id, confirm: true });
    const ct = await svcAdopt(org, [FIX_CT.modelKey]);
    expect(ct.pv.items[0].blockers.map((b) => b.code)).toContain("BINDING_CONFLICT");
    expect(ct.pv.items[0].plannedEffects).toEqual(["PREPARE", "MAKE_AVAILABLE"]);
    expect(ct.res.items[0]).toMatchObject({ outcome: "AVAILABLE_UNBOUND", code: "BINDING_CONFLICT" });
    expect((await binds(org)).map((b) => b.id).sort()).toEqual([ownBinding.id, ctBinding.id].sort());
    expect(llm.calls).toBe(0);
  }, 300_000);

  it("MO-10 — regressão: deriveBatch antigo e plano continuam iguais para o BLL; adoção não altera pacote nem toca outros tenants", async () => {
    const org = await newOrg("mo10");
    const batch: any = await tpl(org, "operator").derivation.deriveBatch({ modelKeys: [BLL.modelKey], confirm: true, idempotencyKey: key("b") });
    expect(batch[0].status).toBe("DERIVED");
    const plan = await new TemplateAdoptionService(wports()).plan(ctxOf(org));
    // BLL 1.0.1 inalterado (ADOPTED_CURRENT); os 4 do lote 1 seguem NOT_ADOPTED (a adoção do BLL não adota nada além do pedido)
    expect(plan.filter((i) => i.package.modelKey === BLL.modelKey).map((i) => [i.package.modelKey, i.state])).toEqual([[BLL.modelKey, "ADOPTED_CURRENT"]]);
    expect(plan.filter((i) => i.package.modelKey !== BLL.modelKey).every((i) => i.state === "NOT_ADOPTED")).toBe(true);
    const other = await newOrg("mo10b");
    expect(await revs(other)).toHaveLength(0);
  }, 300_000);
});
