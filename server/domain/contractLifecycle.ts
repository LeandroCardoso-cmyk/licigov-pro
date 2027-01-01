/**
 * CONTRACTUAL-OPERATIONAL-FINAL-01 — regras PURAS do ciclo de vida do contrato no Contract Workspace (sem banco, sem relógio implícito).
 *
 * Decisões de produto aplicadas (Owner, 14/12/2026): ACT-D01..D13. O que este módulo NÃO faz: assinar, publicar, decidir extinção, validar
 * competência jurídica ou declarar eficácia por presunção. Ele classifica e valida o REGISTRO de atos praticados fora do sistema, mantendo
 * distintos: minuta → versão documental exata → instrumento assinado → formalização registrada → divulgação → vigência → eficácia (ACT-D05).
 * Vigência e eficácia NÃO são novos estados da máquina (ACT-D13): `vigente` continua sendo o estado após a formalização; a eficácia é um
 * INDICADOR derivado dos registros (art. 94 da Lei nº 14.133/2021: a divulgação no PNCP é condição indispensável para a eficácia).
 */
import { createHash } from "crypto";
import type { ContractStatus } from "./contractWorkspace";
import { validLocalDate } from "./operationRecordSchedule";

export const CONTRACT_LIFECYCLE_SCHEMA = "contract-lifecycle/1";

export const CONTRACT_LEGAL_RECORD_SUBJECT = "contract.legal_opinion" as const;
export const CONTRACT_ACTIVATION_SUBJECT = "contract.activation" as const;
export const CONTRACT_PUBLICATION_SUBJECT = "contract.publication" as const;
export const CONTRACT_EXTINCTION_SUBJECT = "contract.extinction" as const;
export const APOSTILLE_FORMALIZATION_SUBJECT = "contract_apostille.formalization" as const;
export const apostilleFormalizationSubjectId = (contractId: string, apostilleId: string): string => `${contractId}:${apostilleId}`;

/** Vínculo do controle jurídico com a VERSÃO EXATA da minuta do contrato (mesmo padrão do aditivo: `term:<id>:v<n>`). */
export const CONTRACT_BINDING_VERSION = 1;
export const contractTermBindingSource = (termId: string, version: number): string => `contract-term:${termId}:v${version}`;

/**
 * OPERATIONAL-STABILIZATION-01 — parecer jurídico INTERNO (Parecer Jurídico governado) sobre a minuta do contrato, vinculado à versão EXATA.
 * Mecanismo reutilizado: a referência documental da solicitação (`document_references`: id + versão + snapshot recomputável). O servidor fixa,
 * ao solicitar, a versão vigente da minuta e o hash SHA-256 do seu conteúdo (mesma regra dos pins de documento oficial); a minuta NÃO é
 * alterada para citar o parecer. Na formalização, o vínculo é RECOMPUTADO contra a versão vigente: outra versão, outro conteúdo, mais de uma
 * referência ou referência sem o hash (solicitação antiga ou documentos informados pelo cliente) não satisfazem o controle jurídico.
 */
export const CONTRACT_TERM_SNAPSHOT_PREFIX = "contract-term-content:v1:";
export const contractTermSnapshotSource = (contentHash: string): string => `${CONTRACT_TERM_SNAPSHOT_PREFIX}${contentHash.toLowerCase()}`;
/** Hash do conteúdo de uma versão oficial (SHA-256 do conteúdo) — a MESMA regra do pin da formalização. */
export const officialContentHash = (content: string | null | undefined): string => createHash("sha256").update(content ?? "").digest("hex");
/** Domínio de origem gravado nas referências do parecer pedido por Contratos (entra no snapshot). */
export const CONTRACT_OPINION_ORIGIN_DOMAIN = "contratos" as const;

export type InternalOpinionBinding = "corresponde" | "outra_versao" | "sem_vinculo";
export interface OpinionDocumentRef { readonly documentId: string; readonly version: number; readonly snapshot: string }

