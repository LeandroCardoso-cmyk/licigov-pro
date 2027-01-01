/**
 * DOC-READINESS-01 — revisões CANDIDATAS derivadas das correções jurídico-documentais da DOC-REVIEW-FAST-01 (D02–D07, D12).
 *
 * Estado: PROPOSTAS DE REDAÇÃO pendentes de revisão jurídica/técnica competente. Nada aqui é aprovação jurídica, promoção, binding,
 * publicação interna ou emissão. As revisões anteriores (inclusive a BLL 1.0.1 publicada e a candidata BLL 1.0.2) ficam INTACTAS:
 * cada candidata é derivada por cópia, com conjunto de patches fail-closed (`candidateDerivation.ts`), hash próprio do delta,
 * versão lógica e versão de catálogo próprias e revisão jurídica PENDENTE.
 *
 * Agrupamento por causa comum (LICIGOV-FAST): o núcleo compartilhado dos seis editais recebe UM conjunto de patches (D06 + D07),
 * aplicado identicamente a cada edital — não seis redações independentes.
 *
 * Fora daqui, por não terem texto exportável na AST compilada (só existem em notas/controles da fonte congelada, que não é versionada):
 * D01 (nota do DFD §6 / controle G.2) e D03 (nota do TR §8). Suas redações propostas estão no pacote de revisão humana
 * (docs/audits/DOC_READINESS_01_LEGAL_REVIEW_PACKAGE.md); a D03 recebe, aqui, apenas o ajuste da descrição de catálogo do campo de
 * forma de seleção do TR (classe D), sem enquadrar modalidade automaticamente.
 */
import {
  applyPatchSet, patchSetSha256,
  type CandidatePatch, type PatchSet,
} from "../../domain/institutionalTemplates/candidateDerivation";
import type { TemplateNode2 } from "../../domain/institutionalTemplates/ast2";
import type { LegalReviewRepresentation } from "../../domain/institutionalTemplates/legalReviewStatus";
import type { MasterMapping } from "../../domain/institutionalTemplates/masterCompiler";
import type { ModelRules } from "../../domain/institutionalTemplates/modelRules";
import { revisionSemanticHash, templateHash } from "../../domain/institutionalTemplates/semanticHash";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates/variableCatalog2";
import type { ModelPackage } from "./modelPackages";

export const DOC_READINESS_01_ID = "DOC-READINESS-01";
/** Sufixo da versão lógica/catálogo das candidatas desta missão. */
export const DR01_SUFFIX = ".dr01";
export const DR01_LEGAL_PENDING_NOTE =
  "Proposta de redação DOC-READINESS-01 (correções DOC-REVIEW-FAST-01), preparada por curadoria técnica assistida. NÃO revisada por jurídico, engenharia ou autoridade competente; NÃO aprovada; NÃO promovida.";

// ───────────────────────────── núcleo comum dos seis editais (D06 + D07) ─────────────────────────────

/** Única diferença textual do núcleo entre editais eletrônicos e presenciais: a frase sobre dados cadastrais (plataforma × cadastros públicos). */
const CADASTRO_SENTENCE = {
  eletronica: "Os dados cadastrais da plataforma e de cadastros públicos são meramente indicativos.",
  presencial: "Os dados de cadastros públicos são meramente indicativos.",
} as const;
export type EditalForm = keyof typeof CADASTRO_SENTENCE;

const sedeParagraphFlat = (f: EditalForm) =>
  `A localização da sede é condição de participação e será verificada pelo ato constitutivo vigente do licitante. ${CADASTRO_SENTENCE[f]} Constatada dúvida, o licitante será ouvido em diligência antes de qualquer decisão.`;

