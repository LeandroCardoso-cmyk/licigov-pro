/**
 * Central de Julgamento Inteligente — vocabulário e contratos.
 *
 * Três coisas diferentes, nunca misturadas: o RESULTADO da verificação (o que os documentos mostram), a PROVIDÊNCIA sugerida
 * (o que vale fazer) e a CONFERÊNCIA de uma pessoa. Nenhuma delas habilita, inabilita, aceita ou desclassifica alguém: a
 * decisão do certame é ato da autoridade e entra aqui, quando muito, como fato declarado com referência.
 */
import { z } from "zod";

export const CHECK_RESULTS = ["conforme", "divergencia", "nao_localizado", "inconclusivo", "nao_aplicavel", "nao_analisado"] as const;
export type CheckResult = (typeof CHECK_RESULTS)[number];
export const RESULT_LABEL: Readonly<Record<CheckResult, string>> = {
  conforme: "Conforme", divergencia: "Divergência", nao_localizado: "Não localizado", inconclusivo: "Inconclusivo",
  nao_aplicavel: "Não aplicável", nao_analisado: "Não analisado",
};

export const RECOMMENDATIONS = ["nenhuma", "conferir", "diligencia", "regularizacao_me_epp", "apoio_tecnico"] as const;
export type Recommendation = (typeof RECOMMENDATIONS)[number];
export const RECOMMENDATION_LABEL: Readonly<Record<Recommendation, string>> = {
  nenhuma: "Nenhuma providência sugerida", conferir: "Conferir no documento original", diligencia: "Avaliar diligência",
  regularizacao_me_epp: "Avaliar o prazo de regularização de ME/EPP (LC 123/2006, art. 43, § 1º)", apoio_tecnico: "Pedir apoio técnico",
};

export const BLOCKS = ["A", "B", "C", "D", "P"] as const;
export type Block = (typeof BLOCKS)[number];
export const BLOCK_LABEL: Readonly<Record<Block, string>> = {
  A: "Habilitação jurídica", B: "Regularidade fiscal, social e trabalhista", C: "Qualificação técnica", D: "Qualificação econômico-financeira", P: "Proposta",
};

export const REQUIREMENT_KINDS = [
  "ato_constitutivo", "cnpj", "cnd_federal", "cnd_estadual", "cnd_municipal", "crf_fgts", "cndt", "decl_menor",
  "representacao", "atestado", "acervo", "registro_profissional", "vinculo_profissional", "visita_tecnica",
  "balanco", "indices", "patrimonio_liquido", "falencia", "outro",
] as const;
export type RequirementKind = (typeof REQUIREMENT_KINDS)[number];

const text = (max: number) => z.string().trim().max(max);
export const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().startsWith(d), "data inválida");
/** Decimal em texto, com ponto: nada de ponto flutuante em quantidade, índice ou percentual. */
export const decimalText = z.string().regex(/^\d{1,15}(\.\d{1,8})?$/);

export const requirementParamsSchema = z.object({
  minQuantity: decimalText.optional(), unit: text(20).optional(),
  /** O instrumento admite somar atestados? Sem resposta ⇒ ambíguo. */
  sumAllowed: z.boolean().optional(),
  /** Um limite por índice, com o sentido da comparação. `strict` ⇒ "superior a", sem admitir o próprio valor. */
  indexLimits: z.array(z.object({ index: z.enum(["LG", "SG", "LC", "EG"]), op: z.enum(["min", "max"]), value: decimalText, strict: z.boolean() }).strict()).max(12).optional(),
  minPercentOfEstimate: decimalText.optional(),
  /** Validade a considerar quando a certidão não traz prazo próprio, se o instrumento fixar. */
  defaultValidityDays: z.number().int().min(1).max(730).optional(),
  /** "Expedida nos últimos N dias": limite de idade no marco, que vale mesmo quando a certidão traz prazo maior. */
  maxAgeDays: z.number().int().min(1).max(730).optional(),
}).strict();

