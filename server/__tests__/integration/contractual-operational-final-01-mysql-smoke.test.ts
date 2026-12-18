/* eslint-disable @typescript-eslint/no-explicit-any */
/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 — jornada contratual governada em MySQL real (descartável), tenant SINTÉTICO, rotas reais.
 * Nenhum status é alterado por SQL: o contrato entra em vigência pela ação governada de formalização/ingresso.
 *
 *  A  formalização de contrato interno: versão exata da minuta + assinatura externa declarada + controle jurídico DA VERSÃO (ACT-D01/D04/D06/D07)
 *  B  ingresso de contrato EXTERNO (declarado, sem atos retroativos) e contrato legado registrado como em vigor (ACT-D02)
 *  C  divulgação × eficácia (art. 94) como indicador, nunca presumida da assinatura (ACT-D05)
 *  D  aditivo no contrato ativado: controle jurídico exigido para TODO tipo (parecer da versão ou dispensa fundamentada) — sem citação circular
 *  F  apostilamentos sucessivos formalizados; reajuste sem valor registrado bloqueado (ACT-D11)
 *  G  extinção por hipótese, referências exigidas, estado terminal; editor genérico não extingue (ACT-D12, CA-COF11)
 *  +  RBAC/tenant, replay, concorrência e imutabilidade dos registros anteriores.
 * Evidência: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED (atos e pareceres sintéticos em banco descartável; nada simula ato real).
 */
import { createHash } from "node:crypto";
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import mysql from "mysql2/promise";

vi.mock("../../storage", async (orig) => ({
  ...(await orig<typeof import("../../storage")>()),
  assertStorageUsable: () => undefined,
  storagePut: async (key: string) => ({ key, url: `memory://${key}` }),
  storageSignedUrl: async (key: string) => ({ key, url: `memory://${key}` }),
}));

import { runMigrations } from "../../bootstrap";
import { saveInstitutionalIdentity } from "../../services/institutionalIdentityService";
import { generateOfficialDocument } from "../../services/documentEngineService";
import { cleanupOrgs, decision, governedFieldsFor, instrumentFieldsFor, publishCandidateModel, seedCandidateGoverned, seedExtraProcess, setFlag, syntheticCnpj, E2E_SCENARIO, U_MANAGER } from "../helpers/institutionalTemplatesE2eWorld";
import { sampleValue } from "../helpers/institutionalTemplatesBllHarness";
import { createTemplateCompositionPorts, createTemplateWorkflowPorts } from "../../services/institutionalTemplates/integration";
import { configureTemplateCompositionPorts, configureTemplateWorkflowPorts } from "../../services/institutionalTemplates/portsRegistry";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";
import { computeLineageId } from "../../domain/officialDocument";

const DB = process.env.DATABASE_URL;
const RUN = Date.now().toString(36);
const ORG = 996491;
const ORG_X = 996492;
const ORGS = [ORG, ORG_X];
const TODAY = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo" }).format(new Date());
const day = (d: number) => { const t = new Date(`${TODAY}T00:00:00Z`); t.setUTCDate(t.getUTCDate() + d); return t.toISOString().slice(0, 10); };

