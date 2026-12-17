/**
 * CD-PROG-01 (HOM-INTEGRATED-FAST-02-REMEDIATION, P1-A) — candidata da Instrução da Contratação Direta FIEL AOS FATOS REGISTRADOS.
 *
 * Problema (reproduzido na homologação sobre a minuta r1, sem fornecedor/pesquisa/habilitação/atos registrados): parágrafos ESTÁTICOS
 * da AST afirmavam fatos não comprovados — consultas CEIS/CNEP realizadas "sem sanção" e certidões emitidas (5.2), declarações
 * prestadas (5.3), habilitação comprovada com documentos válidos (5.1), compatibilidade orçamentária (4.1) e de preço (7.1) — e o
 * bloco 8.2 lia como ato de autorização já praticado.
 *
 * Correção (somente redação; nenhum motor, variável, decisão ou ato novo): cada afirmação passa a REMETER à fonte autoritativa já
 * governada pelo catálogo — o quadro de habilitação (`cd.quadroHabilitacao`, registro governado do processo), a manifestação da
 * contabilidade (`cd.referenciaDisponibilidadeOrcamentaria`) e a justificativa de preço (`cd.justificativaPreco`). Sem o registro, a
 * minuta progressiva traz a lacuna explícita da própria variável (`[REVISAR: …]`) — nunca o fato presumido; e a emissão continua
 * exigindo essas fontes (variáveis obrigatórias inalteradas — fail-closed). O 8.2 é identificado como minuta do ato da autoridade.
 *
 * Governança: candidata DERIVADA da DR01 da CD (que deriva da base 1.0.0-draft) por conjunto de patches fail-closed; base, DR01 e a
 * revisão publicada rev1 (1856aad2…) ficam INTACTAS. É CANDIDATA não publicada, com revisão jurídica PENDENTE: fora de presets e da adoção;
 * na allowlist de registro SÓ com destino restrito (org 3 confirmada como homologação sintética — CLOSURE-02) — NÃO fica disponível em nenhum
 * órgão sem atos humanos próprios (registro técnico, aprovação/publicação, vínculo).
 */
import type { CandidatePatch, PatchSet } from "../../domain/institutionalTemplates/candidateDerivation";
import { DR01_SUFFIX, derivePatchedCandidate } from "./docReadiness01Candidates";
import type { ModelPackage } from "./modelPackages";

export const CD_PROG_01_ID = "CD-PROG-01";
/** Sufixo próprio (acrescido à versão DR01): `1.0.0-draft.dr01.cdp1`. */
export const CD_PROG_01_SUFFIX = ".cdp1";
export const CD_PROG_01_LEGAL_PENDING_NOTE =
  "Proposta de redação CD-PROG-01 (fidelidade factual da instrução da Contratação Direta), preparada por curadoria técnica assistida. NÃO revisada por jurídico ou autoridade competente; NÃO aprovada; NÃO promovida; NÃO vinculada.";

const CD_MODEL_KEY = "CD_INSTRUCAO_CONTRATACAO_DIRETA";
/** Base exata: a candidata DR01 da Contratação Direta (a revisão publicada rev1 do órgão sintético é a DR01). */
export const CD_PROG_01_BASE_VERSION = `1.0.0-draft${DR01_SUFFIX}`;

const BEFORE = {
  orcamento: "A despesa é compatível com a previsão de recursos orçamentários e correrá à conta da dotação {{julgamento.dotacaoOrcamentaria}} — Fonte de recursos: {{julgamento.fonteRecursos}}, conforme manifestação do setor de contabilidade {{cd.referenciaDisponibilidadeOrcamentaria}}.",
  habilitacao: "O contratado comprovou os requisitos de habilitação e a qualificação mínima necessária, com os seguintes documentos, válidos na data deste Termo:",
  sancoes: "Foram consultados o Cadastro Nacional de Empresas Inidôneas e Suspensas (CEIS) e o Cadastro Nacional de Empresas Punidas (CNEP), sem registro de sanção que impeça a contratação, e emitidas as certidões de que trata o art. 91, § 4º, da Lei nº 14.133/2021.",
  declaracoes: "O contratado declarou não incorrer nos impedimentos do art. 14 da Lei nº 14.133/2021 e cumprir a reserva de cargos e as demais exigências legais aplicáveis.",
  preco: "O preço contratado, de {{cd.valorContratacao}}, é compatível com o valor estimado na pesquisa de preços e com os praticados pelo mercado, pelas seguintes razões: {{cd.justificativaPreco}}.",
  autorizacao: "Autorização. Com fundamento no {{processo.fundamentoContratacaoDireta}} da Lei nº 14.133/2021, e à vista da instrução acima, AUTORIZO a contratação direta de {{cd.contratadoRazaoSocial}}, para {{processo.objetoResumido}}, no valor de {{cd.valorContratacao}}, observadas as seguintes providências quanto às ressalvas do parecer jurídico: {{cd.atendimentoRessalvas}}.",
} as const;