export const requirementSchema = z.object({
  key: z.string().regex(/^R-\d{3}$/),
  kind: z.enum(REQUIREMENT_KINDS), block: z.enum(BLOCKS), title: text(200).min(1),
  /** Trecho literal do instrumento. */
  excerpt: text(2000),
  documentId: text(20), clause: text(40), page: z.number().int().min(0),
  phase: z.enum(["proposta", "habilitacao", "contratacao"]),
  /** Item ou lote; vazio ⇒ todos. */
  lot: text(40),
  applicability: z.enum(["aplicavel", "nao_aplicavel", "a_definir"]),
  /** Por que precisa de atenção humana; vazio ⇒ nenhuma dúvida apontada. */
  ambiguities: z.array(text(300)).max(8),
  params: requirementParamsSchema,
  origin: z.enum(["extraido", "manual"]),
}).strict();
export type Requirement = z.infer<typeof requirementSchema>;

export const matrixSchema = z.object({
  sources: z.array(z.object({ documentId: text(20), sha256: z.string().length(64), role: text(24) }).strict()).max(20),
  extractorVersion: text(40),
  /** Maior número de chave já usado: chave de exigência retirada nunca volta para outra. */
  lastKey: z.number().int().min(0).max(999),
  /** Uma pessoa revisou as ambiguidades desta revisão. */
  reviewed: z.boolean(),
  /** Páginas do instrumento que não puderam ser lidas: a matriz pode estar incompleta. */
  unreadPages: z.array(z.object({ documentId: text(20), page: z.number().int() }).strict()).max(500),
  requirements: z.array(requirementSchema).max(400),
  /** Cláusulas que podem ser exigência e ficaram fora: nada some sem aviso. */
  skipped: z.array(z.object({ documentId: text(20), clause: text(40), page: z.number().int(), excerpt: text(600), reason: z.enum(["sem_obrigacao", "fora_da_secao", "limite", "regra_geral"]) }).strict()).max(200),
  /** Trechos de retificação ("onde se lê, leia-se") que a leitura não aplica sozinha. */
  corrections: z.array(z.object({
    documentId: text(20), page: z.number().int(), excerpt: text(600),
    /** O que o trecho alcança; ausente (registro antigo) ou `geral` ⇒ alcance desconhecido, vale para a matriz inteira. */
    reach: z.enum(["nenhum", "item", "fora", "geral"]).optional(), clauses: z.array(text(40)).max(20).optional(),
    /** Já estava na lista quando uma pessoa a registrou. */ seen: z.boolean().optional(),
  }).strict()).max(200),
}).strict();
export type RequirementMatrix = z.infer<typeof matrixSchema>;

/** Um edital ou retificação que chegou depois: toma o lugar dos anteriores ou só os complementa. */
export const noticeRelationSchema = z.object({ relation: z.enum(["substitui", "complementa"]), replaces: z.array(text(20)).max(50) }).strict();
export type NoticeRelation = z.infer<typeof noticeRelationSchema>;

export const settingsSchema = z.object({
  instrumentTitle: text(200), noticeNumber: text(60),
  /** Marco da habilitação: data de abertura da sessão ou de entrega dos documentos, conforme o instrumento. */
  referenceDate: isoDate.nullable(),
  engineeringWork: z.boolean(),
  estimatedValueCents: z.number().int().nonnegative().nullable(),
  /** Limite do campo de mensagem da plataforma; nulo ⇒ sem limite conhecido. */
  messageLimit: z.number().int().min(100).max(20000).nullable(),
  messageLimitSource: text(200),
  toleranceCents: z.number().int().min(0).max(100000),
}).strict();
export type JudgmentSettings = z.infer<typeof settingsSchema>;
export const DEFAULT_SETTINGS: JudgmentSettings = {
  instrumentTitle: "", noticeNumber: "", referenceDate: null, engineeringWork: false, estimatedValueCents: null, messageLimit: null, messageLimitSource: "", toleranceCents: 1,
};

export const bidderSchema = z.object({
  name: text(200).min(1), cnpj: z.string().regex(/^\d{14}$/),
  size: z.enum(["me_epp", "demais", "nao_informado"]),
  lots: z.array(text(40).min(1)).max(200),
  /** Constituída há menos de dois anos (Lei 14.133/2021, art. 69, § 6º); nulo ⇒ não informado. */
  recentCompany: z.boolean().nullable(),
}).strict();
export type Bidder = z.infer<typeof bidderSchema>;

