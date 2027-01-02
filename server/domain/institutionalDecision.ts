/**
 * R4 / R4.1 + PR-07 (SEM-004) — Contrato técnico de DECISÃO INSTITUCIONAL (ledger append-only).
 *
 * Fonte normativa do contrato: este cabeçalho + `docs/architecture/INSTITUTIONAL_DECISION_CONTRACT.md`.
 *
 * Separação obrigatória (INV-13): QUEM DECIDIU (`decidedBy*`, a autoridade declarada no ato) nunca é inferido de
 * QUEM REGISTROU (`recordedByUserId`, o usuário autenticado que clicou). O sistema registra a autoridade declarada,
 * a data e a referência do ato; ele NÃO valida competência jurídica: a política de autoridade competente é insumo
 * jurídico pendente (R4.2, `docs/audits/LEGAL_REVIEW_DECISION_PACKET.md`). Por isso toda decisão gravada sai com
 * `authorityValidation = "NOT_VALIDATED_POLICY_PENDING"` — nunca "validada" por conveniência.
 *
 * Regras (puras, determinísticas, sem banco):
 *  - sem default de resultado: `outcome` é obrigatório e pertence ao catálogo do tipo de decisão (nada de
 *    "ratificado" implícito);
 *  - campos do ato obrigatórios (fail-closed): autoridade declarada (nome e cargo/função), data do ato,
 *    referência do ato e justificativa; ausência ⇒ recusa antes de qualquer escrita;
 *  - revisão monotônica com CAS: o pedido traz `expectedRevision` (0 quando não há decisão); diferente da
 *    revisão atual ⇒ `DECISION_STALE_REVISION`;
 *  - superação explícita: revisão > 1 referencia a decisão superada (`supersedesDecisionId`); a anterior
 *    permanece no ledger (append-only), nunca é editada;
 *  - idempotência (INV-11): mesma chave + mesmo pedido ⇒ mesma decisão (sem escrita);
 *    mesma chave + pedido diferente ⇒ `DECISION_IDEMPOTENCY_CONFLICT`.
 */
import { createHash } from "crypto";
import { validLocalDate } from "./operationRecordSchedule";

