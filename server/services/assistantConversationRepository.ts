/** EXP-V21 (frente E) — provider do repositório de conversas (produção = MySQL) e double in-memory para teste. */
import { mysqlConversationRepository } from "../db/assistantConversations";
import type {
  AttachmentRecord, ClaimResult, ConversationOwner, ConversationRecord, ConversationRepository,
} from "../domain/assistantConversation";
import type { ConsultationRecord } from "../domain/institutionalConsultation";
import type { InMemoryConsultationRepository } from "./institutionalConsultationRepository";

const owns = (o: ConversationOwner, r: { organizationId: number; userId: number }): boolean => r.organizationId === o.organizationId && r.userId === o.userId;

/** Double de teste: os turnos vivem no MESMO repositório in-memory das consultas, como no banco. */
export class InMemoryConversationRepository implements ConversationRepository {
  private readonly conversations = new Map<string, ConversationRecord>();
  private readonly attachments = new Map<string, AttachmentRecord>();
  constructor(private readonly consultations: InMemoryConsultationRepository) {}

  async ensureConversation(c: ConversationRecord): Promise<void> { if (!this.conversations.has(c.id)) this.conversations.set(c.id, c); }
  async findConversation(o: ConversationOwner, id: string): Promise<ConversationRecord | null> {
    const c = this.conversations.get(id);
    return c && owns(o, c) ? c : null;
  }
  async listConversations(o: ConversationOwner, p: { limit: number; offset: number }): Promise<ConversationRecord[]> {
    return [...this.conversations.values()].filter((c) => owns(o, c)).sort((a, b) => b.lastMessageAt.localeCompare(a.lastMessageAt)).slice(p.offset, p.offset + p.limit);
  }
  async setProcess(o: ConversationOwner, id: string, processId: string | null): Promise<void> {
    const c = await this.findConversation(o, id);
    if (c) this.conversations.set(id, { ...c, processId });
  }
  /** Serializa como o `SELECT … FOR UPDATE` do banco. */
  private lock: Promise<unknown> = Promise.resolve();
  claimTurn(o: ConversationOwner, id: string, record: ConsultationRecord, staleBefore: string): Promise<ClaimResult> {
    const run = this.lock.then(() => this.claimLocked(o, id, record, staleBefore));
    this.lock = run.catch(() => undefined);
    return run;
  }
  private async claimLocked(o: ConversationOwner, id: string, record: ConsultationRecord, staleBefore: string): Promise<ClaimResult> {
    const c = this.conversations.get(id);
    if (!c || !owns(o, c)) throw new Error("Conversa não encontrada.");
    if ((await this.listTurns(o, id)).some((t) => (t.status === "pending" || t.status === "processing") && t.updatedAt > staleBefore)) return { status: "busy" };
    const turn = c.turnCount + 1;
    await this.consultations.createConsultation({ ...record, conversationId: id, conversationTurn: turn });
    this.conversations.set(id, { ...c, turnCount: turn, lastMessageAt: record.createdAt });
    return { status: "claimed", turn };
  }
  async listTurns(o: ConversationOwner, id: string): Promise<ConsultationRecord[]> {
    return (await this.consultations.listByUserForTenant(o.organizationId, o.userId, { limit: 1000 })).filter((r) => r.conversationId === id).sort((a, b) => (a.conversationTurn ?? 0) - (b.conversationTurn ?? 0));
  }
  async listStandalone(o: ConversationOwner, limit: number): Promise<ConsultationRecord[]> {
    return (await this.consultations.listByUserForTenant(o.organizationId, o.userId, { limit: 1000 })).filter((r) => !r.conversationId).slice(0, limit);
  }
  async saveAttachment(a: AttachmentRecord): Promise<void> { this.attachments.set(a.id, a); }
  async listAttachments(o: ConversationOwner, f: { conversationId?: string; ids?: readonly string[] }): Promise<AttachmentRecord[]> {
    return [...this.attachments.values()].filter((a) => owns(o, a) && (!f.conversationId || a.conversationId === f.conversationId) && (!f.ids || f.ids.includes(a.id)));
  }
  async bindAttachments(o: ConversationOwner, ids: readonly string[], conversationId: string): Promise<void> {
    for (const a of await this.listAttachments(o, { ids })) if (!a.conversationId) this.attachments.set(a.id, { ...a, conversationId });
  }
  async removeAttachment(o: ConversationOwner, id: string): Promise<void> {
    for (const a of await this.listAttachments(o, { ids: [id] })) this.attachments.set(a.id, { ...a, status: "removed", blocks: null });
  }
}

let _repository: ConversationRepository = mysqlConversationRepository;
export const getConversationRepository = (): ConversationRepository => _repository;
export function setConversationRepository(r: ConversationRepository | null): void { _repository = r ?? mysqlConversationRepository; }