/** Puro: o parecer interno examinou EXATAMENTE esta versão (id + versão + conteúdo) da minuta? */
export function assessInternalOpinionBinding(
  refs: readonly OpinionDocumentRef[], term: { readonly id: string; readonly version: number; readonly contentHash: string },
  snapshotOf: (documentId: string, version: number, source: string) => string,
): InternalOpinionBinding {
  if (refs.length !== 1) return "sem_vinculo";
  const r = refs[0];
  if (r.documentId !== term.id || r.version !== term.version) return "outra_versao";
  return r.snapshot === snapshotOf(term.id, term.version, contractTermSnapshotSource(term.contentHash)) ? "corresponde" : "sem_vinculo";
}

// ─── tokens estáveis ─────────────────────────────────────────────────────────────────────────────────────────────
export const CONTRACT_ACTIVATION_EVIDENCE_REQUIRED = "CONTRACT_ACTIVATION_EVIDENCE_REQUIRED";
export const CONTRACT_ACTIVATION_FIELDS_REQUIRED = "CONTRACT_ACTIVATION_FIELDS_REQUIRED";
export const CONTRACT_ACTIVATION_TERM_STALE = "CONTRACT_ACTIVATION_TERM_STALE";
export const CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED = "CONTRACT_ACTIVATION_LEGAL_CONTROL_REQUIRED";
export const CONTRACT_ACTIVATION_ORIGIN_MISMATCH = "CONTRACT_ACTIVATION_ORIGIN_MISMATCH";
export const CONTRACT_ACTIVATION_NOT_FOUND = "CONTRACT_ACTIVATION_NOT_FOUND";
export const CONTRACT_PUBLICATION_EVIDENCE_REQUIRED = "CONTRACT_PUBLICATION_EVIDENCE_REQUIRED";
export const CONTRACT_EXTINCTION_EVIDENCE_REQUIRED = "CONTRACT_EXTINCTION_EVIDENCE_REQUIRED";
export const CONTRACT_EXTINCTION_REQUIRES_GOVERNED_ACTION = "CONTRACT_EXTINCTION_REQUIRES_GOVERNED_ACTION";
export const APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED = "APOSTILLE_FORMALIZATION_EVIDENCE_REQUIRED";
export const APOSTILLE_ECONOMIC_INPUT_REQUIRED = "APOSTILLE_ECONOMIC_INPUT_REQUIRED";
export const APOSTILLE_TERM_REQUIRED = "APOSTILLE_TERM_REQUIRED";
export const APOSTILLE_TERM_STALE = "APOSTILLE_TERM_STALE";
/** INTEGRATION-FINAL-02 — o termo de extinção conferido (pin) não é a versão vigente do termo. */
export const CONTRACT_EXTINCTION_TERM_STALE = "CONTRACT_EXTINCTION_TERM_STALE";

// ─── evidência codificada (schema + payload canônico + hash) ────────────────────────────────────────────────────
const canonical = (v: unknown): unknown => {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") return Object.fromEntries(Object.keys(v as object).sort().map((k) => [k, canonical((v as Record<string, unknown>)[k])]));
  return v;
};
export function encodeLifecycleEvidence(payload: Readonly<Record<string, unknown>>): string[] {
  const json = JSON.stringify(canonical(payload));
  return [`schema:${CONTRACT_LIFECYCLE_SCHEMA}`, `payload:${json}`, `hash:${createHash("sha256").update(json).digest("hex")}`];
}
/** Payload íntegro ou `null` (schema/hash divergente ⇒ nunca "meio válido"). */
export function decodeLifecycleEvidence(evidence: readonly string[]): Record<string, unknown> | null {
  const get = (p: string) => evidence.find((e) => e.startsWith(p))?.slice(p.length);
  if (get("schema:") !== CONTRACT_LIFECYCLE_SCHEMA) return null;
  const json = get("payload:"); const hash = get("hash:");
  if (!json || !hash || createHash("sha256").update(json).digest("hex") !== hash) return null;
  try { const v = JSON.parse(json); return v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : null; } catch { return null; }
}

