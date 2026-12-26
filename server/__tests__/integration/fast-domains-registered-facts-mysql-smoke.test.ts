/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LG-OVERNIGHT-C3-FAST-DOMAINS-01 — dados JÁ registrados reaproveitados nas minutas da Contratação Direta, do contrato e dos termos, e início do
 * relatório do parecer, em MySQL real (descartável), tenant SINTÉTICO (998311 = A, 998312 = X), rotas reais e IA proibida. Cobre:
 *  A  Dispensa e Inexigibilidade: sugestões com origem ⇒ registro pela rota governada existente (gestor, CAS, replay) ⇒ minuta com os dados; fundamento
 *     contraditório não é transcrito; divergência não substitui; sem escolha registrada nenhum fornecedor aparece; instrução ratificada não sugere nada;
 *  B  contrato de origem Direta e licitatória: minuta reaproveita contratado, vigência, itens e ato; preço contratado nunca é presumido;
 *  C  aditivo/apostilamento: valores, vigência e contas verificáveis; ler e registrar não muda status, versão oficial, vencimento nem alerta;
 *  D  parecer: abrir o trabalho não executa IA; relatório iniciado só com fatos do pedido; versão nova do documento vira ponto a conferir.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (nenhum ato humano/jurídico é simulado como real).
 */
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { documentReferenceSnapshot } from "../../domain/documentReference";
import { EVIDENCE_SNAPSHOT_PREFIX } from "../../domain/directLegalOpinionTracking";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `memory://${key}` }),
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { draftContentHash } from "../../domain/generatedDocument";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import {
  cleanupOrgs, publishCandidateModel, seedCandidateGoverned, seedCanonicalItems, seedExtraProcess, setFlag, E2E_SCENARIO, syntheticCnpj,
} from "../helpers/institutionalTemplatesE2eWorld";
import { registeredFactsPayload, type RegisteredFactsView } from "../../../client/src/lib/registeredFacts";
import { generateOfficialDocument } from "../../services/documentEngineService";
import { insertOfficialPromotion } from "../../db/officialDocumentPromotions";
import { computeLineageId } from "../../domain/officialDocument";

