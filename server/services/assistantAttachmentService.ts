/**
 * EXP-V21 (frente E) — Anexo pontual do Tira Dúvidas (PDF com texto ou DOCX).
 *
 * Reutiliza a validação de conteúdo e os parsers da ingestão, em modo documento. Não usa OCR, não cria sessão de importação, não
 * promove nada ao processo e NÃO guarda o arquivo: ficam o texto extraído (com CPF, e-mail e telefone omitidos) e o hash.
 */
import { TRPCError } from "@trpc/server";
import type { AttachmentBlock, AttachmentRecord, ConversationOwner } from "../domain/assistantConversation";
import { ATTACHMENT_MAX_BYTES, ATTACHMENT_MAX_CHARS, maskBlocks } from "../domain/assistantReferences";
import type { DocumentBlock } from "../domain/documentProjection";
import { parserRegistry } from "../parsers/parserRegistry";
import { docxTooHeavy } from "./assistantDocxGuard";
import { getConversationRepository } from "./assistantConversationRepository";
import { newAttachmentId, toAttachmentView, type AttachmentView } from "./assistantConversationService";
import { validateUploadContent } from "./ingestionUploadService";

const PDF = "application/pdf";
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Nome só para exibição: sem caminho nem caractere de controle, acentos preservados. */
export function displayFileName(raw: string): string {
  const base = (raw.split(/[\\/]/).pop() ?? "").replace(new RegExp("[\\u0000-\\u001F\\u007F\\u202A-\\u202E\\u2066-\\u2069]", "g"), "").trim();
  return base.slice(0, 200) || "documento";
}

const blockText = (b: DocumentBlock): string =>
  b.type === "table" ? (b.rows ?? []).map((r) => r.join(" | ")).join("\n") : b.type === "list_item" ? `- ${b.text}` : b.text;

/** Agrupa por página (PDF) ou em seções iniciadas por título (DOCX, que não tem paginação confiável). */
export function groupBlocks(blocks: readonly DocumentBlock[]): AttachmentBlock[] {
  const out: { page: number | null; text: string }[] = [];
  for (const b of blocks) {
    const text = blockText(b).trim();
    if (!text) continue;
    const page = b.page ?? null;
    const last = out[out.length - 1];
    if (last && last.page === page && !(page === null && b.type === "heading" && last.text.length > 200)) last.text += `\n${text}`;
    else out.push({ page, text });
  }
  return out;
}

const MAX_WAITING = 10;
const reading = new Set<string>();
let queue: Promise<unknown> = Promise.resolve();
/** A leitura roda no processo do servidor: uma por vez e uma por pessoa, para um pico de anexos não disputar memória nem prender os demais. */
function oneAtATime<T>(person: string, work: () => Promise<T>): Promise<T> {
  if (reading.has(person)) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Seu anexo anterior ainda está sendo lido. Aguarde ele terminar." });
  if (reading.size >= MAX_WAITING) throw new TRPCError({ code: "TOO_MANY_REQUESTS", message: "Há muitos anexos sendo lidos agora. Tente de novo em instantes." });
  reading.add(person);
  const run = queue.then(work).finally(() => { reading.delete(person); });
  queue = run.catch(() => undefined);
  return run;
}