// ─── fatos do contrato na minuta × registro atual ─────────────────────────────────────────────────────────────────
export const CONTRACT_TERM_FACTS_DIVERGED = "CONTRACT_TERM_FACTS_DIVERGED";
export const CONTRACT_DRAFT_FROZEN = "CONTRACT_DRAFT_FROZEN";
export const APOSTILLE_TERM_FROZEN = "APOSTILLE_TERM_FROZEN";
const TERM_FACT_LABELS = { contractNumber: "número", contractor: "contratado", object: "objeto", value: "valor", term: "prazo" } as const;
export type ContractTermFacts = { readonly [K in keyof typeof TERM_FACT_LABELS]: string };
export interface TermFactDivergence { readonly field: string; readonly inTerm: string; readonly inRecord: string }

/** Dados do contrato no momento em que a versão da minuta foi gravada (metadado da versão; comparação textual, sem interpretar). */
export function contractTermFacts(ws: { contractNumber: string; contractor: string | null; object: string | null; value: number | null; term: string | null }): ContractTermFacts {
  const t = (v: unknown) => String(v ?? "").trim().replace(/\s+/g, " ");
  return { contractNumber: t(ws.contractNumber), contractor: t(ws.contractor), object: t(ws.object), value: (Number(ws.value) || 0).toFixed(2), term: t(ws.term) };
}

/** Campos do registro alterados depois da minuta; só compara o que a versão guardou (a minuta composta não guarda objeto nem prazo). Versão sem o metadado (anterior a esta regra) ⇒ nada a afirmar (lista vazia). */
export function contractTermDivergence(metadata: unknown, current: ContractTermFacts): TermFactDivergence[] {
  let meta = metadata;
  if (typeof meta === "string") { try { meta = JSON.parse(meta); } catch { return []; } }
  const saved = (meta as { contractFacts?: Partial<Record<string, unknown>> } | null)?.contractFacts;
  if (!saved || typeof saved !== "object") return [];
  return (Object.keys(TERM_FACT_LABELS) as Array<keyof ContractTermFacts>)
    .filter((k) => typeof saved[k] === "string" && saved[k] !== current[k])
    .map((k) => ({ field: TERM_FACT_LABELS[k], inTerm: String(saved[k]), inRecord: current[k] }));
}

// ─── validação de entrada (fail-closed; nada de default que decida pela pessoa) ───────────────────────────────────
/** Data civil REAL: `Date.parse` rola 2026-02-30 para março; o calendário estrito recusa. */
const validDate = validLocalDate;
const txt = (v: unknown, min: number, max: number): string | null => {
  const t = typeof v === "string" ? v.trim().replace(/\s+/g, " ") : "";
  return t.length >= min && t.length <= max ? t : null;
};
const SHA256 = /^[0-9a-f]{64}$/;

export interface Signatory { readonly name: string; readonly role: string }
export interface SignatureEvidence {
  /** Data da assinatura do instrumento (declarada pela pessoa que registra; nunca futura). */
  readonly signedOn: string;
  /** Identificação do instrumento assinado (nº/processo/sistema de assinatura externo). */
  readonly signedInstrumentReference: string;
  readonly signatories: readonly Signatory[];
  /** SHA-256 do arquivo assinado, quando a pessoa o tem (declarado — o sistema não verifica assinatura). */
  readonly signedFileSha256?: string;
}

