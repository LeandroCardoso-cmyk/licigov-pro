/**
 * PORT-04 — candidatas das três Concorrências com o Anexo I correto: TERMO DE REFERÊNCIA ou PROJETO BÁSICO, conforme a decisão já registrada no
 * processo (`controle.documentoDefinicaoObjeto`), com a referência exata ao documento oficial escolhido.
 *
 * Problema: nas candidatas DR01 o Anexo I era sempre "TERMO DE REFERÊNCIA" e citava o TR, mesmo em obra, em que as regras do próprio modelo
 * exigem o Projeto Básico (`R_DOC_DEFINICAO_OBRA_EXIGE_PB`); e a cláusula 1.1.1 dizia "projeto básico" também quando o documento era o TR.
 *
 * Correção (só o que depende do anexo): título do Anexo I, referência documental, os trechos que citam o documento junto do número do anexo e a
 * condição da cláusula 1.1.1. O anexo mantém identificador, papel e posição: nenhuma remissão nem numeração muda. Regras, catálogo de variáveis,
 * natureza governada do objeto e demais cláusulas ficam como na base. Nenhuma decisão nova é pedida à pessoa.
 *
 * Governança: derivadas das DR01 por patches fail-closed; bases e DR01 intactas. CANDIDATAS com revisão jurídica e de engenharia PENDENTES: fora da
 * allowlist de registro, da adoção e da distribuição.
 */
import type { Inline2, TemplateNode2 } from "../../domain/institutionalTemplates/ast2";
import type { CandidatePatch, PatchSet } from "../../domain/institutionalTemplates/candidateDerivation";
import type { Cond2 } from "../../domain/institutionalTemplates/conditionalDsl2";
import { DR01_SUFFIX, derivePatchedCandidate } from "./docReadiness01Candidates";
import type { ModelPackage } from "./modelPackages";

export const PORT_04_ID = "PORT-04";
/** Sufixo próprio (acrescido à versão DR01): `1.0.1-draft.dr01.port04`. */
export const PORT_04_SUFFIX = ".port04";
export const PORT_04_BASE_VERSION = `1.0.1-draft${DR01_SUFFIX}`;
export const PORT_04_MODEL_KEYS = ["EDITAL_CONCORRENCIA_ELETRONICA_BLL", "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", "EDITAL_CONCORRENCIA_PRESENCIAL"] as const;
export const PORT_04_LEGAL_PENDING_NOTE =
  "Proposta de redação PORT-04 (Anexo I como Termo de Referência ou Projeto Básico nas Concorrências), preparada por curadoria técnica assistida. NÃO revisada por jurídico, engenharia ou autoridade competente; NÃO aprovada; NÃO distribuída; NÃO vinculada.";

const DECISION = "controle.documentoDefinicaoObjeto";
const IS_TR: Cond2 = { op: "eq", var: DECISION, value: "Termo de Referência" };
const IS_PB: Cond2 = { op: "eq", var: DECISION, value: "Projeto Básico" };
const ANNEX_ID = "anexo-termo-referencia";

const text = (v: string): Inline2 => ({ t: "text", v });
const variable = (name: string): Inline2 => ({ t: "var", name });
const ANNEX: Inline2 = { t: "xref", target: ANNEX_ID };
/** Nome do documento do Anexo I conforme a decisão registrada. */
const documentName = (tr: string, pb: string): Inline2[] => [{ t: "when", when: IS_TR, then: [text(tr)] }, { t: "when", when: IS_PB, then: [text(pb)] }];
const DOC = documentName("Termo de Referência", "Projeto Básico");
const branchRef = (key: string, when: Cond2, kind: "TR" | "PROJETO_BASICO", role: string, order: number) =>
  ({ key, when, children: [{ t: "docRef", kind, mode: "EXACT_PINNED", role, order }] as TemplateNode2[] });

/** Trecho que cita o documento junto do número do anexo: `antes` + documento + `depois`. */
const mention = (locus: string, before: readonly Inline2[], after: readonly Inline2[]): CandidatePatch => {
  const inline = (doc: readonly Inline2[]): Inline2[] => [...before, ...doc, ...after];
  return { finding: PORT_04_ID, kind: "C_REGRA_CONDICIONAL", locus, ops: [{ op: "replaceInline", flatText: flat(inline([text("Termo de Referência")])), inline: inline(DOC) }] };
};
const flat = (xs: readonly Inline2[]): string => xs.map((x) => (x.t === "text" ? x.v : x.t === "var" ? `{{${x.name}}}` : x.t === "xref" ? `[→${x.target}]` : "")).join("");

const EQUIVALENCE_BEFORE = `Tratando-se de obra ou serviço de engenharia, o objeto é definido pelo projeto básico e pelos demais elementos técnicos que o integram (Anexo [→${ANNEX_ID}]). As referências deste Edital ao Termo de Referência compreendem, nesse caso, o projeto básico e os seus elementos técnicos.`;