/** Parágrafo nível 2 com remissão ESTRUTURAL ao item-âncora do tratamento regional (renderiza o número efetivo, ex.: "7.7"). */
export interface XrefText { readonly before: string; readonly after: string }
const ANCHOR_REGIONAL = "edital.item.7-10";
const para2Xref = (x: XrefText): TemplateNode2 => ({
  t: "paragraph", numbered: true, level: 2,
  inline: [{ t: "text", v: x.before }, { t: "xref", target: ANCHOR_REGIONAL }, { t: "text", v: x.after }],
});

export const d06PrioridadeSede = (f: EditalForm): XrefText => ({
  before: "A localização da sede será verificada exclusivamente para a fruição da prioridade, pelo ato constitutivo vigente do licitante, e não constitui condição de participação: licitantes sediados fora do âmbito definido no item ",
  after: ` participam do certame em igualdade de condições, apenas sem o benefício. ${CADASTRO_SENTENCE[f]} Constatada dúvida, o licitante será ouvido em diligência antes de qualquer decisão sobre o benefício.`,
});
export const d06ExclusividadeSede = (f: EditalForm): XrefText => ({
  before: "Somente nesta hipótese de exclusividade, que depende do fundamento jurídico próprio indicado no item ",
  after: ` e da justificativa constante do processo, a localização da sede é condição de participação e será verificada pelo ato constitutivo vigente do licitante. ${CADASTRO_SENTENCE[f]} Constatada dúvida, o licitante será ouvido em diligência antes de qualquer decisão.`,
});

const D07_BEFORE = "Os benefícios não se aplicam ao item ou lote cujo valor estimado seja superior à receita bruta máxima admitida para fins de enquadramento como empresa de pequeno porte.";
export const D07_AFTER =
  "Os benefícios não se aplicam: (i) na aquisição de bens ou na contratação de serviços em geral, ao item cujo valor estimado seja superior à receita bruta máxima admitida para fins de enquadramento como empresa de pequeno porte; (ii) na contratação de obras e serviços de engenharia, quando o valor estimado da licitação for superior a esse limite. Nas contratações com prazo de vigência superior a 1 (um) ano, considera-se o valor anual do contrato na aplicação desses limites e do limite do item anterior (art. 4º, §§ 1º a 3º, da Lei nº 14.133/2021).";

export const editalSharedCorePatches = (f: EditalForm): readonly CandidatePatch[] => Object.freeze([
  {
    finding: "D06", kind: "C_REGRA_CONDICIONAL",
    locus: "§ 7.10 (tratamento local ou regional) — núcleo comum dos seis editais",
    ops: [
      { op: "removeParagraph", flatText: sedeParagraphFlat(f) },
      { op: "appendToChoiceBranch", groupKey: "regional", branchKey: "SE_PRIORIDADE_REGIONAL", node: para2Xref(d06PrioridadeSede(f)) },
      { op: "appendToChoiceBranch", groupKey: "regional", branchKey: "SE_EXCLUSIVIDADE_REGIONAL", node: para2Xref(d06ExclusividadeSede(f)) },
    ],
  },
  {
    finding: "D07", kind: "B_TEXTO_EXPORTAVEL",
    locus: "§ 7.4 (limite de aplicação dos benefícios ME/EPP) — núcleo comum dos seis editais",
    ops: [{ op: "replaceString", target: "ast", before: D07_BEFORE, after: D07_AFTER }],
  },
]);

// ───────────────────────────── planejamento: Pesquisa (D02), TR (D03/D04), PB (D05) ─────────────────────────────

const D02_BEFORE = "Cada orçamento identifica o fornecedor (razão social e CNPJ), a data, o responsável pela emissão, o preço unitário e o total por item, e as condições comerciais.";
export const D02_AFTER = "Cada orçamento identifica o fornecedor (nome ou razão social e número de inscrição no CPF ou no CNPJ, conforme se trate de pessoa física ou jurídica, observados os requisitos do objeto), a data, o responsável pela emissão, o preço unitário e o total por item, e as condições comerciais.";
const D02_HEADER_BEFORE = "Fonte (órgão, contrato ou ata; sítio; fornecedor e CNPJ)";
const D02_HEADER_AFTER = "Fonte (órgão, contrato ou ata; sítio; fornecedor e CPF/CNPJ)";