/** Catálogo fechado de tipos de decisão e seus resultados admissíveis (sem semântica jurídica além do rótulo). */
export const DECISION_OUTCOMES = {
  ratification: ["ratificado", "nao_ratificado"],
  // PROMPT 15.1 — REABERTURA da instrução da Contratação Direta depois da ratificação: mecanismo OPERACIONAL do produto,
  // registrado no MESMO ledger (append-only, CAS, idempotência). NÃO revoga, anula nem substitui a ratificação (que fica
  // preservada); só registra que a instrução protegida volta a ser corrigível e que a ratificação reaberta deixa de se aplicar
  // à instrução atual. A evidência `ratification:<id>` amarra a reabertura à decisão EXATA reaberta.
  instruction_reopening: ["reaberta"],
  // Modelos Institucionais (Lane C) — aprovação, publicação e depreciação são decisões DISTINTAS (APPROVED ≠ PUBLISHED);
  // resultado único e EXPLÍCITO (a confirmação humana é o ato; não existe resultado padrão).
  template_approval: ["aprovado"],
  template_publication: ["publicado"],
  template_deprecation: ["depreciado"],
  // Revisão humana de um documento composto por modelo (M1): aceite EXATO de narrativa de IA e reconhecimento de desvio
  // estrutural. A IA nunca registra nenhuma delas.
  template_ai_acceptance: ["aceito"],
  template_deviation_acknowledgment: ["reconhecido"],
  // E2 — resolução HUMANA de trecho pendente (slot de IA sem narrativa): redação própria ou declaração de que não há conteúdo adicional
  // (só slots elegíveis). Hash do trecho e âncoras viajam em `evidence` (ver `domain/institutionalTemplates/slotResolution.ts`).
  template_slot_resolution: ["HUMAN_TEXT", "DECLARED_NONE"],
  // Institutional Templates (multi-modelo) — fontes canônicas GOVERNADAS por decisão humana do órgão. Resultado SEMPRE
  // explícito (nenhum padrão). O conteúdo estruturado viaja em `evidence`
  // (ver `domain/institutionalTemplates/governedSources.ts`). Nenhum segundo ledger.
  source_fields_declared: ["declarado"],
  institutional_policy: ["estabelecida"],
  budget_disclosure: ["publico", "sigiloso"],
  // Governança do modelo (piloto Edital): PROCEDÊNCIA da importação e EVIDÊNCIA de aprovação jurídica externa. São REGISTROS
  // de governança (append-only; nova versão supera a anterior) — NÃO transitam a revisão e NÃO são um status do lifecycle.
  template_import_provenance: ["registrado"],
  template_legal_approval_evidence: ["registrado"],
  // PROMPT 16 / LICIGOV-MODULAR — REGISTRO de parecer jurídico EXTERNO (anexado ou referenciado) ou de DISPENSA fundamentada da
  // análise, no processo consumidor, sem depender do módulo Parecer Jurídico. Não é parecer produzido pelo sistema: autor informado
  // (decidedBy*) ≠ quem registrou; origem, hash do arquivo e estado material declarado viajam em `evidence`
  // (ver `domain/externalLegalOpinion.ts`). Novo registro supera o anterior (append-only).
  legal_opinion_record: ["parecer_externo_anexado", "parecer_externo_referenciado", "analise_dispensada"],
  // CONTRACTUAL-OPERATIONAL-FINAL-01 — ciclo de vida do contrato (ver `domain/contractLifecycle.ts`). São REGISTROS de atos praticados
  // fora do sistema por autoridade declarada (INV-13: quem decide ≠ quem registra); o sistema não assina, não publica e não valida competência.
  // Formalização (assinatura registrada) de contrato gerado no sistema ou ingresso de contrato externo, ambos minuta → vigente.
  contract_activation: ["formalizado_interno", "ingresso_externo"],
  // Divulgação no PNCP registrada (art. 94) ou eficácia por urgência (art. 94, § 1º) com a divulgação ainda devida. Não é publicação pelo sistema.
  contract_publication: ["divulgacao_pncp_registrada", "urgencia_art94_registrada"],
  // Extinção (arts. 137 a 139) por hipótese — nunca equivalentes entre si; o sistema não decide a extinção.
  contract_extinction: ["conclusao_objeto", "termino_vigencia", "extincao_unilateral", "extincao_consensual", "extincao_judicial_arbitral"],
  // C3 DOMAIN-OPERATIONAL-CLOSURE-01 — divulgação DECLARADA da Contratação Direta (art. 72, parágrafo único / art. 94; PNCP ou sítio oficial): registro de ato
  // externo praticado por quem divulgou; o sistema não publica nem verifica o portal. Distinto de "documentos gerados" (gerar não é divulgar).
  direct_publicity: ["divulgacao_declarada"],
  // PB-DOC-JOURNEY-01 — peça técnica do Projeto Básico feita fora do sistema: registro do arquivo recebido e retirada (histórico preservado). Não é aprovação técnica.
  technical_piece_record: ["registrada", "retirada"],
  // Formalização (registro assinado) do apostilamento (art. 136) — o instrumento anterior permanece intacto.
  apostille_formalization: ["formalizado"],
  // COMMERCIAL-GOVERNANCE-FAST-01 (D2) — recuperação EXCEPCIONAL de acesso de órgão sem administrador institucional ativo, por convite
  // `admin` emitido pela plataforma com dupla confirmação (solicitante + 2º Owner). É decisão da PLATAFORMA (registrada no ledger do órgão
  // para rastreabilidade), nunca ato administrativo do órgão. Ver `domain/tenantAccessRecovery.ts`.
  platform_access_recovery: ["solicitada", "confirmada", "executada", "revogada"],
} as const satisfies Record<string, readonly string[]>;
export type InstitutionalDecisionType = keyof typeof DECISION_OUTCOMES;

