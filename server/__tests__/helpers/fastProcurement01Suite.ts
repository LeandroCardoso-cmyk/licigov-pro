/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * LICIGOV-FAST-PROCUREMENT-01 — DFD → ETP → TR → Edital com menos redigitação (MySQL REAL DESCARTÁVEL, tenants SINTÉTICOS, rotas reais do
 * produto; IA SIMULADA por provider falso ligado ao Provider Adapter: engine, orçamento e proveniência reais, nenhuma chamada externa).
 *   FP-A  jornada sem IA, sem documento importado e sem modelo de Edital: o que o DFD/ETP já registrou é oferecido, contagens, DOCX/PDF, recomposição
 *   FP-B  propostas no ETP: nada gravado sem aceite; parcial, alterada e rejeitada; dado pessoal minimizado; replay sem segunda chamada
 *   FP-C  recusas do servidor: fonte alterada, adulteração, revisão vencida, papel, outro órgão e registros simultâneos
 *   FP-E  documento importado: ordem de busca, vencimento quando chega o próprio e cópia literal no TR
 *   FP-D  a minuta do TR pelo modelo leva a linhagem dos parâmetros: o Edital a consome; parâmetro alterado exige recompor
 * Suíte carregada por `integration/dfd-ai-bridge-01-mysql-smoke.test.ts` (já na cadeia da CI), que fornece o storage em memória e o lock global.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (valores sintéticos; nenhuma revisão humana, ato de órgão ou aprovação jurídica).
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import * as mammoth from "mammoth";
import mysql from "mysql2/promise";
import { acceptedEdits, applicableProposals } from "../../../client/src/components/procurement/dfdProposalView";
import { dfdPendingSummary } from "../../../client/src/components/procurement/dfdDraftView";
import { blockingFieldWrites } from "../../../client/src/lib/directInstructionComposition";
import { importDocumentStaging, importSessions } from "../../../drizzle/schema";
import { runMigrations } from "../../bootstrap";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import type { AIGenerateOptions, AIProvider } from "../../_core/ai/types";
import { getDb } from "../../db/connection";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { draftContentHash } from "../../domain/generatedDocument";
import { GOVERNED_FIELDS_SCHEMA, decodeGovernedPayload } from "../../domain/institutionalTemplates/governedSources";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { invalidateFlagCache } from "../../services/featureFlagService";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { completeProfile, fillEditalPreparation, fillTrParams, scenarioValueByName, setBudgetDisclosure, setItemsParticipation, type ReuseHarness } from "./contextReuseHelpers";
import { cleanupOrgs, decision, publishBllModel, seedExtraProcess, setFlag, syntheticCnpj } from "./institutionalTemplatesE2eWorld";

const DB = process.env.DATABASE_URL;
const EVIDENCE_DIR = process.env.FP01_EVIDENCE_DIR;
const RUN = Date.now().toString(36);
const ORG = 998891;      // DFD/ETP/PP/TR pelo modelo, SEM modelo de Edital
const ORG_E = 998892;    // também com o modelo do Edital
const ORG_X = 998893;    // outro órgão
const ORGS = [ORG, ORG_E, ORG_X];
const WS = { modality: "pregao", form: "eletronico", platform: "bll" } as const;
const BATCH_KEYS = PLATFORM_DISTRIBUTION_PINS.filter((p) => p.releasesCandidate).map((p) => p.modelKey);
let conn: mysql.Connection;
let installedReferenceSet = false;
let seq = 0;
const U: Record<string, number> = {};
const evidence: Record<string, unknown> = {};
const key = (t: string) => `fp-${t}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(role: string, org = ORG): Promise<any> {
  const { appRouter } = await import("../../routers");
  const userId = U[`${org}:${role}`];
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `fp-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `codi-fp-${userId}-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
const neutral = decision({ decidedByName: "Ator sintético de teste", decidedByRole: "Perfil sintético", basisReference: "Execução sintética de teste (MECHANISM_ONLY)", reason: "Adoção de modelo em teste automatizado — não é ato de órgão real nem aprovação jurídica." });
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1", [org, `Prefeitura Sintética FP ${label}`, `fp-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética FP ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100 — Centro", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["owner", "manager", "operator", "viewer"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`fp-${org}-${role}-${RUN}`, `Sintético ${role}`, `fp-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
  const mgr = await caller("manager", org);
  const effects = { makeAvailable: true, bind: true };
  const pv = await mgr.institutionalTemplates.derivation.adoptionPreview({ modelKeys: BATCH_KEYS, effects });
  await mgr.institutionalTemplates.derivation.adoptCoordinated({ modelKeys: BATCH_KEYS, effects, expectedDigest: pv.digest, confirm: true, idempotencyKey: key("adopt"), decision: neutral });
}