const PESQUISA_PATCHES: readonly CandidatePatch[] = [
  {
    finding: "D02", kind: "B_TEXTO_EXPORTAVEL", locus: "§ 4.4 (pesquisa direta com fornecedores — identificação do orçamento)",
    ops: [{ op: "replaceString", target: "ast", before: D02_BEFORE, after: D02_AFTER }],
  },
  {
    finding: "D02", kind: "D_CATALOGO_MAPEAMENTO", locus: "Quadro de fontes — cabeçalho da coluna \"Fonte\" (AST, catálogo e mapeamento)",
    ops: [
      { op: "replaceString", target: "ast", before: D02_HEADER_BEFORE, after: D02_HEADER_AFTER },
      { op: "replaceString", target: "catalog", before: D02_HEADER_BEFORE, after: D02_HEADER_AFTER },
      { op: "replaceString", target: "mapping", before: D02_HEADER_BEFORE, after: D02_HEADER_AFTER },
    ],
  },
];

const D04_BEFORE = " A vigência não será prorrogada, salvo nas hipóteses de prorrogação de prazo de execução previstas em lei.";
export const D04_AFTER =
  " Não se tratando de serviço ou fornecimento contínuo, a vigência não será renovada. Na contratação que previr a conclusão de escopo predefinido, o prazo de vigência será automaticamente prorrogado quando o objeto não for concluído no período firmado no contrato (art. 111 da Lei nº 14.133/2021); se a não conclusão decorrer de culpa do contratado, este será constituído em mora, com aplicação das sanções administrativas cabíveis, podendo a Administração optar pela extinção do contrato e adotar as medidas admitidas em lei para a continuidade da execução. Ficam ressalvadas as demais hipóteses de prorrogação previstas em lei.";
const D03_DESC_BEFORE =
  "Forma de seleção do fornecedor — valores controlados do mestre: licitação na modalidade pregão | concorrência | contratação direta por dispensa/inexigibilidade com o fundamento (PENDENTE: conjunto fechado) [TR/PB; FORMA_SELECAO_FORNECEDOR]";
const D03_DESC_AFTER =
  "Forma de seleção do fornecedor — valores controlados do mestre: licitação na modalidade pregão | concorrência | contratação direta por dispensa/inexigibilidade com o fundamento (PENDENTE: conjunto fechado). Enquadramento por decisão humana conforme a classificação do objeto: pregão sempre que o objeto — inclusive serviço comum de engenharia (art. 6º, XXI, a) — tiver padrões de desempenho e qualidade objetivamente definíveis (art. 29); não aplicável a obras, a serviços especiais de engenharia e a serviços técnicos especializados predominantemente intelectuais (art. 29, parágrafo único). Regra municipal não afasta o art. 29. [TR/PB; FORMA_SELECAO_FORNECEDOR]";

const TR_PATCHES: readonly CandidatePatch[] = [
  {
    finding: "D04", kind: "B_TEXTO_EXPORTAVEL", locus: "§ 1.5 (prorrogação — ramo não contínuo)",
    ops: [{ op: "replaceString", target: "ast", before: D04_BEFORE, after: D04_AFTER }],
  },
  {
    finding: "D03", kind: "D_CATALOGO_MAPEAMENTO", locus: "Catálogo — julgamento.formaSelecaoFornecedor (orientação do campo; a nota §8 da fonte segue no pacote humano)",
    ops: [{ op: "replaceString", target: "catalog", before: D03_DESC_BEFORE, after: D03_DESC_AFTER }],
  },
];

const D05_BEFORE = ", observado o art. 46 da Lei nº 14.133/2021.";
export const D05_AFTER =
  ". Os serviços que dependam do projeto executivo somente serão iniciados após a conclusão e a aprovação, pela Administração, do projeto executivo correspondente, sendo vedada a realização de obras e serviços de engenharia sem projeto executivo, ressalvada a hipótese do § 3º do art. 18, devidamente demonstrada no processo (art. 46, § 1º, da Lei nº 14.133/2021).";