/** Assuntos que admitem decisão registrada. */
export const DECISION_SUBJECT_TYPES = [
  "direct_procurement.ratification",
  // PROMPT 15.1 — assunto = id do workspace da Direta (lock da MESMA linha da ratificação: serializa com ela e com as escritas).
  "direct_procurement.instruction_reopening",
  // O assunto é o id EXATO da revisão do modelo; um tipo por decisão (cada uma começa na revisão 1 do seu assunto).
  "institutional_template.approval",
  "institutional_template.publication",
  "institutional_template.deprecation",
  // O assunto é `<manifestId>:<sha256(chave)[0..16]>` (M1 + slot/bloco); o lock é do M1 (`document_composition_manifests`).
  "institutional_template.ai_acceptance",
  "institutional_template.deviation_acknowledgment",
  // E2 — `<manifestId>:<sha256("slot:"+slotKey)[0..16]>`; lock do M1; decisão REVISÁVEL (CAS por revisão, nova resolução supera a anterior).
  "institutional_template.slot_resolution",
  // Assunto = id do PROCESSO (lock da linha do processo) / chave da política (lock da organização) / id EXATO da revisão.
  "procurement.source_fields",
  "procurement.budget_disclosure",
  // PB-DOC-JOURNEY-01 — assunto = `<processo>:<peça>`; lock da linha do PROCESSO.
  "procurement.technical_piece",
  "institutional.policy",
  // O assunto é o id EXATO da revisão do modelo (lock da linha da revisão; nenhuma transição de estado).
  "institutional_template.import_provenance",
  "institutional_template.legal_evidence",
  // PROMPT 16 — assunto = id do workspace da Direta (lock da MESMA linha da ratificação/reabertura).
  "direct_procurement.legal_opinion",
  // C3 — assunto = id do workspace da Direta (lock da MESMA linha da ratificação): divulgação declarada.
  "direct_procurement.publicity",
  // PROMPT 16 — assunto = `<contractId>:<addendumId>`; lock da linha do CONTRATO (a mesma primeira trava da formalização do aditivo).
  "contract_addendum.legal_opinion",
  // DOC-MODELS (Frente C) — campos governados do SUJEITO documental: assunto = id do Contract Workspace (lock da linha do contrato) /
  // id do workspace do parecer (lock da linha do parecer). Mesmo ledger e mesmo CAS por revisão dos campos do processo.
  "contract.subject_fields",
  "legal_opinion.subject_fields",
  // CONTRACTUAL-READINESS-01 (Frente A) — fatos do INSTRUMENTO: assunto = `<contractId>:addendum:<id>` | `<contractId>:apostille:<id>`; lock da
  // linha do CONTRATO e depois da linha do instrumento (mesma ordem da formalização/adoção do termo). Mesmo ledger e CAS por revisão.
  "contract.instrument_fields",
  // CONTRACTUAL-OPERATIONAL-FINAL-01 — assunto = id do Contract Workspace (lock da linha do contrato): parecer/dispensa EXTERNO sobre a versão
  // exata da minuta do contrato, formalização/ingresso, divulgação e extinção.
  "contract.legal_opinion",
  "contract.activation",
  "contract.publication",
  "contract.extinction",
  // Assunto = `<contractId>:<apostilleId>`; lock contrato → apostilamento.
  "contract_apostille.formalization",
  // D2 — assunto = sha256 do e-mail normalizado do administrador a restabelecer (lock da linha do ÓRGÃO).
  "platform.access_recovery",
] as const;
export type DecisionSubjectType = (typeof DECISION_SUBJECT_TYPES)[number];

/** Estado de validação de autoridade. Só existe o valor "pendente de política" enquanto R4.2 não for respondida. */
export const AUTHORITY_NOT_VALIDATED = "NOT_VALIDATED_POLICY_PENDING" as const;
export type AuthorityValidation = typeof AUTHORITY_NOT_VALIDATED;

export const DECISION_FIELDS_REQUIRED = "DECISION_FIELDS_REQUIRED";
export const DECISION_OUTCOME_INVALID = "DECISION_OUTCOME_INVALID";
export const DECISION_STALE_REVISION = "DECISION_STALE_REVISION";
export const DECISION_IDEMPOTENCY_CONFLICT = "DECISION_IDEMPOTENCY_CONFLICT";
/** P0 (auditoria pré-emissão H5) — a autoridade declarada aponta para OUTRA identidade do sistema que não a que registra o ato. */
export const DECISION_AUTHORITY_NOT_ACTOR = "DECISION_AUTHORITY_NOT_ACTOR";

/**
 * P0 (auditoria pré-emissão H5) — vínculo entre a autoridade declarada e quem registra o ato (regra ÚNICA, também usada por
 * `bindAuthorityToExecutor`). `decidedByUserId` só pode ser:
 *  - ausente/`null`: a autoridade é NOMEADA no ato (nome, cargo, ato/portaria) e pode ser externa ao sistema — quem está autenticado apenas
 *    REGISTRA (INV-13: quem decide ≠ quem registra; o vínculo nominal e a referência do ato ficam no próprio registro); ou
 *  - igual a `recordedByUserId`: a pessoa autenticada declara a decisão como SUA (registro eletrônico ou ato formal próprio).
 * Qualquer outro id atribuiria a decisão a outra identidade do sistema (de qualquer órgão) sem a participação dela — recusado (fail-closed).
 * Não muda decisões já gravadas: vale para novos pedidos (o hash/replay de registros existentes não é tocado).
 */