export type Issue = { readonly field: string; readonly message: string };
export function validateSignature(raw: unknown, today: string): { ok: true; value: SignatureEvidence } | { ok: false; issues: Issue[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const issues: Issue[] = [];
  const signedOn = typeof r.signedOn === "string" ? r.signedOn : "";
  if (!validDate(signedOn)) issues.push({ field: "signedOn", message: "data da assinatura inválida (AAAA-MM-DD)" });
  else if (signedOn > today) issues.push({ field: "signedOn", message: "a data da assinatura não pode ser futura" });
  const ref = txt(r.signedInstrumentReference, 3, 300);
  if (!ref) issues.push({ field: "signedInstrumentReference", message: "identifique o instrumento assinado (3 a 300 caracteres)" });
  const list = Array.isArray(r.signatories) ? r.signatories : [];
  const signatories: Signatory[] = [];
  for (const [i, s] of list.entries()) {
    const name = txt((s as Record<string, unknown>)?.name, 3, 160); const role = txt((s as Record<string, unknown>)?.role, 2, 160);
    if (!name || !role) issues.push({ field: `signatories[${i}]`, message: "signatário exige nome e qualidade/cargo" });
    else signatories.push({ name, role });
  }
  if (signatories.length < 2 || signatories.length > 12) issues.push({ field: "signatories", message: "informe os signatários (Administração e contratado; 2 a 12)" });
  const sha = typeof r.signedFileSha256 === "string" && r.signedFileSha256.trim() ? r.signedFileSha256.trim().toLowerCase() : undefined;
  if (sha !== undefined && !SHA256.test(sha)) issues.push({ field: "signedFileSha256", message: "hash SHA-256 inválido" });
  return issues.length ? { ok: false, issues } : { ok: true, value: { signedOn, signedInstrumentReference: ref!, signatories, ...(sha ? { signedFileSha256: sha } : {}) } };
}

/** Campos mínimos do contrato para ativar (ACT-D03): da PRÓPRIA linha do contrato — nunca redigitados na ativação. */
export function missingActivationFields(ws: { contractNumber?: string | null; contractor?: string | null; object?: string | null; term?: string | null; endDate?: string | null; value?: number | string | null }): string[] {
  const missing: string[] = [];
  if (!ws.contractNumber?.trim()) missing.push("número do contrato");
  if (!ws.contractor?.trim()) missing.push("contratado");
  if (!ws.object?.trim()) missing.push("objeto");
  if (!ws.term?.trim() && !ws.endDate) missing.push("vigência (prazo ou término)");
  const v = Number(ws.value ?? 0);
  if (!Number.isFinite(v) || v < 0) missing.push("valor (não pode ser negativo)");
  return missing;
}

/** Controle jurídico DECLARADO de contrato externo (ocorrido fora do sistema; nunca "verificado"). */
export interface DeclaredLegalControl {
  readonly kind: "parecer" | "dispensa";
  readonly reference: string;
  readonly authorName: string;
  readonly authorRole: string;
  readonly actDate: string;
  /** Dispensa: fundamento (ato da autoridade jurídica — art. 53, § 5º) obrigatório. */
  readonly basis?: string;
}
export function validateDeclaredLegalControl(raw: unknown, today: string): { ok: true; value: DeclaredLegalControl } | { ok: false; issues: Issue[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const issues: Issue[] = [];
  const kind = r.kind === "parecer" || r.kind === "dispensa" ? r.kind : null;
  if (!kind) issues.push({ field: "legalControl.kind", message: "informe parecer jurídico ou dispensa fundamentada" });
  const reference = txt(r.reference, 3, 300);
  if (!reference || !/\d/.test(reference)) issues.push({ field: "legalControl.reference", message: "referência do parecer/ato com número (3 a 300 caracteres)" });
  const authorName = txt(r.authorName, 3, 160); const authorRole = txt(r.authorRole, 2, 160);
  if (!authorName || !authorRole) issues.push({ field: "legalControl.author", message: "autor/autoridade e cargo são obrigatórios" });
  const actDate = typeof r.actDate === "string" ? r.actDate : "";
  if (!validDate(actDate) || actDate > today) issues.push({ field: "legalControl.actDate", message: "data do ato inválida ou futura" });
  const basis = txt(r.basis, 20, 1000);
  if (kind === "dispensa" && !basis) issues.push({ field: "legalControl.basis", message: "dispensa exige fundamento e ato competente (20 a 1000 caracteres)" });
  return issues.length ? { ok: false, issues } : { ok: true, value: { kind: kind!, reference: reference!, authorName: authorName!, authorRole: authorRole!, actDate, ...(basis ? { basis } : {}) } };
}

// ─── divulgação × eficácia (art. 94) ───────────────────────────────────────────────────────────────────────────────
export type PublicationRecord =
  | { readonly kind: "pncp"; readonly reference: string; readonly publishedOn: string }
  | { readonly kind: "urgencia"; readonly basis: string };
export function validatePublication(raw: unknown, today: string): { ok: true; value: PublicationRecord } | { ok: false; issues: Issue[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  if (r.kind === "pncp") {
    const reference = txt(r.reference, 5, 300); const publishedOn = typeof r.publishedOn === "string" ? r.publishedOn : "";
    const issues: Issue[] = [];
    if (!reference) issues.push({ field: "reference", message: "identifique a divulgação no PNCP (nº de controle ou endereço; 5 a 300 caracteres)" });
    if (!validDate(publishedOn) || publishedOn > today) issues.push({ field: "publishedOn", message: "data da divulgação inválida ou futura" });
    return issues.length ? { ok: false, issues } : { ok: true, value: { kind: "pncp", reference: reference!, publishedOn } };
  }
  if (r.kind === "urgencia") {
    const basis = txt(r.basis, 20, 1000);
    return basis ? { ok: true, value: { kind: "urgencia", basis } } : { ok: false, issues: [{ field: "basis", message: "urgência (art. 94, § 1º) exige fundamento do processo (20 a 1000 caracteres)" }] };
  }
  return { ok: false, issues: [{ field: "kind", message: "informe a divulgação no PNCP ou a urgência do art. 94, § 1º" }] };
}

export type EffectivenessIndicator =
  /** Sem formalização registrada: a minuta não produz efeitos. */
  | "SEM_FORMALIZACAO"
  /** Formalizado; a eficácia depende da divulgação no PNCP (art. 94) ainda não registrada. */
  | "PENDENTE_DIVULGACAO_PNCP"
  /** Divulgação no PNCP registrada (declarada por quem registrou; não verificada no PNCP). */
  | "DIVULGACAO_PNCP_REGISTRADA"
  /** Urgência (art. 94, § 1º): eficácia a partir da assinatura; a divulgação continua devida. */
  | "URGENCIA_DIVULGACAO_DEVIDA"
  /** Contrato legado/registrado como em vigor fora do sistema: atos anteriores declarados, não verificados. */
  | "DECLARADO_FORA_DO_SISTEMA";
export function effectivenessIndicator(p: { status: ContractStatus; originType?: string | null; activated: boolean; publication: PublicationRecord | null }): EffectivenessIndicator {
  if (p.status === "minuta") return "SEM_FORMALIZACAO";
  // Legado sem divulgação declarada: atos anteriores declarados, não verificados; com divulgação declarada, o indicador segue a divulgação.
  if (!p.activated && p.originType === "legado" && !p.publication) return "DECLARADO_FORA_DO_SISTEMA";
  if (p.publication?.kind === "pncp") return "DIVULGACAO_PNCP_REGISTRADA";
  if (p.publication?.kind === "urgencia") return "URGENCIA_DIVULGACAO_DEVIDA";
  return p.activated ? "PENDENTE_DIVULGACAO_PNCP" : "DECLARADO_FORA_DO_SISTEMA";
}
/** Prazo legal da divulgação (art. 94, I e II): 20 dias úteis (licitação) / 10 dias úteis (contratação direta) — apenas informativo. */
export const publicationDeadlineHint = (originType?: string | null): string =>
  originType === "contratacao_direta" ? "10 (dez) dias úteis contados da assinatura (art. 94, II)" : "20 (vinte) dias úteis contados da assinatura (art. 94, I)";

// ─── extinção (arts. 137 a 139) ────────────────────────────────────────────────────────────────────────────────
export type ExtinctionHypothesis = "conclusao_objeto" | "termino_vigencia" | "extincao_unilateral" | "extincao_consensual" | "extincao_judicial_arbitral";
export interface ExtinctionHypothesisSpec {
  readonly label: string;
  /** Estado final na máquina EXISTENTE (sem estado novo): conclusão/término ⇒ encerrado; extinção antecipada ⇒ rescindido. */
  readonly target: Extract<ContractStatus, "encerrado" | "rescindido">;
  /** Referências exigidas (documentos/atos que a pessoa informa — o sistema não os produz nem presume). */
  readonly requires: readonly ("authorizationReference" | "dueProcessReference" | "agreementReference" | "decisionReference" | "completionReference" | "legalBasis")[];
}
export const EXTINCTION_HYPOTHESES: Readonly<Record<ExtinctionHypothesis, ExtinctionHypothesisSpec>> = Object.freeze({
  conclusao_objeto: { label: "Conclusão do objeto (recebimento definitivo)", target: "encerrado", requires: ["completionReference"] },
  termino_vigencia: { label: "Término do prazo de vigência", target: "encerrado", requires: ["completionReference"] },
  // Art. 138, I e § 1º: ato unilateral escrito e fundamentado da autoridade competente, assegurados contraditório e ampla defesa (art. 137).
  extincao_unilateral: { label: "Extinção unilateral pela Administração (art. 138, I)", target: "rescindido", requires: ["legalBasis", "authorizationReference", "dueProcessReference"] },
  // Art. 138, II e § 1º: acordo entre as partes, com autorização escrita e fundamentada da autoridade competente.
  extincao_consensual: { label: "Extinção consensual (art. 138, II)", target: "rescindido", requires: ["authorizationReference", "agreementReference"] },
  // Art. 138, III: decisão arbitral ou judicial.
  extincao_judicial_arbitral: { label: "Extinção por decisão judicial ou arbitral (art. 138, III)", target: "rescindido", requires: ["decisionReference"] },
});
export interface ExtinctionInput {
  readonly hypothesis: ExtinctionHypothesis;
  readonly effectiveOn: string;
  readonly reason: string;
  readonly authorityName: string;
  readonly authorityRole: string;
  readonly references: Readonly<Partial<Record<ExtinctionHypothesisSpec["requires"][number], string>>>;
}
export function validateExtinction(raw: unknown, today: string): { ok: true; value: ExtinctionInput } | { ok: false; issues: Issue[] } {
  const r = (raw ?? {}) as Record<string, unknown>;
  const issues: Issue[] = [];
  const hypothesis = typeof r.hypothesis === "string" && r.hypothesis in EXTINCTION_HYPOTHESES ? (r.hypothesis as ExtinctionHypothesis) : null;
  if (!hypothesis) return { ok: false, issues: [{ field: "hypothesis", message: "hipótese de extinção não suportada" }] };
  const effectiveOn = typeof r.effectiveOn === "string" ? r.effectiveOn : "";
  if (!validDate(effectiveOn) || effectiveOn > today) issues.push({ field: "effectiveOn", message: "data de efeito inválida ou futura" });
  const reason = txt(r.reason, 20, 2000);
  if (!reason) issues.push({ field: "reason", message: "motivação (20 a 2000 caracteres)" });
  const authorityName = txt(r.authorityName, 3, 160); const authorityRole = txt(r.authorityRole, 2, 160);
  if (!authorityName || !authorityRole) issues.push({ field: "authority", message: "autoridade que praticou o ato (nome e cargo)" });
  const refsRaw = (r.references ?? {}) as Record<string, unknown>;
  const references: Record<string, string> = {};
  for (const k of EXTINCTION_HYPOTHESES[hypothesis].requires) {
    const v = txt(refsRaw[k], 3, 500);
    if (!v) issues.push({ field: `references.${k}`, message: "referência obrigatória para esta hipótese" }); else references[k] = v;
  }
  return issues.length ? { ok: false, issues } : { ok: true, value: { hypothesis, effectiveOn, reason: reason!, authorityName: authorityName!, authorityRole: authorityRole!, references } };
}
/** Estados a partir dos quais a extinção é registrada (contrato formalizado e não terminal). */
export const EXTINGUISHABLE: readonly ContractStatus[] = ["vigente", "aditado", "apostilado"];

// ─── apostilamento (art. 136) ───────────────────────────────────────────────────────────────────────────────
/**
 * Hipóteses de registro por apostila SUPORTADAS pelo Contract Workspace (kinds existentes). Variação de valor por reajuste/repactuação (art. 136, I);
 * designação de gestor/fiscal e registros legais sem alteração contratual. Qualquer outra alteração exige TERMO ADITIVO (a apostila não a contorna).
 */
export const APOSTILLE_BASIS: Readonly<Record<string, string>> = Object.freeze({
  reajuste: "Art. 136, I, da Lei nº 14.133/2021 — variação do valor por reajuste/repactuação previstos no contrato",
  gestor: "Registro de designação de gestor do contrato (art. 117), sem alteração contratual",
  fiscal: "Registro de designação de fiscal do contrato (art. 117), sem alteração contratual",
  legal: "Art. 136 da Lei nº 14.133/2021 — registro que não caracteriza alteração do contrato",
});