let conn: mysql.Connection;
let seq = 0;
const U: Record<string, number> = {};
const key = (p: string) => `cof-${p}-${RUN}-${++seq}`.slice(0, 120);
const rows = async <T = any>(sql: string, p: unknown[] = []): Promise<T[]> => ((await conn.execute<mysql.RowDataPacket[]>(sql, p as never))[0]) as unknown as T[];
const count = async (sql: string, p: unknown[] = []) => Number((await rows<{ n: number }>(sql, p))[0].n);
async function err(p: Promise<unknown>): Promise<{ code: string; message: string } | null> {
  try { await p; return null; } catch (e: any) { return { code: e?.code ?? "ERR", message: String(e?.message ?? "") }; }
}
async function caller(userId: number, org: number) {
  const { appRouter } = await import("../../routers");
  return appRouter.createCaller({
    user: { id: userId, role: "user", name: `Ator ${userId}`, email: `cof-${userId}@teste.local` },
    req: { headers: { "x-organization-id": String(org) }, ip: "127.0.0.1" }, res: {}, correlationId: `corr-cof-${++seq}`,
  } as unknown as Parameters<typeof appRouter.createCaller>[0]);
}
async function setupOrg(org: number, label: string) {
  await conn.execute("INSERT INTO organizations (id, nome, slug, ativo, municipio, uf, esfera) VALUES (?, ?, ?, 1, 'Município Sintético', 'PR', 'municipal') ON DUPLICATE KEY UPDATE ativo = 1",
    [org, `Prefeitura Sintética COF ${label}`, `cof-${org}`]);
  await saveInstitutionalIdentity(org, { organizationName: `Prefeitura Sintética COF ${label}`, cnpj: syntheticCnpj(org), address: "Rua Sintética, 100", phone: "(44) 0000-0000", website: "https://sintetico.exemplo.gov.br" });
  await setFlag(conn, org, true);
  for (const role of ["manager", "operator"] as const) {
    const [r] = await conn.execute<mysql.ResultSetHeader>("INSERT INTO users (openId, name, email) VALUES (?, ?, ?)", [`cof-${org}-${role}-${RUN}`, `Sintético ${role}`, `cof-${org}-${role}-${RUN}@teste.local`]);
    U[`${org}:${role}`] = r.insertId;
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, ?, 1)", [org, r.insertId, role]);
  }
}
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const signature = (ref: string) => ({
  signedOn: day(-1), signedInstrumentReference: ref,
  signatories: [{ name: "Autoridade Sintética", role: "Prefeito(a) — sintético" }, { name: "Representante Sintético", role: "Sócio-administrador — sintético" }],
});

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("CONTRACTUAL-OPERATIONAL-FINAL-01 — ciclo de vida contratual governado (MySQL real, tenant sintético)", () => {
  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await runMigrations(conn);
    await cleanupOrgs(conn, ORGS);
    await setupOrg(ORG, "A");
    await setupOrg(ORG_X, "X");
    configureTemplateWorkflowPorts(createTemplateWorkflowPorts());
    configureTemplateCompositionPorts(createTemplateCompositionPorts());
    if ((await count("SELECT COUNT(*) n FROM legal_reference_sets WHERE status = 'active'")) === 0) {
      await installGovernedLegalReferenceV1();
      await approveAndActivateReferenceSet({ version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "cof-synthetic" });
    }
    await conn.execute("INSERT INTO organization_members (organizationId, userId, role, ativo) VALUES (?, ?, 'manager', 1) ON DUPLICATE KEY UPDATE role = 'manager', ativo = 1", [ORG, U_MANAGER]);
  }, 120_000);
  afterAll(async () => {
    if (!conn) return;
    await cleanupOrgs(conn, ORGS);
    await conn.execute("DELETE FROM legal_reference_sets WHERE approval_source = 'cof-synthetic'").catch(() => undefined);
    await conn.end();
  });

  it("DOC-D11 — termo aditivo c3: base do art. 125, valor vigente antes do termo, acréscimo e valor resultante distintos (100 / 120 / 5 / 125)", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const w = await seedExtraProcess(ORG, `cof-d11-${RUN}`, 53);
    const ctr = MODEL_PACKAGES.find((x) => x.slug === "contrato-aquisicao-bens" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    const adt = MODEL_PACKAGES.find((x) => x.slug === "termo-aditivo" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    const orgRevision = await count("SELECT COALESCE(MAX(revision), 0) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'institutional.policy'", [ORG]);
    const revs = await seedCandidateGoverned(w, ctr.catalog as any, { tag: `cofd11c-${RUN}`, orgRevision, scenario: { ...E2E_SCENARIO } });
    await publishCandidateModel(ORG, adt.slug, key);
    await seedCandidateGoverned(w, adt.catalog as any, { tag: `cofd11a-${RUN}`, ...revs, scenario: { ...E2E_SCENARIO } });
    const created = (await mgr.contractWorkspace.createFromProcurement({ processId: w.processId, contractNumber: `${String((Date.now() + 41) % 100000).padStart(5, "0")}/2026`, contractor: "Fornecedora Sintética Ltda", value: 100, term: "12 meses" } as any)) as any;
    const ws = created.workspace ?? created;
    // Fixture: o contrato é posto em vigência pela AÇÃO GOVERNADA (sem SQL): minuta + dispensa sintética fundamentada + formalização.
    const t = await generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: ws.id, title: "Contrato D11", content: "CONTRATO D11 — sintético", author: "1", correlationId: key("d11doc") } as any);
    await mgr.contractWorkspace.recordContractExternalLegalOpinion({ contractId: ws.id, outcome: "analise_dispensada", reference: "Ato sintético nº 11/2026", authorName: "Autoridade jurídica sintética", authorRole: "Procurador(a)-Geral — sintético", actDate: day(-1), notes: "Fundamento sintético de dispensa para teste MECHANISM_ONLY (art. 53, § 5º).", expectedRevision: 0, idempotencyKey: key("d11disp") } as any);
    await mgr.contractWorkspace.activateContract({ contractId: ws.id, mode: "interno", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", signature: signature("Contrato D11 assinado (sintético)"), termPin: { documentId: t.id, version: t.version, contentHash: sha(t.content) }, idempotencyKey: key("d11act") } as any);
    const ad = (await mgr.contractWorkspace.createAddendum({ contractId: ws.id, addendumType: "quantitativo", justification: "Acréscimo sintético", idempotencyKey: key("d11ad") } as any)) as any;
    // Valores (centavos): inicial atualizado 100,00 (base art. 125) — vigente antes 120,00 (acréscimo anterior de 20,00) — novo acréscimo 5,00 (5% da BASE) — resultante 125,00.
    const cFields = governedFieldsFor("CONTRACT", {}, adt.catalog as any);
    for (const v of adt.catalog.vars as any[]) if (v.source === "CONTRACT" && v.name.startsWith("pos.") && !["numero", "ano", "contratado.razaoSocial", "valorTotal"].includes(v.path)) cFields[v.path] = v.path === "contratado.cnpj" ? syntheticCnpj(ORG + 11) : sampleValue(v);
    cFields["historico.valorInicialAtualizado"] = 10000; cFields["valorAtual"] = 12000;
    await mgr.institutionalTemplates.governed.recordContractFields({ contractId: ws.id, source: "CONTRACT", catalogVersion: adt.catalog.version, fields: cFields, expectedRevision: 0, confirm: true, idempotencyKey: key("d11ctr"), decision: decision() } as any);
    await mgr.institutionalTemplates.governed.recordInstrumentFields({ contractId: ws.id, addendumId: ad.addendum.id, source: "PROCESS", catalogVersion: adt.catalog.version, confirm: true, idempotencyKey: key("d11inst"), decision: decision(), expectedRevision: 0,
      fields: instrumentFieldsFor("aditivo", { "decisao.aditivoAcrescimoQuantitativo": true, "decisao.aditivoReflexoFinanceiro": true, "decisao.aditivoParecerJuridico": true, "aditivo.valorAcrescimo": 500, "aditivo.percentualAcrescimo": 5, "aditivo.valorAtualizadoPosterior": 12500 }, adt.catalog as any) } as any);
    await mgr.institutionalTemplates.compose.generate({ processId: w.processId, documentKind: "aditivo", documentType: "aditivo", scope: {}, title: "Termo aditivo D11 (sintético)", subjects: { contractId: ws.id, addendumId: ad.addendum.id } } as any);
    const text = (await rows<{ content: string; sources: unknown }>("SELECT content, sources FROM generated_documents WHERE organization_id = ? AND process_id = ? AND kind = 'aditivo'", [ORG, w.processId]))
      .find((d) => JSON.stringify(d.sources).includes(`addendum:${ad.addendum.id}`))!.content;
    expect(text).toMatch(/Valor inicial atualizado \(base dos limites do art\. 125\)\s*\|\s*R\$\s*100,00/);
    expect(text).toMatch(/Valor do contrato vigente antes deste termo\s*\|\s*R\$\s*120,00/);
    expect(text).toMatch(/passa de R\$\s*120,00 para R\$\s*125,00/);
    expect(text).toMatch(/acréscimo corresponde a R\$\s*5,00, equivalentes a 5/i);
    expect(text).not.toMatch(/passa de R\$\s*100,00/);                       // a base legal nunca é usada como valor vigente
    expect(text).toContain("vínculo com a versão examinada constam do registro de formalização");
  }, 300_000);

  it("A–G: formalização interna, ingresso externo/legado, divulgação, aditivo, apostilamentos, extinção, RBAC, replay e concorrência", async () => {
    const mgr = await caller(U[`${ORG}:manager`], ORG);
    const opr = await caller(U[`${ORG}:operator`], ORG);
    const xmgr = await caller(U[`${ORG_X}:manager`], ORG_X);
    const w = await seedExtraProcess(ORG, `cof-${RUN}`, 47);
    const number = (d: number) => `${String((Date.now() + d) % 100000).padStart(5, "0")}/2026`;
    const created = (await mgr.contractWorkspace.createFromProcurement({ processId: w.processId, contractNumber: number(0), contractor: "Fornecedora Sintética Ltda", value: 100000, term: "12 meses" } as any)) as any;
    const ws = created.workspace ?? created;
    expect(ws.status).toBe("minuta");
    const decisions = async (subjectType: string) => count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = ? AND subject_id = ?", [ORG, subjectType, ws.id]);
    const statusOf = async (id: string) => (await rows<{ status: string }>("SELECT status FROM contract_workspaces WHERE organization_id = ? AND id = ?", [ORG, id]))[0].status;
    const minuta = async (content: string) => generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: ws.id, title: `Contrato ${ws.contractNumber}`, content, author: String(U[`${ORG}:manager`]), correlationId: key("doc") } as any);
    const activate = (over: Record<string, unknown> = {}, as = mgr) => as.contractWorkspace.activateContract({
      contractId: ws.id, mode: "interno", authorityName: "Autoridade Sintética", authorityRole: "Prefeito(a) — sintético", signature: signature("Contrato assinado nº 1/2026 (sintético)"),
      idempotencyKey: key("act"), ...over,
    } as any) as Promise<any>;

    // ── A — sem minuta ⇒ recusa; editor genérico não ativa nem extingue ───────────────────────────────────────────────
    expect((await err(activate()))?.message).toMatch(/CONTRACT_ACTIVATION_EVIDENCE_REQUIRED/);
    expect((await err(mgr.contractWorkspace.updateContract({ contractId: ws.id, status: "vigente", expectedUpdatedAt: ws.updatedAt } as any)))?.message).toMatch(/CONTRACT_ACTIVATION_REQUIRES_GOVERNED_ACTION/);
    const v1 = await minuta("CONTRATO — conteúdo sintético v1");
    const pin1 = { documentId: v1.id, version: v1.version, contentHash: sha(v1.content) };
    // Sem controle jurídico ⇒ recusa (ACT-D06); RBAC: operador e outro órgão.
    expect((await err(activate({ termPin: pin1 })))?.message).toMatch(/CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED/);
    expect((await err(activate({ termPin: pin1 }, opr)))?.code).toBe("FORBIDDEN");
    expect((await err(activate({ termPin: pin1 }, xmgr)))?.code).toBe("NOT_FOUND");
    // Parecer externo (registro sintético) sobre a v1 — vinculado à versão EXATA; a minuta não é alterada para citá-lo (ACT-D07).
    const parecer = (rev: number) => opr.contractWorkspace.recordContractExternalLegalOpinion({ contractId: ws.id, outcome: "parecer_externo_referenciado", reference: `Parecer sintético nº ${rev}/2026 (MECHANISM_ONLY)`, authorName: "Autor sintético de teste", authorRole: "Procurador(a) — sintético", actDate: day(-2), conclusion: "favoravel", expectedRevision: rev, idempotencyKey: key("par") } as any);
    await parecer(0);
    expect((await rows<{ content: string }>("SELECT content FROM official_documents WHERE id = ?", [v1.id]))[0].content).toBe("CONTRATO — conteúdo sintético v1");
    // Nova versão da minuta: o parecer da v1 NÃO vale para a v2; pin velho também recusado.
    const v2 = await minuta("CONTRATO — conteúdo sintético v2");
    const pin2 = { documentId: v2.id, version: v2.version, contentHash: sha(v2.content) };
    expect((await err(activate({ termPin: pin1 })))?.message).toMatch(/CONTRACT_ACTIVATION_TERM_STALE/);
    expect((await err(activate({ termPin: pin2 })))?.message).toMatch(/CONTRACT_ACTIVATION_TERM_STALE/);
    expect((await err(activate({ termPin: { ...pin2, contentHash: "0".repeat(64) } })))?.message).toMatch(/CONTRACT_ACTIVATION_TERM_STALE/);
    await parecer(1);
    // Assinatura incompleta ⇒ recusa; nada gravado.
    expect((await err(activate({ termPin: pin2, signature: { ...signature("x"), signatories: [] } })))?.message).toMatch(/CONTRACT_ACTIVATION_EVIDENCE_REQUIRED/);
    expect(await decisions("contract.activation")).toBe(0);
    expect(await statusOf(ws.id)).toBe("minuta");
    // Formalização legítima + replay da MESMA chave (resposta perdida) ⇒ mesmo ato, sem segunda escrita.
    const kAct = key("act-ok");
    const act = await activate({ termPin: pin2, idempotencyKey: kAct });
    expect(act.replayed).toBe(false);
    expect(await statusOf(ws.id)).toBe("vigente");
    expect((await activate({ termPin: pin2, idempotencyKey: kAct })).replayed).toBe(true);
    expect((await err(activate({ termPin: pin2 })))?.message).toMatch(/CONTRACT_STATUS_TRANSITION_INVALID/);
    expect(await decisions("contract.activation")).toBe(1);
    // Controle jurídico não é registrável depois da formalização (o que fundamentou fica fixado).
    expect((await err(parecer(2)))?.code).toBe("PRECONDITION_FAILED");

    // ── C — assinatura ≠ eficácia: divulgação no PNCP registrada à parte ──────────────────────────────────────────────
    let st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.effectiveness).toBe("PENDENTE_DIVULGACAO_PNCP");
    expect(st.activation.payload.provenance.signatureVerifiedBySystem).toBe(false);
    expect(st.activation.payload.term.version).toBe(v2.version);
    expect((await err(mgr.contractWorkspace.registerContractPublication({ contractId: ws.id, authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", publication: { kind: "pncp", reference: "x", publishedOn: day(0) }, expectedRevision: 0, idempotencyKey: key("pub-bad") } as any)))?.code).toBe("BAD_REQUEST");
    await mgr.contractWorkspace.registerContractPublication({ contractId: ws.id, authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", publication: { kind: "pncp", reference: "PNCP sintético 0001-2026", publishedOn: day(0) }, expectedRevision: 0, idempotencyKey: key("pub") } as any);
    st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.effectiveness).toBe("DIVULGACAO_PNCP_REGISTRADA");

    // ── D — aditivo no contrato ativado: TODO tipo exige controle jurídico; dispensa só fundamentada ─────────────────────
    const ad = (await mgr.contractWorkspace.createAddendum({ contractId: ws.id, addendumType: "prazo", justification: "Prorrogação sintética", newTerm: "6 meses", idempotencyKey: key("ad") } as any)) as any;
    const form = () => mgr.contractWorkspace.formalizeAddendum({ contractId: ws.id, addendumId: ad.addendum.id, signedOn: day(0), formalizationReference: "Termo aditivo sintético nº 1", idempotencyKey: key("form") } as any);
    expect((await err(form()))?.message).toMatch(/ADDENDUM_LEGAL_OPINION_REQUIRED/);     // antes: prazo passava sem ato algum
    const dispensa = { contractId: ws.id, addendumId: ad.addendum.id, outcome: "analise_dispensada", reference: "Ato sintético nº 7/2026 da autoridade jurídica", authorName: "Autoridade jurídica sintética", authorRole: "Procurador(a)-Geral — sintético", actDate: day(-1), expectedRevision: 0, idempotencyKey: key("disp") };
    expect((await err(opr.contractWorkspace.recordAddendumExternalLegalOpinion({ ...dispensa, notes: "Fundamento sintético de dispensa (art. 53, § 5º) para teste." } as any)))?.code).toBe("FORBIDDEN");
    expect((await err(mgr.contractWorkspace.recordAddendumExternalLegalOpinion({ ...dispensa, notes: "curto" } as any)))?.code).toBe("BAD_REQUEST");
    await mgr.contractWorkspace.recordAddendumExternalLegalOpinion({ ...dispensa, notes: "Fundamento sintético de dispensa (art. 53, § 5º) para teste MECHANISM_ONLY." } as any);
    const f = (await form()) as any;
    expect(await statusOf(ws.id)).toBe("aditado");
    expect(f.termDocument).toBeTruthy();
    // Candidato c3 do termo aditivo: preâmbulo sem o número do parecer (vínculo na formalização) — sem dependência circular.
    const adt = MODEL_PACKAGES.find((x) => x.slug === "termo-aditivo" && !(x.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && x.provenance.sourceLogicalVersion === "1.0.1-draft"))!;
    expect(adt.catalog.version).toMatch(/\.c3$/);
    expect((adt.catalog.vars as any[]).some((v) => v.name === "parecer.referencia")).toBe(false);
    expect(JSON.stringify(adt.ast)).toContain("vínculo com a versão examinada constam do registro de formalização");

    // ── F — apostilamentos sucessivos; reajuste sem valor bloqueado; pin exato ──────────────────────────────────────────
    const apoTerm = async (id: string) => (await rows<{ id: string; version: number; content: string }>("SELECT id, version, content FROM official_documents WHERE tenant_id = ? AND lineage_id = ? ORDER BY version DESC LIMIT 1",
      [ORG, computeLineageId({ tenantId: ORG, businessDomain: "contratos", documentType: "apostilamento", origin: ws.id, instrumentId: id })]))[0];
    const apo1 = (await mgr.contractWorkspace.createApostille({ contractId: ws.id, kind: "reajuste", description: "Reajuste sintético sem valor", idempotencyKey: key("ap1") } as any)) as any;
    const apo2 = (await mgr.contractWorkspace.createApostille({ contractId: ws.id, kind: "reajuste", description: "Reajuste sintético", newValue: 104500, idempotencyKey: key("ap2") } as any)) as any;
    const apo3 = (await mgr.contractWorkspace.createApostille({ contractId: ws.id, kind: "legal", description: "Registro sintético sem alteração", idempotencyKey: key("ap3") } as any)) as any;
    const apoId = (x: any) => (x.apostille ?? x).id as string;
    const formalizeApo = async (id: string, over: Record<string, unknown> = {}, k = key("apf")) => {
      const t = await apoTerm(id);
      return mgr.contractWorkspace.formalizeApostille({ contractId: ws.id, apostilleId: id, signedOn: day(0), actReference: "Apostila sintética registrada nº 1", authorityName: "Autoridade Sintética", authorityRole: "Cargo sintético", termPin: { documentId: t.id, version: t.version, contentHash: sha(t.content) }, idempotencyKey: k, ...over } as any) as Promise<any>;
    };
    expect((await err(formalizeApo(apoId(apo1))))?.message).toMatch(/APOSTILLE_ECONOMIC_INPUT_REQUIRED/);
    expect((await err(formalizeApo(apoId(apo2), { termPin: { documentId: "x", version: 1, contentHash: "0".repeat(64) } })))?.message).toMatch(/APOSTILLE_TERM_STALE/);
    const kApo = key("apf-ok");
    expect((await formalizeApo(apoId(apo2), {}, kApo)).replayed).toBe(false);
    expect((await formalizeApo(apoId(apo2), {}, kApo)).replayed).toBe(true);
    expect((await err(formalizeApo(apoId(apo2))))?.code).toBe("CONFLICT");                      // revisão única por apostilamento
    expect((await formalizeApo(apoId(apo3))).replayed).toBe(false);                               // sucessivo
    st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.apostilleFormalizations.map((a: any) => a.apostilleId).sort()).toEqual([apoId(apo2), apoId(apo3)].sort());

    // ── G — extinção: hipótese, referências exigidas, estado terminal; editor genérico não extingue ─────────────────────
    expect((await err(mgr.contractWorkspace.updateContract({ contractId: ws.id, status: "rescindido", expectedUpdatedAt: ws.updatedAt } as any)))?.message).toMatch(/CONTRACT_EXTINCTION_REQUIRES_GOVERNED_ACTION/);
    const ext = (hypothesis: string, references: Record<string, string>, k = key("ext")) => mgr.contractWorkspace.extinguishContract({ contractId: ws.id, extinction: { hypothesis, effectiveOn: day(0), reason: "Motivação sintética da extinção para teste.", authorityName: "Autoridade Sintética", authorityRole: "Prefeito(a) — sintético", references }, idempotencyKey: k } as any) as Promise<any>;
    expect((await err(ext("extincao_unilateral", { legalBasis: "Art. 137, I (sintético)" })))?.message).toMatch(/CONTRACT_EXTINCTION_EVIDENCE_REQUIRED/);   // sem autorização nem contraditório
    expect((await err(ext("extincao_consensual", { authorizationReference: "Autorização sintética nº 3" })))?.message).toMatch(/agreementReference/);   // sem o acordo
    const kExt = key("ext-ok");
    expect((await ext("extincao_consensual", { authorizationReference: "Autorização sintética nº 3", agreementReference: "Termo de acordo sintético nº 1" }, kExt)).replayed).toBe(false);
    expect((await ext("extincao_consensual", { authorizationReference: "Autorização sintética nº 3", agreementReference: "Termo de acordo sintético nº 1" }, kExt)).replayed).toBe(true);
    expect(await statusOf(ws.id)).toBe("rescindido");
    expect((await err(ext("termino_vigencia", { completionReference: "Termo sintético" })))?.message).toMatch(/CONTRACT_STATUS_TRANSITION_INVALID/);
    st = (await opr.contractWorkspace.contractLifecycleState({ contractId: ws.id } as any)) as any;
    expect(st.extinction.hypothesis).toBe("extincao_consensual");
    // Histórico preservado: ativação, divulgação, aditivo e apostilamentos continuam no ledger.
    expect(await decisions("contract.activation")).toBe(1);
    expect(await decisions("contract.publication")).toBe(1);
    expect(await count("SELECT COUNT(*) n FROM contract_addenda WHERE organization_id = ? AND contract_id = ?", [ORG, ws.id])).toBe(1);

    // ── B — contrato EXTERNO importado: ingresso declarado, sem atos retroativos ───────────────────────────────────────
    const imp = (await mgr.contractWorkspace.importExternalContract({ source: "pdf", rawText: `CONTRATO Nº ${number(17)}\nCONTRATADA: Externa Sintética Ltda\nOBJETO: serviço sintético\nVALOR: R$ 50.000,00\nVIGÊNCIA: 12 meses` } as any)) as any;
    const ext1 = imp.workspace;
    await mgr.contractWorkspace.updateContract({ contractId: ext1.id, contractor: "Externa Sintética Ltda", object: "Serviço sintético", term: "12 meses", value: 50000, expectedUpdatedAt: ext1.updatedAt } as any);
    const extNow = (await rows<{ updated_at: unknown }>("SELECT updated_at FROM contract_workspaces WHERE id = ?", [ext1.id]))[0];
    expect(extNow).toBeTruthy();
    const ingress = (over: Record<string, unknown> = {}) => mgr.contractWorkspace.activateContract({
      contractId: ext1.id, mode: "externo", authorityName: "Autoridade Sintética", authorityRole: "Prefeito(a) — sintético", signature: signature("Contrato externo nº 9/2025 (sintético)"),
      externalInstrument: { documentReference: "Contrato externo nº 9/2025 (cópia digitalizada sintética)", source: "Arquivo do setor de contratos (sintético)" },
      declaredLegalControl: { kind: "parecer", reference: "Parecer sintético nº 44/2025", authorName: "Procuradoria sintética", authorRole: "Procurador(a)", actDate: day(-30) },
      idempotencyKey: key("ing"), ...over,
    } as any) as Promise<any>;
    expect((await err(ingress({ mode: "interno" })))?.message).toMatch(/CONTRACT_ACTIVATION_ORIGIN_MISMATCH/);
    expect((await err(ingress({ declaredLegalControl: { kind: "dispensa", reference: "Ato sintético nº 1", authorName: "Autoridade", authorRole: "Cargo", actDate: day(-1) } })))?.message).toMatch(/CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED/);
    await ingress();
    expect(await statusOf(ext1.id)).toBe("vigente");
    const stExt = (await opr.contractWorkspace.contractLifecycleState({ contractId: ext1.id } as any)) as any;
    expect(stExt.mode).toBe("externo");
    expect(stExt.activation.payload.provenance).toEqual({ instrument: "DECLARADO", legalControl: "DECLARADO", dates: "DECLARADAS", verifiedBySystem: false });
    expect(stExt.effectiveness).toBe("PENDENTE_DIVULGACAO_PNCP");
    expect(await count("SELECT COUNT(*) n FROM official_documents WHERE tenant_id = ? AND origin = ?", [ORG, ext1.id])).toBe(0);   // nada fabricado

    // Contrato LEGADO: já entra vigente pelo registro próprio (declarado); não passa pela formalização.
    const leg = (await mgr.contractWorkspace.registerInForceContract({ idempotencyKey: key("leg"), contractNumber: `LEG-${number(23)}`, contractor: "Legado Sintético Ltda", object: "Objeto legado sintético", term: "24 meses", value: 1000 } as any)) as any;
    const legId = leg.workspace.id;
    expect((await opr.contractWorkspace.contractLifecycleState({ contractId: legId } as any) as any).effectiveness).toBe("DECLARADO_FORA_DO_SISTEMA");
    expect((await err(mgr.contractWorkspace.activateContract({ contractId: legId, mode: "interno", authorityName: "A", authorityRole: "B", signature: signature("Contrato legado"), idempotencyKey: key("leg-act") } as any)))?.message).toMatch(/CONTRACT_STATUS_TRANSITION_INVALID/);

    // ── Concorrência: duas formalizações simultâneas (chaves diferentes) ⇒ uma vence, a outra é recusada; um só registro ──
    const c2 = (await mgr.contractWorkspace.createFromProcurement({ processId: w.processId, contractNumber: number(31), contractor: "Concorrente Sintética Ltda", value: 2000, term: "6 meses" } as any)) as any;
    const ws2 = c2.workspace ?? c2;
    const t2 = await generateOfficialDocument({ organizationId: ORG, businessDomain: "contratos", documentType: "contrato", origin: ws2.id, title: "Contrato 2", content: "CONTRATO 2 — sintético", author: "1", correlationId: key("doc2") } as any);
    await opr.contractWorkspace.recordContractExternalLegalOpinion({ contractId: ws2.id, outcome: "parecer_externo_referenciado", reference: "Parecer sintético nº 9/2026", authorName: "Autor sintético", authorRole: "Procurador(a)", actDate: day(-1), conclusion: "favoravel", expectedRevision: 0, idempotencyKey: key("par2") } as any);
    const pinT2 = { documentId: t2.id, version: t2.version, contentHash: sha(t2.content) };
    const race = await Promise.allSettled([1, 2].map(() => mgr.contractWorkspace.activateContract({ contractId: ws2.id, mode: "interno", authorityName: "A sintética", authorityRole: "Cargo sintético", signature: signature("Contrato 2 assinado (sintético)"), termPin: pinT2, idempotencyKey: key("race") } as any)));
    expect(race.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect(String((race.find((r) => r.status === "rejected") as PromiseRejectedResult).reason?.message)).toMatch(/CONTRACT_STATUS_TRANSITION_INVALID|CONFLICT|mudou|registr/i);
    expect(await count("SELECT COUNT(*) n FROM institutional_decisions WHERE organization_id = ? AND subject_type = 'contract.activation' AND subject_id = ?", [ORG, ws2.id])).toBe(1);
    expect(await statusOf(ws2.id)).toBe("vigente");
  }, 300_000);
});
