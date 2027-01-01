/**
 * MODEL-PORTFOLIO-READINESS-03 — MATRIZ TÉCNICA DE PRONTIDÃO do portfólio de modelos (pura: sem banco, rede, relógio ou escrita).
 *
 * O que é: fotografia AUDITÁVEL derivada do registro real de pacotes (`MODEL_PACKAGES`), dos pinos de distribuição e da allowlist de registro,
 * com a curadoria das pendências humanas e lacunas conhecidas por modelo. Serve à conferência técnica e ao dossiê de decisões; NÃO autoriza nada:
 * nenhum serviço de runtime a consome e "pronto para revisão" ≠ aprovado ≠ distribuído ≠ vinculado num órgão.
 *
 * Cobre a superfície que os pinos não cobrem: as REGRAS governadas (`rules`) ficam fora do hash semântico e do catálogo; aqui o digest delas entra
 * na fotografia, e o teste de deriva acusa qualquer mudança (inclusive nos pacotes distribuídos).
 */
import { MEI01_SUFFIX } from "./meiClauseCandidates";
import { canonicalJson, sha256Hex } from "../../domain/canonicalJson";
import { findRegistrationPin } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { matchesDistributionPin, PLATFORM_DISTRIBUTION_PINS } from "../../domain/institutionalTemplates/distributionEligibility";
import { effectiveLegalReviewStatus } from "../../domain/institutionalTemplates/legalReviewStatus";
import { revisionSemanticHash } from "../../domain/institutionalTemplates/semanticHash";
import { LEGAL_REVIEW_BLOCKED_KINDS } from "../../domain/institutionalTemplates/types";
import type { ModelPackage } from "./modelPackages";

export const PORTFOLIO_READINESS_SCHEMA = "model-portfolio-readiness/1";

export type DecisionOwner = "JURIDICO" | "ENGENHARIA" | "OWNER_PLATAFORMA" | "CURADORIA" | "ORGAO";

/** Decisão humana PENDENTE. Não existe estado "resolvida" aqui de propósito: resolver é ato de pessoa competente, fora deste arquivo. */
export interface PendingDecision {
  readonly id: string;
  readonly owners: readonly DecisionOwner[];
  readonly question: string;
  readonly alternatives: readonly string[];
  /** Onde a decisão está documentada (arquivo + trecho literal conferido em teste). */
  readonly references: readonly { readonly file: string; readonly needle: string }[];
}

const DR01_DOC = "docs/audits/DOC_READINESS_01_LEGAL_REVIEW_PACKAGE.md";
const MEI_DOC = "docs/audits/MEI_DOC_JOURNEY_01_LEGAL_REVIEW.md";
const ACT_DOC = "docs/audits/CONTRACTUAL_OPERATIONAL_FINAL_01_REVIEW_PACKAGE.md";
const ROADMAP_DOC = "docs/audits/MODEL_ENABLEMENT_FAST_01_AVAILABILITY_ROADMAP.md";
const LEGAL_DOC = "docs/audits/DOC_MODELS_LEGAL_REVIEW_PACKAGE_2026-12.md";
const DIST_DOC = "docs/audits/MODEL_ONBOARDING_FAST_01_DISTRIBUTION_MATRIX.md";
const RECON_DOC = "docs/audits/DOC_MODELS_RECONCILIATION_2026-12.md";
const PRESENCIAL_CATALOG = "server/domain/institutionalTemplates/models/edital-pregao-presencial/catalog.v2.json";
const PORT04_DOC = "docs/audits/PORT_04_DOCREF_PB_CLOSURE_01.md";
const MODELS = "server/domain/institutionalTemplates/models";

