/**
 * MEI-DOC-JOURNEY-01 — revisões CANDIDATAS dos Editais com a cláusula de participação exclusiva de MEI (LC nº 123/2006, art. 48, IV, incluído
 * pela LC nº 238/2026).
 *
 * Estado: PROPOSTA DE REDAÇÃO pendente de revisão jurídica. Nada aqui é aprovação, promoção, registro em órgão, vínculo, publicação ou
 * distribuição. Bases e revisões anteriores ficam INTACTAS (mesma derivação fail-closed por conjunto de patches da DOC-READINESS-01).
 *
 * Um único conjunto de patches, idêntico nas seis famílias:
 *  - catálogo: valor próprio no regime de participação e o controle derivado `decisao.exclusivoMei` (nunca digitado);
 *  - Seção 7: cláusula condicional logo depois da exclusividade de ME/EPP, que NÃO é alterada. A cláusula aponta para o quadro de itens, então
 *    serve ao certame todo e à combinação, alcançando só as unidades assim identificadas. Sem habilitação, sanção ou declaração nova.
 *
 * Ancestral de cada linha:
 *  - Pregão BLL: a 1.0.1 distribuída. A 1.0.2 e a DR01 seguem RETIDAS (OWN-01): o delta delas não é aceito por aqui;
 *  - Pregão Compras.gov e presencial: a DR01 vigente da linha;
 *  - Concorrências: a revisão do Anexo I condicional (PORT-04). O Anexo I e o item 1.1.1 dela não são tocados.
 */
import type { CandidatePatch, PatchSet } from "../../domain/institutionalTemplates/candidateDerivation";
import { ME_EPP_EXCLUSIVE_REGIME, MEI_EXCLUSIVE_REGIME, MEI_EXCLUSIVITY_VARIABLE } from "../../domain/institutionalTemplates/meiExclusivity";
import { DR01_SUFFIX, derivePatchedCandidate } from "./docReadiness01Candidates";
import type { ModelPackage } from "./modelPackages";
import { PORT_04_BASE_VERSION, PORT_04_SUFFIX } from "./port04ConcorrenciaCandidates";

export const MEI01_ID = "MEI-DOC-JOURNEY-01";
export const MEI01_SUFFIX = ".mei1";
export const MEI01_LEGAL_PENDING_NOTE =
  "Proposta de redação MEI-DOC-JOURNEY-01 (exclusividade facultativa de MEI, art. 48, IV, da LC nº 123/2006), preparada por curadoria técnica assistida. NÃO revisada por jurídico ou autoridade competente; NÃO aprovada; NÃO promovida; NÃO distribuída.";

export const MEI01_CLAUSE_TITLE = "Participação exclusiva de MEI.";
export const MEI01_PATCHES: readonly CandidatePatch[] = Object.freeze([
  {
    finding: MEI01_ID, kind: "D_CATALOGO_MAPEAMENTO", locus: "Catálogo: regime de participação (Itens) e controle derivado da cláusula de MEI",
    ops: [
      { op: "addEnumValue", variable: "julgamento.regimeParticipacao", after: ME_EPP_EXCLUSIVE_REGIME, value: MEI_EXCLUSIVE_REGIME },
      { op: "addVariable", after: "decisao.exclusivoMeEpp", variable: {
        name: MEI_EXCLUSIVITY_VARIABLE, type: "boolean", source: "ITEMS", path: "decisoes.exclusivoMei", required: false, renderable: false,
        description: "Há item ou lote com exclusividade de MEI confirmada (derivado do regime de participação em Itens) [controle de composição; não é placeholder do mestre]",
      } },
      { op: "declareConditionType", key: "SE_EXCLUSIVO_MEI", when: { op: "eq", var: MEI_EXCLUSIVITY_VARIABLE, value: true } },
    ],
  },
  {
    finding: MEI01_ID, kind: "C_REGRA_CONDICIONAL", locus: "Seção 7 (tratamento diferenciado): cláusula própria de exclusividade de MEI, depois da exclusividade de ME/EPP",
    ops: [{
      op: "insertAfterConditional", when: { op: "eq", var: "decisao.exclusivoMeEpp", value: true },
      node: {
        t: "conditional", when: { op: "eq", var: MEI_EXCLUSIVITY_VARIABLE, value: true }, then: [
          { t: "paragraph", numbered: true, inline: [
            { t: "strong", v: [{ t: "text", v: MEI01_CLAUSE_TITLE }] },
            { t: "text", v: " Nos itens ou lotes identificados no quadro do item " }, { t: "xref", target: "edital.item.1-3" },
            { t: "text", v: ` como "${MEI_EXCLUSIVE_REGIME}", a participação é exclusiva de microempreendedor individual (MEI), nos termos do art. 48, inciso IV, da Lei Complementar nº 123/2006, incluído pela Lei Complementar nº 238/2026, conforme decisão fundamentada constante do processo.` },
          ] },
          { t: "paragraph", numbered: true, level: 2, inline: [
            { t: "text", v: "Nos itens ou lotes de que trata este item não se aplica o empate ficto do item " }, { t: "xref", target: "edital.item.7-6" }, { t: "text", v: "." },
          ] },
        ],
      },
    }],
  },
]);