export const CD_PROG_01_PATCHES: readonly CandidatePatch[] = [
  {
    finding: CD_PROG_01_ID, kind: "B_TEXTO_EXPORTAVEL", locus: "§ 4.1 — previsão orçamentária remetida à manifestação registrada da contabilidade (sem afirmar compatibilidade)",
    ops: [{ op: "replaceInline", flatText: BEFORE.orcamento, inline: [
      { t: "text", v: "Quanto à previsão de recursos orçamentários, a despesa está indicada à conta da dotação " },
      { t: "var", name: "julgamento.dotacaoOrcamentaria" },
      { t: "text", v: " — Fonte de recursos: " },
      { t: "var", name: "julgamento.fonteRecursos" },
      { t: "text", v: ", conforme manifestação do setor de contabilidade " },
      { t: "var", name: "cd.referenciaDisponibilidadeOrcamentaria" },
      { t: "text", v: ", à qual se remete a compatibilidade orçamentária da despesa." },
    ] }],
  },
  {
    finding: CD_PROG_01_ID, kind: "B_TEXTO_EXPORTAVEL", locus: "§ 5.1 — habilitação descrita pelo quadro registrado (sem afirmar comprovação nem validade)",
    ops: [{ op: "replaceInline", flatText: BEFORE.habilitacao, inline: [
      { t: "text", v: "Os documentos de habilitação e de qualificação apresentados pelo contratado são os registrados no quadro a seguir, com o emissor, a verificação, a validade e a situação de cada um conforme registrados no processo:" },
    ] }],
  },
  {
    finding: CD_PROG_01_ID, kind: "B_TEXTO_EXPORTAVEL", locus: "§ 5.2 — consultas CEIS/CNEP e certidões do art. 91, § 4º, somente quando registradas no quadro",
    ops: [{ op: "replaceInline", flatText: BEFORE.sancoes, inline: [
      { t: "text", v: "As consultas ao Cadastro Nacional de Empresas Inidôneas e Suspensas (CEIS) e ao Cadastro Nacional de Empresas Punidas (CNEP) e as certidões de que trata o art. 91, § 4º, da Lei nº 14.133/2021 constam do quadro acima, com a data, a verificação e o resultado registrados; consulta ou certidão não registrada no quadro não se considera realizada nesta instrução." },
    ] }],
  },
  {
    finding: CD_PROG_01_ID, kind: "B_TEXTO_EXPORTAVEL", locus: "§ 5.3 — declarações do contratado somente quando registradas no quadro",
    ops: [{ op: "replaceInline", flatText: BEFORE.declaracoes, inline: [
      { t: "text", v: "As declarações do contratado quanto aos impedimentos do art. 14 da Lei nº 14.133/2021, à reserva de cargos e às demais exigências legais aplicáveis constam do quadro acima, quando apresentadas; declaração não registrada no quadro não se considera prestada nesta instrução." },
    ] }],
  },
  {
    finding: CD_PROG_01_ID, kind: "B_TEXTO_EXPORTAVEL", locus: "§ 7.1 — compatibilidade do preço remetida às razões registradas (sem afirmá-la por si)",
    ops: [{ op: "replaceInline", flatText: BEFORE.preco, inline: [
      { t: "text", v: "Quanto à compatibilidade do preço contratado, de " },
      { t: "var", name: "cd.valorContratacao" },
      { t: "text", v: ", com o valor estimado na pesquisa de preços e com os praticados pelo mercado, registram-se as seguintes razões: " },
      { t: "var", name: "cd.justificativaPreco" },
      { t: "text", v: "." },
    ] }],
  },
  {
    finding: CD_PROG_01_ID, kind: "B_TEXTO_EXPORTAVEL", locus: "§ 8.2 — bloco de autorização identificado como minuta do ato da autoridade (efeito só com a assinatura)",
    ops: [{ op: "replaceInline", flatText: BEFORE.autorizacao, inline: [
      { t: "strong", v: [{ t: "text", v: "Autorização (minuta do ato da autoridade competente — produz efeitos somente com a sua assinatura)." }] },
      { t: "text", v: " Com fundamento no " },
      { t: "var", name: "processo.fundamentoContratacaoDireta" },
      { t: "text", v: " da Lei nº 14.133/2021, e à vista da instrução acima, AUTORIZO a contratação direta de " },
      { t: "var", name: "cd.contratadoRazaoSocial" },
      { t: "text", v: ", para " },
      { t: "var", name: "processo.objetoResumido" },
      { t: "text", v: ", no valor de " },
      { t: "var", name: "cd.valorContratacao" },
      { t: "when", when: { op: "eq", var: "parecer.tipoConclusao", value: "favoravel_com_ressalvas" }, then: [
        { t: "text", v: ", observadas as seguintes providências quanto às ressalvas do parecer jurídico: " },
        { t: "var", name: "cd.atendimentoRessalvas" },
      ] },
      { t: "text", v: "." },
    ] }],
  },
];

export function cdProg01PatchSet(base: ModelPackage): PatchSet {
  return {
    patchSetId: `${CD_PROG_01_ID}/contratacao-direta`,
    baseModelKey: base.modelKey,
    baseSourceLogicalVersion: base.provenance.sourceLogicalVersion,
    baseSemanticHash: base.report.astSemanticHash,
    patches: CD_PROG_01_PATCHES,
  };
}

/** Deriva a candidata CD-PROG-01 da candidata DR01 da CD informada no registro. Fail-closed (base exata; patches exatos). */
export function deriveCdProg01Candidates(registry: readonly ModelPackage[]): readonly ModelPackage[] {
  const base = registry.find((p) => p.modelKey === CD_MODEL_KEY && p.provenance.sourceLogicalVersion === CD_PROG_01_BASE_VERSION);
  if (!base) throw new Error(`${CD_PROG_01_ID}: pacote-base ausente ${CD_MODEL_KEY} ${CD_PROG_01_BASE_VERSION}`);
  return Object.freeze([derivePatchedCandidate(base, cdProg01PatchSet(base), {
    missionId: CD_PROG_01_ID, suffix: CD_PROG_01_SUFFIX, label: "candidata CD-PROG-01", legalPendingNote: CD_PROG_01_LEGAL_PENDING_NOTE,
  })]);
}