export const PENDING_DECISIONS: readonly PendingDecision[] = Object.freeze([
  { id: "JUR-05", owners: ["JURIDICO"], question: "Aceitar, ajustar ou rejeitar cada redação proposta: candidatas DR01 (D02 a D07 e D12) e notas D01/D03, uma vez por cláusula compartilhada.",
    alternatives: ["aceitar a redação proposta", "ajustar a redação", "rejeitar e manter a redação da base"], references: [{ file: DR01_DOC, needle: "JUR-05/D01–D07,D12" }] },
  { id: "JUR-REV", owners: ["JURIDICO"], question: "Revisão jurídica do texto integral do modelo, pela ficha própria. Decidir cláusulas específicas não encerra esta revisão.",
    alternatives: ["sem ressalvas", "com ajustes indicados por cláusula", "recusar o modelo"], references: [{ file: LEGAL_DOC, needle: "## 6. Ficha por modelo" }] },
  { id: "JUR-01", owners: ["JURIDICO", "ORGAO"], question: "Existe fundamento para a exclusividade territorial e o ente a adota?",
    alternatives: ["não usar o ramo de exclusividade (só prioridade)", "usar com o fundamento próprio indicado no processo"], references: [{ file: DR01_DOC, needle: "| JUR-01 |" }] },
  { id: "D07-a", owners: ["JURIDICO", "CURADORIA"], question: "Como tratar \"lote\" no limite de benefícios ME/EPP e em que forma (texto único ou condicional)?",
    alternatives: ["manter o texto único por item", "incluir tratamento expresso de lote", "ramo condicional item × lote"], references: [{ file: DR01_DOC, needle: "| D07-a |" }] },
  { id: "JUR-06", owners: ["JURIDICO"], question: "A redação fixa dos itens 1.4/20.2 é adequada e os editais precisam de ramo para adjudicação global?",
    alternatives: ["manter sem ramo global", "criar ramo global em nova revisão candidata", "ajustar a redação de 1.4/20.2"], references: [{ file: ROADMAP_DOC, needle: "JUR-06 (adequação da redação fixa de 1.4/20.2" }] },
  { id: "D12-TESE", owners: ["JURIDICO"], question: "A tese da ADI 6890, no inteiro teor, confirma a redação do ramo emergencial da contratação direta?",
    alternatives: ["confirma", "confirma com ajuste", "não confirma"], references: [{ file: DR01_DOC, needle: "| D12-tese |" }] },
  { id: "ENG-01", owners: ["ENGENHARIA", "JURIDICO"], question: "Em que condições se admite o projeto executivo posterior (D05) e a exceção do art. 18, § 3º?",
    alternatives: ["vedar o ramo de projeto executivo posterior", "admitir faseado, com aprovação prévia de cada etapa", "admitir só na hipótese do art. 18, § 3º demonstrada"], references: [{ file: DR01_DOC, needle: "| ENG-01 |" }] },
  { id: "DOC-D08-D10", owners: ["JURIDICO"], question: "Aceitar as redações c3 dos contratos: divulgação no PNCP (D08), liquidação × pagamento (D09) e coerência com o edital (D10).",
    alternatives: ["aceitar", "ajustar", "recusar e pedir nova redação (a anterior, c2, foi tratada como erro no pacote de revisão)"], references: [{ file: ACT_DOC, needle: "### DOC-D08" }, { file: ACT_DOC, needle: "### DOC-D09" }, { file: ACT_DOC, needle: "### DOC-D10" }] },
  { id: "DOC-D09-PRAZO", owners: ["ORGAO", "JURIDICO"], question: "Há prazo de liquidação próprio do órgão a constar do contrato?",
    alternatives: ["remeter aos documentos da contratação ou regulamento (redação atual)", "criar variável própria com o prazo institucional"], references: [{ file: ACT_DOC, needle: "Prazo de liquidação próprio (DOC-D09)" }] },
  { id: "DOC-D11", owners: ["JURIDICO"], question: "Aceitar no aditivo a divulgação no PNCP (D08) e a separação entre valor inicial atualizado (base do art. 125) e valor vigente (D11).",
    alternatives: ["aceitar", "ajustar"], references: [{ file: ACT_DOC, needle: "### DOC-D11" }] },
  { id: "ACT-D07", owners: ["JURIDICO", "ORGAO"], question: "O número do parecer precisa constar do próprio termo aditivo?",
    alternatives: ["não: vínculo por versão exata no registro de formalização (redação atual)", "sim: exige desenho próprio para não invalidar a versão examinada"], references: [{ file: ACT_DOC, needle: "### ACT-D07" }] },
  { id: "ACT-EXTINCAO-PUB", owners: ["JURIDICO"], question: "Qual o regime de publicidade do termo de extinção (o modelo ainda cita \"extrato deste termo\")?",
    alternatives: ["manter a divulgação por extrato", "alinhar à redação D08 (divulgação do instrumento no PNCP)"], references: [{ file: ACT_DOC, needle: "Publicidade do termo de extinção" }] },
  { id: "ACT-DISPENSA", owners: ["JURIDICO", "ORGAO"], question: "Em que hipóteses a análise jurídica prévia é dispensável no órgão (art. 53, § 5º)?",
    alternatives: ["há ato da autoridade jurídica máxima definindo as hipóteses", "não há ato: o parecer é exigido em todo termo"], references: [{ file: ACT_DOC, needle: "Hipóteses de dispensa da análise jurídica (art. 53, § 5º)" }] },
  { id: "ACT-INDICE", owners: ["OWNER_PLATAFORMA", "JURIDICO"], question: "Qual a fonte oficial da série do índice e quem responde pelo cálculo do reajuste por apostila? Índice e data-base já são campos governados.",
    alternatives: ["integrar série oficial com cálculo rastreável", "aceitar percentual informado por pessoa, com memória de cálculo anexa", "manter o reajuste por apostila bloqueado"], references: [{ file: LEGAL_DOC, needle: "não há série oficial integrada" }, { file: `${MODELS}/termo-apostilamento/catalog.v2.json`, needle: "PENDÊNCIA BLOQUEANTE para produção" }] },
  { id: "ARP-SRP", owners: ["JURIDICO", "ORGAO"], question: "No registro de preços do órgão a formalização exige Ata ou a prática de contrato sem ata é admissível? Se a Ata for exigível: pode vir de contratação direta, admite adesão (e em que prazo) e qual o marco para assinatura?",
    alternatives: ["Ata exigível: revisar o pacote antes de qualquer promoção", "contrato sem ata admissível: a Ata segue fora do catálogo"], references: [{ file: LEGAL_DOC, needle: "SRP_WITHOUT_ATA_LOCAL_PRACTICE" }] },
  { id: "ACERVO", owners: ["CURADORIA", "OWNER_PLATAFORMA"], question: "Levar as notas internas corrigidas à fonte congelada, em nova versão do Modelo-Mestre?",
    alternatives: ["gerar nova versão da fonte", "manter a fonte e conservar o delta só por conjunto de patches"], references: [{ file: DR01_DOC, needle: "| ACERVO |" }] },
  { id: "OWN-01", owners: ["OWNER_PLATAFORMA"], question: "O delta da BLL 1.0.2 (dados de publicação diferidos) é aceito? A DR01 da BLL depende dele.",
    alternatives: ["aceitar 1.0.2 e seguir para a DR01", "manter só a 1.0.1", "derivar as correções diretamente da 1.0.1 em nova candidata"], references: [{ file: DR01_DOC, needle: "Promover a DR01 da BLL implica aceitar o delta da 1.0.2" }] },
  { id: "OWN-02", owners: ["OWNER_PLATAFORMA", "ORGAO"], question: "Registrar a candidata num órgão sintético autorizado e, depois, publicar e vincular internamente?",
    alternatives: ["autorizar o registro como rascunho", "aguardar a revisão jurídica"], references: [{ file: ROADMAP_DOC, needle: "OWN-02 (registro/publicação/binding das candidatas)" }] },
  { id: "OWN-DIST", owners: ["OWNER_PLATAFORMA"], question: "Incluir o modelo na distribuição da plataforma (novo pino exato, em entrega própria)?",
    alternatives: ["incluir por lote, por família", "incluir individualmente", "não incluir agora"], references: [{ file: DIST_DOC, needle: "## 4. Ato futuro para incluir um pacote" }] },
  { id: "MEI-01", owners: ["JURIDICO"], question: "Aceitar, ajustar ou rejeitar a cláusula de participação exclusiva de MEI (LC nº 123/2006, art. 48, IV) proposta para os Editais?",
    alternatives: ["aceitar a redação proposta", "ajustar a redação", "rejeitar e manter só a exclusividade de ME/EPP"], references: [{ file: MEI_DOC, needle: "**MEI-01 (redação):**" }] },
  { id: "PORT-01", owners: ["CURADORIA", "JURIDICO"], question: "No presencial, o protocolo antecipado dos envelopes pode terminar no mesmo dia da sessão?",
    alternatives: ["exigir dia anterior (regra atual da Concorrência Presencial) também no Pregão Presencial", "admitir o mesmo dia, como sugere o catálogo da própria Concorrência (\"Anterior ou igual à abertura\"), e ajustar a regra dela", "comparar data e hora (depende do motor de regras)"],
    references: [{ file: PRESENCIAL_CATALOG, needle: "Anterior à data/horário da sessão" }, { file: `${MODELS}/edital-concorrencia-presencial/rules.json`, needle: "R_PROTOCOLO_ANTECIPADO_ANTES_DA_SESSAO" }] },
  { id: "PORT-02", owners: ["CURADORIA", "JURIDICO", "OWNER_PLATAFORMA"], question: "Como impedir que um edital de Pregão sirva a obra, serviço especial de engenharia ou serviço técnico especializado de natureza predominantemente intelectual (art. 29, parágrafo único)?",
    alternatives: ["nova revisão candidata dos três editais com a natureza do objeto no catálogo e regra governada", "checagem comum no motor pela natureza governada do processo", "manter como orientação e decisão humana da modalidade"],
    references: [{ file: `${MODELS}/edital-concorrencia-presencial/rules.json`, needle: "R_NATUREZA_OBJETO_COMUM_VEDADA" }] },
  { id: "PORT-03", owners: ["JURIDICO", "CURADORIA"], question: "O Pregão Presencial deve perguntar e vedar transferência voluntária da União, como faz a Concorrência Presencial?",
    alternatives: ["levar a mesma decisão e regra a uma nova revisão candidata", "manter a diferença, com justificativa registrada"],
    references: [{ file: `${MODELS}/edital-concorrencia-presencial/rules.json`, needle: "R_PRESENCIAL_VEDADO_RECURSOS_UNIAO" }] },
  { id: "PORT-04", owners: ["CURADORIA", "JURIDICO", "ENGENHARIA"], question: "Como a Concorrência de obra deve citar o Projeto Básico no Anexo I (o item 1.1.1 o prevê, mas a referência exata do anexo só aceita Termo de Referência)?",
    alternatives: ["nova revisão candidata com Anexo I condicional, após o motor aceitar referência condicional", "modelo próprio de concorrência para obras", "restringir por regra os modelos atuais a bens e serviços especiais"],
    references: [{ file: `${MODELS}/edital-concorrencia-presencial/rules.json`, needle: "R_DOC_DEFINICAO_OBRA_EXIGE_PB" }] },
  { id: "PORT-04-REV", owners: ["JURIDICO", "ENGENHARIA"], question: "Aceitar a redação PORT-04 das Concorrências: Anexo I como Termo de Referência ou Projeto Básico conforme a decisão do processo, e item 1.1.1 estendendo aos anexos a equivalência das menções genéricas ao Termo de Referência?",
    alternatives: ["aceitar a redação proposta", "ajustar e trocar também as menções genéricas, uma a uma", "recusar e adotar outra alternativa de PORT-04"],
    references: [{ file: PORT04_DOC, needle: "## 6. O que a revisão humana precisa decidir" }] },
  { id: "PORT-05", owners: ["CURADORIA", "JURIDICO", "ENGENHARIA"], question: "A instrução da contratação direta deve citar o Projeto Básico quando o objeto for obra ou serviço de engenharia?",
    alternatives: ["variante de catálogo com a citação do Projeto Básico", "manter o Termo de Referência só para obra ou serviço comum de engenharia na hipótese do art. 18, § 3º, demonstrada no estudo técnico"], references: [{ file: RECON_DOC, needle: "o catálogo da Direta ainda cita o TR" }] },
  { id: "PORT-06", owners: ["CURADORIA", "ENGENHARIA", "JURIDICO"], question: "O Termo de Referência de bens e serviços pode servir a serviço especial de engenharia? Hoje só recusa obra, enquanto as Concorrências exigem Projeto Básico para os dois.",
    alternatives: ["estender a recusa a serviço especial de engenharia (altera regra de modelo distribuído)", "manter, com justificativa registrada"],
    references: [{ file: `${MODELS}/tr-bens-servicos/rules.json`, needle: "R_TR_BENS_SERVICOS_NAO_APLICA_A_OBRA" }, { file: `${MODELS}/edital-concorrencia-presencial/rules.json`, needle: "R_DOC_DEFINICAO_OBRA_EXIGE_PB" }] },
]);