const D05_DESC_BEFORE =
  "Quem desenvolve o projeto executivo e quando (Administração antes da ordem de serviço, ou contratado concomitantemente com aprovação da fiscalização) [PB — responsável técnico; FORMA_PROJETO_EXECUTIVO]";
const D05_DESC_AFTER =
  "Quem desenvolve o projeto executivo e quando (Administração ou contratado), sempre concluído e aprovado antes da execução dos serviços que dele dependam (art. 46, § 1º); exceção somente na hipótese do art. 18, § 3º, demonstrada no processo — decisão de engenharia e jurídica, nunca presumida [PB — responsável técnico; FORMA_PROJETO_EXECUTIVO]";

const PB_PATCHES: readonly CandidatePatch[] = [
  {
    finding: "D05", kind: "B_TEXTO_EXPORTAVEL", locus: "Introdução — desenvolvimento posterior do projeto executivo (ramo decisao.projetoExecutivoPosterior)",
    ops: [{ op: "replaceString", target: "ast", before: D05_BEFORE, after: D05_AFTER }],
  },
  {
    finding: "D05", kind: "D_CATALOGO_MAPEAMENTO", locus: "Catálogo — pb.formaProjetoExecutivo (remove a sugestão de concomitância genérica)",
    ops: [{ op: "replaceString", target: "catalog", before: D05_DESC_BEFORE, after: D05_DESC_AFTER }],
  },
];

// ───────────────────────────── Contratação Direta (D12) ─────────────────────────────

const D12_BEFORE =
  ". A contratação limita-se aos bens necessários ao atendimento da situação e às parcelas de obras e serviços que possam ser concluídas no prazo máximo de 1 (um) ano, contado da ocorrência, vedadas a prorrogação do contrato e a recontratação da mesma empresa com base nessa hipótese. As providências para a conclusão do processo licitatório são as seguintes: ";
export const D12_AFTER =
  ". A contratação limita-se aos bens necessários ao atendimento da situação e às parcelas de obras e serviços que possam ser concluídas no prazo máximo de 1 (um) ano, contado da ocorrência, vedadas a prorrogação do contrato e a recontratação de empresa já contratada com base nesta hipótese para a mesma situação emergencial ou calamitosa além desse prazo máximo, nos termos da interpretação fixada pelo Supremo Tribunal Federal na ADI 6890; a vedação não impede a participação da empresa em licitação posterior nem sua contratação por fundamento legal distinto, inclusive outra situação emergencial ou calamitosa efetivamente caracterizada, observados, na instrução correspondente, os pressupostos legais próprios, sem prejuízo do controle de abusos e ilegalidades. As providências para a conclusão do processo licitatório são as seguintes: ";

const CD_PATCHES: readonly CandidatePatch[] = [
  {
    finding: "D12", kind: "B_TEXTO_EXPORTAVEL", locus: "§ 9.1 — dispensa por emergência ou calamidade (art. 75, VIII)",
    ops: [{ op: "replaceString", target: "ast", before: D12_BEFORE, after: D12_AFTER }],
  },
];

// ───────────────── VER-01/Q13 — remissões a itens condicionais (correção editorial inequívoca) ─────────────────
// O próprio texto já qualifica a remissão ("quando este estiver previsto" / "quando previsto"): a correção apenas protege o trecho com a
// MESMA condição do alvo (`when` inline), sem decisão jurídica nova. Sem a decisão, o trecho some; com ela, a remissão é renderizada.

const Q13_COMPRASGOV_BEFORE =
  "O credenciamento no SICAF não constitui requisito de habilitação. Os registros do SICAF poderão ser utilizados para a verificação dos documentos da Seção [→edital.secao.17], na forma do item [→edital.item.17-1-8], quando este estiver previsto.";
