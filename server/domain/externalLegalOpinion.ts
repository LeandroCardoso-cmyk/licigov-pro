/**
 * PROMPT 16 / LICIGOV-MODULAR — registro de PARECER JURÍDICO EXTERNO (ou de DISPENSA fundamentada da análise) no processo
 * consumidor, para órgãos cuja Procuradoria não utiliza o módulo Parecer Jurídico do LiciGov Pro (regra pura, sem banco).
 *
 * Princípios (Constituição, seção LICIGOV-MODULAR):
 *  - a ausência de licença do Parecer Jurídico NÃO dispensa o parecer; a exigência jurídica NÃO obriga a contratar o módulo;
 *  - o registro externo NÃO é parecer produzido pelo LiciGov Pro: preserva a origem (`origin:external`), quem é o autor
 *    informado (decidedBy*) × quem registrou (recordedByUserId, INV-13) e NUNCA afirma assinatura nem conteúdo verificado;
 *  - arquivo anexado ⇒ hash SHA-256 calculado pelo servidor e chave emitida pelo servidor (nada informado pelo cliente);
 *    referência sem arquivo ⇒ `content:not_verified` (sem hash fictício);
 *  - a correspondência com a instrução é a DECLARADA por quem registrou, no estado material daquele momento (fingerprint
 *    material vigente, reaproveitado). Ele NÃO demonstra o que o parecerista externo examinou: só detecta mudança posterior;
 *  - registro no ledger APPEND-ONLY `institutional_decisions` (CAS, idempotência, histórico; novo registro supera o anterior,
 *    que permanece). Nenhuma tabela, motor jurídico ou kernel paralelo.
 */
import { documentReferenceSnapshot } from "./documentReference";
import { validLocalDate } from "./operationRecordSchedule";

export const EXTERNAL_LEGAL_DECISION_TYPE = "legal_opinion_record" as const;
export const DIRECT_LEGAL_RECORD_SUBJECT = "direct_procurement.legal_opinion" as const;
export const ADDENDUM_LEGAL_RECORD_SUBJECT = "contract_addendum.legal_opinion" as const;
export const addendumLegalSubjectId = (contractId: string, addendumId: string) => `${contractId}:${addendumId}`;
/** Vínculo do aditivo = termo EXATO (id + versão) que o parecer externo examinou, declarado por quem registra. */
export const addendumTermBindingSource = (termId: string, termVersion: number) => `term:${termId}:v${termVersion}`;
export const ADDENDUM_BINDING_VERSION = 1;

export const EXTERNAL_LEGAL_OUTCOMES = ["parecer_externo_anexado", "parecer_externo_referenciado", "analise_dispensada"] as const;
export type ExternalLegalOutcome = (typeof EXTERNAL_LEGAL_OUTCOMES)[number];

export const EXTERNAL_LEGAL_CONCLUSIONS = ["favoravel", "com_ressalvas", "desfavoravel", "nao_informada"] as const;
export type ExternalLegalConclusion = (typeof EXTERNAL_LEGAL_CONCLUSIONS)[number];

export const EXTERNAL_LEGAL_CONCLUSION_LABELS: Record<ExternalLegalConclusion, string> = {
  favoravel: "favorável", com_ressalvas: "favorável com ressalvas", desfavoravel: "desfavorável", nao_informada: "não informada no registro",
};

export const EXTERNAL_LEGAL_OUTCOME_LABELS: Record<ExternalLegalOutcome, string> = {
  parecer_externo_anexado: "Parecer jurídico externo anexado",
  parecer_externo_referenciado: "Parecer jurídico externo referenciado (conteúdo não conferido pelo sistema)",
  analise_dispensada: "Análise jurídica dispensada mediante fundamento registrado",
};

/** Cargo não exigido quando o documento externo não o informa — texto explícito, nunca cargo inventado. */
export const ROLE_NOT_INFORMED = "não informado no documento externo";

export const EXTERNAL_LEGAL_RECORD_INVALID = "EXTERNAL_LEGAL_RECORD_INVALID";
export const EXTERNAL_LEGAL_REFERENCE_GENERIC = "EXTERNAL_LEGAL_REFERENCE_GENERIC";