export async function ingestAttachment(owner: ConversationOwner, file: { buffer: Buffer; mimeType: string; fileName: string }): Promise<AttachmentView> {
  const fileName = displayFileName(file.fileName);
  const mime = /\.docx$/i.test(fileName) ? DOCX : /\.pdf$/i.test(fileName) ? PDF : file.mimeType;
  if (mime !== PDF && mime !== DOCX) throw new TRPCError({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Anexe um PDF com texto ou um arquivo DOCX." });
  if (file.buffer.length > ATTACHMENT_MAX_BYTES) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: `O anexo passa de ${ATTACHMENT_MAX_BYTES / 1024 / 1024} MB.` });
  const { checksum, size } = validateUploadContent({ buffer: file.buffer, declaredMime: mime, fileName });

  const id = newAttachmentId();
  const parser = parserRegistry.getForMimeType(mime);
  if (!parser) throw new TRPCError({ code: "UNSUPPORTED_MEDIA_TYPE", message: "Formato não suportado." });
  if (mime === DOCX && docxTooHeavy(file.buffer)) throw new TRPCError({ code: "PAYLOAD_TOO_LARGE", message: "Este DOCX é pesado demais para uma dúvida pontual. Anexe só a parte que interessa ou salve como PDF." });
  const result = await oneAtATime(`${owner.organizationId}:${owner.userId}`, () => parser.safeParse(file.buffer, {
    importSessionId: 0, organizationId: owner.organizationId, sourceFileId: id, sourceFileName: fileName, sourceMimeType: mime, sourceChecksum: checksum, extractionMode: "document",
  }));
  const base = {
    id, organizationId: owner.organizationId, userId: owner.userId, conversationId: null, fileName, mimeType: mime, sizeBytes: size, contentHash: checksum,
    createdAt: new Date().toISOString(),
  };
  const record: AttachmentRecord = { ...base, ...assess(result) };
  await getConversationRepository().saveAttachment(record);
  return toAttachmentView(record);
}

type Assessed = Pick<AttachmentRecord, "status" | "statusDetail" | "pagesTotal" | "pagesWithText" | "blocks">;
function assess(result: Awaited<ReturnType<NonNullable<ReturnType<typeof parserRegistry.getForMimeType>>["safeParse"]>>): Assessed {
  const unreadable = (statusDetail: string, pagesTotal: number | null = null): Assessed => ({ status: "unreadable", statusDetail, pagesTotal, pagesWithText: 0, blocks: null });
  const fatal = result.errors.find((e) => e.fatal);
  if (fatal) {
    return unreadable(fatal.code === "PROTECTED_PDF" ? "o PDF está protegido por senha." : fatal.code === "PROCESSING_TIMEOUT" ? "o tempo de leitura foi excedido." : "o arquivo está corrompido ou em formato não reconhecido.");
  }
  if (result.warnings.some((w) => w.code === "OCR_REQUIRED")) return unreadable("o PDF parece digitalizado (só imagem) e esta conversa não faz reconhecimento de imagem.");
  const projection = result.documentProjection;
  const raw = projection ? groupBlocks(projection.blocks) : [];
  if (raw.length === 0) return unreadable("nenhum texto foi encontrado no arquivo.");

  const kept: AttachmentBlock[] = [];
  let used = 0;
  for (const b of raw) { if (used + b.text.length > ATTACHMENT_MAX_CHARS) break; kept.push(b); used += b.text.length; }
  const cut = kept.length < raw.length;
  if (kept.length === 0) kept.push({ page: raw[0]!.page, text: raw[0]!.text.slice(0, ATTACHMENT_MAX_CHARS) });
  const { blocks, omitted } = maskBlocks(kept);
  if (blocks.length === 0) return unreadable("o conteúdo não pôde ser tratado com segurança.");

  const paged = blocks.some((b) => b.page !== null);
  const pagesTotal = paged ? projection!.stats.pages ?? null : null;
  const pagesWithText = paged ? new Set(blocks.map((b) => b.page)).size : null;
  const problems: string[] = [];
  if (pagesTotal !== null && pagesWithText !== null && pagesWithText < pagesTotal) problems.push(`${pagesTotal - pagesWithText} de ${pagesTotal} página(s) sem texto legível não foram lidas.`);
  if (cut || projection!.stats.truncated || result.warnings.some((w) => w.code === "PAGE_LIMIT")) problems.push("o documento é muito longo; só a parte inicial foi lida.");
  if (omitted > 0) problems.push(`${omitted} trecho(s) foram omitidos por segurança.`);
  return { status: problems.length ? "partial" : "ready", statusDetail: problems.join(" ").slice(0, 500), pagesTotal, pagesWithText, blocks };
}
