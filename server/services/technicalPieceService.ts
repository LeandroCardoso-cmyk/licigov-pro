/**
 * PB-DOC-JOURNEY-01 — peças técnicas do Projeto Básico elaboradas fora do sistema: registrar, substituir, retirar, listar e baixar.
 *
 * REUTILIZA (nada paralelo): livro de decisões só de acréscimo `institutional_decisions` (revisão esperada, idempotência, histórico), armazenamento de
 * evidências (`evidenceStorageService`: chave do servidor, compensação segura), política de anexos (tipo, assinatura de bytes, 10 MB) e a
 * linha do tempo do processo. Nenhuma migration e nenhum motor de documento.
 *
 * O arquivo nunca é alterado nem interpretado. Registrar como OFICIAL, substituir peça OFICIAL e retirar exigem gestor com vínculo real no órgão;
 * ainda assim é declaração de quem registra, nunca conferência técnica, ART/RRT verificada ou aprovação de engenharia pelo sistema.
 */
import { TRPCError } from "@trpc/server";
import { createHash } from "node:crypto";
import { getDb } from "../db/connection";
import {
  DecisionWriteRaceError, getCurrentDecision, getDecisionByIdempotencyKey, insertDecision, listDecisions, listDecisionsBySubjectPrefix, lockDecisionSubject,
} from "../db/institutionalDecisions";
import { getProcess, lockActiveProcessTx, recordProcessEvent, type ProcurementExecutor } from "../db/procurement";
import { brasiliaDateIso } from "../domain/brazilianDateTime";
import {
  DECISION_MESSAGES, DECISION_STALE_REVISION, planDecision, validateDecisionRequest, type DecisionRequest, type InstitutionalDecision,
} from "../domain/institutionalDecision";
import { decodeGovernedPayload, encodeGovernedPayload } from "../domain/institutionalTemplates/governedSources";
import { timelineSummaryForAccess } from "../domain/institutionalAuthority";
import { ALLOWED_TASK_ATTACHMENT_MIME_TYPES, sanitizeAttachmentFileName, validateTaskAttachment } from "../domain/taskAttachmentPolicy";
import {
  MAX_TECHNICAL_PIECES, TECHNICAL_PIECE_DECISION, TECHNICAL_PIECE_ID, TECHNICAL_PIECE_LABEL, TECHNICAL_PIECE_SCHEMA, TECHNICAL_PIECE_SUBJECT, isTechnicalPieceKey,
  technicalPieceDeclaration, technicalPieceId, technicalPieceKey, technicalPiecePayload, technicalPieceSubject,
  type TechnicalPiece, type TechnicalPieceDeclaration, type TechnicalPieceOutcome, type TechnicalPiecePayload, type TechnicalPieceVersion,
} from "../domain/technicalPieces";
import { citedInOfficialProjetoBasico } from "./officialPieceCitations";
import { compensateStoredObject, discardEvidenceFile, readEvidenceFile, storeEvidenceFile } from "./evidenceStorageService";
import { requireInstitutionalAuthority } from "./institutionalAuthorityService";
import { electronicAuthority } from "./institutionalTemplates/electronicAuthority";
import { serviceLogger } from "./observabilityService";
import { runTransactionWithDeadlockRetry } from "./transactionDeadlockRetry";