export const evidenceSchema = z.object({
  documentId: text(20), fileName: text(255), page: z.number().int().min(1), excerpt: text(600), viaOcr: z.boolean(),
}).strict();
export type Evidence = z.infer<typeof evidenceSchema>;

export const findingSchema = z.object({
  result: z.enum(CHECK_RESULTS), recommendation: z.enum(RECOMMENDATIONS), rationale: text(1500),
  /** Verificações elementares feitas em código, cada uma com seu resultado. */
  checks: z.array(z.object({ label: text(200), outcome: z.enum(["ok", "falha", "duvida"]), detail: text(500) }).strict()).max(40),
  evidences: z.array(evidenceSchema).max(20),
  origin: z.enum(["regra", "ia"]),
  /** Marco, valor estimado e afins de que a conclusão depende; vazio quando não depende. */
  context: text(200).default(""),
  /** Base da análise: mudou qualquer uma, a análise fica desatualizada (e continua no histórico). */
  basis: z.object({ matrixRevision: z.number().int(), requirementHash: z.string().length(64), packageHash: z.string().length(64), settingsHash: z.string().length(64) }).strict(),
  coverageComplete: z.boolean(),
}).strict();
export type Finding = z.infer<typeof findingSchema>;

/** Última passada de análise de um licitante: quais revisões continuam valendo para o pacote de documentos de então. */
export const scanSchema = z.object({
  packageHash: z.string().length(64), settingsHash: z.string().length(64), documentIds: z.array(text(20)).max(2000), revisions: z.record(z.string(), z.number().int().min(1)),
}).strict();
export type Scan = z.infer<typeof scanSchema>;
/** Documento enviado em resposta a pendências escolhidas por pessoa. */
export const responseSchema = z.object({ bidderKey: text(20), documentId: text(20), codes: z.array(z.string().regex(/^P-\d{2,3}$/)).min(1).max(200) }).strict();
export type PendingResponse = z.infer<typeof responseSchema>;

export const humanReviewSchema = z.object({
  /** Revisão da análise que a pessoa viu. */
  findingRevision: z.number().int().min(1),
  result: z.enum(CHECK_RESULTS), note: text(2000),
}).strict();
export type HumanReview = z.infer<typeof humanReviewSchema>;

export const PENDING_STATES = ["aberta", "sanada", "parcialmente_sanada", "nao_sanada", "inconclusiva", "encerrada"] as const;
export type PendingState = (typeof PENDING_STATES)[number];
export const PENDING_LABEL: Readonly<Record<PendingState, string>> = {
  aberta: "Aberta", sanada: "Sanada, a confirmar", parcialmente_sanada: "Parcialmente sanada", nao_sanada: "Não sanada", inconclusiva: "Inconclusiva",
  encerrada: "Encerrada: a exigência saiu ou não se aplica",
};
export const pendingSchema = z.object({
  code: z.string().regex(/^P-\d{2,3}$/), bidderKey: text(20), requirementKey: text(10), requirementTitle: text(200), clause: text(40), page: z.number().int().min(0),
  matrixRevision: z.number().int(), findingRevision: z.number().int(),
  state: z.enum(PENDING_STATES), problem: text(1500), request: text(1000),
  /** Quando existia o que foi pedido: relevante para o art. 64 da Lei 14.133/2021. */
  condition: z.enum(["preexistente", "posterior", "a_conferir"]), conditionNote: text(600),
  evidences: z.array(evidenceSchema).max(20),
  /** Documentos apresentados em resposta a ESTA pendência: sem resposta não há rodada nova nem "não sanada". */
  answeredBy: z.array(text(20)).max(100),
  round: z.number().int().min(1),
}).strict();
export type Pending = z.infer<typeof pendingSchema>;