// ─── IA simulada ────────────────────────────────────────────────────────────────
const ai = { calls: [] as AIGenerateOptions[], text: "" };
const provider: AIProvider = {
  name: "gemini", modelId: "gemini-3.8-flash", generateText: async () => "",
  generate: async (o) => { ai.calls.push(o); return { text: ai.text, finishReason: "stop", usage: { inputTokens: 400, outputTokens: 200, totalTokens: 600 } }; },
};
const sent = () => ai.calls.map((c) => c.messages.map((m) => (typeof m.content === "string" ? m.content : JSON.stringify(m.content))).join("\n")).join("\n");

const JUSTIFICATIVA = "O estoque atual de material de expediente não cobre as atividades das escolas municipais. Contato: pessoa@sintetico.exemplo.gov.br, CPF 111.222.333-44.";
const BASE_QTD = "Consumo médio das escolas no semestre anterior, conforme controle de almoxarifado.";
const REQUISITOS = "Material novo, embalado de fábrica, com identificação do lote e da validade.";
const ANSWER = [
  { campo: "etp.situacaoAtual", valor: "O estoque atual não cobre as atividades das escolas municipais.", evidencia: "O estoque atual de material de expediente não cobre as atividades das escolas municipais" },
  { campo: "etp.publicoAtendido", valor: "Alunos atendidos pelas escolas municipais.", evidencia: "atividades das escolas municipais" },
  { campo: "etp.resultadosPretendidos", valor: "Manter o abastecimento das escolas municipais.", evidencia: "não cobre as atividades das escolas municipais" },
  // Indevidas: decisão humana e número sem fonte.
  { campo: "etp.descricaoSolucao", valor: "Registro de preços.", evidencia: "atividades das escolas municipais" },
  { campo: "etp.requisitosContratacao", valor: "Entrega em 10 dias.", evidencia: "atividades das escolas municipais" },
];

/** Valor digitado por tipo (sintético, rotulado; nada vem de default do sistema). */
const FIXED: Record<string, string> = {
  "dfd.justificativaNecessidade": JUSTIFICATIVA, "dfd.baseEstimativaQuantidade": BASE_QTD, "etp.requisitosContratacao": REQUISITOS, "processo.naturezaObjeto": "bem comum",
};
const typedValue = (f: any): string => FIXED[f.name] ?? (f.type === "boolean" ? "true" : f.type === "enum" ? f.enumValues[0] : f.type === "date" ? "2026-12-31" : f.type === "integer" || f.type === "number" ? "5" : `Informado em teste: ${f.name}`);