/** Lacunas TÉCNICAS conhecidas (não são decisões): o que falta construir e de quem depende. */
export const TECHNICAL_GAPS = Object.freeze({
  "GAP-DOCREF-CONDICIONAL": "Para obra, o item 1.1.1 diz que o Anexo I é o projeto básico, mas o anexo tem título e referência exata só de Termo de Referência: o Projeto Básico oficial não pode ser citado. Resolvida nas revisões candidatas `.port04`, com a referência condicional do motor comum; permanece em todas as versões anteriores, que não foram alteradas.",
  "GAP-NATUREZA-PREGAO": "O catálogo do edital não declara `processo.naturezaObjeto`; nenhuma regra governada pode recusar obra.",
  "GAP-PB-NA-DIRETA": "O catálogo da instrução da contratação direta cita só o Termo de Referência.",
  "GAP-SERIE-INDICE": "Não há série oficial do índice nem cálculo da variação: o percentual do reajuste por apostila não pode ser digitado como se fosse calculado. A ficha F.17 mantém a produção bloqueada.",
} as const);
export type TechnicalGap = keyof typeof TECHNICAL_GAPS;

export type PortfolioFamily =
  | "PLANEJAMENTO" | "EDITAL_PREGAO" | "EDITAL_CONCORRENCIA" | "CONTRATACAO_DIRETA" | "CONTRATO" | "TERMO_CONTRATUAL" | "PARECER" | "REGISTRO_DE_PRECOS";

