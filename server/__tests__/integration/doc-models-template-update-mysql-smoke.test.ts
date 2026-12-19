/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * DOC-MODELS §6 — ATUALIZAÇÃO de 3 vias na MESMA identidade (MySQL real, tenants SINTÉTICOS). A "versão nova" da plataforma é uma
 * fixture SINTÉTICA derivada do pacote BLL (texto alterado, versão `9.9.9-sintetico`), injetada só no serviço — nunca registrada no catálogo.
 * Cenários: sem customização; customizado sem conflito; conflito (sem decisão nada é criado); replay; concorrência; estado obsoleto; segundo
 * rascunho com outras decisões; revisão publicada e vínculos intocados; isolamento de tenant. Textos de decisão neutros (mecanismo).
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { runMigrations, validateSchema } from "../../bootstrap";
import { InstitutionalTemplatesWorkflow } from "../../services/institutionalTemplates/workflowService";
import { TemplateAdoptionService } from "../../services/institutionalTemplates/adoptionService";
import { TemplateUpdateService, type PackageSource } from "../../services/institutionalTemplates/templateUpdateService";
import { createTemplateWorkflowPorts, createTemplateCompositionPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts, getTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { getModelPackageVersion, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { IMPORT_PROVENANCE_SUBJECT, decodeImportProvenance } from "../../domain/institutionalTemplates/governance/importProvenance";
import { listProcessUsageSignals } from "../../db/adoptionSignals";
import { BLL, cleanupOrgs, ctxOf, decision, seedWorld } from "../helpers/institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const STAMP = Date.now() % 1_000_000;
const BASE_ORG = 979_000_000 + (STAMP % 20_000) * 100;
const RUN = STAMP.toString(36);
let orgSeq = 0; let keySeq = 0;
const key = (p: string) => `${p}-${RUN}-${++keySeq}-upd3`;
const ORGS: number[] = [];
let conn: mysql.Connection;
const count = async (sql: string, args: unknown[]) => Number(((await conn.execute(sql, args as never))[0] as any[])[0].n);
const wports = () => getTemplateWorkflowPorts();
const wf = () => new InstitutionalTemplatesWorkflow(wports());
const neutral = () => decision({ decidedByName: "Pessoa sintética", decidedByRole: "Operador sintético", basisReference: "Ato sintético de teste", reason: "Preparação sintética (mecanismo de teste)." });

const SEC = "sec.main.0003"; const P1 = "edital.item.3-1"; const P6 = "edital.item.3-6";
/** Cópia do AST trocando o texto do parágrafo ancorado. */
function editPara(ast: unknown, anchor: string, text: string): any {
  const walk = (n: any): any => {
    if (Array.isArray(n)) return n.map(walk);
    if (n && typeof n === "object") {
      if (n.t === "paragraph" && n.anchor === anchor) return { ...n, inline: [{ t: "text", v: text }] };
      return Object.fromEntries(Object.entries(n).map(([k, v]) => [k, walk(v)]));
    }
    return n;
  };
  return walk(ast);
}
const SYN_VERSION = "9.9.9-sintetico";
const synthetic = (ast: unknown): ModelPackage => ({ ...BLL, ast: ast as any, provenance: { ...BLL.provenance, sourceLogicalVersion: SYN_VERSION, sourceSha256: "f".repeat(64) } });
const sourceWith = (C: ModelPackage): PackageSource => ({
  current: (k) => (k === BLL.modelKey ? C : null),
  version: (k, v) => (k === BLL.modelKey && v === SYN_VERSION ? C : getModelPackageVersion(k, v)),
});
const C_PLATFORM_P1 = synthetic(editPara(BLL.ast, P1, "Texto do item 3.1 na versão nova da plataforma (sintético)."));

async function adopt(label: string): Promise<{ org: number; identityId: string; rev1: string }> {
  const org = BASE_ORG + orgSeq++; ORGS.push(org);
  await seedWorld(conn, org, label, { flagOn: true });
  const [r] = await new TemplateAdoptionService(wports()).deriveBatch(ctxOf(org), { modelKeys: [BLL.modelKey], confirm: true, idempotencyKey: key("ado"), decision: neutral() }) as any[];
  expect(r.status).toBe("DERIVED");
  return { org, identityId: r.identity.id, rev1: r.revision.id };
}
const lifecycle = (revisionId: string, expectedStatus: string, k: string) => ({ revisionId, expectedStatus: expectedStatus as any, confirm: true as const, idempotencyKey: key(k), decision: neutral() });
const revCount = (org: number, identityId: string) => count("SELECT COUNT(*) n FROM institutional_template_revisions WHERE organization_id = ? AND identity_id = ?", [org, identityId]);
const bindings = (org: number) => count("SELECT COUNT(*) n FROM institutional_template_bindings WHERE organization_id = ?", [org]);

describe.skipIf(!DB)("DOC-MODELS §6 — atualização de 3 vias (MySQL real)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn); await validateSchema(conn);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
  }, 300_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS).catch(() => {});
    await conn.end();
  }, 120_000);

  it("U1 — sem customização: rascunho na MESMA identidade = versão nova; publicada e vínculos intocados; replay converge; lineage da versão nova", async () => {
    const { org, identityId, rev1 } = await adopt("u1");
    await wf().approve(ctxOf(org), lifecycle(rev1, "DRAFT", "ap"));
    await wf().publish(ctxOf(org), lifecycle(rev1, "APPROVED", "pb"));
    const published = (await wports().repository.getRevision(org, rev1))!;
    const bindingsBefore = await bindings(org);
    const svc = new TemplateUpdateService(wports(), sourceWith(C_PLATFORM_P1));
    const pv = await svc.preview(ctxOf(org), { identityId });
    expect(pv).toMatchObject({ status: "READY", customized: false, conflicts: [], adoptedVersion: BLL.provenance.sourceLogicalVersion, targetVersion: SYN_VERSION, orgRevision: { id: rev1 } });
    expect(pv.applied).toContainEqual({ id: `s:${SEC}/p:${P1}`, from: "PLATFORM", kind: "CHANGED" });
    const k = key("prep");
    const r = await svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: rev1, confirm: true, idempotencyKey: k, decision: neutral() });
    expect(r).toMatchObject({ replayed: false, provenance: { status: "RECORDED" }, revision: { identityId, status: "DRAFT", revision: 2 } });
    expect(JSON.stringify(r.revision.ast)).toContain("versão nova da plataforma (sintético)");
    const dec = await wports().governance!.listGovernanceDecisions(org, IMPORT_PROVENANCE_SUBJECT, r.revision.id);
    expect(decodeImportProvenance(dec[dec.length - 1])!.origin).toMatchObject({ ownership: "DERIVED", lineage: { kind: "PLATFORM_PACKAGE", packageVersion: SYN_VERSION } });
    // publicada e vínculos intocados; nenhuma identidade nova
    expect((await wports().repository.getRevision(org, rev1))).toMatchObject({ status: "PUBLISHED", semanticHash: published.semanticHash });
    expect(await bindings(org)).toBe(bindingsBefore);
    expect(await count("SELECT COUNT(*) n FROM institutional_template_identities WHERE organization_id = ?", [org])).toBe(1);
    // replay (mesma revisão do órgão e mesmas decisões) converge: mesmo rascunho, nada duplicado
    const again = await svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: rev1, confirm: true, idempotencyKey: k, decision: neutral() });
    expect(again).toMatchObject({ replayed: true, revision: { id: r.revision.id } });
    expect(await revCount(org, identityId)).toBe(2);
    // a prévia depois da preparação continua comparando com a revisão do órgão (o rascunho de atualização é o resultado)
    expect((await svc.preview(ctxOf(org), { identityId })).orgRevision.id).toBe(rev1);
    // sem confirmação nada é criado
    await expect(svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: rev1, confirm: false, idempotencyKey: key("nc"), decision: neutral() })).rejects.toThrow(/confirma/i);
  }, 300_000);

  it("U2 — customizado sem conflito: a customização do órgão e a mudança da plataforma entram juntas", async () => {
    const { org, identityId, rev1 } = await adopt("u2");
    const r1 = (await wports().repository.getRevision(org, rev1))!;
    const custom = await wf().createDraft(ctxOf(org), { identityId, ast: editPara(r1.ast, P6, "Redação própria do órgão para o item 3.6 (sintético)."), catalogVersion: r1.variableCatalogVersion });
    const svc = new TemplateUpdateService(wports(), sourceWith(C_PLATFORM_P1));
    const pv = await svc.preview(ctxOf(org), { identityId });
    expect(pv).toMatchObject({ status: "READY", customized: true, conflicts: [], orgRevision: { id: custom.id } });
    const r = await svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: custom.id, confirm: true, idempotencyKey: key("prep"), decision: neutral() });
    const json = JSON.stringify(r.revision.ast);
    expect(json).toContain("Redação própria do órgão para o item 3.6");
    expect(json).toContain("versão nova da plataforma (sintético)");
    expect(r.revision.revision).toBe(3);
  }, 300_000);

  it("U3 — conflito: sem decisão nada é criado; decisão explícita cria; outra decisão depois ⇒ CONFLICT (não empilha); estado obsoleto ⇒ STALE_STATE; concorrência converge", async () => {
    const { org, identityId, rev1 } = await adopt("u3");
    const r1 = (await wports().repository.getRevision(org, rev1))!;
    const custom = await wf().createDraft(ctxOf(org), { identityId, ast: editPara(r1.ast, P1, "Redação própria do órgão para o item 3.1 (sintético)."), catalogVersion: r1.variableCatalogVersion });
    const svc = new TemplateUpdateService(wports(), sourceWith(C_PLATFORM_P1));
    const pv = await svc.preview(ctxOf(org), { identityId });
    const cid = `s:${SEC}/p:${P1}`;
    expect(pv).toMatchObject({ status: "CONFLICTS", unresolved: [cid] });
    expect(pv.conflicts[0]).toMatchObject({ id: cid, kind: "BOTH_CHANGED" });
    const before = await revCount(org, identityId);
    await expect(svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: custom.id, confirm: true, idempotencyKey: key("x"), decision: neutral() })).rejects.toThrow(/conflitos sem decisão/);
    expect(await revCount(org, identityId)).toBe(before);
    await expect(svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: rev1, resolutions: { [cid]: "ORG" }, confirm: true, idempotencyKey: key("st"), decision: neutral() })).rejects.toThrow(/mudou desde a prévia/);
    // concorrência: dois pedidos idênticos ao mesmo tempo ⇒ UM rascunho
    const k = key("cc");
    const req = () => svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: custom.id, resolutions: { [cid]: "PLATFORM" }, confirm: true, idempotencyKey: k, decision: neutral() });
    const [a, b] = await Promise.all([req(), req()]);
    expect(a.revision.id).toBe(b.revision.id);
    expect([a.provenance.status, b.provenance.status].sort()).toEqual(["ALREADY_RECORDED", "RECORDED"]);
    expect(await revCount(org, identityId)).toBe(before + 1);
    expect(JSON.stringify(a.revision.ast)).toContain("versão nova da plataforma (sintético)");
    // outra decisão para o mesmo conflito com rascunho de atualização pendente ⇒ recusa, nada criado
    await expect(svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: custom.id, resolutions: { [cid]: "ORG" }, confirm: true, idempotencyKey: key("o2"), decision: neutral() })).rejects.toThrow(/já existe um rascunho de atualização/);
    expect(await revCount(org, identityId)).toBe(before + 1);
  }, 300_000);

  it("U4 — isolamento de tenant: outro órgão não vê nem prepara a atualização da identidade alheia", async () => {
    const { identityId, rev1 } = await adopt("u4a");
    const other = BASE_ORG + orgSeq++; ORGS.push(other);
    await seedWorld(conn, other, "u4b", { flagOn: true });
    const svc = new TemplateUpdateService(wports(), sourceWith(C_PLATFORM_P1));
    await expect(svc.preview(ctxOf(other), { identityId })).rejects.toThrow(/não encontrado/);
    await expect(svc.prepare(ctxOf(other), { identityId, expectedOrgRevisionId: rev1, confirm: true, idempotencyKey: key("iso"), decision: neutral() })).rejects.toThrow(/não encontrado/);
    expect(await count("SELECT COUNT(*) n FROM institutional_template_revisions WHERE organization_id = ?", [other])).toBe(0);
  }, 300_000);

  it("U5 — modelo já na versão vigente (pacote estático): prévia UP_TO_DATE e preparar é recusado", async () => {
    const { org, identityId, rev1 } = await adopt("u5");
    const svc = new TemplateUpdateService(wports());
    expect((await svc.preview(ctxOf(org), { identityId })).status).toBe("UP_TO_DATE");
    await expect(svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: rev1, confirm: true, idempotencyKey: key("utd"), decision: neutral() })).rejects.toThrow(/já está na versão vigente/);
  }, 300_000);

  it("U7 — rascunho órfão (criado, procedência não registrada): repetir o pedido completa a procedência no MESMO rascunho; órfão diferente ⇒ STALE_STATE", async () => {
    const { org, identityId, rev1 } = await adopt("u7");
    const svc = new TemplateUpdateService(wports(), sourceWith(C_PLATFORM_P1));
    // simula a falha entre createDraft e o registro da procedência: o rascunho da fusão existe sem procedência
    const orphan = await wf().createDraft(ctxOf(org), { identityId, ast: C_PLATFORM_P1.ast as any, catalogVersion: C_PLATFORM_P1.catalog.version });
    const r = await svc.prepare(ctxOf(org), { identityId, expectedOrgRevisionId: rev1, confirm: true, idempotencyKey: key("orf"), decision: neutral() });
    expect(r).toMatchObject({ replayed: true, revision: { id: orphan.id }, provenance: { status: "RECORDED" } });
    expect(await revCount(org, identityId)).toBe(2);
    // um rascunho do órgão com OUTRO conteúdo não é tomado como órfão
    const other = await adopt("u7b");
    const r1 = (await wports().repository.getRevision(other.org, other.rev1))!;
    await wf().createDraft(ctxOf(other.org), { identityId: other.identityId, ast: editPara(r1.ast, P6, "Redação própria (sintético)."), catalogVersion: r1.variableCatalogVersion });
    await expect(svc.prepare(ctxOf(other.org), { identityId: other.identityId, expectedOrgRevisionId: other.rev1, confirm: true, idempotencyKey: key("orf2"), decision: neutral() })).rejects.toThrow(/mudou desde a prévia/);
  }, 300_000);

  it("U6 — sinais de uso da configuração assistida: só processos do próprio órgão; recomendação com evidência; nada gravado", async () => {
    const a = BASE_ORG + orgSeq++; ORGS.push(a); await seedWorld(conn, a, "u6a", { flagOn: true });
    const b = BASE_ORG + orgSeq++; ORGS.push(b); await seedWorld(conn, b, "u6b", { flagOn: true });
    await conn.execute("UPDATE processes SET modality = 'pregao' WHERE organizationId = ?", [b]);
    const sa = await listProcessUsageSignals(a);
    const total = (xs: readonly { count: number }[]) => xs.reduce((n, x) => n + x.count, 0);
    expect(total(sa)).toBe(await count("SELECT COUNT(*) n FROM processes WHERE organizationId = ?", [a]));
    expect(total(await listProcessUsageSignals(b))).toBe(await count("SELECT COUNT(*) n FROM processes WHERE organizationId = ?", [b]));
    const before = await count("SELECT COUNT(*) n FROM institutional_template_identities WHERE organization_id = ?", [a]);
    const plan = await new TemplateAdoptionService(wports()).plan(ctxOf(a), sa);
    expect(plan.every((i) => i.recommendation !== undefined)).toBe(true);
    expect(await count("SELECT COUNT(*) n FROM institutional_template_identities WHERE organization_id = ?", [a])).toBe(before);
  }, 300_000);
});
