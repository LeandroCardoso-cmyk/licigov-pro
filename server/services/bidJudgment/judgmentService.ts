/**
 * Central de Julgamento Inteligente — orquestração.
 *
 * Reaproveita processo, importação de arquivos, armazenamento, motor de IA, orçamento cognitivo, idempotência, linha do tempo e
 * exportação. O módulo só acrescenta os registros próprios. Nenhuma função daqui habilita, inabilita, aceita ou desclassifica:
 * o que existe é verificação, sugestão, conferência de pessoa e fato declarado.
 */
import { createHash } from "crypto";
import { TRPCError } from "@trpc/server";
import { z } from "zod";
import { getProcess, listProcesses, recordProcessEvent } from "../../db/procurement";
import { getLatestOfficialPromotion } from "../../db/officialDocumentPromotions";
import { getOfficialDocument } from "../../db/officialDocuments";
import { getImportSession } from "../fileIngestionService";
import { storagePut } from "../../storage";
import { exportDocument, formatBrazilianDateTime, type ExportFormat } from "../documentExportService";
import { serviceLogger } from "../observabilityService";
import { canonicalDigest, type CanonicalValue } from "../../domain/canonicalJson";
import { validateCNPJ } from "../cnpjValidator";
import {
  appendRecords, clearRetryablePages, conflict, currentRecords, findWorkspace, findWorkspaceByProcess, listWorkspaces, getDocument, insertDocument, listDocuments, loadPages, openWorkspaceRow, pageStates, recordHistory, setCancelled,
  type Actor, type DocumentRow, type NewRecord, type RecordRow, type Scope, type WorkspaceRow,
} from "../../db/bidJudgmentRepository";
import { formatOf } from "./documentReading";
import { analyzeEngineering, engineeringInputSchema, type EngineeringInput } from "../../domain/bidJudgment/engineering";
import { checkLength, fullDraft, isProposalDraft, PART_SEPARATOR, pointOfPending, pointsOfProposal, shortDraft, type DraftPoint } from "../../domain/bidJudgment/drafts";
import { selectPages } from "../../domain/bidJudgment/assistedAnalysis";
import { effectiveResult, findingDelta, isOpen, reconcilePendencies, type Assessed } from "../../domain/bidJudgment/pendencies";
import { compareProposal, readItemTable, readPastedTable, splitRow, type ItemTable } from "../../domain/bidJudgment/proposal";
import { analyzeRequirement, contextOf, appliesToBidder, lotsMatch } from "../../domain/bidJudgment/qualification";
import { buildReport, type CoverageView } from "../../domain/bidJudgment/report";
import { correctionBlocksAll, extractMatrix, openAmbiguities, reconcileMatrix, requirementHash, type MatrixDiff } from "../../domain/bidJudgment/requirementMatrix";
import { readNoticeVersion, withRelations } from "../../domain/bidJudgment/noticeVersion";
import { suggestSettings, type Suggestion } from "../../domain/bidJudgment/noticeSuggestions";
import { FISCAL_RULE, isFiscal, judgmentNote, type PhaseSequence } from "../../domain/bidJudgment/phaseSequence";
import { sequenceFor } from "./sequenceSource";
import { readProposalTerms, readSheetFacts, type ProposalTermsReading, type SheetFacts } from "../../domain/bidJudgment/sheetFacts";
import {
  bidderSchema, declaredFactSchema, DEFAULT_SETTINGS, DRAFT_LABEL, draftSchema, findingSchema, humanReviewSchema, isInstrumentRole, isQualificationRole, isReadable, matrixSchema, noticeRelationSchema, pendingSchema, proposalSchema, responseSchema, scanSchema, settingsSchema,
  type Bidder, type CheckResult, type DeclaredFact, type DocumentRole, type DraftKind, type Finding, type HumanReview, type JudgmentDraft, type JudgmentSettings, type NoticeRelation, type PageText, type Pending, type PendingResponse, type Proposal, type Requirement, type RequirementMatrix, type Scan,
} from "../../domain/bidJudgment/types";

const log = serviceLogger("JudgmentService");
const notFound = (m: string) => new TRPCError({ code: "NOT_FOUND", message: m });
const precondition = (m: string) => new TRPCError({ code: "PRECONDITION_FAILED", message: m });
const KIND = { settings: "settings", matrix: "matrix", bidder: "bidder", finding: "finding", review: "review", pending: "pending", draft: "draft", fact: "fact", proposal: "proposal", engineering: "engineering", pageAck: "page_ack", scan: "scan", response: "response", notice: "notice" } as const;
const ALL_KINDS = Object.values(KIND);
const REFERENCE = "referencia";
export type ProposalStage = "referencia" | "inicial" | "ajustada";