const log = serviceLogger("TechnicalPieces");
const NOT_FOUND = "Processo não encontrado nesta organização.";
const PIECE_NOT_FOUND = "Peça técnica não encontrada neste processo.";
/** Nome como a pessoa o conhece, sem caminho nem caracteres de controle; o nome seguro só entra na chave e no cabeçalho do download. */
const displayName = (name: string): string => (name.split(/[\\/]/).pop() ?? "").replace(/[\u0000-\u001f|<>"]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200) || "arquivo";

export interface PieceActor {
  readonly userId: number; readonly userName: string | null | undefined; readonly userEmail: string | null | undefined;
  readonly orgRole: string | null | undefined; readonly platformTechnicalAccess?: boolean;
}
interface Scope { readonly organizationId: number; readonly processId: string; readonly correlationId: string }

export function parseTechnicalPiece(d: InstitutionalDecision): (TechnicalPieceVersion & { readonly key: string }) | null {
  const decoded = decodeGovernedPayload(d.evidence, TECHNICAL_PIECE_SCHEMA);
  const parsed = decoded ? technicalPiecePayload.safeParse(decoded.payload) : null;
  if (!parsed?.success) return null;
  const { key, ...file } = parsed.data.file;
  return {
    pieceId: d.subjectId.split(":")[1] ?? "", revision: d.revision, outcome: d.outcome as TechnicalPieceOutcome, declaration: parsed.data.declaration, file, key,
    recordedAt: d.decidedAt, recordedBy: d.decidedByName, reason: d.reason,
  };
}

/** Peças do processo com todo o histórico. Registro ilegível recusa a leitura inteira: a lista nunca sai "quase completa". */
export async function listTechnicalPieces(organizationId: number, processId: string, exec?: ProcurementExecutor): Promise<TechnicalPiece[]> {
  const rows = await listDecisionsBySubjectPrefix(organizationId, TECHNICAL_PIECE_SUBJECT, `${processId}:`, exec, { locking: exec !== undefined });
  const byPiece = new Map<string, TechnicalPieceVersion[]>();
  for (const d of rows) {
    const v = parseTechnicalPiece(d);
    if (!v) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O registro de uma peça técnica deste processo não passa na verificação de integridade. Nada foi alterado." });
    const { key: _key, ...version } = v;
    byPiece.set(v.pieceId, [...(byPiece.get(v.pieceId) ?? []), version]);
  }
  return [...byPiece.entries()].map(([pieceId, versions]) => ({ pieceId, current: versions[versions.length - 1], history: versions.slice(0, -1).reverse() }))
    .sort((a, b) => TECHNICAL_ORDER(a) - TECHNICAL_ORDER(b) || a.current.declaration.title.localeCompare(b.current.declaration.title, "pt-BR") || a.pieceId.localeCompare(b.pieceId));
}
const TECHNICAL_ORDER = (p: TechnicalPiece): number => Object.keys(TECHNICAL_PIECE_LABEL).indexOf(p.current.declaration.type);

export interface RecordedPiece { readonly pieceId: string; readonly revision: number; readonly replayed: boolean; readonly sha256: string }

/** Gravação única (registro, nova versão e retirada), sob a trava do processo. */
async function write(p: Scope & {
  readonly actor: PieceActor; readonly pieceId: string; readonly expectedRevision: number; readonly idempotencyKey: string; readonly outcome: TechnicalPieceOutcome;
  readonly reason: string; readonly payload: (current: ReturnType<typeof parseTechnicalPiece>) => TechnicalPiecePayload; readonly summary: (d: InstitutionalDecision, v: TechnicalPiecePayload) => string;
}): Promise<{ decision: InstitutionalDecision; replayed: boolean; committed: boolean }> {
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível: nada foi registrado." });
  const subjectId = technicalPieceSubject(p.processId, p.pieceId);
  const authority = electronicAuthority({ ...p.actor, today: brasiliaDateIso(), action: "Registro de peça técnica", note: p.reason });
  return runTransactionWithDeadlockRetry({ label: "technical_piece.record", organizationId: p.organizationId, correlationId: p.correlationId }, () => db.transaction(async (raw) => {
    const tx = raw as unknown as ProcurementExecutor;
    if (!(await lockActiveProcessTx(tx, p.organizationId, p.processId)) || !(await lockDecisionSubject(tx, p.organizationId, TECHNICAL_PIECE_SUBJECT, subjectId))) {
      throw new TRPCError({ code: "NOT_FOUND", message: NOT_FOUND });
    }
    const byKey = await getDecisionByIdempotencyKey(tx, p.organizationId, p.idempotencyKey);
    const currentDecision = await getCurrentDecision(tx, p.organizationId, TECHNICAL_PIECE_SUBJECT, subjectId, { locking: true });
    const current = currentDecision ? parseTechnicalPiece(currentDecision) : null;
    if (currentDecision && !current) throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O registro atual desta peça não passa na verificação de integridade. Nada foi alterado." });
    const payload = p.payload(current);
    if (!byKey) {
      const needsManager = p.outcome === "retirada" || payload.declaration.situation === "OFICIAL" || current?.declaration.situation === "OFICIAL" || current?.outcome === "retirada";
      if (needsManager) {
        await requireInstitutionalAuthority({ userId: p.actor.userId, organizationId: p.organizationId, minRole: "manager", operation: "technical_piece.official", correlationId: p.correlationId, executor: tx });
      }
      if (p.outcome === "retirada" && (!current || current.outcome === "retirada")) throw new TRPCError({ code: "CONFLICT", message: "Esta peça já foi retirada ou não existe mais. Recarregue a lista." });
      if (p.outcome === "registrada") {
        const all = await listTechnicalPieces(p.organizationId, p.processId, tx);
        const same = all.find((x) => x.pieceId !== p.pieceId && x.current.outcome === "registrada" && x.current.file.sha256 === payload.file.sha256);
        if (same) throw new TRPCError({ code: "CONFLICT", message: `Este mesmo arquivo já está registrado como “${same.current.declaration.title}”. Nada foi registrado de novo.` });
        if (!current && all.length >= MAX_TECHNICAL_PIECES) throw new TRPCError({ code: "PRECONDITION_FAILED", message: `O processo já tem ${MAX_TECHNICAL_PIECES} peças técnicas registradas.` });
        if (current?.outcome === "registrada" && current.file.sha256 === payload.file.sha256 && JSON.stringify(current.declaration) === JSON.stringify(payload.declaration)) {
          throw new TRPCError({ code: "CONFLICT", message: "O arquivo e os dados são iguais aos da versão vigente. Nada mudou." });
        }
      }
    }
    const request: DecisionRequest = {
      organizationId: p.organizationId, subjectType: TECHNICAL_PIECE_SUBJECT, subjectId, decisionType: TECHNICAL_PIECE_DECISION, outcome: p.outcome,
      decidedByName: authority.decidedByName, decidedByRole: authority.decidedByRole, decidedByUserId: authority.decidedByUserId ?? null, decidedAt: authority.decidedAt,
      basisReference: authority.basisReference, reason: authority.reason, evidence: encodeGovernedPayload(TECHNICAL_PIECE_SCHEMA, payload).evidence,
      recordedByUserId: p.actor.userId, expectedRevision: p.expectedRevision, idempotencyKey: p.idempotencyKey, correlationId: p.correlationId,
    };
    const valid = validateDecisionRequest(request);
    if (!valid.ok) throw new TRPCError({ code: "BAD_REQUEST", message: `${DECISION_MESSAGES[valid.code] ?? valid.code} Nada foi registrado.` });
    if (byKey) {
      if (!sameRequest(byKey, request, payload)) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES.DECISION_IDEMPOTENCY_CONFLICT });
      return { decision: byKey, replayed: true, committed: false };
    }
    const plan = planDecision(request, { byIdempotencyKey: null, current: currentDecision });
    if (plan.kind === "conflict") throw new TRPCError({ code: "CONFLICT", message: "A peça foi alterada por outra pessoa desde que você abriu a tela. Recarregue antes de registrar." });
    await insertDecision(tx, plan.decision);
    await recordProcessEvent({
      organizationId: p.organizationId, processId: p.processId, eventType: "change", actor: String(p.actor.userId), summary: p.summary(plan.decision, payload),
      refId: plan.decision.id, correlationId: p.correlationId, idempotencyKey: plan.decision.id,
    }, tx);
    return { decision: plan.decision, replayed: false, committed: true };
  })).catch((err: unknown) => {
    if (err instanceof DecisionWriteRaceError) throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES[DECISION_STALE_REVISION] });
    throw err;
  });
}