interface Curation { readonly family: PortfolioFamily; readonly decisions: readonly string[]; readonly gaps: readonly TechnicalGap[] }

/**
 * Lacuna fechada por uma revisão candidata específica: nela, a lacuna sai e a decisão de origem dá lugar à revisão humana da redação proposta. As
 * versões anteriores conservam a lacuna e a decisão de origem, inclusive quando viram base preservada (o defeito continua no texto delas).
 */
interface GapResolution { readonly gap: TechnicalGap; readonly decision: string; readonly resolvedBy: (version: string) => boolean; readonly review: string }
const GAP_RESOLUTIONS: readonly GapResolution[] = Object.freeze([
  { gap: "GAP-DOCREF-CONDICIONAL", decision: "PORT-04", resolvedBy: (v: string) => /\.port04(\.|$)/.test(v), review: "PORT-04-REV" },
]);
function curationFor(cur: Curation, version: string, preservedBase: boolean): Pick<Curation, "decisions" | "gaps"> {
  const applicable = GAP_RESOLUTIONS.filter((r) => cur.gaps.includes(r.gap));
  const closed = applicable.filter((r) => r.resolvedBy(version));
  if (preservedBase) {
    const open = applicable.filter((r) => !r.resolvedBy(version));
    return { decisions: open.map((r) => r.decision), gaps: open.map((r) => r.gap) };
  }
  return {
    decisions: cur.decisions.map((d) => closed.find((r) => r.decision === d)?.review ?? d),
    gaps: cur.gaps.filter((g) => !closed.some((r) => r.gap === g)),
  };
}