export interface Mei01Target { readonly slug: string; readonly modelKey: string; readonly baseSourceLogicalVersion: string }
export const MEI01_TARGETS: readonly Mei01Target[] = Object.freeze([
  { slug: "edital-pregao-eletronico-bll", modelKey: "EDITAL_PREGAO_ELETRONICO_BLL", baseSourceLogicalVersion: "1.0.1-draft" },
  { slug: "edital-pregao-eletronico-comprasgov", modelKey: "EDITAL_PREGAO_ELETRONICO_COMPRASGOV", baseSourceLogicalVersion: `1.0.0-draft${DR01_SUFFIX}` },
  { slug: "edital-pregao-presencial", modelKey: "EDITAL_PREGAO_PRESENCIAL", baseSourceLogicalVersion: `1.0.0-draft${DR01_SUFFIX}` },
  { slug: "edital-concorrencia-eletronica-bll", modelKey: "EDITAL_CONCORRENCIA_ELETRONICA_BLL", baseSourceLogicalVersion: `${PORT_04_BASE_VERSION}${PORT_04_SUFFIX}` },
  { slug: "edital-concorrencia-eletronica-comprasgov", modelKey: "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", baseSourceLogicalVersion: `${PORT_04_BASE_VERSION}${PORT_04_SUFFIX}` },
  { slug: "edital-concorrencia-presencial", modelKey: "EDITAL_CONCORRENCIA_PRESENCIAL", baseSourceLogicalVersion: `${PORT_04_BASE_VERSION}${PORT_04_SUFFIX}` },
]);

export function mei01PatchSet(base: ModelPackage): PatchSet {
  return {
    patchSetId: `${MEI01_ID}/${base.slug}`, baseModelKey: base.modelKey, baseSourceLogicalVersion: base.provenance.sourceLogicalVersion,
    baseSemanticHash: base.report.astSemanticHash, patches: MEI01_PATCHES,
  };
}

/** Deriva a candidata de uma base exata. Patch inaplicável ⇒ lança (nada parcial). */
export function deriveMei01Candidate(base: ModelPackage): ModelPackage {
  return derivePatchedCandidate(base, mei01PatchSet(base), {
    missionId: MEI01_ID, suffix: MEI01_SUFFIX,
    // A versão do catálogo cabe em 64 caracteres: nas Concorrências o final é trocado; a linhagem completa fica na versão lógica e na proveniência.
    ...(base.provenance.sourceLogicalVersion.endsWith(PORT_04_SUFFIX) ? { catalogSuffixReplaces: PORT_04_SUFFIX } : {}), label: "candidata com exclusividade de MEI", legalPendingNote: MEI01_LEGAL_PENDING_NOTE,
  });
}

export function deriveMei01Candidates(registry: readonly ModelPackage[]): readonly ModelPackage[] {
  return Object.freeze(MEI01_TARGETS.map((t) => {
    const base = registry.find((p) => p.modelKey === t.modelKey && p.provenance.sourceLogicalVersion === t.baseSourceLogicalVersion);
    if (!base) throw new Error(`${MEI01_ID}: pacote-base ausente ${t.modelKey} ${t.baseSourceLogicalVersion}`);
    return deriveMei01Candidate(base);
  }));
}