/** Mesmo pedido? Compara o que a pessoa declarou e o conteúdo do arquivo; a chave de armazenamento muda a cada envio e não conta. */
function sameRequest(prior: InstitutionalDecision, request: Pick<DecisionRequest, "subjectType" | "subjectId" | "outcome" | "recordedByUserId" | "reason">, payload: Omit<TechnicalPiecePayload, "file"> & { readonly file: { readonly sha256: string } }): boolean {
  const v = prior.subjectType === TECHNICAL_PIECE_SUBJECT ? parseTechnicalPiece(prior) : null;
  return !!v && prior.subjectId === request.subjectId && prior.outcome === request.outcome && prior.recordedByUserId === request.recordedByUserId && prior.reason === request.reason
    && v.file.sha256 === payload.file.sha256 && encodeGovernedPayload("d", v.declaration).hash === encodeGovernedPayload("d", payload.declaration).hash;
}

/** Peça nova (sem `pieceId`) ou nova versão de uma peça existente. O original é guardado como recebido. */
export async function registerTechnicalPiece(p: Scope & {
  readonly actor: PieceActor; readonly pieceId?: string; readonly expectedRevision: number; readonly idempotencyKey: string; readonly declaration: TechnicalPieceDeclaration;
  readonly file: { readonly fileName: string; readonly mimeType: string; readonly content: Buffer };
}): Promise<RecordedPiece> {
  const parsed = technicalPieceDeclaration.safeParse(p.declaration);
  if (!parsed.success) throw new TRPCError({ code: "BAD_REQUEST", message: `Dados da peça inválidos: ${parsed.error.issues[0]?.message ?? "confira os campos"}.` });
  const declaration = JSON.parse(JSON.stringify(Object.fromEntries(Object.entries(parsed.data).filter(([, v]) => v !== null && v !== undefined)))) as TechnicalPieceDeclaration;
  if (declaration.documentDate && declaration.documentDate > brasiliaDateIso()) throw new TRPCError({ code: "BAD_REQUEST", message: "A data do documento não pode ser futura." });
  if (!ALLOWED_TASK_ATTACHMENT_MIME_TYPES.includes(p.file.mimeType)) throw new TRPCError({ code: "BAD_REQUEST", message: "Formato não aceito. Envie PDF, Word, Excel, imagem ou texto (desenhos em PDF)." });
  const check = validateTaskAttachment(p.file.content, p.file.mimeType);
  if (!check.valid) throw new TRPCError({ code: "BAD_REQUEST", message: check.reason ?? "Arquivo inválido." });
  if (!(await getProcess(p.processId, p.organizationId))) throw new TRPCError({ code: "NOT_FOUND", message: NOT_FOUND });
  const idempotencyKey = p.idempotencyKey.trim();
  if (p.pieceId !== undefined && !TECHNICAL_PIECE_ID.test(p.pieceId)) throw new TRPCError({ code: "NOT_FOUND", message: PIECE_NOT_FOUND });
  const pieceId = p.pieceId ?? technicalPieceId(p.organizationId, p.processId, idempotencyKey);
  const subjectId = technicalPieceSubject(p.processId, pieceId);
  if (p.pieceId) {
    if (p.expectedRevision < 1 || !(await getCurrentDecision(null, p.organizationId, TECHNICAL_PIECE_SUBJECT, subjectId))) throw new TRPCError({ code: "NOT_FOUND", message: PIECE_NOT_FOUND });
  } else if (p.expectedRevision !== 0) throw new TRPCError({ code: "BAD_REQUEST", message: "Peça nova começa sem versão anterior." });

  const sha256 = createHash("sha256").update(p.file.content).digest("hex");
  const reason = p.pieceId ? `Nova versão da peça técnica: ${declaration.title}` : `Registro da peça técnica: ${declaration.title}`;
  // Reenvio da mesma solicitação: devolve o registro sem guardar outro arquivo.
  const db = await getDb();
  const prior = db ? await getDecisionByIdempotencyKey(db as unknown as ProcurementExecutor, p.organizationId, idempotencyKey) : null;
  if (prior) {
    if (!sameRequest(prior, { subjectType: TECHNICAL_PIECE_SUBJECT, subjectId, outcome: "registrada", recordedByUserId: p.actor.userId, reason }, { declaration, file: { sha256 } })) {
      throw new TRPCError({ code: "CONFLICT", message: DECISION_MESSAGES.DECISION_IDEMPOTENCY_CONFLICT });
    }
    return { pieceId, revision: prior.revision, replayed: true, sha256 };
  }
  // Autoridade antes de guardar qualquer arquivo; refeita sob a trava.
  if (declaration.situation === "OFICIAL") {
    await requireInstitutionalAuthority({ userId: p.actor.userId, organizationId: p.organizationId, minRole: "manager", operation: "technical_piece.official", correlationId: p.correlationId });
  }
  const safeName = sanitizeAttachmentFileName(p.file.fileName);
  const { key } = await storeEvidenceFile({ key: technicalPieceKey(p.processId, safeName, Date.now()), content: p.file.content, mimeType: p.file.mimeType });
  const payload: TechnicalPiecePayload = { declaration, file: { key, name: displayName(p.file.fileName), mimeType: p.file.mimeType, sizeBytes: p.file.content.length, sha256 } };
  let out: Awaited<ReturnType<typeof write>>;
  try {
    out = await write({
      ...p, idempotencyKey, pieceId, outcome: "registrada", reason, payload: () => payload,
      summary: (d, v) => `Peça técnica registrada (versão ${d.revision} no processo): ${TECHNICAL_PIECE_LABEL[v.declaration.type]}, “${v.declaration.title}”, versão declarada ${v.declaration.externalVersion}, ${v.declaration.situation === "OFICIAL" ? "declarada oficial" : "preliminar"}. Arquivo ${v.file.name} (sha256 ${sha256.slice(0, 12)}…). O conteúdo técnico não é conferido pelo sistema.`,
    });
  } catch (err) {
    // Recusa nossa ⇒ nada foi gravado; falha de outra natureza pode ter ocorrido na confirmação e o arquivo é preservado.
    await compensateStoredObject(key, { notCommitted: err instanceof TRPCError, context: { flow: "technical_piece", organizationId: p.organizationId, correlationId: p.correlationId } });
    throw err;
  }
  if (out.replayed) await discardEvidenceFile(key);
  log.info(out.replayed ? "technical_piece_replayed" : "technical_piece_recorded", { organizationId: p.organizationId, processId: p.processId, pieceId, revision: out.decision.revision, correlationId: p.correlationId });
  return { pieceId, revision: out.decision.revision, replayed: out.replayed, sha256 };
}