// Prefixos das evidências (strings no array `evidence` do ledger). Determinísticos e versionados pelo prefixo.
export const EV_ORIGIN_EXTERNAL = "origin:external";
export const EV_CONTENT_NOT_VERIFIED = "content:not_verified";
export const EV_CORRESPONDENCE_DECLARED = "correspondence:declared_by_recorder";
export const EV_CONCLUSION = "conclusion:";
export const EV_FILE_SHA256 = "file-sha256:";
export const EV_FILE_KEY = "file-key:";
export const EV_FILE_NAME = "file-name:";
export const EV_MATERIAL = "material-binding:v";

/** Referências vazias ou genéricas não identificam um ato: não são aceitas como prova de cumprimento de requisito. */
const GENERIC_REFERENCES = new Set([
  "parecer", "parecer juridico", "parecer externo", "externo", "anexo", "documento", "sn", "s n", "s/n", "na", "n/a", "nao", "nao informado",
  "nao se aplica", "ok", "sim", "x", "xx", "xxx", "teste", "-", "--", "...", "ver anexo", "em anexo", "procuradoria", "juridico",
]);

function fold(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9/ ]+/g, " ").replace(/\s+/g, " ").trim();
}

/** Referência institucional inequívoca: algum dígito ou identificador e não pertencente à lista de genéricos. */
export function isGenericExternalReference(reference: string): boolean {
  const f = fold(reference);
  if (f.length < 4) return true;
  if (GENERIC_REFERENCES.has(f) || GENERIC_REFERENCES.has(f.replace(/\//g, " ").trim())) return true;
  // Sem nenhum dígito (número do parecer, processo, protocolo, data) a referência não localiza um ato específico.
  return !/\d/.test(f);
}

export interface ExternalLegalRecordInput {
  readonly outcome: ExternalLegalOutcome;
  /** Identificação do parecer (nº, processo, protocolo) ou referência do ato de dispensa. */
  readonly reference: string;
  /** Autor informado (pessoa ou órgão) do parecer; para dispensa, a autoridade que a fundamentou. */
  readonly authorName: string;
  readonly authorRole?: string | null;
  /** Data do parecer/ato (AAAA-MM-DD). */
  readonly actDate: string;
  readonly conclusion?: ExternalLegalConclusion | null;
  /** Dispensa: fundamento (hipótese legal/regulamentar). Parecer: observações opcionais. */
  readonly notes?: string | null;
  readonly hasFile: boolean;
}

export type ExternalLegalValidation = { ok: true } | { ok: false; code: string; message: string };

/** Validação fail-closed — só o que o ato precisa. Pura. */
export function validateExternalLegalRecordInput(i: ExternalLegalRecordInput, today?: string): ExternalLegalValidation {
  const bad = (message: string, code = EXTERNAL_LEGAL_RECORD_INVALID): ExternalLegalValidation => ({ ok: false, code, message });
  if (!(EXTERNAL_LEGAL_OUTCOMES as readonly string[]).includes(i.outcome)) return bad("Tipo de registro inválido.");
  if (!i.authorName?.trim()) return bad(i.outcome === "analise_dispensada" ? "Informe a autoridade que fundamentou a dispensa." : "Informe o autor do parecer (pessoa ou órgão).");
  if (!validLocalDate(i.actDate ?? "")) return bad("Informe a data do ato (AAAA-MM-DD).");
  // O registro é de ato JÁ praticado: data futura descreveria um parecer ou uma dispensa que ainda não existe.
  if (today && i.actDate > today) return bad("A data do ato não pode ser futura.");
  if (isGenericExternalReference(i.reference ?? "")) {
    return bad("Informe uma referência que identifique o ato (ex.: nº do parecer, processo ou protocolo). Referências genéricas não comprovam o atendimento do requisito.", EXTERNAL_LEGAL_REFERENCE_GENERIC);
  }
  if (i.outcome === "parecer_externo_anexado" && !i.hasFile) return bad("Anexe o arquivo do parecer ou registre apenas a referência.");
  if (i.outcome !== "parecer_externo_anexado" && i.hasFile) return bad("Arquivo só é aceito no registro de parecer anexado.");
  if (i.outcome === "analise_dispensada") {
    if ((i.notes ?? "").trim().length < 20) return bad("Informe o fundamento da dispensa da análise jurídica (mínimo de 20 caracteres).");
    if (!i.authorRole?.trim()) return bad("Informe o cargo da autoridade que fundamentou a dispensa.");
  } else if (i.conclusion && !(EXTERNAL_LEGAL_CONCLUSIONS as readonly string[]).includes(i.conclusion)) {
    return bad("Conclusão inválida.");
  }
  return { ok: true };
}

/** Motivo gravado no ledger — composto do que foi informado; nada é presumido. */
export function externalLegalRecordReason(i: ExternalLegalRecordInput): string {
  const notes = (i.notes ?? "").trim().slice(0, 4000);
  if (i.outcome === "analise_dispensada") return `Dispensa da análise jurídica — fundamento informado: ${notes}`;
  const conclusion = EXTERNAL_LEGAL_CONCLUSION_LABELS[i.conclusion ?? "nao_informada"];
  return `Parecer jurídico externo registrado no processo — conclusão informada: ${conclusion}.${notes ? ` Observações: ${notes}` : ""}`;
}

export interface ExternalLegalBinding {
  readonly originDomain: string;
  readonly version: number;
  /** Fonte canônica do estado material no momento do registro (fingerprint existente). */
  readonly materialSource: string;
}

/** Evidências do registro (ordem estável). `file` só no anexado (hash/chave do SERVIDOR). */
export function externalLegalEvidence(p: {
  outcome: ExternalLegalOutcome; conclusion: ExternalLegalConclusion | null; binding: ExternalLegalBinding;
  file?: { sha256: string; key: string; name: string } | null;
}): string[] {
  const out = [EV_ORIGIN_EXTERNAL];
  if (p.outcome !== "analise_dispensada") out.push(`${EV_CONCLUSION}${p.conclusion ?? "nao_informada"}`);
  if (p.file) out.push(`${EV_FILE_SHA256}${p.file.sha256}`, `${EV_FILE_KEY}${p.file.key}`, `${EV_FILE_NAME}${p.file.name}`);
  else if (p.outcome === "parecer_externo_referenciado") out.push(EV_CONTENT_NOT_VERIFIED);
  out.push(EV_CORRESPONDENCE_DECLARED);
  out.push(`${EV_MATERIAL}${p.binding.version}:${documentReferenceSnapshot(p.binding.originDomain, "external-legal-binding", p.binding.version, p.binding.materialSource)}`);
  return out;
}

export interface ExternalLegalRecordView {
  readonly outcome: ExternalLegalOutcome;
  readonly outcomeLabel: string;
  readonly conclusion: ExternalLegalConclusion | null;
  readonly file: { sha256: string; key: string; name: string } | null;
  readonly contentVerified: false;
  readonly signatureVerified: false;
  readonly binding: { version: number; snapshot: string } | null;
}

/** Leitura das evidências gravadas. Registro sem `origin:external` não é registro externo (null). */
export function parseExternalLegalEvidence(outcome: string, evidence: readonly string[]): ExternalLegalRecordView | null {
  if (!(EXTERNAL_LEGAL_OUTCOMES as readonly string[]).includes(outcome) || !evidence.includes(EV_ORIGIN_EXTERNAL)) return null;
  const pick = (prefix: string) => evidence.find((e) => e.startsWith(prefix))?.slice(prefix.length) ?? null;
  const c = pick(EV_CONCLUSION);
  const sha = pick(EV_FILE_SHA256);
  const key = pick(EV_FILE_KEY);
  const bindingRaw = pick(EV_MATERIAL);
  const m = bindingRaw ? /^(\d+):([0-9a-f]{32})$/.exec(bindingRaw) : null;
  return {
    outcome: outcome as ExternalLegalOutcome,
    outcomeLabel: EXTERNAL_LEGAL_OUTCOME_LABELS[outcome as ExternalLegalOutcome],
    conclusion: c && (EXTERNAL_LEGAL_CONCLUSIONS as readonly string[]).includes(c) ? (c as ExternalLegalConclusion) : null,
    file: sha && key && /^[0-9a-f]{64}$/.test(sha) ? { sha256: sha, key, name: pick(EV_FILE_NAME) ?? "parecer" } : null,
    contentVerified: false,
    signatureVerified: false,
    binding: m ? { version: Number(m[1]), snapshot: m[2] } : null,
  };
}

export type ExternalBindingCorrespondence = "corresponde" | "divergente" | "nao_verificavel";

/** Compara o estado material declarado no registro com o atual (na MESMA versão de fórmula). Pura. */
export function assessExternalBinding(
  view: ExternalLegalRecordView, originDomain: string, currentSourceByVersion: ReadonlyMap<number, string>,
): ExternalBindingCorrespondence {
  if (!view.binding) return "nao_verificavel";
  const current = currentSourceByVersion.get(view.binding.version);
  if (current === undefined) return "nao_verificavel";
  return documentReferenceSnapshot(originDomain, "external-legal-binding", view.binding.version, current) === view.binding.snapshot
    ? "corresponde" : "divergente";
}

/** Caminho pelo qual a exigência jurídica está (ou não) atendida — LICIGOV-MODULAR. */
export type LegalOpinionCompliancePath =
  | "nao_exigido" | "parecer_interno" | "parecer_externo_anexado" | "parecer_externo_referenciado" | "analise_dispensada" | "pendente";

export interface LegalOpinionCompliance {
  readonly required: boolean;
  readonly satisfied: boolean;
  readonly path: LegalOpinionCompliancePath;
  /** Mensagem proporcional à situação (nunca comercial). */
  readonly message: string;
  /** Id da decisão externa que satisfaz (revalidado sob lock na publicação). */
  readonly externalRecordId: string | null;
}

export const LEGAL_PENDING_GUIDANCE =
  "Análise jurídica pendente. Você pode continuar elaborando os documentos preparatórios. Para publicar, vincule o parecer jurídico produzido internamente ou externamente, conforme as exigências aplicáveis à contratação.";

/**
 * Atendimento da exigência jurídica: parecer interno com correspondência demonstrada OU registro externo corrente cuja
 * correspondência declarada ainda vale para o estado material atual. Pura; a licença comercial NÃO é entrada desta função.
 */
export function evaluateLegalOpinionCompliance(p: {
  required: boolean;
  internalSatisfied: boolean;
  external: { id: string; view: ExternalLegalRecordView; correspondence: ExternalBindingCorrespondence } | null;
}): LegalOpinionCompliance {
  if (!p.required) return { required: false, satisfied: true, path: "nao_exigido", message: "Este fluxo não exige parecer jurídico.", externalRecordId: null };
  if (p.internalSatisfied) return { required: true, satisfied: true, path: "parecer_interno", message: "Parecer jurídico interno disponível e correspondente à instrução atual.", externalRecordId: null };
  if (p.external) {
    const { view, correspondence } = p.external;
    if (correspondence === "corresponde") {
      return {
        required: true, satisfied: true, path: view.outcome, externalRecordId: p.external.id,
        message: `${view.outcomeLabel}; correspondência com a instrução atual declarada por quem registrou (não verificada pelo sistema quanto ao conteúdo).`,
      };
    }
    return {
      required: true, satisfied: false, path: "pendente", externalRecordId: null,
      message: correspondence === "divergente"
        ? `${view.outcomeLabel} preservado, mas a contratação mudou depois do registro — reavaliação jurídica necessária. Registre o novo parecer ou confirme a correspondência pela autoridade responsável.`
        : `${view.outcomeLabel} preservado, sem estado material verificável — registre novamente para vincular à instrução atual.`,
    };
  }
  return { required: true, satisfied: false, path: "pendente", message: LEGAL_PENDING_GUIDANCE, externalRecordId: null };
}