export const DRAFT_KINDS = ["diligencia", "esclarecimento", "habilitacao", "inabilitacao", "aceitacao", "desclassificacao", "suspensao", "convocacao"] as const;
export type DraftKind = (typeof DRAFT_KINDS)[number];
export const DRAFT_LABEL: Readonly<Record<DraftKind, string>> = {
  diligencia: "Pedido de diligência", esclarecimento: "Pedido de esclarecimento", habilitacao: "Minuta de habilitação", inabilitacao: "Minuta de inabilitação",
  aceitacao: "Minuta de aceitação da proposta", desclassificacao: "Minuta de desclassificação", suspensao: "Minuta de suspensão da sessão", convocacao: "Minuta de convocação",
};
export const draftSchema = z.object({
  kind: z.enum(DRAFT_KINDS), bidderKey: text(20), pendingCodes: z.array(text(8)).max(400),
  full: text(120000), short: text(60000), editedByPerson: z.boolean(),
  /** O que a versão curta deixou de fora, por código. Vazio ⇒ nada foi omitido. */
  omitted: z.array(text(300)).max(200),
}).strict();
export type JudgmentDraft = z.infer<typeof draftSchema>;

/** Ato já praticado fora do sistema e apenas registrado: quem decidiu, quando e onde consta. */
export const declaredFactSchema = z.object({
  type: z.enum(["habilitacao", "inabilitacao", "aceitacao", "desclassificacao", "diligencia_enviada", "lance_final", "manifestacao_tecnica"]),
  bidderKey: text(20).min(1), lot: text(40), authority: text(200).min(3), date: isoDate, reference: text(300).min(3), valueCents: z.number().int().nonnegative().nullable(),
}).strict();
export type DeclaredFact = z.infer<typeof declaredFactSchema>;

const quantity = decimalText;
export const priceItemSchema = z.object({
  number: text(20).min(1), lot: text(40), description: text(2000), unit: text(20), quantity: quantity.nullable(),
  unitCents: z.number().int().nonnegative().nullable(), totalCents: z.number().int().nonnegative().nullable(),
  brand: text(160), model: text(160),
}).strict();
export type PriceItem = z.infer<typeof priceItemSchema>;
export const termsSchema = z.object({
  processNumber: text(80), deliveryDays: z.number().int().min(0).max(3650).nullable(), warrantyMonths: z.number().int().min(0).max(600).nullable(), validityDays: z.number().int().min(0).max(3650).nullable(),
  packaging: text(300),
}).strict();
export type ProposalTerms = z.infer<typeof termsSchema>;
export const proposalSchema = z.object({
  items: z.array(priceItemSchema).max(3000), terms: termsSchema, declaredTotalCents: z.number().int().nonnegative().nullable(),
  /** `lote`: total declarado de cada lote, quando a proposta traz subtotais. */
  lotTotals: z.array(z.object({ lot: text(40), totalCents: z.number().int().nonnegative() }).strict()).max(300),
  origin: z.enum(["importado", "digitado"]), sourceDocumentId: text(20), notes: z.array(text(300)).max(50),
}).strict();
export type Proposal = z.infer<typeof proposalSchema>;

export interface PageText { readonly documentId: string; readonly fileName: string; readonly page: number; readonly state: PageState; readonly text: string; readonly confidence: number | null }
export const PAGE_STATES = ["texto_nativo", "ocr", "ilegivel", "ocr_indisponivel", "falha"] as const;
export type PageState = (typeof PAGE_STATES)[number];
export const isReadable = (s: PageState): boolean => s === "texto_nativo" || s === "ocr";
/** Página mista cuja imagem não foi lida conserva o texto do arquivo: entra na conferência e continua contada como sem leitura. */
export const hasText = (p: { readonly state: PageState; readonly text: string }): boolean => isReadable(p.state) || p.text.trim().length > 0;

export const DOCUMENT_ROLES = ["instrumento", "retificacao", "termo_referencia", "orcamento", "cronograma_referencia", "habilitacao", "reapresentacao", "proposta", "proposta_ajustada", "planilha", "cronograma"] as const;
export type DocumentRole = (typeof DOCUMENT_ROLES)[number];
/** Papéis do certame (sem licitante); os demais exigem licitante. */
export const isInstrumentRole = (r: DocumentRole): boolean => ["instrumento", "retificacao", "termo_referencia", "orcamento", "cronograma_referencia"].includes(r);
export const isQualificationRole = (r: string): boolean => r === "habilitacao" || r === "reapresentacao";