export function decidedByMatchesRecorder(decidedByUserId: number | null | undefined, recordedByUserId: number): boolean {
  return decidedByUserId === undefined || decidedByUserId === null || decidedByUserId === recordedByUserId;
}

export interface DecisionRequest {
  readonly organizationId: number;
  readonly subjectType: DecisionSubjectType;
  readonly subjectId: string;
  readonly decisionType: InstitutionalDecisionType;
  readonly outcome: string;
  readonly decidedByName: string;
  readonly decidedByRole: string;
  /** Usuário do sistema que é a própria autoridade declarada, se houver (opcional; nunca inferido do registrador). */
  readonly decidedByUserId: number | null;
  /** Data do ato (AAAA-MM-DD). */
  readonly decidedAt: string;
  readonly basisReference: string;
  readonly reason: string;
  readonly evidence: readonly string[];
  readonly recordedByUserId: number;
  readonly expectedRevision: number;
  readonly idempotencyKey: string;
  readonly correlationId: string;
}

export interface InstitutionalDecision {
  readonly id: string;
  readonly organizationId: number;
  readonly subjectType: DecisionSubjectType;
  readonly subjectId: string;
  readonly decisionType: InstitutionalDecisionType;
  readonly outcome: string;
  readonly revision: number;
  readonly supersedesDecisionId: string | null;
  readonly decidedByName: string;
  readonly decidedByRole: string;
  readonly decidedByUserId: number | null;
  readonly decidedAt: string;
  readonly basisReference: string;
  readonly reason: string;
  readonly evidence: readonly string[];
  readonly recordedByUserId: number;
  readonly authorityValidation: AuthorityValidation;
  readonly correlationId: string;
  readonly idempotencyKey: string;
  readonly requestHash: string;
}

const clean = (s: string | null | undefined) => (s ?? "").trim();

/** Normaliza o pedido (trim; evidências vazias descartadas, ordem preservada). Pura. */
export function normalizeDecisionRequest(r: DecisionRequest): DecisionRequest {
  return {
    ...r,
    subjectId: clean(r.subjectId), outcome: clean(r.outcome), decidedByName: clean(r.decidedByName),
    decidedByRole: clean(r.decidedByRole), decidedAt: clean(r.decidedAt), basisReference: clean(r.basisReference),
    reason: clean(r.reason), evidence: r.evidence.map(clean).filter(Boolean), idempotencyKey: clean(r.idempotencyKey),
  };
}

/** Hash do conteúdo SEMÂNTICO do pedido (sem correlationId nem ator técnico de transporte). */
export function decisionRequestHash(r: DecisionRequest): string {
  const n = normalizeDecisionRequest(r);
  return createHash("sha256").update(JSON.stringify([
    "idc-req-v1", n.organizationId, n.subjectType, n.subjectId, n.decisionType, n.outcome, n.decidedByName,
    n.decidedByRole, n.decidedByUserId, n.decidedAt, n.basisReference, n.reason, n.evidence, n.recordedByUserId,
    n.expectedRevision,
  ])).digest("hex");
}

/** Id determinístico por (órgão, assunto, revisão): duas gravações concorrentes da mesma revisão colidem na PK. */
export function decisionId(organizationId: number, subjectType: string, subjectId: string, revision: number): string {
  return "idc_" + createHash("sha256").update(`idc:${organizationId}:${subjectType}:${subjectId}:${revision}`).digest("hex").slice(0, 20);
}

export type DecisionValidation = { ok: true } | { ok: false; code: string; fields?: string[] };