const Q13_PRESENCIAL_BEFORE =
  "A proposta e os documentos de habilitação serão apresentados exclusivamente nos envelopes do item [→edital.item.9-1]. Não serão considerados propostas ou documentos encaminhados por correio eletrônico, por via postal ou por qualquer outro meio, ressalvado o protocolo antecipado do item [→edital.item.9-1-1], quando previsto.";

const Q13_PATCHES: Readonly<Record<string, readonly CandidatePatch[]>> = {
  "edital-pregao-eletronico-comprasgov": [{
    finding: "VER01-Q13", kind: "C_REGRA_CONDICIONAL", locus: "Seção 17 — remissão ao item 17.1.8 (registro cadastral), protegida por decisao.aceitaRegistroCadastral",
    ops: [{ op: "replaceInline", flatText: Q13_COMPRASGOV_BEFORE, inline: [
      { t: "text", v: "O credenciamento no SICAF não constitui requisito de habilitação. Os registros do SICAF poderão ser utilizados para a verificação dos documentos da Seção " },
      { t: "xref", target: "edital.secao.17" },
      { t: "when", when: { op: "eq", var: "decisao.aceitaRegistroCadastral", value: true }, then: [{ t: "text", v: ", na forma do item " }, { t: "xref", target: "edital.item.17-1-8" }] },
      { t: "text", v: "." },
    ] }],
  }],
  "edital-pregao-presencial": [{
    finding: "VER01-Q13", kind: "C_REGRA_CONDICIONAL", locus: "Seção 9 — ressalva do protocolo antecipado (item 9.1.1), protegida por decisao.protocoloAntecipado",
    ops: [{ op: "replaceInline", flatText: Q13_PRESENCIAL_BEFORE, inline: [
      { t: "text", v: "A proposta e os documentos de habilitação serão apresentados exclusivamente nos envelopes do item " },
      { t: "xref", target: "edital.item.9-1" },
      { t: "text", v: ". Não serão considerados propostas ou documentos encaminhados por correio eletrônico, por via postal ou por qualquer outro meio" },
      { t: "when", when: { op: "eq", var: "decisao.protocoloAntecipado", value: true }, then: [{ t: "text", v: ", ressalvado o protocolo antecipado do item " }, { t: "xref", target: "edital.item.9-1-1" }] },
      { t: "text", v: "." },
    ] }],
  }],
};

// ───────────────────────────── derivação ─────────────────────────────

export interface Dr01Target {
  readonly slug: string;
  readonly modelKey: string;
  readonly baseSourceLogicalVersion: string;
  readonly patches: readonly CandidatePatch[];
}

const EDITAIS: readonly [string, string, string, EditalForm][] = [
  ["edital-pregao-eletronico-bll", "EDITAL_PREGAO_ELETRONICO_BLL", "1.0.2-draft", "eletronica"],
  ["edital-pregao-eletronico-comprasgov", "EDITAL_PREGAO_ELETRONICO_COMPRASGOV", "1.0.0-draft", "eletronica"],
  ["edital-pregao-presencial", "EDITAL_PREGAO_PRESENCIAL", "1.0.0-draft", "presencial"],
  ["edital-concorrencia-eletronica-bll", "EDITAL_CONCORRENCIA_ELETRONICA_BLL", "1.0.1-draft", "eletronica"],
  ["edital-concorrencia-eletronica-comprasgov", "EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV", "1.0.1-draft", "eletronica"],
  ["edital-concorrencia-presencial", "EDITAL_CONCORRENCIA_PRESENCIAL", "1.0.1-draft", "presencial"],
];