export interface Versioned<T> { readonly value: T; readonly revision: number; readonly at: string; readonly actorUserId: number; readonly origin: string }
/** Registro que não passa no contrato vigente é erro visível, nunca dado parcial. */
function parsed<T>(schema: z.ZodType<T>, r: RecordRow): Versioned<T> {
  const p = schema.safeParse(typeof r.payload === "string" ? JSON.parse(r.payload) : r.payload);
  if (!p.success) { log.error("judgment_record_invalid", { organizationId: r.organizationId, workspaceId: r.workspaceId, kind: r.kind, revision: r.revision }); throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Um registro da central não pôde ser lido. Nada foi alterado." }); }
  return { value: p.data, revision: r.revision, at: r.createdAt.toISOString(), actorUserId: r.actorUserId, origin: r.origin };
}

export interface Central {
  readonly scope: Scope; readonly row: WorkspaceRow; readonly process: { readonly id: string; readonly number: string; readonly object: string };
  readonly settings: Versioned<JudgmentSettings> | null; readonly matrix: Versioned<RequirementMatrix> | null;
  readonly bidders: ReadonlyMap<string, Versioned<Bidder>>; readonly findings: ReadonlyMap<string, Versioned<Finding>>; readonly reviews: ReadonlyMap<string, Versioned<HumanReview>>;
  readonly pendings: ReadonlyMap<string, Versioned<Pending>>; readonly drafts: ReadonlyMap<string, Versioned<JudgmentDraft>>; readonly facts: ReadonlyMap<string, Versioned<DeclaredFact>>;
  readonly proposals: ReadonlyMap<string, Versioned<Proposal>>; readonly engineering: ReadonlyMap<string, Versioned<EngineeringInput>>; readonly acks: ReadonlySet<string>;
  readonly scans: ReadonlyMap<string, Versioned<Scan>>; readonly responses: readonly PendingResponse[];
  /** Como cada edital ou retificação posterior se relaciona com os anteriores, por documento. */ readonly notices: ReadonlyMap<string, Versioned<NoticeRelation>>;
  readonly documents: readonly DocumentRow[];
}

/** Toda leitura e toda escrita passam por aqui: central e processo têm de ser do órgão, e o processo precisa estar ativo. */
export async function loadCentral(scope: Scope): Promise<Central> {
  const row = await findWorkspace(scope); if (!row) throw notFound("Central de julgamento não encontrada neste órgão.");
  const process = await getProcess(row.processId, scope.organizationId); if (!process) throw notFound("O processo desta central não está ativo neste órgão.");
  const [records, documents] = await Promise.all([currentRecords(scope, ALL_KINDS), listDocuments(scope)]);
  const of = <T>(kind: string, schema: z.ZodType<T>) => new Map(records.filter((r) => r.kind === kind).map((r) => [r.entityKey, parsed(schema, r)] as const));
  const notices = of(KIND.notice, noticeRelationSchema);
  return {
    scope, row, notices, process: { id: process.id, number: process.processNumber, object: process.object },
    settings: of(KIND.settings, settingsSchema).get("main") ?? null, matrix: of(KIND.matrix, matrixSchema).get("main") ?? null, bidders: of(KIND.bidder, bidderSchema), findings: of(KIND.finding, findingSchema),
    reviews: of(KIND.review, humanReviewSchema), pendings: of(KIND.pending, pendingSchema), drafts: of(KIND.draft, draftSchema), facts: of(KIND.fact, declaredFactSchema), proposals: of(KIND.proposal, proposalSchema),
    engineering: of(KIND.engineering, engineeringInputSchema), scans: of(KIND.scan, scanSchema), responses: [...of(KIND.response, responseSchema).values()].map((x) => x.value), acks: new Set(records.filter((r) => r.kind === KIND.pageAck).map((r) => r.entityKey)), documents: withRelations(documents, new Map([...notices].map(([k, v]) => [k, v.value]))),
  };
}
export const settingsOf = (c: Central): JudgmentSettings => c.settings?.value ?? DEFAULT_SETTINGS;
export function bidderOf(c: Central, key: string): Bidder { const b = c.bidders.get(key); if (!b) throw notFound("Licitante não encontrado nesta central."); return b.value; }
const rec = (kind: string, entityKey: string, expectedRevision: number, payload: unknown, origin: NewRecord["origin"]): NewRecord => ({ kind, entityKey, expectedRevision, payload, origin });
export const event = (c: Pick<Central, "scope" | "row">, actor: Actor, summary: string, executor?: Parameters<typeof recordProcessEvent>[1]) =>
  recordProcessEvent({ organizationId: c.scope.organizationId, processId: c.row.processId, eventType: "judgment", actor: String(actor.userId), summary, refId: c.row.id, correlationId: actor.correlationId }, executor);

// ─── Abertura, dados do certame e licitantes ─────────────────────────────────

export async function openCentral(p: { organizationId: number; processId: string; actor: Actor }): Promise<{ workspaceId: string; created: boolean }> {
  const process = await getProcess(p.processId, p.organizationId); if (!process) throw notFound("Processo não encontrado neste órgão.");
  const native = await getLatestOfficialPromotion(p.organizationId, p.processId, "edital");
  const { row, created } = await openWorkspaceRow({ organizationId: p.organizationId, processId: p.processId, origin: native ? "nativo" : "legado", ...p.actor });
  if (created) await event({ scope: { organizationId: p.organizationId, workspaceId: row.id }, row }, p.actor, "Central de julgamento aberta.");
  return { workspaceId: row.id, created };
}
export async function saveSettings(scope: Scope, value: JudgmentSettings, expectedRevision: number, actor: Actor): Promise<void> { await loadCentral(scope); await appendRecords(scope, [rec(KIND.settings, "main", expectedRevision, value, "pessoa")], actor); }
export async function saveBidder(scope: Scope, p: { bidderKey: string | null; value: Bidder; expectedRevision: number }, actor: Actor): Promise<{ bidderKey: string }> {
  const c = await loadCentral(scope);
  if (!validateCNPJ(p.value.cnpj).isValid) throw new TRPCError({ code: "BAD_REQUEST", message: "O CNPJ informado não é válido." });
  // A chave vem do CNPJ: o mesmo licitante nunca entra duas vezes, nem em cadastro simultâneo.
  const key = p.bidderKey ?? `L${p.value.cnpj}`;
  if (p.bidderKey && !c.bidders.has(p.bidderKey)) throw notFound("Licitante não encontrado nesta central.");
  if (!p.bidderKey && c.bidders.has(key)) throw conflict("Este CNPJ já está cadastrado nesta central.");
  // Trocar o CNPJ transformaria documentos de uma empresa em documentos de outra.
  if (key !== `L${p.value.cnpj}`) throw new TRPCError({ code: "BAD_REQUEST", message: "O CNPJ de um licitante cadastrado não muda. Cadastre outro licitante." });
  await appendRecords(scope, [rec(KIND.bidder, key, p.expectedRevision, p.value, "pessoa")], actor);
  return { bidderKey: key };
}

// ─── Documentos ──────────────────────────────────────────────────────────────

export interface AttachInput { readonly role: DocumentRole; readonly bidderKey: string; readonly lot: string; readonly supersedesId: string | null; /** Pendências que este documento responde. */ readonly answers?: readonly string[] }
function checkPlacement(c: Central, a: AttachInput): void {
  if (isInstrumentRole(a.role) !== (a.bidderKey === "")) throw new TRPCError({ code: "BAD_REQUEST", message: isInstrumentRole(a.role) ? "Este tipo de documento é do certame, não de um licitante." : "Escolha o licitante deste documento." });
  if (a.bidderKey) bidderOf(c, a.bidderKey);
  const group = (r: DocumentRole) => (r === "instrumento" || r === "retificacao" ? "edital" : isInstrumentRole(r) ? r : isQualificationRole(r) ? "habilitacao" : "proposta"), old = a.supersedesId ? c.documents.find((d) => d.id === a.supersedesId) : null;
  if (old && group(old.role as DocumentRole) !== group(a.role)) throw new TRPCError({ code: "BAD_REQUEST", message: "O documento novo é de outro tipo. Escolha um documento do mesmo tipo para substituir." });
  const open = new Set([...c.pendings.values()].filter((p) => p.value.bidderKey === a.bidderKey).map((p) => p.value.code));
  if (a.answers?.length && (a.role !== "reapresentacao" || a.answers.some((x) => !open.has(x)))) throw new TRPCError({ code: "BAD_REQUEST", message: "Só a reapresentação responde pendência, e a pendência precisa ser deste licitante." });
}
/** Recebe um arquivo já enviado pela importação comum: mesma rota, mesmos limites, mesmo hash conferido no servidor. */
export async function attachUploadedDocument(scope: Scope, sessionId: number, a: AttachInput, actor: Actor): Promise<{ documentId: string; created: boolean }> {
  const c = await loadCentral(scope); checkPlacement(c, a);
  const session = await getImportSession(sessionId, scope.organizationId);
  if (!session || session.procurementProcessId !== c.row.processId) throw notFound("Envio não encontrado neste processo.");
  if (!session.checksum || (session.status === "uploaded" && session.stage !== "file_stored")) throw precondition("O envio deste arquivo ainda não terminou.");
  if (!formatOf(session.sourceMimeType, session.sourceFileName)) throw new TRPCError({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Envie PDF, Word, Excel ou texto." });
  const { answers, ...placement } = a;
  const { row, created } = await insertDocument(scope, {
    ...placement, fileName: session.sourceFileName.slice(0, 255), mimeType: session.sourceMimeType, sizeBytes: Number(session.sourceSize), sha256: session.checksum.toLowerCase(), storageKey: session.sourceFileId,
  }, actor);
  if (created && answers?.length) await appendRecords(scope, [rec(KIND.response, row.id, 0, responseSchema.parse({ bidderKey: a.bidderKey, documentId: row.id, codes: [...new Set(answers)] }), "pessoa")], actor);
  if (created) await event(c, actor, `Documento recebido na central de julgamento (${a.role}).`);
  return { documentId: row.id, created };
}
/** Processo elaborado aqui: usa a versão OFICIAL do edital. Rascunho não é instrumento convocatório. */
export async function attachOfficialNotice(scope: Scope, supersedesId: string | null, actor: Actor): Promise<{ documentId: string; created: boolean }> {
  const c = await loadCentral(scope);
  const last = await getLatestOfficialPromotion(scope.organizationId, c.row.processId, "edital");
  const official = last ? await getOfficialDocument(last.officialDocumentId, scope.organizationId) : null;
  if (!last || !official) throw precondition("Este processo não tem edital emitido aqui. Importe o instrumento convocatório vigente.");
  const bytes = Buffer.from(official.content, "utf8"), sha256 = createHash("sha256").update(bytes).digest("hex");
  const key = `julgamento/${scope.organizationId}/${c.row.id}/${sha256.slice(0, 32)}-edital.md`;
  await storagePut(key, bytes, "text/markdown");
  const { row, created } = await insertDocument(scope, { role: "instrumento", bidderKey: "", lot: "", supersedesId, fileName: `Edital, emissão ${last.version}.md`.slice(0, 255), mimeType: "text/markdown", sizeBytes: bytes.length, sha256, storageKey: key }, actor);
  if (created) await event(c, actor, `Edital emitido (versão ${last.version}) usado na central de julgamento.`);
  return { documentId: row.id, created };
}
export async function cancelReading(scope: Scope, documentId: string, cancel: boolean): Promise<void> {
  await loadCentral(scope); if (!(await setCancelled(scope, documentId, cancel))) throw conflict("O documento não está em um estado que permita esta ação.");
}
export async function retryUnreadPages(scope: Scope, documentId: string): Promise<{ pages: number }> { await loadCentral(scope); return { pages: await clearRetryablePages(scope, documentId) }; }
/** Uma pessoa olhou a página sem leitura e afirma que ela não traz conteúdo relevante (verso em branco, separador). */
export async function acknowledgePage(scope: Scope, p: { documentId: string; page: number; note: string }, actor: Actor): Promise<void> {
  const c = await loadCentral(scope); if (!c.documents.some((d) => d.id === p.documentId)) throw notFound("Documento não encontrado nesta central.");
  const st = (await pageStates(scope, [p.documentId])).find((x) => x.page === p.page);
  if (!st || isReadable(st.state)) throw precondition("Só páginas sem leitura precisam desta conferência.");
  const key = `${p.documentId}:${p.page}`; if (c.acks.has(key)) return;
  await appendRecords(scope, [rec(KIND.pageAck, key, 0, { note: p.note }, "pessoa")], actor);
}
export async function pageForViewing(scope: Scope, documentId: string, page: number): Promise<PageText | null> {
  const d = await getDocument(scope, documentId); if (!d) throw notFound("Documento não encontrado nesta central.");
  return (await loadPages(scope, [d], { page }))[0] ?? null;
}

const current = (c: Central) => c.documents.filter((d) => !d.supersededById);
/** Documento do certame cuja leitura a pessoa cancelou fica de fora, e a lacuna aparece na minuta e no relatório. */
export const instrumentDocuments = (c: Central) => current(c).filter((d) => d.status !== "cancelado").filter((d) => d.role === "instrumento" || d.role === "retificacao" || d.role === "termo_referencia");
export const packageOf = (c: Central, bidderKey: string) => current(c).filter((d) => d.bidderKey === bidderKey && isQualificationRole(d.role));

// ─── Ordem das fases ─────────────────────────────────────────────────────────

/** Edital ou retificação com a leitura cancelada também conta: o que ficou de fora pode mudar a ordem. */
const sequenceOf = (c: Central): Promise<PhaseSequence> => sequenceFor(c.scope, c.row.processId, current(c).filter(isNoticeDocument), c.acks);
/** Regra do art. 63, III e o que está registrado para o licitante. Nunca libera nem conclui: a classificação final não está na Central. */
export const fiscalNoteOf = (c: Central, bidderKey: string): string => `${FISCAL_RULE} ${judgmentNote(bidderOf(c, bidderKey), [...c.facts.values()].map((f) => f.value).filter((f) => f.bidderKey === bidderKey))}`;
export interface SequenceView extends PhaseSequence { /** Exigências de regularidade fiscal da lista atual. */ readonly fiscal: readonly string[]; /** Orientação por licitante sobre o momento da regularidade fiscal. */ readonly fiscalNotes: Readonly<Record<string, string>> }
export async function phaseSequence(scope: Scope): Promise<SequenceView> {
  const c = await loadCentral(scope);
  return { ...(await sequenceOf(c)), fiscal: (c.matrix?.value.requirements ?? []).filter(isFiscal).map((r) => r.key), fiscalNotes: Object.fromEntries([...c.bidders.keys()].sort().map((k) => [k, fiscalNoteOf(c, k)])) };
}

// ─── Matriz de requisitos ────────────────────────────────────────────────────

const isNoticeDocument = (d: Pick<DocumentRow, "role">): boolean => d.role === "instrumento" || d.role === "retificacao";
/** Pergunta pontual: o arquivo novo traz boa parte do edital, mas não dá para saber se o substitui. */
export interface NoticeQuestion { readonly documentId: string; readonly fileName: string; readonly replaces: readonly { readonly id: string; readonly fileName: string }[]; readonly revision: number }
/** Reconhece o edital republicado por inteiro. O que uma pessoa já respondeu vale; na dúvida, devolve a pergunta. */
async function relateNotices(c: Central, pages: readonly PageText[]): Promise<{ central: Central; records: NewRecord[]; question: NoticeQuestion | null }> {
  let central = c; const records: NewRecord[] = [], of = (d: DocumentRow) => pages.filter((p) => p.documentId === d.id);
  for (const d of c.documents.filter(isNoticeDocument)) {
    const live = instrumentDocuments(central).filter(isNoticeDocument), at = live.findIndex((x) => x.id === d.id); if (at <= 0 || c.notices.has(d.id)) continue;
    const earlier = live.slice(0, at), reading = readNoticeVersion(of(earlier[0]), of(d)); if (reading === "parcial") continue;
    // Com retificação no meio, o edital inteiro que chega pode ou não trazer a mudança: quem sabe é uma pessoa.
    if (reading === "ambigua" || earlier.length > 1) return { central, records, question: { documentId: d.id, fileName: d.fileName, replaces: earlier.map((x) => ({ id: x.id, fileName: x.fileName })), revision: 0 } };
    const value: NoticeRelation = { relation: "substitui", replaces: earlier.map((x) => x.id) }; records.push(rec(KIND.notice, d.id, 0, value, "regra"));
    central = { ...central, documents: withRelations(central.documents, new Map([[d.id, value]])) };
  }
  return { central, records, question: null };
}
/** Resposta de uma pessoa: o arquivo substitui os editais anteriores ou só os complementa. Pode ser refeita; o histórico fica. */
export async function relateNotice(scope: Scope, p: { documentId: string; relation: NoticeRelation["relation"]; expectedRevision: number }, actor: Actor): Promise<void> {
  const c = await loadCentral(scope), old = c.notices.get(p.documentId)?.value, d = c.documents.find((x) => x.id === p.documentId && isNoticeDocument(x) && !x.supersededById);
  if (!d) throw notFound("Edital ou retificação não encontrado nesta central.");
  if (d.status !== "lido") throw precondition("A leitura deste documento ainda não terminou.");
  const order = c.documents.findIndex((x) => x.id === d.id), earlier = c.documents.slice(0, order).filter((x) => isNoticeDocument(x) && x.status !== "cancelado" && (!x.supersededById || !!old?.replaces.includes(x.id)));
  if (!earlier.length) throw precondition("Não há edital anterior a este documento.");
  await appendRecords(scope, [rec(KIND.notice, d.id, p.expectedRevision, noticeRelationSchema.parse({ relation: p.relation, replaces: p.relation === "substitui" ? earlier.map((x) => x.id) : [] }), "pessoa")], actor);
  await event(c, actor, p.relation === "substitui" ? `${d.fileName} registrado como edital que substitui o anterior.` : `${d.fileName} registrado como complemento do edital.`);
}

export interface MatrixBuild { readonly revision: number; readonly diff: MatrixDiff | null; readonly requirements: number; readonly toReview: number; readonly question: NoticeQuestion | null; /** Editais reconhecidos nesta montagem como republicação inteira. */ readonly replaced: readonly string[] }
export async function buildMatrix(scope: Scope, expectedRevision: number, actor: Actor): Promise<MatrixBuild> {
  const loaded = await loadCentral(scope), all = instrumentDocuments(loaded).filter(isNoticeDocument);
  if (!all.length) throw precondition("Inclua o instrumento convocatório antes de montar a matriz.");
  if (all.some((d) => d.status !== "lido")) throw precondition("A leitura do instrumento ainda não terminou.");
  const pages = await loadPages(scope, all), { central: c, records, question } = await relateNotices(loaded, pages), before = loaded.matrix;
  if (question) return { revision: before?.revision ?? 0, diff: null, requirements: before?.value.requirements.length ?? 0, toReview: before ? openAmbiguities(before.value).length : 0, question, replaced: [] };
  const docs = instrumentDocuments(c).filter(isNoticeDocument), ids = new Set(docs.map((d) => d.id)), replaced = records.map((r) => c.documents.find((d) => d.id === r.entityKey)!.fileName);
  const next = extractMatrix(pages.filter((p) => ids.has(p.documentId)), docs.map((d) => ({ documentId: d.id, sha256: d.sha256, role: d.role })));
  const { matrix, diff } = before ? reconcileMatrix(before.value, next) : { matrix: next, diff: null }, toReview = openAmbiguities(matrix).length;
  if (before && !records.length && canonicalDigest(before.value as unknown as CanonicalValue) === canonicalDigest(matrix as unknown as CanonicalValue)) return { revision: before.revision, diff, requirements: matrix.requirements.length, toReview, question: null, replaced };
  await appendRecords(scope, [...records, rec(KIND.matrix, "main", expectedRevision, matrixSchema.parse(matrix), "regra")], actor);
  await event(c, actor, `Matriz de requisitos montada (versão ${expectedRevision + 1}, ${matrix.requirements.length} exigência(s)).${replaced.length ? ` ${replaced.join(", ")} reconhecido como edital republicado por inteiro.` : ""}`);
  await refreshAll(scope, actor);
  return { revision: expectedRevision + 1, diff, requirements: matrix.requirements.length, toReview, question: null, replaced };
}
/** Revisão em conjunto: uma pessoa ajusta tudo de uma vez. O trecho e a origem do que foi extraído não mudam. */
export async function reviewMatrix(scope: Scope, p: { requirements: Requirement[]; expectedRevision: number }, actor: Actor): Promise<{ revision: number }> {
  const c = await loadCentral(scope); if (!c.matrix) throw precondition("Monte a matriz antes de revisar.");
  if (c.matrix.revision !== p.expectedRevision) throw conflict();
  const keys = new Set<string>(), old = new Map(c.matrix.value.requirements.map((r) => [r.key, r]));
  for (const r of p.requirements) {
    if (keys.has(r.key)) throw new TRPCError({ code: "BAD_REQUEST", message: `A exigência ${r.key} aparece duas vezes.` }); keys.add(r.key);
    const o = old.get(r.key);
    if (o ? o.origin !== r.origin || (o.origin === "extraido" && (o.excerpt !== r.excerpt || o.documentId !== r.documentId || o.page !== r.page || o.clause !== r.clause)) : r.origin !== "manual" || Number(r.key.slice(2)) <= c.matrix.value.lastKey) {
      throw new TRPCError({ code: "BAD_REQUEST", message: `A exigência ${r.key} teve o trecho ou a origem alterados. Atualize a tela.` });
    }
  }
  const missing = [...old.keys()].filter((k) => !keys.has(k) && old.get(k)!.origin === "extraido");
  if (missing.length) throw new TRPCError({ code: "BAD_REQUEST", message: `Exigência extraída não é apagada: marque como não aplicável (${missing.slice(0, 5).join(", ")}).` });
  const requirements = p.requirements.map((r) => ({ ...r, ambiguities: [] }));
  if (requirements.some((r) => r.applicability === "a_definir")) throw new TRPCError({ code: "BAD_REQUEST", message: "Diga se cada exigência condicional se aplica ou não." });
  await appendRecords(scope, [rec(KIND.matrix, "main", p.expectedRevision, matrixSchema.parse({ ...c.matrix.value, lastKey: Math.max(c.matrix.value.lastKey, ...requirements.map((r) => Number(r.key.slice(2)))), reviewed: true, requirements }), "pessoa")], actor);
  await event(c, actor, `Matriz de requisitos revisada por pessoa (versão ${p.expectedRevision + 1}).`);
  await refreshAll(scope, actor);
  return { revision: p.expectedRevision + 1 };
}

// ─── Análise ─────────────────────────────────────────────────────────────────

interface PageState { documentId: string; page: number; state: PageText["state"] }
const packageHash = (c: Central, docs: readonly DocumentRow[], states: readonly PageState[]): string => canonicalDigest(docs.map((d) => ({
  sha: d.sha256, role: d.role, lot: d.lot, status: d.status, read: states.filter((s) => s.documentId === d.id && isReadable(s.state)).length, seen: states.filter((s) => s.documentId === d.id).length,
  acks: [...c.acks].filter((k) => k.startsWith(`${d.id}:`)).length,
})).sort((a, b) => (`${a.sha}${a.role}${a.lot}` < `${b.sha}${b.role}${b.lot}` ? -1 : 1)));
/** Edital mudou depois da matriz, ou há retificação de alcance desconhecido sem conferência: nada pode ser dado como conforme. */
const correctionPending = (c: Central): boolean => !!c.matrix && (correctionBlocksAll(c.matrix.value) || !sameSources(c));
const contextHash = (c: Central, b: Bidder): string => { const s = settingsOf(c); return canonicalDigest({ ref: s.referenceDate, est: s.estimatedValueCents, cnpj: b.cnpj, size: b.size, lots: [...b.lots].sort(), recent: b.recentCompany, correction: correctionPending(c) }); };
export const findingKey = (bidderKey: string, requirementKey: string): string => `${bidderKey}:${requirementKey}`;

interface Basis { readonly packageHash: string; readonly settingsHash: string }
/** Vale a análise feita sobre este pacote ou a que a última passada confirmou sem mudança: documento alheio não derruba conferência. */
const isStale = (c: Central, bidderKey: string, f: Versioned<Finding>, r: Requirement, b: Basis): boolean => {
  if (f.value.basis.requirementHash !== requirementHash(r)) return true;
  const same = (x: Basis) => x.packageHash === b.packageHash && x.settingsHash === b.settingsHash, scan = c.scans.get(bidderKey)?.value;
  return !same(f.value.basis) && !(scan && same(scan) && scan.revisions[r.key] === f.revision);
};
export async function basisOf(c: Central, bidderKey: string): Promise<{ basis: Basis; docs: DocumentRow[]; states: PageState[] }> {
  const docs = packageOf(c, bidderKey), states = await pageStates(c.scope, docs.map((d) => d.id));
  return { docs, states, basis: { packageHash: packageHash(c, docs, states), settingsHash: contextHash(c, bidderOf(c, bidderKey)) } };
}
export function assessedOf(c: Central, bidderKey: string, basis: Basis): Assessed[] {
  return (c.matrix?.value.requirements ?? []).flatMap((requirement) => {
    const k = findingKey(bidderKey, requirement.key), f = c.findings.get(k); if (!f) return [];
    return [{ requirement, finding: f.value, findingRevision: f.revision, review: c.reviews.get(k)?.value ?? null, stale: isStale(c, bidderKey, f, requirement, basis) }];
  });
}
/** Página conferida por pessoa como sem conteúdo deixa de contar como lacuna. */
export const coveredPages = (c: Central, pages: readonly PageText[]): PageText[] => pages.map((p) => (!isReadable(p.state) && c.acks.has(`${p.documentId}:${p.page}`) ? { ...p, state: "texto_nativo" as const } : p));

/** Verificação por regras de todas as exigências. Só grava o que mudou; o resultado anterior fica no histórico. */
export async function analyzeBidder(scope: Scope, bidderKey: string, actor: Actor): Promise<{ analyzed: number; changed: number; pendingChanges: number }> {
  const c = await loadCentral(scope), bidder = bidderOf(c, bidderKey);
  if (!c.matrix) throw precondition("Monte a matriz de requisitos antes de analisar.");
  const { docs, basis } = await basisOf(c, bidderKey), pages = coveredPages(c, await loadPages(scope, docs)), settings = settingsOf(c), records: NewRecord[] = [], revisions: Record<string, number> = {};
  const scan = c.scans.get(bidderKey), seen = new Set(scan?.value.documentIds ?? []), currentIds = new Set(docs.map((d) => d.id)), added = pages.filter((p) => !seen.has(p.documentId)), removed = [...seen].some((id) => !currentIds.has(id));
  const pendingCorrection = correctionPending(c); let held = 0;
  for (const requirement of c.matrix.value.requirements) {
    const k = findingKey(bidderKey, requirement.key), old = c.findings.get(k), mine = docs.filter((d) => !d.lot || !requirement.lot || lotsMatch(d.lot, requirement.lot)), ids = new Set(mine.map((d) => d.id));
    const rule = analyzeRequirement({ requirement, bidder, settings, pages: pages.filter((p) => ids.has(p.documentId)), documentCount: mine.length, unreadDocuments: mine.filter((d) => d.status !== "lido").length, pendingCorrection });
    // Edital novo ainda fora da lista: o que uma pessoa conferiu continua marcado como desatualizado, sem perder a conferência.
    if (old && matrixOutdated(c) && c.reviews.get(k)?.value.findingRevision === old.revision) { held++; continue; }
    const finding: Finding = { ...rule, origin: "regra", context: contextOf(requirement.kind, settings, bidder), basis: { matrixRevision: c.matrix.revision, requirementHash: requirementHash(requirement), ...basis } };
    if (old && keepsPrevious(c, k, old, finding, requirement, { added, removed, currentIds })) { revisions[requirement.key] = old.revision; continue; }
    revisions[requirement.key] = (old?.revision ?? 0) + 1;
    records.push(rec(KIND.finding, k, old?.revision ?? 0, findingSchema.parse(finding), "regra"));
  }
  // Enquanto há conferência à espera da lista nova, arquivo que entrou ou saiu continua contando como mudança na próxima análise.
  const next: Scan = { ...basis, documentIds: held ? [...seen] : docs.map((d) => d.id), revisions };
  const changed = records.length;
  if (!scan || canonicalDigest(scan.value as unknown as CanonicalValue) !== canonicalDigest(next as unknown as CanonicalValue)) records.push(rec(KIND.scan, bidderKey, scan?.revision ?? 0, scanSchema.parse(next), "regra"));
  await appendRecords(scope, records, actor);
  const pendingChanges = await refreshPendencies(scope, bidderKey, actor);
  if (changed) await event(c, actor, `Verificação de habilitação de ${bidder.name}: ${changed} exigência(s) com resultado novo.`);
  return { analyzed: c.matrix.value.requirements.length, changed, pendingChanges };
}
/** A análise anterior continua valendo? Compara o que ela concluiu e em que se apoiou, não o pacote inteiro. */
function keepsPrevious(c: Central, key: string, old: Versioned<Finding>, now: Finding, r: Requirement, docs: { added: readonly PageText[]; removed: boolean; currentIds: ReadonlySet<string> }): boolean {
  const before = old.value; if (before.basis.requirementHash !== now.basis.requirementHash || before.context !== now.context) return false;
  // Retificação à espera de conferência atinge também o que a análise assistida sugeriu.
  const awaiting = (x: Finding) => x.checks.some((k) => k.label === "Retificação não consolidada"); if (awaiting(now) && !awaiting(before) && before.result === "conforme") return false;
  const related = () => selectPages(r, docs.added).length > 0;
  if (before.origin === "ia") return (now.result === "nao_analisado" || now.result === "inconclusivo") && before.coverageComplete === now.coverageComplete && before.evidences.every((e) => docs.currentIds.has(e.documentId)) && !related();
  const content = (f: Finding) => canonicalDigest({ r: f.result, a: f.recommendation, c: f.checks, e: f.evidences, v: f.coverageComplete } as unknown as CanonicalValue);
  if (content(before) !== content(now)) return false;
  const review = c.reviews.get(key)?.value, reviewed = review?.findingRevision === old.revision;
  // Sem trecho de apoio, a conferência foi feita olhando o pacote: documento retirado ou novo sobre o assunto pede outra.
  if (reviewed && !before.evidences.length && (docs.removed || related())) return false;
  return reviewed || before.rationale === now.rationale;
}

export async function refreshPendencies(scope: Scope, bidderKey: string, actor: Actor): Promise<number> {
  const c = await loadCentral(scope); if (!c.matrix) return 0;
  const { basis, docs } = await basisOf(c, bidderKey), responses = new Map<string, string[]>(), vigente = new Set(docs.map((d) => d.id));
  for (const r of c.responses) if (r.bidderKey === bidderKey && vigente.has(r.documentId)) for (const code of r.codes) responses.set(code, [...(responses.get(code) ?? []), r.documentId]);
  const existing = [...c.pendings.values()].map((p) => p.value).filter((p) => p.bidderKey === bidderKey).sort((a, b) => a.code.localeCompare(b.code, "pt-BR", { numeric: true }));
  const updates = reconcilePendencies({
    bidderKey, matrixRevision: c.matrix.revision, assessed: assessedOf(c, bidderKey, basis), existing, referenceDate: settingsOf(c).referenceDate, requirements: c.matrix.value.requirements, responses,
    resubmitted: new Set(docs.filter((d) => d.role === "reapresentacao").map((d) => d.id)),
  });
  await appendRecords(scope, updates.map((u) => rec(KIND.pending, `${bidderKey}:${u.code}`, c.pendings.get(`${bidderKey}:${u.code}`)?.revision ?? 0, pendingSchema.parse(u.pending), "regra")), actor);
  return updates.length;
}
/** Matriz nova: pendência de exigência retirada ou não aplicável é encerrada em todos os licitantes. */
async function refreshAll(scope: Scope, actor: Actor): Promise<void> {
  const c = await loadCentral(scope); for (const key of new Set([...c.pendings.values()].map((p) => p.value.bidderKey))) await refreshPendencies(scope, key, actor);
}

/** Conferência de pessoa, uma ou várias de uma vez, sempre sobre a análise que ela viu. */
export async function reviewFindings(scope: Scope, bidderKey: string, items: readonly { requirementKey: string; findingRevision: number; result: CheckResult; note: string }[], actor: Actor): Promise<{ saved: number; pendingChanges: number }> {
  const c = await loadCentral(scope); bidderOf(c, bidderKey); const { basis } = await basisOf(c, bidderKey), assessed = new Map(assessedOf(c, bidderKey, basis).map((a) => [a.requirement.key, a]));
  if (new Set(items.map((i) => i.requirementKey)).size !== items.length) throw new TRPCError({ code: "BAD_REQUEST", message: "A mesma exigência aparece mais de uma vez." });
  const records = items.map((i) => {
    const a = assessed.get(i.requirementKey); if (!a) throw notFound(`A exigência ${i.requirementKey} ainda não foi analisada.`);
    if (a.findingRevision !== i.findingRevision) throw conflict(`A análise da exigência ${i.requirementKey} mudou. Confira o resultado novo.`);
    if (a.stale) throw precondition(`A análise da exigência ${i.requirementKey} está desatualizada. Analise de novo antes de conferir.`);
    if (i.result === "nao_analisado") throw new TRPCError({ code: "BAD_REQUEST", message: `Escolha o que foi verificado na exigência ${i.requirementKey}.` });
    if (i.result !== a.finding.result && i.note.trim().length < 5) throw new TRPCError({ code: "BAD_REQUEST", message: `Explique por que o resultado da exigência ${i.requirementKey} é outro.` });
    const k = findingKey(bidderKey, i.requirementKey);
    return rec(KIND.review, k, c.reviews.get(k)?.revision ?? 0, humanReviewSchema.parse({ findingRevision: i.findingRevision, result: i.result, note: i.note }), "pessoa");
  });
  await appendRecords(scope, records, actor);
  return { saved: records.length, pendingChanges: await refreshPendencies(scope, bidderKey, actor) };
}

export async function findingTimeline(scope: Scope, bidderKey: string, requirementKey: string) {
  await loadCentral(scope); const k = findingKey(bidderKey, requirementKey);
  const [f, r] = await Promise.all([recordHistory(scope, KIND.finding, k), recordHistory(scope, KIND.review, k)]);
  const fs = f.map((x) => parsed(findingSchema, x));
  return { findings: fs.map((x, i) => ({ ...x, delta: i ? findingDelta(fs[i - 1].value, x.value) : [] })), reviews: r.map((x) => parsed(humanReviewSchema, x)) };
}
export async function pendingTimeline(scope: Scope, bidderKey: string, code: string) { await loadCentral(scope); return (await recordHistory(scope, KIND.pending, `${bidderKey}:${code}`)).map((x) => parsed(pendingSchema, x)); }

// ─── Minutas e fatos declarados ──────────────────────────────────────────────

const openPendings = (c: Central, bidderKey: string): Pending[] => [...c.pendings.values()].map((p) => p.value).filter((p) => p.bidderKey === bidderKey && isOpen(p)).sort((a, b) => a.code.localeCompare(b.code, "pt-BR", { numeric: true }));
/** Lacunas do edital em si. Valem para a minuta, o relatório e o resumo que outros módulos leem. */
export const noticeUnread = (c: Central): number => (c.matrix?.value.unreadPages ?? []).filter((p) => !c.acks.has(`${p.documentId}:${p.page}`)).length;
export const matrixOutdated = (c: Central): boolean => !!c.matrix && !sameSources(c);
/** Edital ou retificação que alguém deixou de fora ao cancelar a leitura. */
export const noticeSkipped = (c: Central): number => current(c).filter((d) => d.status === "cancelado" && (d.role === "instrumento" || d.role === "retificacao")).length;
function noticeGapsOf(c: Central): string[] {
  const n = noticeUnread(c), skipped = noticeSkipped(c);
  return [...(matrixOutdated(c) ? ["o edital mudou e a matriz de requisitos ainda não foi remontada"] : []), ...(n ? [`${n} página(s) do edital sem leitura`] : []), ...(skipped ? [`${skipped} documento(s) do edital deixado(s) de fora, com a leitura cancelada`] : [])];
}
/** O que ainda falta verificar antes de alguém usar uma minuta de decisão. */
async function gapsOf(c: Central, bidderKey: string, kind: DraftKind): Promise<string[]> {
  const out: string[] = [], add = (n: number, one: string, many: string) => { if (n) out.push(`${n} ${n === 1 ? one : many}`); };
  if (isProposalDraft(kind)) {
    if (!c.proposals.has(REFERENCE)) out.push("a referência do certame não foi informada");
    if (settingsOf(c).engineeringWork && !c.engineering.has(bidderKey)) out.push("a planilha do licitante não foi conferida");
    return out;
  }
  const { basis, docs, states } = await basisOf(c, bidderKey), assessed = assessedOf(c, bidderKey, basis), bidder = bidderOf(c, bidderKey), live = (c.matrix?.value.requirements ?? []).filter((r) => r.applicability !== "nao_aplicavel" && appliesToBidder(r, bidder));
  if (!c.matrix) out.push("a matriz de requisitos não foi montada"); else if (!c.matrix.value.reviewed) out.push("a matriz de requisitos não foi conferida por uma pessoa");
  out.push(...noticeGapsOf(c));
  add(live.filter((r) => !assessed.some((a) => a.requirement.key === r.key) || assessed.some((a) => a.requirement.key === r.key && effectiveResult(a) === "nao_analisado")).length, "exigência não analisada", "exigências não analisadas");
  add(assessed.filter((a) => effectiveResult(a) === "inconclusivo").length, "exigência inconclusiva", "exigências inconclusivas");
  add(assessed.filter((a) => a.stale).length, "análise desatualizada", "análises desatualizadas");
  add(assessed.filter((a) => a.review?.findingRevision !== a.findingRevision && effectiveResult(a) === "conforme").length, "resultado conforme sem conferência de pessoa", "resultados conformes sem conferência de pessoa");
  const v = coverageOf(c, docs, states); add(v.unread, "página sem leitura", "páginas sem leitura"); add(v.pendingDocuments, "documento por terminar de ler", "documentos por terminar de ler");
  return out;
}
export async function generateDraft(scope: Scope, p: { bidderKey: string; kind: DraftKind; codes: readonly string[] | null; expectedRevision: number; replaceEdited: boolean }, actor: Actor): Promise<{ revision: number; draft: JudgmentDraft; /** Pontos fiscais que a regra deixou para a pessoa escolher; vazio quando ela mesma escolheu os pontos. */ fiscalHeld: { codes: string[]; note: string } | null }> {
  const c = await loadCentral(scope), bidder = bidderOf(c, p.bidderKey), settings = settingsOf(c), comparison = comparisonOf(c, p.bidderKey), engineering = engineeringOf(c, p.bidderKey);
  const qualification = openPendings(c, p.bidderKey).map(pointOfPending), offer = pointsOfProposal(comparison, engineering);
  if (isProposalDraft(p.kind) && !comparison && !engineering) throw precondition("Informe a proposta antes de montar esta minuta: sem comparação, não há o que relatar.");
  // Minuta sobre a proposta usa os pontos da proposta; as demais, as pendências. Pedidos podem juntar os dois quando a pessoa escolhe.
  const pool: DraftPoint[] = isProposalDraft(p.kind) ? offer : [...qualification, ...offer], asks = p.kind === "diligencia" || p.kind === "esclarecimento";
  // Regularidade fiscal só é exigida depois do julgamento e do mais bem classificado, em qualquer ordem (art. 63, III). Como a classificação não está registrada, ela só entra sozinha na minuta de habilitação, como pendência aberta; nas demais, quando a pessoa escolhe.
  const fiscalKeys = new Set((c.matrix?.value.requirements ?? []).filter(isFiscal).map((r) => r.key)), fiscal = new Set(isProposalDraft(p.kind) ? [] : openPendings(c, p.bidderKey).filter((x) => fiscalKeys.has(x.requirementKey)).map((x) => x.code)), holds = p.kind !== "habilitacao";
  const points = p.codes ? pool.filter((x) => p.codes!.includes(x.code)) : isProposalDraft(p.kind) ? offer : qualification.filter((x) => !(holds && fiscal.has(x.code)));
  if (p.codes && points.length !== new Set(p.codes).size) throw new TRPCError({ code: "BAD_REQUEST", message: "Há ponto escolhido que não está aberto ou não cabe neste tipo de minuta." });
  if (asks && !points.length) throw precondition(!p.codes && fiscal.size ? "As pendências abertas são de regularidade fiscal, exigida só depois do julgamento e do licitante mais bem classificado (art. 63, III, da Lei 14.133/2021). Se for o caso deste licitante, escolha os pontos na tela." : "Não há pendência aberta para este pedido.");
  const key = `${p.bidderKey}:${p.kind}`, old = c.drafts.get(key);
  if (old?.value.editedByPerson && !p.replaceEdited) throw conflict("Esta minuta foi editada. Confirme a substituição do texto antes de gerar de novo.");
  const gaps = await gapsOf(c, p.bidderKey, p.kind), left = isProposalDraft(p.kind) || p.kind === "habilitacao" || p.kind === "inabilitacao" ? (isProposalDraft(p.kind) ? offer : qualification).filter((x) => !points.includes(x) && !fiscal.has(x.code)).map((x) => x.code) : [];
  if (left.length) gaps.push(`ponto(s) aberto(s) não incluído(s) neste texto: ${left.slice(0, 20).join(", ")}`);
  const fiscalGap = fiscal.size > 0 && !asks; if (fiscalGap) gaps.push(`ponto(s) aberto(s) de regularidade fiscal (${[...fiscal].sort().slice(0, 5).join(", ")}${fiscal.size > 5 ? ` e mais ${fiscal.size - 5}` : ""}) a conferir conforme o art. 63, III`);
  const input = { kind: p.kind, bidder, settings, points, gaps, ...(fiscalGap ? { note: fiscalNoteOf(c, p.bidderKey) } : {}) }, short = shortDraft(input);
  const draft: JudgmentDraft = { kind: p.kind, bidderKey: p.bidderKey, pendingCodes: points.map((x) => x.code), full: fullDraft(input), short: short.parts.join(PART_SEPARATOR), omitted: [...short.omitted], editedByPerson: false };
  const checked = draftSchema.safeParse(draft); if (!checked.success) throw precondition("O texto ficou grande demais. Escolha menos pontos e monte de novo.");
  await appendRecords(scope, [rec(KIND.draft, key, p.expectedRevision, checked.data, "regra")], actor);
  const held = p.codes ? [] : [...fiscal].filter((x) => !draft.pendingCodes.includes(x)).sort();
  return { revision: p.expectedRevision + 1, draft, fiscalHeld: held.length ? { codes: held, note: fiscalNoteOf(c, p.bidderKey) } : null };
}
export async function saveDraft(scope: Scope, p: { bidderKey: string; kind: DraftKind; full: string; short: string; expectedRevision: number }, actor: Actor): Promise<{ revision: number }> {
  const c = await loadCentral(scope), old = c.drafts.get(`${p.bidderKey}:${p.kind}`); if (!old) throw notFound("Gere a minuta antes de editar.");
  await appendRecords(scope, [rec(KIND.draft, `${p.bidderKey}:${p.kind}`, p.expectedRevision, draftSchema.parse({ ...old.value, full: p.full, short: p.short, omitted: p.short === old.value.short ? old.value.omitted : [], editedByPerson: true }), "pessoa")], actor);
  return { revision: p.expectedRevision + 1 };
}
export async function declareFact(scope: Scope, fact: DeclaredFact, expectedRevision: number, actor: Actor): Promise<void> {
  const c = await loadCentral(scope); bidderOf(c, fact.bidderKey);
  if ((fact.type === "lance_final") !== (fact.valueCents !== null)) throw new TRPCError({ code: "BAD_REQUEST", message: "O valor é informado só no lance final." });
  await appendRecords(scope, [rec(KIND.fact, `${fact.bidderKey}:${fact.type}:${canonicalDigest(fact.lot).slice(0, 10)}`, expectedRevision, fact, "pessoa")], actor);
  await event(c, actor, "Fato declarado na central de julgamento, com autoridade e referência informadas.");
}
export const factRevision = (c: Central, f: Pick<DeclaredFact, "bidderKey" | "type" | "lot">): number => c.facts.get(`${f.bidderKey}:${f.type}:${canonicalDigest(f.lot).slice(0, 10)}`)?.revision ?? 0;

// ─── Propostas e engenharia ──────────────────────────────────────────────────

const proposalKey = (stage: ProposalStage, bidderKey: string): string => (stage === "referencia" ? REFERENCE : `${bidderKey}:${stage}`);
const ROLE_OF_STAGE: Readonly<Record<ProposalStage, readonly string[]>> = { referencia: ["orcamento", "termo_referencia", "instrumento", "retificacao"], inicial: ["proposta", "planilha"], ajustada: ["proposta_ajustada", "planilha"] };
/** Lê a tabela de um documento já lido ou de texto colado. Devolve para conferência; nada é gravado aqui. */
export async function previewItems(scope: Scope, p: { stage: ProposalStage; bidderKey: string; documentId: string | null; pasted: string | null }): Promise<ItemTable & { terms: ProposalTermsReading }> {
  const c = await loadCentral(scope); if (p.pasted) return { ...readPastedTable(p.pasted), terms: {} };
  const d = c.documents.find((x) => x.id === p.documentId);
  if (!d || d.bidderKey !== (p.stage === "referencia" ? "" : p.bidderKey) || !ROLE_OF_STAGE[p.stage].includes(d.role)) throw notFound("Documento não encontrado para esta etapa.");
  if (d.status !== "lido") throw precondition("A leitura deste documento ainda não terminou.");
  const pages = await loadPages(scope, [d]);
  const rows = pages.flatMap((x) => x.text.split("\n")).map(splitRow);
  const out = readItemTable(rows);
  if (pages.some((x) => !isReadable(x.state))) out.notes.push("O documento tem página sem leitura: confira se faltam itens.");
  if (pages.some((x) => x.state === "ocr")) out.notes.push("Há texto obtido por OCR: confira cada número no original.");
  // A referência do certame tira as condições do edital; a proposta, do próprio documento.
  const source = p.stage === "referencia" ? await loadPages(scope, instrumentDocuments(c).filter((x) => x.status === "lido")) : pages;
  return { ...out, terms: readProposalTerms(source, p.stage === "referencia") };
}
/** Dados do certame encontrados no edital lido, com a origem de cada um. Nada é gravado: a pessoa vê e salva. */
export async function settingsSuggestions(scope: Scope): Promise<Suggestion[]> {
  const c = await loadCentral(scope), docs = instrumentDocuments(c).filter((d) => isNoticeDocument(d) && d.status === "lido");
  return suggestSettings(await loadPages(scope, docs), c.process.object);
}
const SHEET_ROLES: Readonly<Record<"referencia" | "licitante", readonly DocumentRole[]>> = { referencia: ["orcamento", "cronograma_referencia", "termo_referencia", "instrumento", "retificacao"], licitante: ["planilha", "cronograma", "proposta_ajustada", "proposta"] };
/** BDI, encargos, data-base, regime e cronograma dos arquivos já lidos, só do certame ou só deste licitante. */
export async function sheetFacts(scope: Scope, bidderKey: string): Promise<SheetFacts> {
  const c = await loadCentral(scope); if (bidderKey) bidderOf(c, bidderKey);
  const roles = SHEET_ROLES[bidderKey ? "licitante" : "referencia"], docs = current(c).filter((d) => d.bidderKey === bidderKey && d.status === "lido" && roles.includes(d.role as DocumentRole));
  const pages = await loadPages(scope, docs);
  return readSheetFacts(roles.map((role) => { const ids = new Set(docs.filter((d) => d.role === role).map((d) => d.id)); return pages.filter((p) => ids.has(p.documentId)); }), !!bidderKey);
}
export async function saveProposal(scope: Scope, p: { stage: ProposalStage; bidderKey: string; value: Proposal; expectedRevision: number }, actor: Actor): Promise<void> {
  const c = await loadCentral(scope); if (p.stage !== "referencia") bidderOf(c, p.bidderKey);
  if (p.value.sourceDocumentId && !c.documents.some((d) => d.id === p.value.sourceDocumentId && d.bidderKey === (p.stage === "referencia" ? "" : p.bidderKey))) throw notFound("O documento de origem não é deste licitante.");
  await appendRecords(scope, [rec(KIND.proposal, proposalKey(p.stage, p.bidderKey), p.expectedRevision, p.value, "pessoa")], actor);
}
export function comparisonOf(c: Central, bidderKey: string) {
  const get = (s: ProposalStage) => c.proposals.get(proposalKey(s, bidderKey))?.value ?? null, initial = get("inicial"), adjusted = get("ajustada"); if (!initial && !adjusted) return null;
  const bids = [...c.facts.values()].map((f) => f.value).filter((f) => f.bidderKey === bidderKey && f.type === "lance_final" && f.valueCents !== null);
  // Lance por lote só soma quando não há um lance global e todos os lotes da proposta têm lance: soma parcial acusaria diferença falsa.
  const global = bids.find((b) => !b.lot), lots = [...new Set((adjusted ?? initial)!.items.map((i) => i.lot).filter(Boolean))], complete = lots.every((l) => bids.some((b) => lotsMatch(b.lot, l)));
  const finalBidCents = global ? global.valueCents : bids.length && complete ? bids.reduce((a, b) => a + b.valueCents!, 0) : null;
  return compareProposal({ reference: get("referencia"), initial, adjusted, finalBidCents, settings: settingsOf(c) });
}
export async function saveEngineering(scope: Scope, p: { bidderKey: string; value: EngineeringInput; expectedRevision: number }, actor: Actor): Promise<void> {
  const c = await loadCentral(scope); if (p.bidderKey) bidderOf(c, p.bidderKey);
  await appendRecords(scope, [rec(KIND.engineering, p.bidderKey || REFERENCE, p.expectedRevision, p.value, "pessoa")], actor);
}
/** Alerta de concentração no início do cronograma: ponto de atenção do módulo, sem valor normativo. */
export const SCHEDULE_ALERT_PP = "5";
export function engineeringOf(c: Central, bidderKey: string) {
  const proposal = c.engineering.get(bidderKey)?.value; if (!proposal) return null;
  return analyzeEngineering({ proposal, reference: c.engineering.get(REFERENCE)?.value ?? null, settings: settingsOf(c), alertPp: SCHEDULE_ALERT_PP });
}

// ─── Leitura para a tela, relatório e exportação ─────────────────────────────

function coverageOf(c: Central, docs: readonly DocumentRow[], states: readonly PageState[]): CoverageView {
  const mine = states.filter((s) => docs.some((d) => d.id === s.documentId)), acked = mine.filter((s) => !isReadable(s.state) && c.acks.has(`${s.documentId}:${s.page}`)).length;
  return {
    documents: docs.length, pagesTotal: docs.reduce((a, d) => a + (d.pagesTotal ?? 0), 0), native: mine.filter((s) => s.state === "texto_nativo").length, ocr: mine.filter((s) => s.state === "ocr").length,
    unread: mine.filter((s) => !isReadable(s.state)).length - acked, acknowledged: acked, pendingDocuments: docs.filter((d) => d.status !== "lido").length,
  };
}
export async function centralState(scope: Scope) {
  const c = await loadCentral(scope), states = await pageStates(scope, c.documents.map((d) => d.id));
  return {
    workspaceId: c.row.id, origin: c.row.origin, process: c.process, settings: { value: settingsOf(c), revision: c.settings?.revision ?? 0 },
    matrix: c.matrix ? { ...c.matrix, toReview: openAmbiguities(c.matrix.value).length, outdated: !sameSources(c) } : null,
    documents: c.documents.map((d) => {
      const mine = states.filter((s) => s.documentId === d.id);
      return { id: d.id, bidderKey: d.bidderKey, role: d.role as DocumentRole, lot: d.lot, fileName: d.fileName, status: d.status, failureCode: d.failureCode, pagesTotal: d.pagesTotal, pagesRead: mine.length, hash: d.sha256.slice(0, 12), superseded: !!d.supersededById, createdAt: d.createdAt.toISOString(),
        ocrPages: mine.filter((s) => s.state === "ocr").length, unread: mine.filter((s) => !isReadable(s.state) && !c.acks.has(`${d.id}:${s.page}`)).map((s) => ({ page: s.page, state: s.state })).sort((a, b) => a.page - b.page) };
    }),
    notices: [...c.notices].filter(([k]) => c.documents.some((d) => d.id === k && !d.supersededById)).map(([documentId, n]) => ({ documentId, relation: n.value.relation, replaces: n.value.replaces, revision: n.revision, byPerson: n.origin === "pessoa" })),
    bidders: [...c.bidders].map(([key, b]) => ({ key, ...b })),
    reference: c.proposals.get(REFERENCE) ?? null, engineeringReference: c.engineering.get(REFERENCE) ?? null,
  };
}
const sameSources = (c: Central): boolean => { const a = c.matrix!.value.sources.map((s) => s.sha256).sort().join(), b = instrumentDocuments(c).filter((d) => d.role !== "termo_referencia").map((d) => d.sha256).sort().join(); return a === b; };

/** Exigências com parte semântica; as demais são inteiramente de regra e nunca vão para a IA. */
const SEMANTIC: readonly Requirement["kind"][] = ["outro", "atestado", "acervo", "ato_constitutivo", "representacao", "vinculo_profissional", "visita_tecnica"];
export const assistableOf = (assessed: readonly Assessed[], bidder: Bidder): Assessed[] => assessed.filter((a) => !a.stale && a.finding.origin === "regra" && a.review?.findingRevision !== a.findingRevision && SEMANTIC.includes(a.requirement.kind)
  && appliesToBidder(a.requirement, bidder) && a.requirement.applicability === "aplicavel" && (a.finding.result === "nao_analisado" || a.finding.result === "inconclusivo") && !a.finding.checks.some((x) => x.outcome === "falha"));

export async function bidderState(scope: Scope, bidderKey: string) {
  const c = await loadCentral(scope), bidder = bidderOf(c, bidderKey), { basis, docs, states } = await basisOf(c, bidderKey), assessed = assessedOf(c, bidderKey, basis), settings = settingsOf(c);
  return {
    bidderKey, bidder, coverage: coverageOf(c, docs, states),
    findings: assessed.map((a) => ({ ...a, effective: effectiveResult(a), reviewed: a.review?.findingRevision === a.findingRevision })),
    /** Exigências em que a análise assistida pode ajudar, pela mesma regra que o servidor aplica ao pedido. */
    assistable: assistableOf(assessed, bidder).map((a) => a.requirement.key),
    notAnalyzed: (c.matrix?.value.requirements ?? []).filter((r) => !assessed.some((a) => a.requirement.key === r.key)).map((r) => r.key),
    pendings: [...c.pendings.values()].filter((p) => p.value.bidderKey === bidderKey).sort((a, b) => a.value.code.localeCompare(b.value.code, "pt-BR", { numeric: true })),
    drafts: [...c.drafts.values()].filter((d) => d.value.bidderKey === bidderKey).map((d) => ({ ...d, lengths: checkLength(d.value.short, settings.messageLimit) })),
    facts: [...c.facts.values()].filter((f) => f.value.bidderKey === bidderKey),
    proposals: { inicial: c.proposals.get(`${bidderKey}:inicial`) ?? null, ajustada: c.proposals.get(`${bidderKey}:ajustada`) ?? null }, comparison: comparisonOf(c, bidderKey),
    engineeringInput: c.engineering.get(bidderKey) ?? null, engineering: engineeringOf(c, bidderKey),
  };
}
export async function reportMarkdown(scope: Scope, bidderKey: string): Promise<{ content: string; central: Central; bidder: Bidder }> {
  const c = await loadCentral(scope), bidder = bidderOf(c, bidderKey), { basis, docs, states } = await basisOf(c, bidderKey);
  return { central: c, bidder, content: buildReport({
    processNumber: c.process.number, object: c.process.object, settings: settingsOf(c), bidder, matrixRevision: c.matrix?.revision ?? 0, matrixReviewed: c.matrix?.value.reviewed ?? false, noticeGaps: noticeGapsOf(c), fiscalNote: (c.matrix?.value.requirements ?? []).some((r) => isFiscal(r) && r.applicability !== "nao_aplicavel") ? fiscalNoteOf(c, bidderKey) : "", requirements: c.matrix?.value.requirements ?? [], assessed: assessedOf(c, bidderKey, basis),
    pendings: [...c.pendings.values()].map((p) => p.value).filter((p) => p.bidderKey === bidderKey), coverage: coverageOf(c, docs, states), proposal: comparisonOf(c, bidderKey), engineering: engineeringOf(c, bidderKey),
    facts: [...c.facts.values()].map((f) => f.value).filter((f) => f.bidderKey === bidderKey),
  }) };
}
export async function exportJudgment(scope: Scope, p: { bidderKey: string; what: "relatorio" | DraftKind; format: ExportFormat }, actor: Actor) {
  const r = await reportMarkdown(scope, p.bidderKey), draft = p.what === "relatorio" ? null : r.central.drafts.get(`${p.bidderKey}:${p.what}`);
  if (p.what !== "relatorio" && !draft) throw notFound("Gere a minuta antes de exportar.");
  const title = p.what === "relatorio" ? "Relatório de apoio ao julgamento" : DRAFT_LABEL[p.what];
  const out = await exportDocument({
    organizationId: scope.organizationId, content: draft ? draft.value.full : r.content, baseName: `${p.what}-${r.central.process.number}`, format: p.format, scope: "julgamento", downloadBaseName: `${title} - ${r.central.process.number} - ${r.bidder.name}`,
    meta: { documentTitle: title, processNumber: r.central.process.number, object: r.central.process.object, statusLabel: "RASCUNHO", isDraft: true, version: draft?.revision ?? r.central.matrix?.revision ?? 1, draftMarking: "MINUTA DE APOIO, SEM VALOR DE DECISÃO", exportedAtLabel: formatBrazilianDateTime(new Date()) },
  });
  log.info("judgment_exported", { organizationId: scope.organizationId, workspaceId: scope.workspaceId, what: p.what, format: p.format, correlationId: actor.correlationId });
  return { url: out.url, fileName: out.fileName, hash: out.artifactHash };
}
export async function findCentral(organizationId: number, processId: string) {
  const [row, process, native] = await Promise.all([findWorkspaceByProcess(organizationId, processId), getProcess(processId, organizationId), getLatestOfficialPromotion(organizationId, processId, "edital")]);
  if (!process) throw notFound("Processo não encontrado neste órgão.");
  return { workspaceId: row?.id ?? null, process: { id: process.id, number: process.processNumber, object: process.object }, hasOfficialNotice: !!native };
}
/** Processos do órgão, com a indicação de quais já têm central: é a porta de entrada da tela. */
export async function listCentrals(organizationId: number): Promise<{ processId: string; number: string; object: string; hasCentral: boolean }[]> {
  const [processes, open] = await Promise.all([listProcesses(organizationId, 100), listWorkspaces(organizationId)]), ids = new Set(open.map((w) => w.processId)), missing = [...ids].filter((id) => !processes.some((p) => p.id === id));
  const extra = (await Promise.all(missing.map((id) => getProcess(id, organizationId)))).filter((p) => p !== null);
  return [...processes, ...extra].map((p) => ({ processId: p.id, number: p.processNumber, object: p.object, hasCentral: ids.has(p.id) })).sort((a, b) => Number(b.hasCentral) - Number(a.hasCentral));
}