/** Retirada: a peça deixa de integrar o Projeto Básico; arquivo, versões e quem registrou continuam no histórico. */
export async function withdrawTechnicalPiece(p: Scope & { readonly actor: PieceActor; readonly pieceId: string; readonly expectedRevision: number; readonly idempotencyKey: string; readonly reason: string }): Promise<RecordedPiece> {
  if (!TECHNICAL_PIECE_ID.test(p.pieceId)) throw new TRPCError({ code: "NOT_FOUND", message: PIECE_NOT_FOUND });
  if (p.reason.trim().length < 10) throw new TRPCError({ code: "BAD_REQUEST", message: "Informe o motivo da retirada (mínimo de 10 caracteres)." });
  const out = await write({
    ...p, idempotencyKey: p.idempotencyKey.trim(), outcome: "retirada", reason: p.reason.trim(),
    payload: (current) => {
      if (!current) throw new TRPCError({ code: "NOT_FOUND", message: PIECE_NOT_FOUND });
      return { declaration: current.declaration, file: { ...current.file, key: current.key } };
    },
    summary: (d, v) => `Peça técnica retirada (versão ${d.revision} no processo): “${v.declaration.title}”. Motivo: ${p.reason.trim()}. O arquivo e as versões anteriores permanecem no histórico.`,
  });
  return { pieceId: p.pieceId, revision: out.decision.revision, replayed: out.replayed, sha256: parseTechnicalPiece(out.decision)!.file.sha256 };
}