const EDITAL_COMMON = ["JUR-REV", "JUR-05", "JUR-01", "D07-a", "JUR-06"] as const;
/** Curadoria por modelo: pendências do CONTEÚDO vigente da linha. Modelo novo sem curadoria ⇒ a derivação lança (nunca "sem pendências" por omissão). */
const CURATION: Readonly<Record<string, Curation>> = Object.freeze({
  DFD_FORMALIZACAO_DEMANDA: { family: "PLANEJAMENTO", decisions: ["JUR-REV", "JUR-05", "ACERVO"], gaps: [] },
  PP_PESQUISA_PRECOS: { family: "PLANEJAMENTO", decisions: ["JUR-REV", "JUR-05", "ACERVO"], gaps: [] },
  ETP_ESTUDO_TECNICO_PRELIMINAR: { family: "PLANEJAMENTO", decisions: ["JUR-REV", "JUR-05", "ACERVO"], gaps: [] },
  TR_TERMO_REFERENCIA_BENS_SERVICOS: { family: "PLANEJAMENTO", decisions: ["JUR-REV", "JUR-05", "PORT-06", "ACERVO"], gaps: [] },
  PB_PROJETO_BASICO_ENGENHARIA: { family: "PLANEJAMENTO", decisions: ["JUR-REV", "JUR-05", "ENG-01", "ACERVO"], gaps: [] },
  EDITAL_PREGAO_ELETRONICO_BLL: { family: "EDITAL_PREGAO", decisions: [...EDITAL_COMMON, "PORT-02"], gaps: ["GAP-NATUREZA-PREGAO"] },
  EDITAL_PREGAO_ELETRONICO_COMPRASGOV: { family: "EDITAL_PREGAO", decisions: [...EDITAL_COMMON, "PORT-02"], gaps: ["GAP-NATUREZA-PREGAO"] },
  EDITAL_PREGAO_PRESENCIAL: { family: "EDITAL_PREGAO", decisions: [...EDITAL_COMMON, "PORT-01", "PORT-02", "PORT-03"], gaps: ["GAP-NATUREZA-PREGAO"] },
  EDITAL_CONCORRENCIA_ELETRONICA_BLL: { family: "EDITAL_CONCORRENCIA", decisions: [...EDITAL_COMMON, "PORT-04"], gaps: ["GAP-DOCREF-CONDICIONAL"] },
  EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV: { family: "EDITAL_CONCORRENCIA", decisions: [...EDITAL_COMMON, "PORT-04"], gaps: ["GAP-DOCREF-CONDICIONAL"] },
  EDITAL_CONCORRENCIA_PRESENCIAL: { family: "EDITAL_CONCORRENCIA", decisions: [...EDITAL_COMMON, "PORT-01", "PORT-04"], gaps: ["GAP-DOCREF-CONDICIONAL"] },
  CD_INSTRUCAO_CONTRATACAO_DIRETA: { family: "CONTRATACAO_DIRETA", decisions: ["JUR-REV", "JUR-05", "D12-TESE", "PORT-05"], gaps: ["GAP-PB-NA-DIRETA"] },
  CT_CONTRATO_AQUISICAO_BENS: { family: "CONTRATO", decisions: ["JUR-REV", "DOC-D08-D10", "DOC-D09-PRAZO"], gaps: [] },
  CT_CONTRATO_OBRAS_ENGENHARIA: { family: "CONTRATO", decisions: ["JUR-REV", "DOC-D08-D10", "DOC-D09-PRAZO"], gaps: [] },
  CT_CONTRATO_PRESTACAO_SERVICOS: { family: "CONTRATO", decisions: ["JUR-REV", "DOC-D08-D10", "DOC-D09-PRAZO"], gaps: [] },
  TA_TERMO_ADITIVO: { family: "TERMO_CONTRATUAL", decisions: ["JUR-REV", "DOC-D11", "ACT-D07", "ACT-DISPENSA"], gaps: [] },
  AP_TERMO_APOSTILAMENTO: { family: "TERMO_CONTRATUAL", decisions: ["JUR-REV", "ACT-INDICE"], gaps: ["GAP-SERIE-INDICE"] },
  EX_TERMO_EXTINCAO_CONTRATUAL: { family: "TERMO_CONTRATUAL", decisions: ["JUR-REV", "ACT-EXTINCAO-PUB"], gaps: [] },
  PJ_PARECER_JURIDICO_CONTRATACOES: { family: "PARECER", decisions: ["JUR-REV"], gaps: [] },
  RP_ATA_REGISTRO_PRECOS: { family: "REGISTRO_DE_PRECOS", decisions: ["ARP-SRP", "JUR-REV"], gaps: [] },
});

