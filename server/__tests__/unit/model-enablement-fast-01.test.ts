/**
 * MODEL-ENABLEMENT-FAST-01 — testes determinísticos (sem banco, rede ou IA). Fixtures sintéticas.
 *  - Frente A: allowlist versionada (pinos conferidos contra o pacote compilado), integridade e recusas fail-closed.
 *  - Frente B: forma de adjudicação como decisão humana ÚNICA (OWN-03): sugestão × decisão, matriz completa, reutilização e composição.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import {
  CANDIDATE_REGISTRATION_ALLOWLIST, findRegistrationPin, verifyAllowlistedPackage, type AllowlistedPackageLike,
} from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { CANDIDATE_CATALOG_PINS } from "../../services/institutionalTemplates/candidateRegistrationService";
import { MODEL_PACKAGES, getModelPackage, getModelPackageVersion, BLL_MODEL_KEY } from "../../services/institutionalTemplates/modelPackages";
import { MODEL_REGISTRATION_PRESETS } from "../../services/institutionalTemplates/modelRegistrationService";
import { PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { canonicalJson, sha256Hex } from "../../domain/canonicalJson";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import {
  ADJUDICATION_FORM_PATH, adjudicationFormSelection, applyProcessAdjudication, resolveAdjudicationForEdital, suggestAdjudicationForm,
} from "../../domain/adjudicationFormSelection";
import { PENDING_SELECTION_DECISIONS, guardSelectionDecisionClaims, type TrSelectionDecisions } from "../../domain/authoring/selectionDecisions";
import { isSourceAllowed } from "../../domain/canonicalProcurementContext";
import { buildContextReuse } from "../../services/institutionalTemplates/editalContextReuse";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import { BASE_SCENARIO, BLL_MODEL_DIR, bllCatalog, bllComposeRequest } from "../helpers/institutionalTemplatesBllHarness";
import { adjudicationFact } from "../helpers/adjudicationFact";

const pkgOf = (modelKey: string, v: string) => getModelPackageVersion(modelKey, v) as unknown as AllowlistedPackageLike;
const isReleased = (p: { modelKey: string; sourceLogicalVersion: string }) => PLATFORM_DISTRIBUTION_PINS.some((d) => d.releasesCandidate && d.modelKey === p.modelKey && d.sourceLogicalVersion === p.sourceLogicalVersion);
const expectedOf = (p: (typeof CANDIDATE_REGISTRATION_ALLOWLIST)[number]) => ({ semanticHash: p.semanticHash, sourceSha256: p.sourceSha256 });
const baseOf = (p: (typeof CANDIDATE_REGISTRATION_ALLOWLIST)[number]) => (p.lineage ? pkgOf(p.modelKey, p.lineage.baseLogicalVersion) : null);
const failing = (checks: readonly { id: string; ok: boolean }[]) => checks.filter((c) => !c.ok).map((c) => c.id);

describe("Frente A — allowlist versionada: pinos confiáveis derivados do inventário", () => {
  it("todo pino confere com o pacote COMPILADO (hash semântico recalculado, catálogo, mapeamento, fonte, natureza, identificador)", () => {
    for (const p of CANDIDATE_REGISTRATION_ALLOWLIST) {
      const pkg = getModelPackageVersion(p.modelKey, p.sourceLogicalVersion);
      expect(pkg, `${p.modelKey}@${p.sourceLogicalVersion}`).not.toBeNull();
      expect(revisionSemanticHash({ ast: pkg!.ast as TemplateAST2, variableCatalogVersion: pkg!.catalog.version })).toBe(p.semanticHash);
      expect(sha256Hex(canonicalJson(pkg!.catalog as never))).toBe(p.catalogSha256);
      expect(sha256Hex(canonicalJson(pkg!.mapping as never))).toBe(p.mappingSha256);
      expect(pkg!.provenance.sourceSha256).toBe(p.sourceSha256);
      expect([pkg!.documentKind, pkg!.slug, pkg!.catalog.version]).toEqual([p.documentKind, p.slug, p.catalogVersion]);
      // MODEL-DISTRIBUTION-BATCH-01: a versão exata liberada por pino de distribuição deixa de ser candidata; as demais seguem candidatas
      expect(pkg!.candidate, `${p.modelKey}@${p.sourceLogicalVersion}`).toBe(isReleased(p) ? undefined : true);
    }
  });
  it("os 4 pinos de distribuição do lote 1 coincidem com os pinos da allowlist de registro (mesma identidade exata: fonte, hash semântico, catálogo)", () => {
    for (const d of PLATFORM_DISTRIBUTION_PINS.filter((x) => x.releasesCandidate)) {
      const a = findRegistrationPin(d.modelKey, d.sourceLogicalVersion)!;
      expect(a, d.modelKey).toBeTruthy();
      expect([a.sourceSha256, a.semanticHash, a.catalogVersion, a.catalogSha256], d.modelKey).toEqual([d.sourceSha256, d.semanticHash, d.catalogVersion, d.catalogSha256]);
    }
  });
  it("cada pacote da allowlist passa TODAS as verificações de integridade com os hashes pinados", () => {
    for (const p of CANDIDATE_REGISTRATION_ALLOWLIST.filter((x) => x.mode === "FIRST_REGISTRATION")) {
      // Distribuídos pelo lote 1: a rota de registro de CANDIDATA fecha (só CANDIDATE_FLAG falha; integridade/hashes seguem íntegros) — adoção usa o fluxo normal.
      expect(failing(verifyAllowlistedPackage(pkgOf(p.modelKey, p.sourceLogicalVersion), p, expectedOf(p), baseOf(p))), `${p.modelKey}`).toEqual(isReleased(p) ? ["CANDIDATE_FLAG"] : []);
    }
  });
  it("cobertura: os 13 grupos elegíveis; representantes estruturalmente distintos; ARP e BLL DR01 fora; BLL 1.0.1 continua o único vigente", () => {
    const groups = new Set(CANDIDATE_REGISTRATION_ALLOWLIST.map((p) => p.group));
    expect([...groups].sort()).toEqual(["APOSTILAMENTO", "CONTRATACAO_DIRETA", "CONTRATO", "DFD", "EDITAL_CONCORRENCIA", "EDITAL_PREGAO", "ETP", "EXTINCAO", "PARECER", "PESQUISA_PRECOS", "PROJETO_BASICO", "TERMO_ADITIVO", "TR"]);
    expect(new Set(CANDIDATE_REGISTRATION_ALLOWLIST.map((p) => p.documentKind)).size).toBe(12);
    expect(CANDIDATE_REGISTRATION_ALLOWLIST.some((p) => p.modelKey === "RP_ATA_REGISTRO_PRECOS")).toBe(false);
    expect(findRegistrationPin(BLL_MODEL_KEY, "1.0.2-draft.dr01")).toBeNull();
    expect(findRegistrationPin(BLL_MODEL_KEY, "1.0.1-draft")).toBeNull();
    expect(getModelPackage(BLL_MODEL_KEY)!.provenance.sourceLogicalVersion).toBe("1.0.1-draft");
    expect(MODEL_REGISTRATION_PRESETS).toHaveLength(5);             // BLL 1.0.1 + os 4 do lote 1 (MODEL-DISTRIBUTION-BATCH-01); nada além disso
    const keys = new Set(CANDIDATE_REGISTRATION_ALLOWLIST.map((p) => `${p.modelKey}@${p.sourceLogicalVersion}`));
    expect(keys.size).toBe(CANDIDATE_REGISTRATION_ALLOWLIST.length);  // sem duplicidade
    expect(MODEL_PACKAGES.filter((p) => p.candidate && !keys.has(`${p.modelKey}@${p.provenance.sourceLogicalVersion}`)).length).toBeGreaterThan(0); // não "todo candidato"
  });
  it("Contratação Direta DR01: hash EXATO 1856aad2…8c62, linhagem c3 → DR01 pelo patch-set D12", () => {
    const p = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01")!;
    expect(p).toMatchObject({ mode: "FIRST_REGISTRATION", documentKind: "contr_direta", slug: "contratacao-direta", catalogVersion: "contratacao-direta/1.0.0-draft.c3.dr01" });
    expect(p.semanticHash).toBe("1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62");
    expect(p.lineage).toEqual({ baseLogicalVersion: "1.0.0-draft", baseSemanticHash: expect.stringMatching(/^8ba77b46/), patchSetSha256: "e1dea65d6568c46c03ee6cad57ea4dd476bdc453af2b0ef63e159d89fe9ab46c" });
  });
  it("modo de revisão BLL 1.0.2 preservado: mesmos pinos de catálogo/base de antes da generalização", () => {
    expect(CANDIDATE_CATALOG_PINS).toEqual({
      [`${BLL_MODEL_KEY}@1.0.2-draft`]: {
        catalogSha256: "2192916c61327fdd22905b85f672666973b804298ce75ec4ce1b3054809a0b88",
        baselineCatalogSha256: "793c02815da5d12ab8c2b872a188fb1fa292adf3144a76c3ca470047a4220510",
      },
    });
    expect(findRegistrationPin(BLL_MODEL_KEY, "1.0.2-draft")).toMatchObject({ mode: "REVISION_ON_EXISTING_IDENTITY", baseline: { semanticHash: "e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d" } });
  });
});

describe("Frente A — recusas fail-closed (o executor não autoriza nada por hash próprio)", () => {
  const p = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01")!;
  const pkg = pkgOf(p.modelKey, p.sourceLogicalVersion);
  it("pacote fora da allowlist ⇒ sem pino (recusa)", () => {
    expect(findRegistrationPin("RP_ATA_REGISTRO_PRECOS", "1.0.0-draft")).toBeNull();
    expect(findRegistrationPin("PACOTE_INVENTADO", "9.9.9")).toBeNull();
  });
  it("hash informado pelo operador ≠ pino ⇒ recusa, mesmo que seja o hash 'certo' de outro pacote", () => {
    const other = findRegistrationPin("DFD_FORMALIZACAO_DEMANDA", "1.0.0-draft")!;
    expect(failing(verifyAllowlistedPackage(pkg, p, { semanticHash: other.semanticHash, sourceSha256: p.sourceSha256 }, baseOf(p)))).toContain("SEMANTIC_HASH_EXPECTED");
    expect(failing(verifyAllowlistedPackage(pkg, p, { semanticHash: p.semanticHash, sourceSha256: "0".repeat(64) }, baseOf(p)))).toContain("SOURCE_SHA256");
  });
  it("catálogo alterado sob a MESMA versão ⇒ recusa (conteúdo canônico pinado)", () => {
    const tampered = { ...pkg, catalog: { ...pkg.catalog, vars: pkg.catalog.vars.map((v, i) => (i === 0 ? { ...v, description: `${v.description} (alterado)` } : v)) } };
    expect(failing(verifyAllowlistedPackage(tampered, p, expectedOf(p), baseOf(p)))).toContain("CATALOG_CONTENT_SHA256");
  });
  it("fonte, natureza/identificador, AST, mapeamento ou linhagem divergentes ⇒ recusa", () => {
    expect(failing(verifyAllowlistedPackage({ ...pkg, provenance: { ...pkg.provenance, sourceSha256: "f".repeat(64) } }, p, expectedOf(p), baseOf(p)))).toContain("SOURCE_SHA256");
    expect(failing(verifyAllowlistedPackage({ ...pkg, documentKind: "contrato" }, p, expectedOf(p), baseOf(p)))).toContain("DOCUMENT_KIND_AND_SLUG");
    expect(failing(verifyAllowlistedPackage({ ...pkg, ast: { ...(pkg.ast as object), extra: 1 } }, p, expectedOf(p), baseOf(p)))).toContain("SEMANTIC_HASH_PINNED");
    expect(failing(verifyAllowlistedPackage({ ...pkg, mapping: { ...(pkg.mapping as object), x: 1 } }, p, expectedOf(p), baseOf(p)))).toContain("MAPPING_SHA256");
    expect(failing(verifyAllowlistedPackage({ ...pkg, provenance: { ...pkg.provenance, derivedFrom: { sourceLogicalVersion: "1.0.0-draft", semanticHash: p.lineage!.baseSemanticHash, patchSetSha256: "0".repeat(64) } } }, p, expectedOf(p), baseOf(p)))).toContain("LINEAGE");
    expect(failing(verifyAllowlistedPackage(pkg, p, expectedOf(p), null))).toContain("LINEAGE");
    expect(failing(verifyAllowlistedPackage({ ...pkg, candidate: false }, p, expectedOf(p), baseOf(p)))).toContain("CANDIDATE_FLAG");
  });
  it("estado jurídico com aprovação sem evidência ⇒ recusa (registrar DRAFT nunca é aprovação)", () => {
    const lr = { ...pkg.legalReview!, status: "APROVADO_COM_EVIDENCIA" as const, inSystemEvidence: null };
    expect(failing(verifyAllowlistedPackage({ ...pkg, legalReview: lr }, p, expectedOf(p), baseOf(p)))).toContain("LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL");
  });
});

// ─── Frente B ─────────────────────────────────────────────────────────────────────────────────────────────────────
const noLot = [{ key: "1", lotId: null, lotCode: null }, { key: "2", lotId: null, lotCode: null }];
const lots = [{ key: "1", lotId: "L1", lotCode: "1" }, { key: "2", lotId: "L1", lotCode: "1" }];
const mixed = [{ key: "1", lotId: "L1", lotCode: "1" }, { key: "2", lotId: null, lotCode: null }];

describe("Frente B — forma de adjudicação: decisão humana única (OWN-03)", () => {
  it("só a fonte `user` afirma a decisão (IA, itens, TR, documentos nunca)", () => {
    expect(isSourceAllowed(ADJUDICATION_FORM_PATH, "user")).toBe(true);
    for (const s of ["ai_draft", "tr", "dfd", "etp", "intelligent_item", "approved_document", "process"] as const) expect(isSourceAllowed(ADJUDICATION_FORM_PATH, s as never)).toBe(false);
  });
  it("itens sem lote e SEM decisão ⇒ pendente; a estrutura vira só sugestão ('por item')", () => {
    const sel = adjudicationFormSelection([]);
    expect(sel.form).toBeNull();
    const r = resolveAdjudicationForEdital(sel, noLot);
    expect(r).toMatchObject({ state: "PENDING" });
    expect((r as { reason: string }).reason).toMatch(/Sugestão pela estrutura atual dos Itens: por item.*não é decisão/);
    expect(suggestAdjudicationForm(noLot)).toEqual({ form: "item", reason: "nenhum item está agrupado em lote" });
  });
  it("lotes cadastrados sem decisão ⇒ pendente (cadastro de lotes não é confirmação)", () => {
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([]), lots).state).toBe("PENDING");
    expect(suggestAdjudicationForm(lots).form).toBe("lote");
  });
  it("confirmação legítima por item / por lote, coerente com os Itens ⇒ CONFIRMED", () => {
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([adjudicationFact("item")]), noLot)).toEqual({ state: "CONFIRMED", value: "item" });
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([adjudicationFact("lote")]), lots)).toEqual({ state: "CONFIRMED", value: "lote" });
  });
  it("conflito entre estrutura e decisão (lote × itens sem lote; item × lotes; estrutura mista) ⇒ CONFLICT explícito", () => {
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([adjudicationFact("lote")]), noLot).state).toBe("CONFLICT");
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([adjudicationFact("item")]), lots).state).toBe("CONFLICT");
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([adjudicationFact("item")]), mixed).state).toBe("CONFLICT");
  });
  it("global ⇒ UNSUPPORTED no Edital (sem ramo no modelo; nunca encaixada em item/lote)", () => {
    expect(resolveAdjudicationForEdital(adjudicationFormSelection([adjudicationFact("global")]), noLot).state).toBe("UNSUPPORTED");
  });
  it("registro legado sem prova de confirmação (sem ator humano / não confirmado / valor fora do contrato) ⇒ pendente", () => {
    expect(adjudicationFormSelection([adjudicationFact("item", { actorUserId: null })]).form).toBeNull();
    expect(adjudicationFormSelection([adjudicationFact("item", { status: "observed" })]).form).toBeNull();
    expect(adjudicationFormSelection([adjudicationFact("por item")]).form).toBeNull();
    expect(adjudicationFormSelection([adjudicationFact("item", { sourceType: "ai_draft" as never })]).form).toBeNull();
  });
  it("alteração posterior: a afirmação que supera conscientemente a anterior vence; divergência sem superação ⇒ conflito", () => {
    const a = adjudicationFact("item", { id: 1 });
    const b = adjudicationFact("lote", { id: 2, basisValueHash: a.valueHash });
    expect(adjudicationFormSelection([a, b]).form).toBe("lote");
    const c = adjudicationFact("lote", { id: 2, sourceId: "outra-fonte" });
    expect(adjudicationFormSelection([a, c]).conflict).toBe(true);
  });
});

describe("Frente B — reutilização pelos documentos e critério independente", () => {
  const confirmedCriterion: TrSelectionDecisions = { ...PENDING_SELECTION_DECISIONS, judgmentCriterion: { status: "confirmed", value: "menor preço", origin: "configuração do certame" } };
  it("TR/ETP recebem a MESMA decisão; o critério de julgamento NÃO é tocado", () => {
    const d = applyProcessAdjudication(confirmedCriterion, adjudicationFormSelection([adjudicationFact("lote")]));
    expect(d.adjudication).toMatchObject({ status: "confirmed", value: "por lote" });
    expect(d.judgmentCriterion).toEqual(confirmedCriterion.judgmentCriterion);
    expect(applyProcessAdjudication(PENDING_SELECTION_DECISIONS, adjudicationFormSelection([]))).toEqual(PENDING_SELECTION_DECISIONS);
  });
  it("parâmetro do TR (compatibilidade) divergente da decisão do processo ⇒ conflito; ausente ⇒ prevalece a decisão do processo", () => {
    const viaTr: TrSelectionDecisions = { ...PENDING_SELECTION_DECISIONS, adjudication: { status: "confirmed", value: "por item", origin: "parâmetros confirmados do TR" } };
    expect(applyProcessAdjudication(viaTr, adjudicationFormSelection([adjudicationFact("lote")])).adjudication.status).toBe("conflict");
    expect(applyProcessAdjudication(viaTr, adjudicationFormSelection([adjudicationFact("item")])).adjudication.status).toBe("confirmed");
  });
  it("guarda da autoria: afirmação 'adjudicação por item' sem decisão ⇒ [REVISAR]; com decisão coerente ⇒ intacta", () => {
    const txt = "A adjudicação será por item, conforme a estrutura do objeto.";
    expect(guardSelectionDecisionClaims(txt, PENDING_SELECTION_DECISIONS).flagged).toBe(1);
    const ok = applyProcessAdjudication(PENDING_SELECTION_DECISIONS, adjudicationFormSelection([adjudicationFact("item")]));
    expect(guardSelectionDecisionClaims(txt, ok)).toEqual({ prose: txt, flagged: 0 });
  });
  it("Edital: reuso só preenche `decisao.formaJulgamento` com decisão confirmada e coerente (origem rastreável)", () => {
    const none = buildContextReuse({ catalog: bllCatalog, orgRecord: null, trAssertions: [], asOf: "2026-12-16", items: noLot });
    expect(none.values.has("decisao.formaJulgamento")).toBe(false);
    expect(none.problems.get("decisao.formaJulgamento")).toMatchObject({ code: "ADJUDICATION_PENDING", fix: "ITEMS" });
    const yes = buildContextReuse({ catalog: bllCatalog, orgRecord: null, trAssertions: [adjudicationFact("item")], asOf: "2026-12-16", items: noLot });
    expect(yes.values.get("decisao.formaJulgamento")).toMatchObject({ value: "item", origin: { label: expect.stringMatching(/Decisão do processo/), ref: { actorUserId: 9001 } } });
    const global = buildContextReuse({ catalog: bllCatalog, orgRecord: null, trAssertions: [adjudicationFact("global")], asOf: "2026-12-16", items: noLot });
    expect(global.problems.get("decisao.formaJulgamento")).toMatchObject({ code: "ADJUDICATION_UNSUPPORTED" });
  });
});

describe("Frente B — composição: minuta com pendência, emissão bloqueada, modelo histórico intacto", () => {
  const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;
  const NARR = ["justificativa-art49-lc123", "justificativa-vedacao-consorcio", "justificativa-vedacao-subcontratacao", "obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante", "finalidades-tratamento-dados"]
    .map((slotKey) => ({ organizationId: 975001, slotKey, executionId: `aiexec_${slotKey}`, text: `Texto sintético de ${slotKey}.` }));
  it("sem decisão: minuta PROGRESSIVA compõe com a lacuna marcada (nenhum ramo item/lote escolhido); STRICT (emissão) recusa", () => {
    const progressive = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR, draftMode: "PROGRESSIVE" }, ["decisao.formaJulgamento"]));
    expect(progressive.ok).toBe(true);
    if (!progressive.ok) return;
    expect(progressive.value.content.text).not.toContain("A adjudicação será feita por item.");
    expect(progressive.value.content.text).toMatch(/\[REVISAR: trecho condicionado a decisão pendente/);
    expect(progressive.value.draftGaps?.pendingDecisions).toContain("decisao.formaJulgamento");
    const strict = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR }, ["decisao.formaJulgamento"]));
    expect(strict.ok).toBe(false);
  });
  it("a revisão histórica BLL 1.0.1 permanece intacta (hash semântico e62297e1… e texto dos ramos)", () => {
    expect(revisionSemanticHash({ ast, variableCatalogVersion: bllCatalog.version })).toBe("e62297e16e4d3c2e0bbef5d288f1a0e675675c4d741f6b2afe1d5c265431da5d");
    const withDecision = composeTemplate(bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR }));
    expect(withDecision.ok && withDecision.value.content.text.includes("A adjudicação será feita por item.")).toBe(true);
  });
});