export const PORT_04_PATCHES: readonly CandidatePatch[] = [
  {
    finding: PORT_04_ID, kind: "C_REGRA_CONDICIONAL", locus: "Anexo I — título e referência exata ao documento que define o objeto (Termo de Referência ou Projeto Básico)",
    ops: [{
      op: "replaceAnnex", annexId: ANNEX_ID, titleBefore: "TERMO DE REFERÊNCIA", title: documentName("TERMO DE REFERÊNCIA", "PROJETO BÁSICO"),
      children: [{ t: "choice", groupKey: "documento_definicao_objeto", mode: "exactly-one", branches: [
        branchRef("SE_TERMO_DE_REFERENCIA", IS_TR, "TR", "termo-referencia", 1), branchRef("SE_PROJETO_BASICO", IS_PB, "PROJETO_BASICO", "projeto-basico", 2),
      ] }],
    }],
  },
  mention("item 1.1 — objeto", [text("A presente licitação tem por objeto "), variable("processo.objetoCompleto"), text(", conforme especificações, quantitativos e condições estabelecidos no ")], [text(" (Anexo "), ANNEX, text(").")]),
  {
    finding: PORT_04_ID, kind: "C_REGRA_CONDICIONAL", locus: "item 1.1.1 — vale quando o documento do Anexo I é o Projeto Básico; equivalência estendida aos anexos",
    ops: [
      { op: "replaceConditionalGuard", flatText: EQUIVALENCE_BEFORE, before: { op: "in", var: "processo.naturezaObjeto", values: ["obra", "serviço comum de engenharia", "serviço especial de engenharia"] }, after: IS_PB },
      { op: "replaceInline", flatText: EQUIVALENCE_BEFORE, inline: [
        text("Tratando-se de obra ou serviço de engenharia, o objeto é definido pelo Projeto Básico e pelos demais elementos técnicos que o integram (Anexo "), ANNEX,
        text("). As referências deste Edital e dos seus anexos ao Termo de Referência compreendem, nesse caso, o Projeto Básico e os seus elementos técnicos."),
      ] },
    ],
  },
  mention("item 1.2 — documento que integra o Edital", [text("O ")], [text(" (Anexo "), ANNEX, text(") integra este Edital para todos os fins. As especificações técnicas, as quantidades, as unidades de medida, os códigos de catalogação, os prazos, os locais e as condições de execução do objeto são exclusivamente aqueles nele definidos.")]),
  mention("condições de execução e recebimento", [text("As condições de execução, os prazos, os locais e os critérios de recebimento do objeto são os estabelecidos no ")], [text(" (Anexo "), ANNEX, text(") e reproduzidos na minuta do Anexo "), { t: "xref", target: "anexo-contrato" }, text(", e compreendem, em síntese:")]),
  mention("obrigações das partes", [text("As obrigações do contratado e da Administração são as estabelecidas no ")], [text(" (Anexo "), ANNEX, text(") e na minuta do Anexo "), { t: "xref", target: "anexo-contrato" }, text(".")]),
  mention("relação de anexos", [text("Anexo "), ANNEX, text(" — ")], [text(";")]),
  mention("Anexo da proposta — prazos e locais", [text("O objeto será executado nos prazos, nos locais e nas condições estabelecidos no ")], [text(" (Anexo "), ANNEX, text(" do Edital).")]),
  mention("minuta da Ata de Registro de Preços — objeto", [text("Esta Ata tem por objeto o registro de preços para eventual "), variable("processo.objetoCompleto"), text(", conforme as especificações do ")], [text(" (Anexo "), ANNEX, text(" do Edital), que a integra independentemente de transcrição.")]),
  {
    finding: PORT_04_ID, kind: "D_CATALOGO_MAPEAMENTO", locus: "Mapeamento — tipos de condição do documento que define o objeto",
    ops: [{ op: "declareConditionType", key: "SE_TERMO_DE_REFERENCIA", when: IS_TR }, { op: "declareConditionType", key: "SE_PROJETO_BASICO", when: IS_PB }],
  },
];

export function port04PatchSet(base: ModelPackage): PatchSet {
  return {
    patchSetId: `${PORT_04_ID}/${base.slug}`, baseModelKey: base.modelKey, baseSourceLogicalVersion: base.provenance.sourceLogicalVersion,
    baseSemanticHash: base.report.astSemanticHash, patches: PORT_04_PATCHES,
  };
}

/** Deriva as três candidatas PORT-04 das DR01 informadas no registro. Fail-closed (base exata; patches exatos). */
export function derivePort04Candidates(registry: readonly ModelPackage[]): readonly ModelPackage[] {
  return Object.freeze(PORT_04_MODEL_KEYS.map((modelKey) => {
    const base = registry.find((p) => p.modelKey === modelKey && p.provenance.sourceLogicalVersion === PORT_04_BASE_VERSION);
    if (!base) throw new Error(`${PORT_04_ID}: pacote-base ausente ${modelKey} ${PORT_04_BASE_VERSION}`);
    return derivePatchedCandidate(base, port04PatchSet(base), { missionId: PORT_04_ID, suffix: PORT_04_SUFFIX, catalogSuffixReplaces: DR01_SUFFIX, label: "candidata PORT-04", legalPendingNote: PORT_04_LEGAL_PENDING_NOTE });
  }));
}