/** Alvos da missão. A BLL deriva da candidata 1.0.2 (não promovida): promover a DR01 implicaria aceitar também o delta da 1.0.2. */
export const DR01_TARGETS: readonly Dr01Target[] = Object.freeze([
  ...EDITAIS.map(([slug, modelKey, v, f]) => ({ slug, modelKey, baseSourceLogicalVersion: v, patches: [...editalSharedCorePatches(f), ...(Q13_PATCHES[slug] ?? [])] })),
  { slug: "pesquisa-precos", modelKey: "PP_PESQUISA_PRECOS", baseSourceLogicalVersion: "1.0.0-draft", patches: PESQUISA_PATCHES },
  { slug: "tr-bens-servicos", modelKey: "TR_TERMO_REFERENCIA_BENS_SERVICOS", baseSourceLogicalVersion: "1.0.0-draft", patches: TR_PATCHES },
  { slug: "projeto-basico", modelKey: "PB_PROJETO_BASICO_ENGENHARIA", baseSourceLogicalVersion: "1.0.0-draft", patches: PB_PATCHES },
  { slug: "contratacao-direta", modelKey: "CD_INSTRUCAO_CONTRATACAO_DIRETA", baseSourceLogicalVersion: "1.0.0-draft", patches: CD_PATCHES },
]);

export function patchSetFor(t: Dr01Target, base: ModelPackage): PatchSet {
  return {
    patchSetId: `${DOC_READINESS_01_ID}/${t.slug}`,
    baseModelKey: base.modelKey,
    baseSourceLogicalVersion: base.provenance.sourceLogicalVersion,
    baseSemanticHash: base.report.astSemanticHash,
    patches: t.patches,
  };
}

/** Deriva a candidata DR01 de um pacote-base. Recusa (lança) se qualquer patch não se aplicar exatamente — nada parcial. */
export function deriveDr01Candidate(t: Dr01Target, base: ModelPackage): ModelPackage {
  if (base.modelKey !== t.modelKey || base.provenance.sourceLogicalVersion !== t.baseSourceLogicalVersion || base.slug !== t.slug) {
    throw new Error(`${DOC_READINESS_01_ID}: base inesperada para ${t.slug} (${base.modelKey} ${base.provenance.sourceLogicalVersion})`);
  }
  return derivePatchedCandidate(base, patchSetFor(t, base), {
    missionId: DOC_READINESS_01_ID, suffix: DR01_SUFFIX, label: "candidata DR01", legalPendingNote: DR01_LEGAL_PENDING_NOTE,
  });
}

/** Identidade da missão que deriva uma candidata por conjunto de patches (sufixo de versão, rótulo e nota de revisão pendente). */
export interface CandidateDerivationMission {
  readonly missionId: string;
  readonly suffix: string;
  /** Final da versão de catálogo da base que o sufixo SUBSTITUI (padrão: acrescenta). A cadeia completa fica sempre em `derivedFrom`. */
  readonly catalogSuffixReplaces?: string;
  readonly label: string;
  readonly legalPendingNote: string;
}

/** Limite das colunas de versão de catálogo (`variable_catalog_version`, `catalog_version`): acima dele o modelo não poderia ser registrado. */
const CATALOG_VERSION_MAX = 64;

function catalogVersionFor(base: ModelPackage, m: CandidateDerivationMission): string {
  const replaced = m.catalogSuffixReplaces;
  if (replaced !== undefined && !base.catalog.version.endsWith(replaced)) throw new Error(`${m.missionId}: o catálogo de ${base.slug} não termina em "${replaced}"`);
  const version = `${replaced ? base.catalog.version.slice(0, -replaced.length) : base.catalog.version}${m.suffix}`;
  if (version.length > CATALOG_VERSION_MAX) throw new Error(`${m.missionId}: versão de catálogo com ${version.length} caracteres (máximo ${CATALOG_VERSION_MAX}): ${version}`);
  return version;
}

/**
 * Derivação COMUM de uma candidata por conjunto de patches (DOC-READINESS-01 e missões posteriores, ex.: CD-PROG-01): cópia da base
 * + patches fail-closed, versão lógica/catálogo com sufixo próprio, hash semântico recalculado, procedência com a cadeia `derivedFrom`
 * e revisão jurídica PENDENTE. A base (inclusive uma candidata) nunca é alterada; nada parcial.
 */
