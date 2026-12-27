/**
 * EXP-V21 (frente E) — Conversa contínua do Tira Dúvidas · Repositório MySQL.
 *
 * Toda operação filtra por órgão E usuário: conversa e anexo são pessoais. Os turnos são as próprias consultas institucionais.
 */
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import {
  consultationAttachmentsTable as att, consultationConversationsTable as conv, institutionalConsultationsTable as turns,
} from "../../drizzle/schema";
import type {
  AttachmentBlock, AttachmentRecord, AttachmentStatus, ConversationOwner, ConversationRecord, ConversationRepository,
} from "../domain/assistantConversation";
import { getDb } from "./connection";
import { fromDbDatetime, recordValues, rowToRecord, toDbDatetime } from "./institutionalConsultations";

async function db() {
  const d = await getDb();
  if (!d) throw new Error("Banco de dados indisponível.");
  return d;
}
const ownsConv = (o: ConversationOwner) => and(eq(conv.organizationId, o.organizationId), eq(conv.userId, o.userId));
const ownsAtt = (o: ConversationOwner) => and(eq(att.organizationId, o.organizationId), eq(att.userId, o.userId));
const ownsTurn = (o: ConversationOwner) => and(eq(turns.organizationId, o.organizationId), eq(turns.userId, o.userId));

const toConversation = (r: typeof conv.$inferSelect): ConversationRecord => ({
  id: r.id, organizationId: r.organizationId, userId: r.userId, title: r.title, turnCount: r.turnCount, processId: r.processId ?? null,
  createdAt: fromDbDatetime(r.createdAt) ?? "", lastMessageAt: fromDbDatetime(r.lastMessageAt) ?? "",
});
const toAttachment = (r: typeof att.$inferSelect): AttachmentRecord => ({
  id: r.id, organizationId: r.organizationId, userId: r.userId, conversationId: r.conversationId ?? null, fileName: r.fileName,
  mimeType: r.mimeType, sizeBytes: r.sizeBytes, contentHash: r.contentHash, status: r.status as AttachmentStatus, statusDetail: r.statusDetail,
  pagesTotal: r.pagesTotal ?? null, pagesWithText: r.pagesWithText ?? null,
  blocks: (typeof r.blocks === "string" ? JSON.parse(r.blocks) : r.blocks) as AttachmentBlock[] | null, createdAt: fromDbDatetime(r.createdAt) ?? "",
});

export const mysqlConversationRepository: ConversationRepository = {
  async ensureConversation(c) {
    await (await db()).insert(conv).values({
      id: c.id, organizationId: c.organizationId, userId: c.userId, title: c.title, turnCount: 0, processId: c.processId,
      createdAt: toDbDatetime(c.createdAt) ?? undefined, lastMessageAt: toDbDatetime(c.lastMessageAt) ?? undefined,
    }).onDuplicateKeyUpdate({ set: { id: sql`${conv.id}` } });
  },

  async findConversation(o, id) {
    const rows = await (await db()).select().from(conv).where(and(eq(conv.id, id), ownsConv(o))).limit(1);
    return rows[0] ? toConversation(rows[0]) : null;
  },

  async listConversations(o, { limit, offset }) {
    const rows = await (await db()).select().from(conv).where(ownsConv(o)).orderBy(desc(conv.lastMessageAt), desc(conv.id)).limit(limit).offset(offset);
    return rows.map(toConversation);
  },

  async setProcess(o, id, processId) {
    await (await db()).update(conv).set({ processId }).where(and(eq(conv.id, id), ownsConv(o)));
  },

  async claimTurn(o, conversationId, record, staleBefore) {
    return (await db()).transaction(async (tx) => {
      const [c] = await tx.select().from(conv).where(and(eq(conv.id, conversationId), ownsConv(o))).limit(1).for("update");
      if (!c) throw new Error("Conversa não encontrada.");
      const [open] = await tx.select({ id: turns.id }).from(turns).where(and(
        ownsTurn(o), eq(turns.conversationId, conversationId), inArray(turns.status, ["pending", "processing"]),
        sql`${turns.updatedAt} > ${toDbDatetime(staleBefore)}`,
      )).limit(1);
      if (open) return { status: "busy" as const };
      const turn = c.turnCount + 1;
      await tx.insert(turns).values(recordValues({ ...record, conversationId, conversationTurn: turn }));
      await tx.update(conv).set({ turnCount: turn, lastMessageAt: toDbDatetime(record.createdAt) ?? undefined }).where(eq(conv.id, conversationId));
      return { status: "claimed" as const, turn };
    });
  },

  async listTurns(o, conversationId) {
    const rows = await (await db()).select().from(turns).where(and(ownsTurn(o), eq(turns.conversationId, conversationId))).orderBy(asc(turns.conversationTurn));
    return rows.map(rowToRecord);
  },

  async listStandalone(o, limit) {
    const rows = await (await db()).select().from(turns).where(and(ownsTurn(o), isNull(turns.conversationId))).orderBy(desc(turns.createdAt)).limit(limit);
    return rows.map(rowToRecord);
  },

  async saveAttachment(a) {
    await (await db()).insert(att).values({
      id: a.id, organizationId: a.organizationId, userId: a.userId, conversationId: a.conversationId, fileName: a.fileName, mimeType: a.mimeType,
      sizeBytes: a.sizeBytes, contentHash: a.contentHash, status: a.status, statusDetail: a.statusDetail, pagesTotal: a.pagesTotal,
      pagesWithText: a.pagesWithText, blocks: a.blocks, createdAt: toDbDatetime(a.createdAt) ?? undefined,
    });
  },

  async listAttachments(o, f) {
    if (f.ids && f.ids.length === 0) return [];
    const rows = await (await db()).select().from(att).where(and(
      ownsAtt(o), f.conversationId ? eq(att.conversationId, f.conversationId) : undefined, f.ids ? inArray(att.id, [...f.ids]) : undefined,
    )).orderBy(asc(att.createdAt), asc(att.id));
    return rows.map(toAttachment);
  },

  async bindAttachments(o, ids, conversationId) {
    if (ids.length === 0) return;
    await (await db()).update(att).set({ conversationId }).where(and(ownsAtt(o), inArray(att.id, [...ids]), isNull(att.conversationId)));
  },

  async removeAttachment(o, id) {
    await (await db()).update(att).set({ status: "removed", blocks: null }).where(and(ownsAtt(o), eq(att.id, id)));
  },
};