/** Versões RETIDAS por decisão registrada do Owner/mandato (nunca apresentadas como prontas). */
const HELD_VERSIONS: Readonly<Record<string, string>> = Object.freeze({
  "EDITAL_PREGAO_ELETRONICO_BLL@1.0.2-draft": "fora de promoção; aguarda OWN-01",
  "EDITAL_PREGAO_ELETRONICO_BLL@1.0.2-draft.dr01": "fora de promoção; aguarda OWN-01 (implica o delta da 1.0.2)",
  "CD_INSTRUCAO_CONTRATACAO_DIRETA@1.0.0-draft.dr01": "fora de promoção; aguarda JUR-05/D12 e D12-TESE",
  "CD_INSTRUCAO_CONTRATACAO_DIRETA@1.0.0-draft.dr01.cdp1": "fora de promoção; registro restrito ao destino exato do pino, preservado em rascunho",
});

/**
 * MEI-DOC-JOURNEY-01 — proposta PARALELA, só da cláusula de MEI: enquanto MEI-01 não é decidida, a versão de origem continua sendo a candidata
 * vigente da linha (não vira "base preservada").
 */
const isMeiProposal = (version: string): boolean => version.endsWith(MEI01_SUFFIX);
const MEI_HELD = "proposta paralela com a cláusula de MEI; aguarda MEI-01";

export type TechnicalStatus =
  /** Distribuído pela plataforma (pino exato). Revisão jurídica continua pendente. */
  | "DISTRIBUIDO"
  /** Candidata vigente da linha: mecanismo comprovado; só falta deliberação humana (ver `decisions`/`gaps`). */
  | "PRONTO_PARA_REVISAO"
  /** Como acima, mas com lacuna técnica que limita parte do uso (ver `gaps`). */
  | "PRONTO_PARA_REVISAO_COM_LIMITE"
  /** Versão mantida íntegra só como base de derivação/histórico. */
  | "BASE_PRESERVADA"
  /** Retida por decisão registrada do Owner. */
  | "RETIDO"
  /** Tipo documental bloqueado para revisão jurídica no próprio motor. */
  | "BLOQUEADO_JURIDICO";