export function derivePatchedCandidate(base: ModelPackage, ps: PatchSet, m: CandidateDerivationMission): ModelPackage {
  const r = applyPatchSet({ ast: base.ast, catalog: base.catalog, mapping: base.mapping }, ps);
  if (!r.ok) throw new Error(`${m.missionId}: patches inaplicáveis em ${base.slug}: ${r.issues.join(" | ")}`);
  const sourceLogicalVersion = `${base.provenance.sourceLogicalVersion}${m.suffix}`;
  const catalogVersion = catalogVersionFor(base, m);
  const catalog: VariableCatalog2 = { ...(r.value.catalog as VariableCatalog2), version: catalogVersion };
  const mapping: MasterMapping = { ...(r.value.mapping as MasterMapping), catalogVersion };
  const rules: ModelRules = { ...(base.rules as ModelRules), catalogVersion } as ModelRules;
  const ast = r.value.ast;
  const astSemanticHash = revisionSemanticHash({ ast, variableCatalogVersion: catalogVersion });
  const legalReview: LegalReviewRepresentation = {
    schema: "legal-review/1", modelKey: base.modelKey, sourceLogicalVersion, status: "PENDENTE_REVISAO_JURIDICA",
    inSystemEvidence: null, declaredExternalStatus: null,
    sourceDeclaredStatus: { value: "CANDIDATE_PROPOSAL_PENDING_COMPETENT_REVIEW", evidence: m.legalPendingNote },
  };
  return Object.freeze({
    modelKey: base.modelKey, documentKind: base.documentKind, slug: base.slug, displayName: `${base.displayName} — ${m.label}`,
    declaredScope: base.declaredScope, ast, catalog, mapping, rules,
    provenance: Object.freeze({
      ...base.provenance, sourceLogicalVersion, catalogVersion, mappingSha256: templateHash(mapping),
      // Conteúdo NÃO saiu do compilador do Markdown: compilação da base + conjunto de patches (identidade do delta em derivedFrom).
      compiler: `${base.provenance.compiler}+${m.missionId}-patchset`,
      derivedFrom: Object.freeze({
        sourceLogicalVersion: base.provenance.sourceLogicalVersion, catalogVersion: base.catalog.version, semanticHash: base.report.astSemanticHash,
        patchSetId: ps.patchSetId, patchSetSha256: patchSetSha256(ps), findings: [...new Set(ps.patches.map((p) => p.finding))],
        // Cadeia preservada: a base pode ela mesma ser derivada (BLL 1.0.2 ← 1.0.1).
        baseDerivedFrom: (base.provenance as unknown as { derivedFrom?: unknown }).derivedFrom ?? null,
        note: "Fonte congelada (sourceSha256) inalterada; o conteúdo desta candidata = AST da base + conjunto de patches identificado. Proposta pendente de revisão competente.",
      }),
      status: "CANDIDATE_NOT_PUBLISHED",
    }),
    report: Object.freeze({ astSemanticHash }),
    approvedPackage: base.approvedPackage,
    candidate: true,
    legalReview,
  }) as ModelPackage;
}

/** Deriva todas as candidatas DR01 a partir do registro de pacotes informado (bases localizadas por modelKey + versão lógica exata). */
export function deriveDr01Candidates(registry: readonly ModelPackage[]): readonly ModelPackage[] {
  return Object.freeze(DR01_TARGETS.map((t) => {
    const base = registry.find((p) => p.modelKey === t.modelKey && p.provenance.sourceLogicalVersion === t.baseSourceLogicalVersion);
    if (!base) throw new Error(`${DOC_READINESS_01_ID}: pacote-base ausente ${t.modelKey} ${t.baseSourceLogicalVersion}`);
    return deriveDr01Candidate(t, base);
  }));
}