/**
 * Arquivo de UMA versão da peça, conferida neste órgão e processo. Os bytes entregues são os MESMOS que acabaram de ser conferidos com o SHA-256 registrado
 * (até 10 MB, como no envio): não há link para o armazenamento, e por isso nenhuma janela entre a conferência e a entrega. Peça retirada só é baixada por gestor com vínculo no órgão, salvo quando
 * integra uma versão oficial do Projeto Básico: nesse caso o arquivo é parte do documento emitido e continua acessível a quem lê o processo.
 */
export async function technicalPieceDownload(p: Scope & { readonly userId: number; readonly pieceId: string; readonly revision: number; readonly platformTechnicalAccess?: boolean }): Promise<{ contentBase64: string; mimeType: string; fileName: string; sha256: string }> {
  if (!TECHNICAL_PIECE_ID.test(p.pieceId)) throw new TRPCError({ code: "NOT_FOUND", message: PIECE_NOT_FOUND });
  const all = await listDecisions(p.organizationId, TECHNICAL_PIECE_SUBJECT, technicalPieceSubject(p.processId, p.pieceId));
  const decision = all.find((d) => d.revision === p.revision);
  const v = decision ? parseTechnicalPiece(decision) : null;
  if (!v || !isTechnicalPieceKey(v.key, p.processId)) throw new TRPCError({ code: "NOT_FOUND", message: PIECE_NOT_FOUND });
  if (all[all.length - 1].outcome === "retirada" && !(await citedInOfficialProjetoBasico(p.organizationId, p.processId, v.file.sha256))) {
    await requireInstitutionalAuthority({ userId: p.userId, organizationId: p.organizationId, minRole: "manager", operation: "technical_piece.withdrawn_download", correlationId: p.correlationId });
  }
  // O arquivo guardado é relido e comparado com o registro: trocado, corrompido ou ausente ⇒ nenhum arquivo e nenhum evento de download.
  const stored = await readEvidenceFile(v.key).catch((err: unknown) => {
    log.error("technical_piece_unreadable", { organizationId: p.organizationId, processId: p.processId, pieceId: p.pieceId, revision: p.revision, correlationId: p.correlationId, error: err instanceof Error ? err.name : "erro" });
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "Não foi possível ler o arquivo guardado desta peça. Tente de novo; se continuar, avise o suporte." });
  });
  if (stored.length !== v.file.sizeBytes || createHash("sha256").update(stored).digest("hex") !== v.file.sha256) {
    log.error("technical_piece_integrity_mismatch", { organizationId: p.organizationId, processId: p.processId, pieceId: p.pieceId, revision: p.revision, correlationId: p.correlationId });
    throw new TRPCError({ code: "PRECONDITION_FAILED", message: "O arquivo guardado não é igual ao que foi registrado (o código SHA-256 não confere). O download foi recusado; avise o suporte." });
  }
  await recordProcessEvent({
    organizationId: p.organizationId, processId: p.processId, eventType: "change", actor: String(p.userId),
    summary: timelineSummaryForAccess(`Peça técnica baixada: “${v.declaration.title}” (versão ${v.revision} no processo; sha256 ${v.file.sha256.slice(0, 12)}…).`, p.platformTechnicalAccess ?? false),
    refId: decision!.id, correlationId: p.correlationId,
  });
  return { contentBase64: stored.toString("base64"), mimeType: v.file.mimeType, fileName: v.file.name, sha256: v.file.sha256 };
}