const aiCalls = vi.hoisted(() => ({ llm: 0 }));
vi.mock("../../_core/llm", async (orig) => {
  const actual = await orig<typeof import("../../_core/llm")>();
  return { ...actual, invokeLLM: (async () => { aiCalls.llm++; throw new Error("IA proibida neste smoke"); }) as typeof actual.invokeLLM };
});

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 998311;
const ORG_X = 998312;
const ORGS = [ORG, ORG_X];

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `rfu-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `rfu-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-rfu-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética RFU ${label}`, `rfu-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética RFU ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`rfu-${org}-${role}-${RUN}`, `Sintético ${role}`, `rfu-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
async function purgeResidue(c: mysql.Connection, orgs: number[]): Promise<void> {
  const [tabs] = await c.query<mysql.RowDataPacket[]>("SELECT DISTINCT table_name t FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'organization_id' AND (table_name LIKE 'legal\\_opinion%' OR table_name IN ('direct_procurement_workspaces','contracting_subjects','proposal_collections','price_justifications','institutional_requests','document_references','request_assignments','request_timelines','request_notifications','lawyer_assignments','institutional_responses'))");
  await c.query("SET FOREIGN_KEY_CHECKS = 0");
  for (const t of tabs) await c.query(`DELETE FROM \`${t.t}\` WHERE organization_id IN (${orgs.map(() => "?").join(",")})`, orgs).catch(() => {});
  await c.query("SET FOREIGN_KEY_CHECKS = 1");
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("LG-OVERNIGHT-C3-FAST-DOMAINS-01 — reaproveitamento de dados já registrados (MySQL real, tenant sintético)", () => {
  let installedReferenceSet = false;
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await purgeResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    const [active] = await conn.query<mysql.RowDataPacket[]>("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'");
    if (Number(active[0].n) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "rfu-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
  }, 120_000);

  afterAll(async () => {
    if (!conn) return;
    await purgeResidue(conn, ORGS);
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'rfu-synthetic'").catch(() => undefined);
    await conn.query("DELETE FROM users WHERE openId LIKE ?", [`rfu-%-${RUN}`]).catch(() => {});
    await conn.end();
    expect(aiCalls.llm).toBe(0);
  });

  const model = (slug: string) => MODEL_PACKAGES.find((x) => x.slug === slug && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
  const status = (view: RegisteredFactsView) => Object.fromEntries(view.suggestions.map((s) => [s.path, s.status]));
  const valueOf = (view: RegisteredFactsView, path: string) => view.suggestions.find((s) => s.path === path)?.value;
  const number = () => `${String((Date.now() + ++seq) % 100000).padStart(5, "0")}/2026`;
  /** O que a tela envia: exatamente o payload do painel. */
  const recordView = (as: any, workspaceId: string, view: RegisteredFactsView, chosen: Record<string, boolean> = {}, k = key("facts")) => {
    const p = registeredFactsPayload(view, chosen)!;
    return as.institutionalTemplates.governed.recordProcessFields({ processId: workspaceId, source: "PROCESS", catalogVersion: view.catalogVersion, fields: p.fields, expectedRevision: view.revision!, confirm: true, idempotencyKey: k, note: p.note }) as Promise<any>;
  };
  const world: Record<string, string> = {};

  it("A — Dispensa e Inexigibilidade: confere, registra de uma vez e a minuta sai com os dados, sem IA", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG); const opr = await caller(U[`${ORG}:operator`], ORG);
    const vwr = await caller(U[`${ORG}:viewer`], ORG); const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const M = model("contratacao-direta");
    await publishCandidateModel(ORG, M.slug, key);
    const load = (as: any, id: string) => as.directProcurement.getInstructionComposition({ workspaceId: id }) as Promise<any>;
    const create = async (procurementType: string, legalBasis: string) => (await opr.directProcurement.createProcess({ processNumber: number(), object: "Contratação sintética (MECHANISM_ONLY)", procurementType, startOption: "sem_dfd", legalBasis } as never)).workspace.id as string;

    const cases = [
      { type: "dispensa", basis: "Art. 75, II", hyp: "dispensa_valor", own: ["cd.incisoDispensaValor", "II"], absent: "cd.alineaServicoTecnico", form: "Dispensa de licitação" },
      { type: "inexigibilidade", basis: "Art. 74, III, f", hyp: "inexigibilidade_notoria_especializacao", own: ["cd.alineaServicoTecnico", "f"], absent: "cd.incisoDispensaValor", form: "Inexigibilidade de licitação" },
    ] as const;
    let orgRevision = 0;
    for (const c of cases) {
      const id = await create(c.type, c.basis);
      world[c.type] = id;
      const cnpj = syntheticCnpj(ORG + (c.type === "dispensa" ? 21 : 22));
      await opr.directProcurement.registerProposal({ workspaceId: id, supplierName: "Concorrente Sintética Ltda", supplierDocument: syntheticCnpj(ORG + 30), proposalValue: 900 } as never);
      await opr.directProcurement.registerProposal({ workspaceId: id, supplierName: "Fornecedora Sintética Ltda", supplierDocument: cnpj, proposalValue: 1234.56 } as never);

      // Antes da escolha registrada por pessoa: só o enquadramento; nenhum fornecedor ou preço (nem o menor).
      let v = (await load(opr, id)).registeredFacts as RegisteredFactsView;
      expect(status(v)).toMatchObject({ "cd.formaContratacao": "SUGERIDO", "decisoes.hipoteseContratacaoDireta": "SUGERIDO" });
      expect(v.suggestions.some((s) => /contratado|valorContratacao|razaoEscolha/i.test(s.path))).toBe(false);
      const [prop] = await rows<{ id: string }>("SELECT id FROM proposal_collections WHERE organization_id = ? AND workspace_id = ? AND supplier_name LIKE 'Fornecedora%'", [ORG, id]);
      await opr.directProcurement.recordContractorChoice({ workspaceId: id, selectedProposalId: prop.id, reason: "Razão sintética registrada (MECHANISM_ONLY)." } as never);
      await opr.directProcurement.generatePriceJustification({ workspaceId: id, source: "manual", justification: "Justificativa sintética do preço.", referenceValue: 1000, confirmOfficial: true } as never);

      const decisions = async () => Number((await rows("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_id = ?", [ORG, id]))[0].n);
      const before = await decisions();
      const composition = await load(vwr, id);
      v = composition.registeredFacts;
      expect(await decisions()).toBe(before);                                                        // ler não grava
      expect(valueOf(v, "decisoes.hipoteseContratacaoDireta")).toBe(c.hyp);
      expect(valueOf(v, c.own[0])).toBe(c.own[1]);
      expect(valueOf(v, c.absent)).toBeUndefined();
      expect(valueOf(v, "cd.formaContratacao")).toBe(c.form);
      expect(valueOf(v, "cd.valorContratacao")).toBe(123456);
      expect(valueOf(v, "cd.contratadoRazaoSocial")).toBe("Fornecedora Sintética Ltda");
      expect(valueOf(v, "cd.razaoEscolhaContratado")).toBe("Razão sintética registrada (MECHANISM_ONLY).");
      expect(v.suggestions.every((s) => s.status === "SUGERIDO" && s.origin.length > 3)).toBe(true);

      // Medida da amostra: dados que a pessoa teria de redigitar e que agora só confere.
      world[`${c.type}:reaproveitados`] = String(v.suggestions.length);
      expect(v.suggestions.length).toBeGreaterThanOrEqual(8);

      // Autorização, tenant, CAS e replay na MESMA rota governada de sempre.
      expect((await err(recordView(opr, id, v)))?.code).toBe("FORBIDDEN");
      expect((await err(load(xmgr, id)))?.code).toBe("NOT_FOUND");
      expect((await err(recordView(xmgr, id, v)))?.code).toBe("NOT_FOUND");
      const k = key("ok");
      expect((await recordView(mgr, id, v, {}, k)).replayed).toBe(false);
      expect((await recordView(mgr, id, v, {}, k)).replayed).toBe(true);
      expect(await err(recordView(mgr, id, v))).not.toBeNull();                                      // revisão já consumida: nada sobrescrito
      const after = (await load(opr, id)).registeredFacts as RegisteredFactsView;
      expect(after.suggestions).toEqual([]);                                                         // informado uma vez, não é pedido de novo

      // Concorrência: duas telas registram a partir da mesma revisão ⇒ só uma grava.
      const race = await Promise.all([0, 1].map((n) => mgr.institutionalTemplates.governed.recordProcessFields({ processId: id, source: "PROCESS", catalogVersion: after.catalogVersion, fields: { ...after.currentFields, "cd.valorContratacao": 200000 + n }, expectedRevision: after.revision!, confirm: true, idempotencyKey: key(`race${n}`) } as any).then(() => "ok", () => "recusada")));
      expect(race.sort()).toEqual(["ok", "recusada"]);
      // Fonte divergente: os dois valores à vista; nada vem marcado, nada é trocado sem escolha.
      const div = (await load(opr, id)).registeredFacts as RegisteredFactsView;
      expect(status(div)).toMatchObject({ "cd.valorContratacao": "DIVERGENTE" });
      expect(registeredFactsPayload(div, {})).toBeNull();
      await recordView(mgr, id, div, Object.fromEntries(div.suggestions.map((s) => [s.path, true])));

      // Demais fontes da minuta (sintéticas) e composição pelo motor existente.
      const rev = ((await load(opr, id)).registeredFacts as RegisteredFactsView).revision!;
      const kept = Object.fromEntries((M.catalog as { vars: readonly VariableDef2[] }).vars.filter((x) => x.source === "PROCESS").map((x) => [x.name, undefined]));
      const seeded: any = await seedCandidateGoverned({ org: ORG, processId: id, items: [] } as any, { ...(M.catalog as any), vars: (M.catalog as any).vars.filter((x: any) => x.source !== "PROCESS") }, { tag: `rfu-${c.type}-${RUN}`, orgRevision, processRevision: rev, scenario: { ...E2E_SCENARIO, ...kept } } as any);
      orgRevision = seeded.orgRevision;
      const view = await load(opr, id);
      expect(view.preflight?.status, JSON.stringify(view.preflight)).toBe("READY_FOR_COMPOSITION");
      await opr.institutionalTemplates.compose.generate({ processId: id, documentKind: "contr_direta", documentType: "instrucao_direta", scope: {}, title: "Instrução sintética" } as any);
      const [d] = await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'instrucao_direta'", [ORG, id]);
      expect(d.content).toContain("Fornecedora Sintética Ltda");
      expect(d.content).toContain("1.234,56");
      expect(d.content).toContain("Razão sintética registrada (MECHANISM_ONLY).");
      expect(d.content).not.toContain("Concorrente Sintética Ltda");
      expect(d.content).toMatch(/\[REVISAR/);                                                         // o que ninguém informou continua pendência visível
      const targets: any = await opr.procurementProcess.draftExportTargets({ processId: id, subjectKind: "direta" } as any);
      const t = targets.targets.find((x: any) => x.kind === "instrucao_direta");
      for (const f of ["docx", "pdf"] as const) {
        const exp: any = await opr.procurementProcess.exportDraftSnapshot({ processId: id, subjectKind: "direta", kind: "instrucao_direta", pin: { documentId: t.documentId, revision: t.currentRevision, contentHash: draftContentHash(d.content) }, mode: "INDIVIDUAL", formats: [f] } as any);
        expect(String(exp.url)).toMatch(/^memory:\/\//);
      }
    }

    // Fundamento de inexigibilidade num processo de dispensa: contradição ⇒ o fundamento não é transcrito e a forma segue a do processo.
    const bad = await create("dispensa", "");
    await conn.execute("UPDATE direct_procurement_workspaces SET legal_basis = 'Art. 74, I' WHERE organization_id = ? AND id = ?", [ORG, bad]);
    const vBad = (await load(opr, bad)).registeredFacts as RegisteredFactsView;
    expect(vBad.suggestions.map((s) => s.path)).toEqual(["cd.formaContratacao"]);
    const refused = await err(mgr.institutionalTemplates.governed.recordProcessFields({ processId: bad, source: "PROCESS", catalogVersion: vBad.catalogVersion, fields: { "cd.formaContratacao": "Inexigibilidade de licitação" }, expectedRevision: 0, confirm: true, idempotencyKey: key("form") } as any));
    expect(refused).not.toBeNull();

    // Ratificada: a instrução é protegida — nada é sugerido e a rota recusa a gravação; decisões e documentos intactos.
    for (const id of [world.dispensa, world.inexigibilidade]) {
      const last = (await load(opr, id)).registeredFacts as RegisteredFactsView;
      const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: id } as never);
      await mgr.directProcurement.ratify({ workspaceId: id, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético 7/2026", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: key("rat") } as never);
      expect((await load(opr, id)).registeredFacts).toBeNull();
      expect((await err(mgr.institutionalTemplates.governed.recordProcessFields({ processId: id, source: "PROCESS", catalogVersion: last.catalogVersion, fields: last.currentFields, expectedRevision: last.revision!, confirm: true, idempotencyKey: key("prot") } as any)))?.message).toMatch(/DIRECT_INSTRUCTION_PROTECTED/);
    }
  }, 240_000);

  it("B — contrato de origem Direta e licitatória: a minuta reaproveita o que existe e não presume preço", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG); const opr = await caller(U[`${ORG}:operator`], ORG); const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const ctr = model("contrato-aquisicao-bens");
    await publishCandidateModel(ORG, ctr.slug, key);
    const state = (as: any, contractId: string, kind = "contrato") => as.contractWorkspace.contractFieldsState({ contractId, kind }) as Promise<any>;
    const sug = (s: any, path: string) => s.contract.fields.find((f: any) => f.path === path)?.suggestion;

    // Licitação de origem, com itens canônicos; natureza declarada para o modelo por natureza.
    const w = await seedExtraProcess(ORG, `rfu-${RUN}`, 81, { items: [{ description: "Notebook sintético", unit: "un", planned: 3, price: "4000.00" }] } as any);
    const seeded = await seedCandidateGoverned(w as any, ctr.catalog as any, { tag: `rfu-lic-${RUN}`, orgRevision: Number((await rows("SELECT COALESCE(MAX(revision), 0) r FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'institutional.policy' AND subject_id = 'governed-fields'", [ORG]))[0].r), scenario: { ...E2E_SCENARIO, "processo.naturezaObjeto": "bem comum" } } as any);
    // A natureza do objeto é campo do processo declarado pelo modelo do DFD (o do contrato não o declara): sem ela nenhum modelo é escolhido.
    const dfd = model("dfd");
    await publishCandidateModel(ORG, dfd.slug, key);
    const nature = dfd.catalog.vars.find((v: any) => v.name === "processo.naturezaObjeto")! as VariableDef2;
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: w.processId, source: "PROCESS", catalogVersion: dfd.catalog.version, fields: { [nature.path]: "bem comum" }, expectedRevision: seeded.processRevision, confirm: true, idempotencyKey: key("nat") } as any);
    const lic: any = await mgr.contractWorkspace.createFromProcurement({ processId: w.processId, contractNumber: number(), contractor: "Vencedora Sintética Ltda", value: 12000, term: "12 (doze) meses", idempotencyKey: key("lic") } as never);
    const licId: string = (lic.workspace ?? lic).id;
    world.contract = licId;
    const s = await state(opr, licId);
    expect(s.status, JSON.stringify(s)).toBe("READY");
    expect(s.registered).toBeNull();                                                                 // origem licitatória: os dados da minuta seguem no processo
    expect(sug(s, "vigencia.prazo")).toMatchObject({ status: "SUGERIDO", value: { amount: 12, unit: "month" } });
    expect(sug(s, "contratado.cnpj")).toBeUndefined();                                               // CNPJ do vencedor não está registrado: não é inventado
    const items = sug(s, "itensContratados");
    expect(items).toMatchObject({ status: "SUGERIDO", incomplete: true });
    expect(items.value).toEqual([expect.objectContaining({ descricao: "Notebook sintético", quantidade: 3 })]);
    expect(JSON.stringify(items.value)).not.toMatch(/valor/i);
    expect((await err(state(xmgr, licId)))?.code).toBe("NOT_FOUND");
    expect((await state(opr, licId, "rescisao")).status).toBe("UNAVAILABLE");                         // minuta não admite termo de extinção

    // Registro do contrato pela rota existente, com o que falta completado pela pessoa.
    const fields = { "vigencia.prazo": sug(s, "vigencia.prazo").value, itensContratados: [{ ...items.value[0], marcaModelo: "Marca X", valorUnitario: 400000, valorTotal: 1200000 }] };
    const rec = (as: any, expectedRevision: number, f: Record<string, unknown>) => as.institutionalTemplates.governed.recordContractFields({ contractId: licId, source: "CONTRACT", catalogVersion: s.catalogVersion, fields: f, expectedRevision, confirm: true, idempotencyKey: key("cf") } as any);
    expect((await err(rec(opr, 0, fields)))?.code).toBe("FORBIDDEN");
    await rec(mgr, 0, fields);
    const s2 = await state(opr, licId);
    expect(s2.contract.revision).toBe(1);
    expect(sug(s2, "itensContratados")).toBeUndefined();
    expect(sug(s2, "vigencia.prazo")).toBeUndefined();
    await conn.execute("UPDATE contract_workspaces SET term = '24 meses' WHERE organization_id = ? AND id = ?", [ORG, licId]);
    expect(sug(await state(opr, licId), "vigencia.prazo")).toMatchObject({ status: "DIVERGENTE" });   // fonte mudou: aparece na leitura seguinte
    await conn.execute("UPDATE contract_workspaces SET term = '12 (doze) meses' WHERE organization_id = ? AND id = ?", [ORG, licId]);

    // Direta de origem: natureza registrada na instrução de um novo processo antes da ratificação.
    const dws = (await opr.directProcurement.createProcess({ processNumber: number(), object: "Aquisição sintética", procurementType: "dispensa", startOption: "sem_dfd", legalBasis: "Art. 75, II" } as never)).workspace.id as string;
    await seedCanonicalItems(ORG, dws, `rfu-cd-${RUN}`, `rfu-cd-${RUN}`);
    const cnpj = syntheticCnpj(ORG + 41);
    await opr.directProcurement.recordContractorChoice({ workspaceId: dws, contractorName: "Fornecedora Sintética Ltda", contractorDocument: cnpj, reason: "Razão sintética (MECHANISM_ONLY)." } as never);
    await mgr.institutionalTemplates.governed.recordProcessFields({ processId: dws, source: "PROCESS", catalogVersion: dfd.catalog.version, fields: { naturezaObjeto: "bem comum" }, expectedRevision: 0, confirm: true, idempotencyKey: key("nat") } as any);
    const cur: any = await mgr.directProcurement.getRatificationDecision({ workspaceId: dws } as never);
    await mgr.directProcurement.ratify({ workspaceId: dws, decision: "ratificado", decidedByName: "Autoridade Sintética", decidedByRole: "Secretário(a)", decidedAt: "2026-12-01", basisReference: "Despacho sintético 9/2026", justification: "Registro sintético de teste (MECHANISM_ONLY).", expectedRevision: cur.currentRevision, idempotencyKey: key("rat") } as never);
    const c: any = await mgr.contractWorkspace.createFromDirectProcurement({ directWorkspaceId: dws, contractNumber: number(), contractor: "Fornecedora Sintética Ltda", value: 1000, term: "6 meses", idempotencyKey: key("ctr") } as never);
    const cid: string = (c.workspace ?? c).id;
    await conn.execute("UPDATE contract_workspaces SET manager = 'Gestor sintético' WHERE organization_id = ? AND id = ?", [ORG, cid]);
    const instruction = async () => JSON.stringify(await rows("SELECT id, outcome, revision, evidence FROM institutional_decisions WHERE organization_id = ? AND subject_id = ? ORDER BY id", [ORG, dws]));
    const snap = await instruction();
    const d = await state(opr, cid);
    expect(d.status, JSON.stringify(d)).toBe("READY");
    expect(sug(d, "contratado.cnpj")).toMatchObject({ status: "SUGERIDO", value: cnpj.replace(/\D/g, "") });
    const reg = d.registered as RegisteredFactsView & { target: string };
    expect(reg.target).toBe("contract_minute");
    expect(valueOf(reg, "formaContratacaoDireta")).toBe("Dispensa de licitação");
    expect(valueOf(reg, "contrato.atoAutorizacaoContratacao")).toBe("Ratificação da contratação direta — Despacho sintético 9/2026, de 01/12/2026");
    expect(valueOf(reg, "gestorContrato")).toBe("Gestor sintético");
    const p = registeredFactsPayload(reg, {})!;
    const recMinute = (as: any, k = key("min")) => as.institutionalTemplates.governed.recordContractMinuteFields({ contractId: cid, source: "PROCESS", catalogVersion: reg.catalogVersion, fields: p.fields, expectedRevision: reg.revision!, confirm: true, idempotencyKey: k, note: p.note } as any);
    expect((await err(recMinute(opr)))?.code).toBe("FORBIDDEN");
    expect((await err(recMinute(xmgr)))?.code).toBe("NOT_FOUND");
    await recMinute(mgr);
    expect(((await state(opr, cid)).registered as RegisteredFactsView).suggestions).toEqual([]);
    expect(await instruction()).toBe(snap);                                                          // instrução ratificada intacta
    await opr.institutionalTemplates.compose.generate({ processId: dws, documentKind: "contrato", documentType: "contrato", scope: {}, title: "Minuta sintética", subjects: { contractId: cid } } as any);
    const [doc] = await rows<{ content: string }>("SELECT content FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'contrato'", [ORG, dws]);
    expect(doc.content).toContain("Gestor sintético");
    expect(doc.content).toContain("Despacho sintético 9/2026");
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [cid]))[0].status).toBe("minuta");

    // Extinção (elegibilidade por SQL só na fixture descartável): só o gestor é sugerido; forma, motivo e valores são da pessoa.
    await publishCandidateModel(ORG, "termo-extincao-contratual", key);
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, cid]);
    const ext = await state(opr, cid, "rescisao");
    expect(ext.status, JSON.stringify(ext)).toBe("READY");
    expect((ext.registered as RegisteredFactsView).suggestions.map((x) => x.path)).toEqual(["gestorContrato"]);
    expect((await rows("SELECT status FROM contract_workspaces WHERE id = ?", [cid]))[0].status).toBe("vigente");
    expect((await state(opr, cid)).status).toBe("UNAVAILABLE");                                       // fora de minuta: a minuta não se elabora mais
  }, 240_000);

  it("C — aditivo e apostilamento: dados do termo com a origem; ler, registrar e compor não é ato", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG); const opr = await caller(U[`${ORG}:operator`], ORG); const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const contractId = world.contract;
    for (const slug of ["termo-aditivo", "termo-apostilamento"]) await publishCandidateModel(ORG, slug, key);
    await conn.execute("UPDATE contract_workspaces SET status = 'vigente' WHERE organization_id = ? AND id = ?", [ORG, contractId]);
    const add: any = await mgr.contractWorkspace.createAddendum({ contractId, addendumType: "quantitativo", justification: "Demanda adicional sintética.", newValue: 13500, idempotencyKey: key("ad") } as any);
    const ap: any = await mgr.contractWorkspace.createApostille({ contractId, kind: "reajuste", description: "Reajuste sintético pelo índice contratual.", newValue: 12500, idempotencyKey: key("ap") } as any);
    const addendumId: string = (add.addendum ?? add).id; const apostilleId: string = ap.apostille.id ?? ap.apostille.apostille?.id;
    // Contrato, termos, vencimentos/alertas do calendário e documentos JÁ existentes. A composição cria documento de trabalho próprio (rascunho) — à parte.
    const docs = () => rows("SELECT id, version, status, replay_hash, content_hash, updated_at FROM official_documents WHERE tenant_id = ? ORDER BY id", [ORG]);
    const official = async () => ({
      contract: await rows("SELECT status, value, term, manager, inspector FROM contract_workspaces WHERE id = ?", [contractId]),
      addenda: await rows("SELECT id, status, new_value, new_term, document_reference FROM contract_addenda WHERE contract_id = ? ORDER BY id", [contractId]),
      apostilles: await rows("SELECT id, new_value, document_reference FROM contract_ws_apostilles WHERE contract_id = ? ORDER BY id", [contractId]),
      events: await rows("SELECT id, event_type, event_date FROM operational_events WHERE organization_id = ? ORDER BY id", [ORG]),
      promotions: await rows("SELECT COUNT(*) n FROM official_document_promotions WHERE organization_id = ?", [ORG]),
    });
    const docsBefore = await docs();
    const snap = await official();
    const load = (as: any, pin: Record<string, string>) => as.contractWorkspace.instrumentFieldsState({ contractId, ...pin }) as Promise<any>;
    const sugs = (s: any, k: "instrument" | "contract") => Object.fromEntries(s.sections[k].fields.filter((f: any) => f.suggestion).map((f: any) => [f.path, f.suggestion.value]));
    const a = await load(opr, { addendumId });
    expect(a.status, JSON.stringify(a)).toBe("READY");
    expect(sugs(a, "contract")).toMatchObject({ valorAtual: 1200000, "historico.valorInicialAtualizado": 1200000, "historico.instrumentosAnteriores": ["não há"] });
    expect(sugs(a, "instrument")).toMatchObject({
      "decisoes.aditivoAcrescimoQuantitativo": true, "aditivo.valorAtualizadoPosterior": 1350000, "aditivo.valorAcrescimo": 150000, "aditivo.justificativaAcrescimo": "Demanda adicional sintética.",
      "aditivo.listaAlteracoes": ["acréscimo quantitativo"], "aditivo.vigenciaPosterior": "12 (doze) meses",
    });
    expect(sugs(a, "instrument")["aditivo.percentualAcrescimo"]).toBeUndefined();                     // base ainda não registrada pela pessoa
    expect((await err(load(xmgr, { addendumId })))?.code).toBe("NOT_FOUND");
    const cv = Object.fromEntries(a.sections.contract.fields.filter((f: any) => f.hasValue).map((f: any) => [f.path, f.currentValue]));
    await mgr.institutionalTemplates.governed.recordContractFields({ contractId, source: "CONTRACT", catalogVersion: a.catalogVersion, fields: { ...cv, ...sugs(a, "contract") }, expectedRevision: a.sections.contract.revision, confirm: true, idempotencyKey: key("cf2") } as any);
    const a2 = await load(opr, { addendumId });
    expect(sugs(a2, "contract")).toEqual({});
    expect(sugs(a2, "instrument")["aditivo.percentualAcrescimo"]).toBe(12.5);
    // A tela só envia sugestões de trechos ativos: aqui, todas as do aditivo quantitativo.
    const ri = (as: any) => as.institutionalTemplates.governed.recordInstrumentFields({ contractId, addendumId, source: "PROCESS", catalogVersion: a2.catalogVersion, fields: sugs(a2, "instrument"), expectedRevision: 0, confirm: true, idempotencyKey: key("if") } as any);
    expect((await err(ri(opr)))?.code).toBe("FORBIDDEN");
    await ri(mgr);
    expect(sugs(await load(opr, { addendumId }), "instrument")).toEqual({});
    await opr.institutionalTemplates.compose.generate({ processId: a.instrument.processId, documentKind: "aditivo", documentType: "aditivo", scope: {}, title: "Aditivo sintético", subjects: { contractId, addendumId } } as any);
    const p = await load(opr, { apostilleId });
    expect(sugs(p, "instrument")).toMatchObject({ "decisoes.apostilaReajuste": true, "apostila.valorPosterior": 1250000, "apostila.listaRegistros": ["Reajuste sintético pelo índice contratual."] });
    expect(await official()).toEqual(snap);                                                          // status, valores, vencimentos/alertas e promoções intactos
    const docsAfter = await docs();
    expect(docsAfter.filter((d: any) => docsBefore.some((b: any) => b.id === d.id))).toEqual(docsBefore); // nenhuma versão existente foi reescrita
    const created = docsAfter.filter((d: any) => !docsBefore.some((b: any) => b.id === d.id));
    expect(created.map((d: any) => d.status)).toEqual(["gerado"]);                                 // só o documento de trabalho da composição
    // Aditivo já formalizado é ato oficial: nada mais é sugerido sobre ele, e o próximo termo o reconhece como instrumento anterior.
    await conn.query(`UPDATE contract_addenda SET status = 'finalizado', document_reference = 'TA 1/2026 sintético' WHERE id = ?`, [addendumId]);
    const closed = await load(opr, { addendumId });
    expect({ ...sugs(closed, "instrument"), ...sugs(closed, "contract") }).toEqual({});
    const next: any = await mgr.contractWorkspace.createAddendum({ contractId, addendumType: "prazo", justification: "Prorrogação sintética.", newTerm: "Mais 6 meses", newEndDate: "2027-12-31", idempotencyKey: key("ad2") } as any);
    const n = await load(opr, { addendumId: (next.addendum ?? next).id });
    const nc = Object.fromEntries(n.sections.contract.fields.filter((f: any) => f.suggestion).map((f: any) => [f.path, f.suggestion]));
    expect(nc.valorAtual).toMatchObject({ status: "DIVERGENTE", value: 1350000 });
    expect(nc["historico.instrumentosAnteriores"].value).toEqual(["Termo Aditivo nº 1 — alteração quantitativa (TA 1/2026 sintético)"]);
    expect(sugs(n, "instrument")).toMatchObject({ "decisoes.aditivoProrrogacaoVigencia": true, "aditivo.dataFimNovoPeriodo": "2027-12-31" });
    expect(sugs(n, "instrument")["aditivo.valorAtualizadoPosterior"]).toBeUndefined();                 // valor registrado é de antes do 1º termo: nada é calculado sobre ele
  }, 240_000);

  it("D — parecer: abrir não executa IA; o relatório começa pelos fatos do pedido e a versão nova vira ponto a conferir", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG); const opr = await caller(U[`${ORG}:operator`], ORG); const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const w = await seedExtraProcess(ORG, `rfu-op-${RUN}`, 82);
    const emit = async (content: string) => {
      const doc = await generateOfficialDocument({ organizationId: ORG, businessDomain: "processo_licitatorio", documentType: "tr", origin: w.processId, title: "TR sintético", content, author: String(U[`${ORG}:manager`]), status: "emitido", correlationId: key("emit") } as any);
      await insertOfficialPromotion({
        organizationId: ORG, processId: w.processId, officialDocumentId: doc.id, lineageId: computeLineageId({ tenantId: ORG, businessDomain: "processo_licitatorio", documentType: "tr", origin: w.processId }),
        documentKind: "tr", version: doc.version, contentHash: draftContentHash(content), actorUserId: U[`${ORG}:manager`], authorUserId: null, previousStatus: "gerado", nextStatus: "emitido", reason: null, correlationId: key("prom"), idempotencyKey: key("pi"),
      });
      return doc;
    };
    const tr = await emit("TERMO DE REFERÊNCIA v1 — sintético");
    const r: any = await opr.procurementProcess.requestLegalOpinion({ processId: w.processId, determinantKind: "tr", purpose: "Conferência jurídica sintética." } as any);
    expect((await err((opr.legalOpinionWorkspace as any).receiveRequest({ requestId: r.requestId })))?.message).toMatch(/LEGAL_OPINION_SELF_REQUEST/);   // solicitante segue impedido
    const { workspace } = await (mgr.legalOpinionWorkspace as any).receiveRequest({ requestId: r.requestId });
    const ctx: any = await mgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id });
    expect(aiCalls.llm).toBe(0);
    expect(ctx.reportStarter.text).toContain(`versão ${tr.version}`);
    expect(ctx.reportStarter.text).toContain("Conferência jurídica sintética.");
    expect(ctx.reportStarter.text).not.toMatch(/favor[áa]vel|opina|conclu/i);
    expect(ctx.reportStarter.pointsToVerify).toEqual([]);                                            // vínculo recomputado e correspondente
    await emit("TERMO DE REFERÊNCIA v2 — alterado");
    const ctx2: any = await mgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id });
    expect(ctx2.reportStarter.pointsToVerify).toEqual([expect.stringContaining(`já existe a versão ${tr.version + 1}`)]);
    await conn.execute("UPDATE document_references SET snapshot = REPEAT('0', 32) WHERE organization_id = ? AND request_id = ?", [ORG, r.requestId]);
    expect(((await mgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id })) as any).reportStarter.pointsToVerify.join(" ")).toMatch(/não foi possível confirmar/);
    // Evidência do checklist da Direta: conferida pelo hash do arquivo anexado, não como documento oficial.
    const evId = `EV${RUN}`.slice(0, 20); const hash = "a".repeat(64);
    const [{ origem }] = await rows("SELECT reference_process_id origem FROM legal_opinion_workspaces WHERE id = ? AND organization_id = ?", [workspace.id, ORG]);
    await conn.execute("INSERT INTO required_documents (id, organization_id, workspace_id, name, status, content_hash) VALUES (?, ?, ?, 'Proposta sintética', 'validado', ?)", [evId, ORG, origem, hash]);
    await conn.execute("UPDATE document_references SET origin_domain = 'contratacao_direta', document_id = ?, version = 1, snapshot = ? WHERE organization_id = ? AND request_id = ?",
      [evId, documentReferenceSnapshot("contratacao_direta", evId, 1, `${EVIDENCE_SNAPSHOT_PREFIX}${hash}`), ORG, r.requestId]);
    expect(((await mgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id })) as any).reportStarter.pointsToVerify).toEqual([]);
    await conn.execute("UPDATE required_documents SET content_hash = ? WHERE id = ? AND organization_id = ?", ["b".repeat(64), evId, ORG]);   // arquivo trocado depois do pedido
    expect(((await mgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id })) as any).reportStarter.pointsToVerify).toHaveLength(1);
    const other: any = await xmgr.legalOpinionWorkspace.loadContext({ workspaceId: workspace.id });
    expect(other.workspace).toBeNull();
    expect(other.reportStarter).toBeNull();                                                 // outro órgão não lê nada do pedido
    expect(JSON.stringify(other)).not.toContain("Conferência jurídica");
    expect((await rows("SELECT COUNT(*) n FROM legal_opinion_drafts WHERE organization_id = ? AND workspace_id = ?", [ORG, workspace.id]))[0].n).toBe(0);   // nada foi redigido pelo sistema
  }, 120_000);
});
