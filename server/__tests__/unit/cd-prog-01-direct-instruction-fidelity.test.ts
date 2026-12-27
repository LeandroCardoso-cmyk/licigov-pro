/**
 * CD-PROG-01 (HOM-INTEGRATED-FAST-02-REMEDIATION, P1-A) — fidelidade factual da instrução da Contratação Direta.
 *
 * Aceite isolado (motor comum; sem banco, rede ou IA):
 *  - reprodução: a DR01 (base da rev1 publicada) afirma, em cenário INCOMPLETO equivalente ao CD01, consultas/certidões/declarações e
 *    habilitação que não foram registradas;
 *  - a candidata nova, no MESMO cenário, não afirma nenhum fato positivo não comprovado; lacunas aparecem como pendência explícita;
 *    docRefs sem pin viram lacuna (nenhuma referência fictícia);
 *  - com fatos registrados, resolve somente os valores do sujeito;
 *  - emissão (STRICT) continua fail-closed sem as fontes obrigatórias;
 *  - DR01/base/rev1 intactas (hash), candidata fora de allowlist/presets/adoção (não fica disponível sozinha);
 *  - procedência e determinismo (mesmo contexto ⇒ mesmo conteúdo/hash).
 */
import { describe, expect, it } from "vitest";
import {
  createDraftRevision, transitionRevision, type TemplateAST2, type TemplateIdentity,
} from "../../domain/institutionalTemplates";
import { composeTemplate, type CanonicalSourceSnapshot, type OfficialDocumentPin } from "../../domain/institutionalTemplates/composer";
import type { DocRefKind2 } from "../../domain/institutionalTemplates/ast2";
import type { VariableSource2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { validateTemplateAst2 } from "../../domain/institutionalTemplates/ast2";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { flattenInline, patchSetSha256 } from "../../domain/institutionalTemplates/candidateDerivation";
import { canonicalJson, sha256Hex } from "../../domain/canonicalJson";
import { MODEL_PACKAGES, getModelPackage, type ModelPackage } from "../../services/institutionalTemplates/modelPackages";
import { MODEL_REGISTRATION_PRESETS } from "../../services/institutionalTemplates/modelRegistrationService";
import { adoptablePackages } from "../../services/institutionalTemplates/adoptionService";
import { CANDIDATE_REGISTRATION_ALLOWLIST } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { progressiveScopeFor } from "../../services/institutionalTemplates/templateCompositionService";
import {
  CD_PROG_01_ID, CD_PROG_01_PATCHES, cdProg01PatchSet,
} from "../../services/institutionalTemplates/cdProgressiveFidelityCandidates";
import { syntheticSources } from "../helpers/docReadiness01Harness";
import { buildInstitutionalModel, renderInstitutionalDOCX, renderInstitutionalPDF } from "../../services/documentConverter";
import * as mammoth from "mammoth";

const ORG = 975101;
const CD = MODEL_PACKAGES.filter((p) => p.modelKey === "CD_INSTRUCAO_CONTRATACAO_DIRETA");
const dr01 = CD.find((p) => p.provenance.sourceLogicalVersion === "1.0.0-draft.dr01")!;
const cdp = CD.find((p) => p.provenance.sourceLogicalVersion === "1.0.0-draft.dr01.cdp1")!;

/** Afirmações POSITIVAS que só podem existir com fato registrado (reprodução da homologação). */
const UNPROVEN_CLAIMS = [
  /Foram consultados o Cadastro Nacional/,
  /sem registro de sanção que impeça/,
  /e emitidas as certidões/,
  /O contratado declarou não incorrer/,
  /O contratado comprovou os requisitos/,
  /válidos na data deste Termo/,
  /A despesa é compatível com a previsão/,
  /é compatível com o valor estimado/,
];

/** Cenário INCOMPLETO equivalente ao CD01: sem fornecedor, pesquisa, habilitação, orçamento, preço ou atos registrados. */
const ABSENT = [
  "cd.contratadoRazaoSocial", "cd.contratadoDocumento", "cd.quadroHabilitacao", "julgamento.dotacaoOrcamentaria", "julgamento.fonteRecursos",
  "cd.referenciaDisponibilidadeOrcamentaria", "cd.valorContratacao", "cd.justificativaPreco",
];

function pinsFor(p: ModelPackage): Partial<Record<DocRefKind2, OfficialDocumentPin>> {
  const out: Partial<Record<DocRefKind2, OfficialDocumentPin>> = {};
  JSON.stringify(p.ast, (_k, v) => {
    if (v && v.t === "docRef") out[v.kind as DocRefKind2] = { organizationId: ORG, documentId: `odoc_${v.kind}`, lineageId: `odln_${v.kind}`, version: 1, contentHash: "b".repeat(64), title: `Documento sintético ${v.kind}` };
    return v;
  });
  return out;
}

function compose(p: ModelPackage, opts: { mode: "PROGRESSIVE" | "STRICT"; absent?: readonly string[]; overrides?: Record<string, unknown>; pins?: boolean }) {
  const key = `cdp${p.provenance.sourceLogicalVersion.replace(/[^a-z0-9]/g, "")}`.slice(0, 14);
  const identity: TemplateIdentity = { id: `tplid_${key}`, organizationId: ORG, documentKind: p.documentKind, slug: p.slug, createdAt: "2026-12-17T00:00:00Z", createdByUserId: 7 };
  const d = createDraftRevision({ id: `tplrev_${key}`, identity, revision: 1, ast: p.ast as TemplateAST2, catalog: p.catalog, sourceFormat: "NATIVE" });
  if (!d.ok) throw new Error(JSON.stringify(d.issues).slice(0, 600));
  const a = transitionRevision(d.value, { to: "APPROVED", approvalDecisionId: "dec_a" }, identity, p.catalog);
  if (!a.ok) throw new Error(JSON.stringify(a.issues));
  const pub = transitionRevision(a.value, { to: "PUBLISHED", publishDecisionId: "dec_p" }, identity, p.catalog);
  if (!pub.ok) throw new Error(JSON.stringify(pub.issues));
  const sources = syntheticSources(p, opts.overrides ?? {});
  // Remove as variáveis ausentes do cenário (nenhum valor = nenhum fato registrado).
  for (const name of opts.absent ?? []) {
    const def = p.catalog.vars.find((v) => v.name === name)!;
    const snap = sources[def.source as VariableSource2] as CanonicalSourceSnapshot | undefined;
    if (!snap) continue;
    const segs = def.path.split(".");
    let cur = snap.data as Record<string, unknown>;
    for (const s of segs.slice(0, -1)) cur = (cur?.[s] as Record<string, unknown>) ?? {};
    delete cur[segs[segs.length - 1]];
  }
  return composeTemplate({
    organizationId: ORG, identity, revision: pub.value, catalog: p.catalog,
    pin: { identityId: pub.value.identityId, revisionId: pub.value.id, semanticHash: pub.value.semanticHash },
    sources, officialDocuments: opts.pins === false ? {} : pinsFor(p), aiNarratives: [], modelRules: p.rules,
    identityFingerprint: "fp-cdp", generatedDocumentId: `gdoc_${key}`, createdAt: "2026-12-17T12:00:00.000Z",
    draftMode: opts.mode, ...(opts.mode === "PROGRESSIVE" ? { progressiveScope: progressiveScopeFor("contr_direta") } : {}),
  });
}

describe("CD-PROG-01 — candidata derivada, governada e isolada", () => {
  it("existe uma única candidata, derivada da DR01 da CD, com AST válida, hash próprio e procedência encadeada", () => {
    expect(CD.filter((p) => p.provenance.sourceLogicalVersion.endsWith(".cdp1"))).toHaveLength(1);
    expect(cdp.candidate).toBe(true);
    expect(cdp.legalReview?.status).toBe("PENDENTE_REVISAO_JURIDICA");
    expect(cdp.catalog.version).toBe(`${dr01.catalog.version}.cdp1`);
    expect(validateTemplateAst2(cdp.ast as TemplateAST2, cdp.catalog).ok).toBe(true);
    expect(cdp.report.astSemanticHash).toBe(revisionSemanticHash({ ast: cdp.ast as TemplateAST2, variableCatalogVersion: cdp.catalog.version }));
    expect(cdp.report.astSemanticHash).not.toBe(dr01.report.astSemanticHash);
    const df = (cdp.provenance as unknown as { derivedFrom: Record<string, unknown>; status: string }).derivedFrom;
    expect(df.semanticHash).toBe(dr01.report.astSemanticHash);
    expect(df.patchSetSha256).toBe(patchSetSha256(cdProg01PatchSet(dr01)));
    expect(df.findings).toEqual([CD_PROG_01_ID]);
    expect((df.baseDerivedFrom as Record<string, unknown>).patchSetId).toBe("DOC-READINESS-01/contratacao-direta");
    expect((cdp.provenance as unknown as { status: string }).status).toBe("CANDIDATE_NOT_PUBLISHED");
  });

  it("CLOSURE-01 — pinos DOURADOS do pacote exato (base do registro futuro sob mandato próprio; deriva silenciosa reprova)", () => {
    expect(cdp.report.astSemanticHash).toBe("9a140bfb571ef932ca3064d9041cc59fc3cab8d0bf0f9d2035818822fbc4b4ce");
    expect(sha256Hex(canonicalJson(cdp.catalog as never))).toBe("bb209dfd19d336eb09f38be4495cd74f5f1682076562c3f6430d263cf85bc912");
    expect(sha256Hex(canonicalJson(cdp.mapping as never))).toBe("38e9b21b0a7058e3f9cdef39e934446bc8107e17cfdbde92c866f68a1d756fb5");
    expect(cdp.provenance.sourceSha256).toBe("873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2");
    expect((cdp.provenance as unknown as { derivedFrom: { patchSetSha256: string } }).derivedFrom.patchSetSha256).toBe("b2b7c660d6d2cf0c5fa3d4f56eded3a37c59deae20cbc79ce8bfac3a1e5a14ae");
  });

  it("DR01 (rev1 publicada 1856aad2…) intacta; catálogo/variáveis obrigatórias idênticos; só os 6 parágrafos mudam", () => {
    expect(dr01.report.astSemanticHash.startsWith("1856aad26d7a")).toBe(true);
    expect(cdp.catalog.vars).toEqual(dr01.catalog.vars);
    expect(CD_PROG_01_PATCHES.flatMap((p) => p.ops)).toHaveLength(6);
    const paras = (p: ModelPackage) => { const out: string[] = []; JSON.stringify(p.ast, (_k, v) => { if (v && v.t === "paragraph") out.push(flattenInline(v.inline)); return v; }); return out; };
    const before = paras(dr01);
    const after = paras(cdp);
    expect(after).toHaveLength(before.length);
    expect(before.filter((t, i) => t !== after[i])).toHaveLength(6);
  });

  it("não fica disponível sozinha: CLOSURE-02 — na allowlist SÓ com destino EXATO (org 3, slug, identidade e rev1 do staging), fora de presets/adoção/vigente", () => {
    const pins = CANDIDATE_REGISTRATION_ALLOWLIST.filter((p) => p.sourceLogicalVersion.endsWith(".cdp1"));
    expect(pins).toHaveLength(1);
    expect(pins[0]).toMatchObject({ mode: "REVISION_ON_EXISTING_IDENTITY", semanticHash: cdp.report.astSemanticHash, organizations: [3], destination: { appEnv: "staging", organizationId: 3, organizationSlug: "prefeitura-sintetica-homologacao-02", identityId: "ti1009c499134b713c1e84", baselineRevisionId: "tr6174c300fd21ae2d3608" } });
    expect(JSON.stringify(MODEL_REGISTRATION_PRESETS)).not.toContain(".cdp1");
    expect(adoptablePackages().some((p) => p.provenance.sourceLogicalVersion.endsWith(".cdp1"))).toBe(false);
    expect(getModelPackage("CD_INSTRUCAO_CONTRATACAO_DIRETA")?.candidate ?? false).toBe(false);
  });
});

describe("CD-PROG-01 — aceite de fidelidade (cenário CD01 incompleto × fatos registrados)", () => {
  it("a DR01 publicada (texto fixo intacto) deixa de afirmar, sem registro, consultas/certidões/declarações e habilitação", () => {
    const r = compose(dr01, { mode: "PROGRESSIVE", absent: ABSENT, pins: false });
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    const t = r.value.content.text;
    for (const re of UNPROVEN_CLAIMS) expect(t).not.toMatch(re);
    expect(t).toMatch(/\[REVISAR: consultas ao CEIS e ao CNEP sem resultado registrado/);
  });

  it("candidata: nenhum fato positivo não comprovado; lacunas explícitas; sem referência fictícia; 8.2 como minuta do ato", () => {
    const r = compose(cdp, { mode: "PROGRESSIVE", absent: ABSENT, pins: false });
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    const t = r.value.content.text;
    for (const re of UNPROVEN_CLAIMS) expect(t).not.toMatch(re);
    expect(t).toMatch(/não se considera realizada nesta instrução/);
    expect(t).toMatch(/não se considera prestada nesta instrução/);
    expect(t).toMatch(/minuta do ato da autoridade competente — produz efeitos somente com a sua assinatura/);
    expect(t).toMatch(/\[REVISAR:/); // lacuna das fontes autoritativas ausentes
    expect(t).not.toMatch(/odoc_|Documento sintético/); // sem pins ⇒ nenhuma referência oficial inventada
    // mesma entrada ⇒ mesmo conteúdo (replay determinístico)
    const again = compose(cdp, { mode: "PROGRESSIVE", absent: ABSENT, pins: false });
    expect(again.ok && again.value.content.text).toBe(t);
  });

  it("com fatos registrados: resolve somente os valores do sujeito (quadro, dotação, preço e justificativa registrados)", () => {
    const quadro = [{ documento: "Consulta CEIS/CNEP", emissor: "Portal sintético", numeroVerificacao: "VER-001", emissao: "2026-12-10", validade: "2026-12-10", situacao: "Sem registro" }];
    const r = compose(cdp, { mode: "PROGRESSIVE", overrides: {
      "cd.quadroHabilitacao": quadro, "julgamento.dotacaoOrcamentaria": "Dotação sintética 01", "cd.justificativaPreco": "razão sintética registrada",
    } });
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    const t = r.value.content.text;
    expect(t).toContain("VER-001");
    expect(t).toContain("Dotação sintética 01");
    expect(t).toContain("registram-se as seguintes razões: razão sintética registrada");
    for (const re of UNPROVEN_CLAIMS) expect(t).not.toMatch(re);
  });

  it("emissão (STRICT) continua fail-closed sem as fontes obrigatórias — remover a redação não supre o dado", () => {
    const r = compose(cdp, { mode: "STRICT", absent: ["cd.quadroHabilitacao", "cd.referenciaDisponibilidadeOrcamentaria"] });
    expect(r.ok).toBe(false);
    if (!r.ok) expect(JSON.stringify(r.issues)).toMatch(/quadroHabilitacao|referenciaDisponibilidadeOrcamentaria/);
  });

  it("adversarial: fonte de OUTRO órgão é recusada; base de versão inexistente não deriva nada (fail-closed)", async () => {
    const { deriveCdProg01Candidates } = await import("../../services/institutionalTemplates/cdProgressiveFidelityCandidates");
    expect(() => deriveCdProg01Candidates(MODEL_PACKAGES.filter((p) => !p.provenance.sourceLogicalVersion.endsWith(".dr01")))).toThrow(/pacote-base ausente/);
    const p = cdp;
    const key = "cdpxtenant";
    const identity: TemplateIdentity = { id: `tplid_${key}`, organizationId: ORG, documentKind: p.documentKind, slug: p.slug, createdAt: "2026-12-17T00:00:00Z", createdByUserId: 7 };
    const d = createDraftRevision({ id: `tplrev_${key}`, identity, revision: 1, ast: p.ast as TemplateAST2, catalog: p.catalog, sourceFormat: "NATIVE" });
    if (!d.ok) throw new Error("rascunho");
    const a = transitionRevision(d.value, { to: "APPROVED", approvalDecisionId: "dec_a" }, identity, p.catalog);
    const pub = a.ok ? transitionRevision(a.value, { to: "PUBLISHED", publishDecisionId: "dec_p" }, identity, p.catalog) : a;
    if (!pub.ok) throw new Error("publicação");
    const foreign = Object.fromEntries(Object.entries(syntheticSources(p)).map(([k, v]) => [k, { ...v!, organizationId: ORG + 1 }]));
    const r = composeTemplate({
      organizationId: ORG, identity, revision: pub.value, catalog: p.catalog,
      pin: { identityId: pub.value.identityId, revisionId: pub.value.id, semanticHash: pub.value.semanticHash },
      sources: foreign, officialDocuments: pinsFor(p), aiNarratives: [], modelRules: p.rules,
      identityFingerprint: "fp-cdp", generatedDocumentId: `gdoc_${key}`, createdAt: "2026-12-17T12:00:00.000Z",
      draftMode: "PROGRESSIVE", progressiveScope: progressiveScopeFor("contr_direta"),
    });
    expect(r.ok).toBe(false);
  });

  it("preview DOCX/PDF da minuta coerentes: marca de minuta, sem fato não comprovado, sem ato praticado", async () => {
    const r = compose(cdp, { mode: "PROGRESSIVE", absent: ABSENT, pins: false });
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 800));
    const model = buildInstitutionalModel(r.value.content.text, {
      organizationName: "Município Sintético (tenant 975101)", documentTitle: cdp.displayName, processNumber: "CDP01/2026 (sintético)",
      object: "Processo SINTÉTICO — CD-PROG-01", statusLabel: "RASCUNHO", isDraft: true, version: 1, exportedAtLabel: "17/12/2026",
      draftMarking: "MINUTA — NÃO EMITIDA OFICIALMENTE — CANDIDATA PENDENTE DE REVISÃO COMPETENTE",
    });
    const docx = await renderInstitutionalDOCX(model);
    const pdf = await renderInstitutionalPDF(model);
    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    const text = (await mammoth.extractRawText({ buffer: docx })).value;
    expect(text).toMatch(/MINUTA — NÃO EMITIDA OFICIALMENTE/);
    expect(text).toMatch(/minuta do ato da autoridade competente/);
    for (const re of UNPROVEN_CLAIMS) expect(text).not.toMatch(re);
  });
});