export const fastProcurementSuite = (STORED: ReadonlyMap<string, Buffer>) => describe.skipIf(!DB)("LICIGOV-FAST-PROCUREMENT-01 — ETP, TR e Edital com reaproveitamento (MySQL real, tenants sintéticos, IA simulada)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await rows("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'"))[0].n === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "fp-synthetic" });
      installedReferenceSet = true;
    }
    await setupOrg(ORG, "A");
    await setupOrg(ORG_E, "E");
    await setupOrg(ORG_X, "X");
    await publishBllModel(ORG_E, 1, key);
  }, 300_000);
  beforeEach(() => { ai.calls.length = 0; ai.text = JSON.stringify({ propostas: ANSWER }); setActiveProvider(provider); });
  afterAll(async () => {
    setActiveProvider(null);
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    if (installedReferenceSet) await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'fp-synthetic'").catch(() => undefined);
    await conn.end();
    if (EVIDENCE_DIR) { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(path.join(EVIDENCE_DIR, "metricas.json"), JSON.stringify(evidence, null, 2)); }
  });

  type Kind = "dfd" | "etp" | "tr";
  const newProcess = async (org = ORG) => (await seedExtraProcess(org, `fp-${RUN}-${++seq}`, seq, { adjudication: "item" })).processId;
  const view = (c: any, processId: string, documentKind: Kind): Promise<any> => c.procurementProcess.boundTemplateComposition({ processId, documentKind });
  const draftOf = async (processId: string, kind: string) => (await rows<{ id: string; content: string; sources: string }>("SELECT id, content, sources FROM generated_documents WHERE process_id = ? AND kind = ?", [processId, kind]))[0];
  const decisions = async (processId: string) => Number((await rows("SELECT COUNT(*) n FROM institutional_decisions WHERE subject_id = ?", [processId]))[0].n);
  const compose = (c: any, processId: string, kind: Kind, current?: string): Promise<any> => c.institutionalTemplates.compose.generate({
    processId, documentKind: kind, documentType: kind, scope: {}, title: `${kind.toUpperCase()} (sintético)`, ...(current ? { recompose: { expectedContentHash: draftContentHash(current) } } : {}),
  });
  const recompose = async (c: any, processId: string, kind: Kind) => compose(c, processId, kind, (await draftOf(processId, kind)).content);
  /** A MESMA contagem que a tela mostra. */
  const pendingOnScreen = (v: any) => dfdPendingSummary(v.governed?.blockingFields ?? [], v.preflight?.status === "READY_FOR_COMPOSITION" ? v.preflight : null, v.governed?.elsewhere);
  /** O que a tela faz: usa o texto já registrado quando oferecido, digita o resto e grava pela rota comum (CAS encadeado). */
  const fill = async (c: any, processId: string, kind: Kind, only?: (f: any) => boolean) => {
    const typed: string[] = [], reused: string[] = [];
    for (let round = 0; round < 4; round++) {
      const g = (await view(c, processId, kind)).governed;
      const fields = (g?.blockingFields ?? []).filter((f: any) => f.type !== "table" && f.type !== "list" && (!only || only(f)));
      if (!fields.length) break;
      const edits = Object.fromEntries(fields.map((f: any) => [f.name, f.suggestedValue ?? typedValue(f)]));
      for (const f of fields) (f.suggestedValue ? reused : typed).push(f.name);
      let rev = g.processRecordRevision as number;
      for (const w of blockingFieldWrites(fields, edits, g.currentBySource)) {
        await c.institutionalTemplates.governed.recordProcessFields({ processId, source: w.source, catalogVersion: g.catalogVersion, fields: w.fields, expectedRevision: rev++, confirm: true, idempotencyKey: key("rec") });
      }
    }
    return { typed, reused };
  };
  const exportDraft = async (c: any, processId: string, kind: string, label: string) => {
    const target = (await c.procurementProcess.draftExportTargets({ processId })).targets.find((t: any) => t.kind === kind);
    const pin = { documentId: target.documentId, revision: target.revisions[0].revision, contentHash: target.revisions[0].contentHash };
    const out: Record<string, string> = {};
    for (const fmt of ["docx", "pdf"] as const) {
      const before = new Set(STORED.keys());
      await c.procurementProcess.exportDraftSnapshot({ processId, kind, pin, mode: "INDIVIDUAL", formats: [fmt] });
      const buf = STORED.get([...STORED.keys()].find((k) => !before.has(k) && k.endsWith(`.${fmt}`))!)!;
      if (EVIDENCE_DIR) { mkdirSync(EVIDENCE_DIR, { recursive: true }); writeFileSync(path.join(EVIDENCE_DIR, `${label}.${fmt}`), buf); }
      if (fmt === "docx") out.docx = (await mammoth.extractRawText({ buffer: buf })).value;
      else {
        const { PDFParse } = (await import("pdf-parse")) as unknown as { PDFParse: new (o: { data: Uint8Array; verbosity?: number }) => { getText(): Promise<{ text: string }>; destroy(): Promise<void> } };
        const p = new PDFParse({ data: new Uint8Array(buf), verbosity: 0 });
        try { out.pdf = (await p.getText()).text; } finally { await p.destroy(); }
      }
    }
    return { docx: out.docx.replace(/\s+/g, " "), pdf: out.pdf.replace(/\s+/g, " ") };
  };

  it("FP-A — sem IA, sem documento e sem modelo de Edital: DFD → ETP → TR reaproveitam o registrado; contagem, exportação e recomposição coerentes", async () => {
    setActiveProvider(null);
    const op = await caller("operator"), mgr = await caller("manager");
    const p = await newProcess();
    const trBefore = pendingOnScreen(await view(op, p, "tr")).total;

    const dfd = await fill(mgr, p, "dfd");
    expect(dfd.reused).toEqual([]);
    await compose(op, p, "dfd");

    // ETP: a decisão ainda não tomada não impede a minuta; continua pendente e nada é decidido pelo sistema.
    const etp0 = await view(op, p, "etp");
    expect(etp0.canCompose).toBe(true);
    expect(etp0.preflight.pendingDecisions).toContain("decisao.dfdContratacoesVinculadas");
    expect(etp0.governed.blockingFields.map((f: any) => f.name)).toContain("decisao.dfdContratacoesVinculadas");
    await fill(mgr, p, "etp", (f) => f.name === "decisao.dfdContratacoesVinculadas");
    const etp1 = await view(op, p, "etp");
    const offered = etp1.governed.blockingFields.filter((f: any) => f.suggestedValue);
    expect(offered.map((f: any) => [f.name, f.suggestedValue])).toEqual(expect.arrayContaining([["etp.descricaoNecessidade", JUSTIFICATIVA], ["etp.memoriaCalculoQuantidades", BASE_QTD]]));
    // MINUTA PRIMEIRO: o texto do DFD já sai na primeira minuta, com origem; o campo continua pendente de registro.
    await compose(op, p, "etp");
    expect((await draftOf(p, "etp")).content).toContain(BASE_QTD);
    expect((await view(op, p, "etp")).governed.blockingFields.map((f: any) => f.name)).toContain("etp.memoriaCalculoQuantidades");
    const etp = await fill(mgr, p, "etp");
    expect(etp.reused.sort()).toEqual(["etp.descricaoNecessidade", "etp.memoriaCalculoQuantidades"]);
    expect((await view(op, p, "etp")).review.issues.map((i: any) => i.code)).toContain("SOURCE_CHANGED");
    await recompose(op, p, "etp");
    const etpText = (await draftOf(p, "etp")).content;
    expect(etpText).toContain(BASE_QTD);

    // TR: a forma de adjudicação já confirmada não é pedida; os parâmetros têm entrada mesmo sem modelo de Edital.
    const tr0 = await view(op, p, "tr");
    const trNames = tr0.governed.blockingFields.map((f: any) => f.name);
    expect(trNames).not.toContain("tr.formaAdjudicacao");
    expect(tr0.governed.blockingFields.find((f: any) => f.name === "tr.especificacaoTecnicaDetalhada").suggestedValue).toBe(REQUISITOS);
    const st = await op.procurementProcess.trStructuredParams({ processId: p });
    expect(st.status).toBe("READY");
    expect(st.summary.pending).toBeGreaterThan(0);
    expect(pendingOnScreen(tr0).elsewhere.filter((e) => e.where?.includes("Parâmetros estruturados")).length).toBeGreaterThan(0);
    const h: ReuseHarness = { org: ORG, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: p, key };
    for (let round = 0; round < 6; round++) {
      const pend = (await op.procurementProcess.trStructuredParams({ processId: p })).fields.filter((f: any) => f.active && (f.required || f.conditional) && f.status !== "SET" && !f.suppliedBy);
      if (!pend.length) break;
      await op.procurementProcess.recordTrStructuredParams({ processId: p, values: Object.fromEntries(pend.map((f: any) => [f.name, scenarioValueByName(f.name)])) });
    }
    expect(h.processId).toBe(p);
    const tr = await fill(mgr, p, "tr");
    expect(tr.reused).toContain("tr.especificacaoTecnicaDetalhada");
    await compose(op, p, "tr");
    const trText = (await draftOf(p, "tr")).content;
    for (const s of [REQUISITOS, "por item", "Aquisição sintética de material de expediente", "Papel sulfite A4 75g", "120"]) expect(trText).toContain(s);

    // Contagem única: o que a tela conta é o que o servidor devolve; [REVISAR] no texto continua até existir dado.
    const trView = await view(op, p, "tr");
    const s = pendingOnScreen(trView);
    expect(s.total).toBe(new Set([...trView.preflight.missingValues, ...trView.preflight.pendingDecisions, ...trView.preflight.missingTableCells.map((c: string) => c.replace(/\.[^.]+$/, ""))]).size);
    expect(s.total).toBeLessThan(trBefore);
    expect(trView.review.unresolvedMarkers).toBe((trText.match(/\[REVISAR/g) ?? []).length);

    for (const kind of ["etp", "tr"] as const) {
      const x = await exportDraft(op, p, kind, `minuta-${kind}`);
      for (const f of ["docx", "pdf"] as const) {
        expect(x[f], `${kind}.${f}`).toMatch(/minuta|rascunho/i);
        expect(x[f], `${kind}.${f}`).toContain(kind === "etp" ? "Consumo médio das escolas" : "Material novo, embalado de fábrica");
        expect(x[f], `${kind}.${f}`).not.toMatch(/undefined|\[object Object\]|SYSTEM_LATE_BOUND/);
      }
    }

    // Quantidade alterada na origem: a minuta avisa, recompor atualiza e o histórico guarda a versão anterior; nada oficial é criado.
    const item = (await op.procurementItems.workspace({ processId: p })).items.find((i: any) => i.description.startsWith("Papel"));
    await op.procurementItems.setQuantities({ processId: p, idempotencyKey: key("qty"), changes: [{ itemId: item.id, expectedRevision: item.revision, mode: "informed", quantity: "137" }] });
    expect((await view(op, p, "tr")).review.issues.map((i: any) => i.code)).toContain("SOURCE_CHANGED");
    await recompose(op, p, "tr");
    const after = (await draftOf(p, "tr")).content;
    expect(after).toContain("137");
    expect(after).not.toBe(trText);
    expect((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND status = 'emitido'", [ORG]))[0].n).toBe(0);
    expect(ai.calls).toHaveLength(0);
    evidence.FP_A = { trPendentesNoInicio: trBefore, trPendentesNoFim: s.total, trRestantes: s.elsewhere, etpDigitados: etp.typed.length + 1, etpReaproveitados: etp.reused, trDigitados: tr.typed.length, trReaproveitados: tr.reused };
  }, 240_000);

  const propose = (c: any, processId: string, documentKind: Kind = "etp", idempotencyKey = key("prop")): Promise<any> => c.procurementProcess.proposeDocumentFields({ processId, documentKind, idempotencyKey });
  /** Processo com DFD registrado e o ETP pronto para receber propostas. */
  const readyForEtp = async (org = ORG) => {
    const mgr = await caller("manager", org);
    const p = await newProcess(org);
    await fill(mgr, p, "dfd");
    await fill(mgr, p, "etp", (f) => f.name === "decisao.dfdContratacoesVinculadas");
    return p;
  };
  /** Corpo exato do registro dos campos aceitos, montado com as funções da interface. */
  const acceptance = async (c: any, p: string, set: any, names: string[], values: Record<string, string> = {}): Promise<any> => {
    const g = (await view(c, p, "etp")).governed;
    const a = acceptedEdits(applicableProposals(set, g.blockingFields), g.blockingFields, Object.fromEntries(names.map((n) => [n, true])), values);
    const [w] = blockingFieldWrites(a.fields, a.edits, g.currentBySource);
    return { processId: p, source: w.source, catalogVersion: g.catalogVersion, fields: w.fields, expectedRevision: g.processRecordRevision, confirm: true, aiProposal: { proposalKey: set.proposalKey, accepted: a.fields.map((f: any) => f.name) }, idempotencyKey: key("rec") };
  };

  it("FP-B — propostas no ETP: nada gravado sem aceite; parcial e alterada; decisão e número sem fonte descartados; dado pessoal minimizado; replay", async () => {
    const op = await caller("operator"), mgr = await caller("manager");
    const p = await readyForEtp();
    const n0 = await decisions(p);
    const k = key("prop");
    const set = await propose(mgr, p, "etp", k);
    expect(ai.calls).toHaveLength(1);
    expect(await decisions(p)).toBe(n0);
    expect(sent()).not.toMatch(/pessoa@sintetico|111\.222\.333-44/);
    expect(set.proposals.map((x: any) => x.name).sort()).toEqual(["etp.publicoAtendido", "etp.resultadosPretendidos", "etp.situacaoAtual"]);
    expect(set.gaps.map((g: any) => g.name)).toEqual(expect.arrayContaining(["etp.descricaoSolucao", "decisao.etpConclusao"]));
    // O que já tem texto registrado não vai para a IA: é oferecido na captura.
    expect([...set.proposals, ...set.gaps].map((x: any) => x.name)).not.toContain("etp.descricaoNecessidade");
    expect((await propose(mgr, p, "etp", k)).replayed).toBe(true);
    expect(ai.calls).toHaveLength(1);

    const altered = "Alunos e servidores das escolas municipais (texto alterado em teste).";
    await mgr.institutionalTemplates.governed.recordProcessFields(await acceptance(mgr, p, set, ["etp.situacaoAtual", "etp.publicoAtendido"], { "etp.publicoAtendido": altered }));
    const [d] = await rows("SELECT reason FROM institutional_decisions WHERE subject_id = ? ORDER BY revision DESC LIMIT 1", [p]);
    expect(d.reason).toContain(set.explanation.executionId);
    expect(d.reason).toContain("alterados antes do registro: etp.publicoAtendido");
    await compose(op, p, "etp");
    const text = (await draftOf(p, "etp")).content;
    expect(text).toContain(altered);
    expect(text).not.toContain("Manter o abastecimento das escolas");   // não aceita
    expect((await view(op, p, "etp")).governed.blockingFields.map((f: any) => f.name)).toContain("etp.resultadosPretendidos");

    // Resposta fora do formato: descartada, sem gravação; a elaboração manual continua.
    ai.text = "Claro! Aqui está o ETP.";
    const n1 = await decisions(p);
    expect((await err(propose(mgr, p)))?.message).toContain("fora do formato");
    expect(await decisions(p)).toBe(n1);
    await recompose(op, p, "etp");
  }, 240_000);

  /** Registro do DFD (primeira gravação do processo) — base para simular a correção posterior de um texto do DFD. */
  const firstDfdRecord = async (p: string): Promise<any> => {
    const all = await rows("SELECT evidence FROM institutional_decisions WHERE subject_id = ? ORDER BY revision ASC", [p]);
    const parsed = all.map((r) => decodeGovernedPayload(typeof r.evidence === "string" ? JSON.parse(r.evidence) : r.evidence, GOVERNED_FIELDS_SCHEMA)?.payload as any);
    return parsed.find((e) => e?.sections?.PROCESS?.["dfd.justificativaNecessidade"]);
  };

  it("FP-C — o servidor recusa fonte alterada, adulteração, revisão vencida, papel sem permissão, outro órgão e registros simultâneos", async () => {
    const op = await caller("operator"), mgr = await caller("manager");
    const gov = mgr.institutionalTemplates.governed;
    const p = await readyForEtp();
    expect((await err(propose(await caller("viewer"), p)))?.code).toBe("FORBIDDEN");
    expect((await err(propose(await caller("manager", ORG_X), p)))?.code).toBe("NOT_FOUND");
    expect(ai.calls).toHaveLength(0);
    const set = await propose(mgr, p);
    const ok = await acceptance(mgr, p, set, ["etp.situacaoAtual"]);
    const n0 = await decisions(p);
    const byOperator = await propose(op, p);
    const other = await readyForEtp();
    const bad: Record<string, [any, string]> = {
      "proposta de outro usuário": [{ ...ok, aiProposal: { ...ok.aiProposal, proposalKey: byOperator.proposalKey } }, "BAD_REQUEST"],
      "outro processo": [{ ...ok, processId: other }, "BAD_REQUEST"],
      "campo não proposto": [{ ...ok, aiProposal: { ...ok.aiProposal, accepted: ["etp.descricaoSolucao"] } }, "BAD_REQUEST"],
      "campo a mais": [{ ...ok, fields: { ...ok.fields, "etp.descricaoSolucao": "Incluído fora da proposta." } }, "BAD_REQUEST"],
      "revisão futura": [{ ...ok, expectedRevision: ok.expectedRevision + 1 }, "CONFLICT"],
    };
    for (const [label, [body, code]] of Object.entries(bad)) expect((await err(gov.recordProcessFields({ ...body, idempotencyKey: key("bad") })))?.code, label).toBe(code);
    expect((await err((await caller("operator")).institutionalTemplates.governed.recordProcessFields(ok)))?.code).toBe("FORBIDDEN");
    expect(await err((await caller("manager", ORG_X)).institutionalTemplates.governed.recordProcessFields(ok))).not.toBeNull();
    expect(await decisions(p)).toBe(n0);

    // Dois registros ao mesmo tempo sobre a mesma revisão: um vale, o outro é recusado.
    const twin = await acceptance(mgr, p, set, ["etp.publicoAtendido"]);
    const race = await Promise.all([err(gov.recordProcessFields(ok)), err(gov.recordProcessFields(twin))]);
    expect(race.filter((e) => e === null)).toHaveLength(1);
    expect(race.find((e) => e !== null)!.code).toBe("CONFLICT");
    expect(await decisions(p)).toBe(n0 + 1);

    // O texto do DFD em que a proposta se apoiou mudou depois: recusa e nada gravado.
    const set2 = await propose(mgr, p);
    const cat = (await view(mgr, p, "etp")).governed;
    const { sections } = await firstDfdRecord(p);
    const catalogVersion = (await view(op, await newProcess(), "dfd")).governed.catalogVersion;
    const dfdOnly = { ...sections.PROCESS, "decisoes.dfdContratacoesVinculadas": true };
    await gov.recordProcessFields({ processId: p, source: "PROCESS", catalogVersion, fields: { ...dfdOnly, "dfd.justificativaNecessidade": "Texto sintético corrigido pela unidade." }, expectedRevision: cat.processRecordRevision, confirm: true, idempotencyKey: key("rec") });
    const n1 = await decisions(p);
    const stale = await err(gov.recordProcessFields(await acceptance(mgr, p, set2, ["etp.resultadosPretendidos"])));
    expect(stale).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("DFD_PROPOSAL_SOURCE_CHANGED") });
    expect(await decisions(p)).toBe(n1);

    // Texto do ETP igual ao do DFD antigo: a diferença aparece, sem troca automática.
    await fill(mgr, p, "etp", (f) => f.name === "etp.descricaoNecessidade");
    expect((await view(op, p, "etp")).textDivergences).toBeNull();
    await gov.recordProcessFields({ processId: p, source: "PROCESS", catalogVersion, fields: { ...dfdOnly, "dfd.justificativaNecessidade": "Segunda correção sintética da unidade." }, expectedRevision: cat.processRecordRevision + 2, confirm: true, idempotencyKey: key("rec") });
    const div = (await view(op, p, "etp")).textDivergences;
    expect(div.blockingFields).toMatchObject([{ name: "etp.descricaoNecessidade", currentValue: "Texto sintético corrigido pela unidade.", suggestedValue: "Segunda correção sintética da unidade." }]);
    const n2 = await decisions(p);

    // Itens alterados depois da proposta: também recusa.
    ai.text = JSON.stringify({ propostas: [{ campo: "etp.resultadosPretendidos", valor: "Atender ao que a unidade corrigiu na justificativa.", evidencia: "Segunda correção sintética da unidade" }] });
    const set3 = await propose(mgr, p);
    expect(set3.proposals.map((x: any) => x.name)).toEqual(["etp.resultadosPretendidos"]);
    await op.procurementItems.createManual({ processId: p, description: "Grampeador sintético", unit: "un", plannedQuantity: "3", idempotencyKey: key("item") });
    expect((await err(gov.recordProcessFields(await acceptance(mgr, p, set3, ["etp.resultadosPretendidos"]))))?.message).toContain("DFD_PROPOSAL_SOURCE_CHANGED");
    expect(await decisions(p)).toBe(n2);
  }, 240_000);

  /** Documento importado já extraído (linha sintética direta no banco; o worker de ingestão é coberto por dfd-ai-bridge-01). */
  const importDoc = async (p: string, kind: Kind, content: string, status: "pending_review" | "rejected" = "pending_review") => {
    const hash = draftContentHash(content);
    const db = (await getDb())!;
    const [s] = await db.insert(importSessions).values({
      organizationId: ORG, uploadedBy: U[`${ORG}:operator`], sourceFileId: key("f"), sourceFileName: `${kind}-sintetico.docx`, sourceMimeType: "application/octet-stream", sourceSize: 1,
      checksum: hash, procurementProcessId: p, importType: `document_${kind}` as any, parserType: "auto", status: "awaiting_review", stage: "extracted" as any, correlationId: key("imp"),
    }).$returningId();
    await db.insert(importDocumentStaging).values({
      importSessionId: s.id, parserType: "auto", parserVersion: "1", projectionVersion: "1", organizationId: ORG, procurementProcessId: p, documentKind: kind, contentHash: hash, rawContent: content, rawContentHash: hash,
      originalFileName: `${kind}-sintetico.docx`, status, revision: 1, correlationId: key("stg"),
    });
  };

  it("FP-E — documento importado: o ETP usa o DFD importado na falta do próprio; chegando o do ETP, a proposta vence; no TR a especificação é só cópia", async () => {
    const mgr = await caller("manager");
    const gov = mgr.institutionalTemplates.governed;
    await conn.execute("INSERT INTO tenant_feature_flags (organizationId, flagName, enabled, percentage) VALUES (?, 'FF_CANONICAL_INGESTION', 1, 100) ON DUPLICATE KEY UPDATE enabled = 1, percentage = 100", [ORG]);
    invalidateFlagCache("FF_CANONICAL_INGESTION", ORG);
    try {
      const p = await readyForEtp();
      await importDoc(p, "dfd", "A demanda hoje é atendida por compras avulsas das escolas municipais.");
      ai.text = JSON.stringify({ propostas: [{ campo: "etp.situacaoAtual", valor: "A demanda é atendida por compras avulsas das escolas.", evidencia: "A demanda hoje é atendida por compras avulsas das escolas municipais" }] });
      const set = await propose(mgr, p);
      expect(set.source).toMatchObject({ documentKind: "dfd", fileName: "dfd-sintetico.docx" });
      const body = await acceptance(mgr, p, set, ["etp.situacaoAtual"]);
      await importDoc(p, "etp", "Estudo sintético próprio do ETP.");
      const n = await decisions(p);
      expect((await err(gov.recordProcessFields(body)))?.message).toContain("DFD_PROPOSAL_SOURCE_CHANGED");
      expect(await decisions(p)).toBe(n);
      expect((await propose(mgr, p)).source).toMatchObject({ documentKind: "etp" });
      // Rejeições posteriores, em qualquer número, não escondem o documento válido mais recente.
      for (let i = 0; i < 5; i++) await importDoc(p, "etp", `Estudo sintético rejeitado ${i}.`, "rejected");
      expect((await propose(mgr, p)).source).toMatchObject({ documentKind: "etp", fileName: "etp-sintetico.docx" });

      const spec = "Papel sulfite branco, formato A4, gramatura de 75 g/m², pacote com 500 folhas.";
      await importDoc(p, "tr", spec);
      const trAnswer = (valor: string) => JSON.stringify({ propostas: [{ campo: "tr.especificacaoTecnicaDetalhada", valor, evidencia: spec }, { campo: "julgamento.formaSelecaoFornecedor", valor: "Pregão", evidencia: spec }] });
      ai.text = trAnswer(`${spec} Marca Sintética.`);
      expect((await propose(mgr, p, "tr")).proposals).toEqual([]);
      ai.text = trAnswer(spec);
      const tr = await propose(mgr, p, "tr");
      expect(tr.proposals.map((x: any) => [x.name, x.value])).toEqual([["tr.especificacaoTecnicaDetalhada", spec]]);
    } finally {
      await conn.execute("DELETE FROM tenant_feature_flags WHERE organizationId = ? AND flagName = 'FF_CANONICAL_INGESTION'", [ORG]);
      invalidateFlagCache("FF_CANONICAL_INGESTION", ORG);
      for (const t of ["import_document_staging", "import_sessions"]) await conn.query(`DELETE FROM ${t} WHERE organizationId = ${ORG}`);
    }
  }, 240_000);

  it("FP-D — TR pelo modelo → Edital: a linhagem dos parâmetros acompanha a minuta; mudança posterior exige recompor; emissão continua recusada", async () => {
    const op = await caller("operator", ORG_E), mgr = await caller("manager", ORG_E);
    const p = await newProcess(ORG_E);
    const h: ReuseHarness = { org: ORG_E, proc: () => op.procurementProcess, tpl: () => mgr.institutionalTemplates, ws: WS, processId: p, key };
    await fill(mgr, p, "dfd"); await fill(mgr, p, "etp");
    await completeProfile(h);
    await setBudgetDisclosure(h);
    await setItemsParticipation(h);
    await compose(op, p, "tr");
    const marker = async () => (JSON.parse((await draftOf(p, "tr")).sources) as string[]).filter((x) => x.startsWith("trparams:"));
    expect(await marker()).toEqual([]);   // nenhum parâmetro confirmado: nenhuma linhagem declarada
    const { typed } = await fillTrParams(h, {}, ["processo.objetoCompleto"]);
    await recompose(op, p, "tr");
    const first = await marker();
    expect(first).toHaveLength(1);
    expect(first[0]).toMatch(/^trparams:[a-f0-9]{64}$/);
    expect((await compose(op, p, "tr", (await draftOf(p, "tr")).content)).replayed).toBe(true);
    expect(await marker()).toEqual(first);

    // Parâmetro confirmado por outra pessoa NO MEIO da elaboração: nada é gravado com linhagem errada.
    const base = createTemplateCompositionPorts();
    let reads = 0;
    configureTemplateCompositionPorts({ ...base, canonical: { ...base.canonical, structuredParamsDigest: async () => (++reads % 2 ? "a" : "b").repeat(64) } });
    try { expect(await err(recompose(op, p, "tr"))).toMatchObject({ code: "CONFLICT", message: expect.stringContaining("mudaram durante a elaboração") }); } finally { configureTemplateCompositionPorts(base); }
    expect(await marker()).toEqual(first);

    const pinOf = async () => { const c = await op.procurementProcess.editalTrDraftCandidate({ processId: p }); return { preliminaryPins: { TR: { documentId: c.documentId, revision: c.revision, contentHash: c.contentHash } } }; };
    const P = await pinOf();
    const prep = await fillEditalPreparation(h, P);
    const pre = await op.procurementProcess.editalTemplatePreflight({ processId: p, ...WS, ...P });
    expect(pre.status, JSON.stringify(pre.issues ?? [])).toBe("READY_FOR_COMPOSITION");
    const generate = (pins: object, expected?: string) => op.procurementProcess.generateNotice({ processId: p, object: "Aquisição sintética de material de expediente", ...WS, ...pins, ...(expected ? { expectedContentHash: draftContentHash(expected) } : {}), idempotencyKey: key("ed") });
    expect((await generate(P)).generationMode).toBe("INSTITUTIONAL_TEMPLATE");
    const edital = (await draftOf(p, "edital")).content;
    expect(edital).toContain("minuta preliminar");
    expect(edital).toContain("Papel sulfite A4 75g");
    evidence.FP_D = { parametrosDoTrInformadosUmaVez: typed.length, decisoesProprasDoEdital: prep.typed.length, reaproveitadosNoEdital: prep.st.metrics };

    // Parâmetro alterado depois da minuta do TR: o Edital não usa o TR desatualizado; recompor o TR resolve.
    const loc = (await op.procurementProcess.trStructuredParams({ processId: p, ...WS })).fields.find((f: any) => f.name === "contratacao.localEntrega");
    expect(loc.status).toBe("SET");
    await op.procurementProcess.recordTrStructuredParams({ processId: p, ...WS, values: { "contratacao.localEntrega": "Almoxarifado Central Sintético, Rua Nova, 200" } });
    expect((await err(generate(P, edital)))?.message).toMatch(/TR_PRELIMINARY_SOURCE_CHANGED|mudaram|alterad|desatualizad/i);
    await recompose(op, p, "tr");
    expect(await marker()).not.toEqual(first);
    await generate(await pinOf(), edital);
    expect((await draftOf(p, "edital")).content).toContain("Rua Nova, 200");
    const promo = await err(mgr.procurementProcess.promoteOfficial({ processId: p, kind: "edital", idempotencyKey: key("promo"), expectedContentHash: draftContentHash((await draftOf(p, "edital")).content), reason: "Verificação de recusa em teste automatizado (MECHANISM_ONLY)." }));
    expect(promo?.message).toMatch(/PRELIMINARY_REFERENCE_NOT_ISSUABLE|EMISSION_TR_NOT_EMITTED|REVISAR/);
    expect((await rows("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND status = 'emitido'", [ORG_E]))[0].n).toBe(0);
  }, 240_000);
});