export interface ReadinessRow {
  readonly family: PortfolioFamily;
  readonly modelKey: string;
  readonly sourceLogicalVersion: string;
  readonly documentKind: string;
  readonly scope: Readonly<Record<string, string>>;
  readonly origin: "FONTE_COMPILADA" | "FONTE_COMPILADA_COM_EDICAO_CURADA" | "DERIVADA_POR_PATCHES";
  readonly derivedFrom: string | null;
  readonly supersededBy: readonly string[];
  readonly sourceSha256: string;
  readonly semanticHash: string;
  readonly catalogVersion: string;
  readonly catalogSha256: string;
  readonly mappingSha256: string;
  readonly rules: { readonly count: number; readonly sha256: string };
  /** Documentos citados por referência exata de BLOCO (o motor exige pino de cada um). */
  readonly blockDocRefs: readonly string[];
  readonly legalReview: string;
  readonly candidate: boolean;
  readonly distributed: boolean;
  /** Rota técnica de REGISTRO como rascunho (não é distribuição). */
  readonly registration: "CATALOGO_DA_PLATAFORMA" | "ALLOWLIST_RASCUNHO" | "ALLOWLIST_RASCUNHO_DESTINO_EXATO" | "SEM_ROTA";
  readonly technicalStatus: TechnicalStatus;
  readonly note: string | null;
  readonly decisions: readonly string[];
  readonly gaps: readonly TechnicalGap[];
}

export interface PortfolioReadiness {
  readonly schema: typeof PORTFOLIO_READINESS_SCHEMA;
  readonly evidence: "MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED";
  readonly totals: Readonly<{ models: number; versions: number; distributed: number; byStatus: Readonly<Record<string, number>> }>;
  readonly rows: readonly ReadinessRow[];
  readonly decisions: readonly PendingDecision[];
  readonly technicalGaps: typeof TECHNICAL_GAPS;
}

function blockDocRefs(ast: unknown): readonly string[] {
  const kinds = new Set<string>();
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== "object") return;
    const o = n as Record<string, unknown>;
    if (o.t === "docRef") kinds.add(String(o.kind));
    Object.values(o).forEach(walk);
  };
  walk(ast);
  return [...kinds].sort();
}

const keyOf = (p: ModelPackage): string => `${p.modelKey}@${p.provenance.sourceLogicalVersion}`;
const derivedFromOf = (p: ModelPackage): string | null =>
  (p.provenance as unknown as { derivedFrom?: { sourceLogicalVersion?: string } }).derivedFrom?.sourceLogicalVersion ?? null;

/** Deriva a fotografia do registro informado. Determinística; recalcula os hashes (nunca copia o que o pacote declara). */
export function derivePortfolioReadiness(registry: readonly ModelPackage[]): PortfolioReadiness {
  const rows = registry.map((p): ReadinessRow => {
    const cur = CURATION[p.modelKey];
    if (!cur) throw new Error(`modelo sem curadoria de prontidão: ${p.modelKey}`);
    const version = p.provenance.sourceLogicalVersion;
    const derivedFrom = derivedFromOf(p);
    const supersededBy = registry.filter((q) => q.modelKey === p.modelKey && derivedFromOf(q) === version).map((q) => q.provenance.sourceLogicalVersion);
    const distributed = PLATFORM_DISTRIBUTION_PINS.some((pin) => matchesDistributionPin(p, pin));
    const regPin = findRegistrationPin(p.modelKey, version);
    const blocked = LEGAL_REVIEW_BLOCKED_KINDS[p.documentKind];
    const held = HELD_VERSIONS[keyOf(p)] ?? (isMeiProposal(version) ? MEI_HELD : undefined);
    const superseded = supersededBy.some((v) => !isMeiProposal(v));
    const { decisions, gaps } = curationFor(cur, version, !blocked && !distributed && !held && superseded);
    const technicalStatus: TechnicalStatus = blocked ? "BLOQUEADO_JURIDICO" : distributed ? "DISTRIBUIDO" : held ? "RETIDO"
      : superseded ? "BASE_PRESERVADA" : gaps.length > 0 ? "PRONTO_PARA_REVISAO_COM_LIMITE" : "PRONTO_PARA_REVISAO";
    const distribution = distributed || technicalStatus === "BASE_PRESERVADA" ? [] : blocked ? ["OWN-DIST"] : held ? [...(held.includes("OWN-01") ? ["OWN-01"] : []), "OWN-DIST"] : ["OWN-02", "OWN-DIST"];
    return {
      family: cur.family, modelKey: p.modelKey, sourceLogicalVersion: version, documentKind: p.documentKind,
      scope: { ...p.declaredScope } as Record<string, string>,
      origin: derivedFrom ? "DERIVADA_POR_PATCHES" : "curatedEdits" in p.provenance ? "FONTE_COMPILADA_COM_EDICAO_CURADA" : "FONTE_COMPILADA",
      derivedFrom, supersededBy,
      sourceSha256: p.provenance.sourceSha256,
      semanticHash: revisionSemanticHash({ ast: p.ast, variableCatalogVersion: p.catalog.version }),
      catalogVersion: p.catalog.version, catalogSha256: sha256Hex(canonicalJson(p.catalog as never)), mappingSha256: sha256Hex(canonicalJson(p.mapping as never)),
      rules: { count: p.rules.rules.length, sha256: sha256Hex(canonicalJson(p.rules as never)) },
      blockDocRefs: blockDocRefs(p.ast),
      legalReview: effectiveLegalReviewStatus(p.legalReview), candidate: p.candidate === true, distributed,
      registration: distributed ? "CATALOGO_DA_PLATAFORMA" : !regPin ? "SEM_ROTA" : regPin.destination ? "ALLOWLIST_RASCUNHO_DESTINO_EXATO" : "ALLOWLIST_RASCUNHO",
      technicalStatus, note: blocked ?? held ?? null,
      decisions: [...decisions, ...(isMeiProposal(version) ? ["MEI-01"] : []), ...distribution],
      gaps,
    };
  });
  const byStatus: Record<string, number> = {};
  for (const r of rows) byStatus[r.technicalStatus] = (byStatus[r.technicalStatus] ?? 0) + 1;
  return {
    schema: PORTFOLIO_READINESS_SCHEMA, evidence: "MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED",
    totals: { models: new Set(rows.map((r) => r.modelKey)).size, versions: rows.length, distributed: rows.filter((r) => r.distributed).length, byStatus },
    rows, decisions: PENDING_DECISIONS, technicalGaps: TECHNICAL_GAPS,
  };
}