/** Validação fail-closed dos campos do ato. Pura. */
export function validateDecisionRequest(raw: DecisionRequest): DecisionValidation {
  const r = normalizeDecisionRequest(raw);
  const missing: string[] = [];
  if (!r.subjectId) missing.push("subjectId");
  if (!r.decidedByName) missing.push("decidedByName");
  if (!r.decidedByRole) missing.push("decidedByRole");
  if (!validLocalDate(r.decidedAt)) missing.push("decidedAt");
  if (!r.basisReference) missing.push("basisReference");
  if (r.reason.length < 10) missing.push("reason");
  if (r.idempotencyKey.length < 8) missing.push("idempotencyKey");
  if (!Number.isInteger(r.expectedRevision) || r.expectedRevision < 0) missing.push("expectedRevision");
  if (missing.length > 0) return { ok: false, code: DECISION_FIELDS_REQUIRED, fields: missing };
  if (!decidedByMatchesRecorder(r.decidedByUserId, r.recordedByUserId)) return { ok: false, code: DECISION_AUTHORITY_NOT_ACTOR, fields: ["decidedByUserId"] };
  const allowed = DECISION_OUTCOMES[r.decisionType] as readonly string[] | undefined;
  if (!allowed || !allowed.includes(r.outcome)) return { ok: false, code: DECISION_OUTCOME_INVALID };
  return { ok: true };
}

export type DecisionPlan =
  | { readonly kind: "replay"; readonly decision: InstitutionalDecision }
  | { readonly kind: "conflict"; readonly code: typeof DECISION_IDEMPOTENCY_CONFLICT | typeof DECISION_STALE_REVISION; readonly currentRevision: number }
  | { readonly kind: "insert"; readonly decision: InstitutionalDecision };

/**
 * Decide o que fazer com um pedido VALIDADO, dado o estado lido sob lock: a decisão já gravada com a mesma chave
 * (se houver) e a decisão corrente do assunto (maior revisão). Pura e determinística.
 */
export function planDecision(
  raw: DecisionRequest,
  state: { byIdempotencyKey: InstitutionalDecision | null; current: InstitutionalDecision | null },
): DecisionPlan {
  const r = normalizeDecisionRequest(raw);
  const requestHash = decisionRequestHash(r);
  const currentRevision = state.current?.revision ?? 0;
  if (state.byIdempotencyKey) {
    return state.byIdempotencyKey.requestHash === requestHash
      ? { kind: "replay", decision: state.byIdempotencyKey }
      : { kind: "conflict", code: DECISION_IDEMPOTENCY_CONFLICT, currentRevision };
  }
  if (r.expectedRevision !== currentRevision) return { kind: "conflict", code: DECISION_STALE_REVISION, currentRevision };
  const revision = currentRevision + 1;
  return {
    kind: "insert",
    decision: {
      id: decisionId(r.organizationId, r.subjectType, r.subjectId, revision),
      organizationId: r.organizationId, subjectType: r.subjectType, subjectId: r.subjectId, decisionType: r.decisionType,
      outcome: r.outcome, revision, supersedesDecisionId: state.current?.id ?? null,
      decidedByName: r.decidedByName, decidedByRole: r.decidedByRole, decidedByUserId: r.decidedByUserId,
      decidedAt: r.decidedAt, basisReference: r.basisReference, reason: r.reason, evidence: r.evidence,
      recordedByUserId: r.recordedByUserId, authorityValidation: AUTHORITY_NOT_VALIDATED,
      correlationId: r.correlationId, idempotencyKey: r.idempotencyKey, requestHash,
    },
  };
}

export const DECISION_MESSAGES: Record<string, string> = {
  [DECISION_FIELDS_REQUIRED]:
    `Registro de decisão incompleto: informe a autoridade que decidiu (nome e cargo), a data e a referência do ato e a justificativa (mín. 10 caracteres). Nada foi gravado (${DECISION_FIELDS_REQUIRED}).`,
  [DECISION_OUTCOME_INVALID]: `Selecione explicitamente o resultado da decisão; não há resultado padrão (${DECISION_OUTCOME_INVALID}).`,
  [DECISION_STALE_REVISION]:
    `A decisão foi alterada por outra pessoa desde que você abriu a tela. Recarregue para ver a decisão atual antes de registrar uma nova (${DECISION_STALE_REVISION}).`,
  [DECISION_IDEMPOTENCY_CONFLICT]:
    `Esta solicitação já foi usada para registrar uma decisão com conteúdo diferente. Nada foi gravado (${DECISION_IDEMPOTENCY_CONFLICT}).`,
  [DECISION_AUTHORITY_NOT_ACTOR]:
    `A decisão só pode ser registrada em seu próprio nome ou em nome de uma autoridade identificada no ato (nome, cargo e referência), sem vinculá-la à conta de outra pessoa. Nada foi gravado (${DECISION_AUTHORITY_NOT_ACTOR}).`,
};