const OWNER_LABEL: Readonly<Record<DecisionOwner, string>> = { JURIDICO: "Jurídico", ENGENHARIA: "Engenharia", OWNER_PLATAFORMA: "Owner da plataforma", CURADORIA: "Curadoria do acervo", ORGAO: "Órgão" };

/** Tabelas em Markdown da MESMA fotografia (para leitura humana; geradas, nunca editadas à mão). */
export function renderPortfolioReadiness(m: PortfolioReadiness): string {
  const scope = (r: ReadinessRow) => Object.values(r.scope).join(" / ") || "—";
  const out: string[] = [
    "# Portfólio de modelos: matriz técnica de prontidão (gerada)", "",
    "> Arquivo GERADO por `pnpm tsx scripts/model-portfolio-readiness.ts --write`. Não edite à mão: o teste de deriva compara com o registro real.",
    `> Evidência: \`${m.evidence}\`. Pronto para revisão ≠ aprovado juridicamente ≠ distribuído ≠ vinculado num órgão.`, "",
    `**${m.totals.models} modelos, ${m.totals.versions} versões no registro, ${m.totals.distributed} distribuídas.** ` +
      Object.entries(m.totals.byStatus).map(([k, v]) => `${k}: ${v}`).join(" · ") + ".", "",
    "## 1. Versões por família", "",
    "| Família | Modelo | Versão | Escopo | Situação técnica | Distribuído | Registro | Hash semântico | Regras | Decisões pendentes | Lacunas |",
    "|---|---|---|---|---|---|---|---|---|---|---|",
    ...m.rows.map((r) => `| ${[r.family, `\`${r.modelKey}\``, r.sourceLogicalVersion, scope(r), r.technicalStatus + (r.note ? ` (${r.note})` : ""), r.distributed ? "sim" : "não", r.registration, `\`${r.semanticHash.slice(0, 8)}\``,
      `${r.rules.count} (\`${r.rules.sha256.slice(0, 8)}\`)`, r.decisions.join(", ") || "—", r.gaps.join(", ") || "—"].join(" | ")} |`),
    "", "## 2. Decisões humanas pendentes (agrupadas)", "",
    "| ID | Quem decide | Pergunta | Alternativas | Versões alcançadas |", "|---|---|---|---|---|",
    ...m.decisions.map((d) => `| ${[d.id, d.owners.map((o) => OWNER_LABEL[o]).join(" e "), d.question, d.alternatives.map((a, i) => `(${i + 1}) ${a}`).join("; "), String(m.rows.filter((r) => r.decisions.includes(d.id)).length)].join(" | ")} |`),
    "", "## 3. Lacunas técnicas", "", ...Object.entries(m.technicalGaps).map(([k, v]) => `- **${k}**: ${v}`), "",
  ];
  return out.join("\n");
}
