import { int, mysqlEnum, mysqlTable, text, longtext, timestamp, varchar, boolean, json, decimal, primaryKey, foreignKey, unique, index, tinyint, smallint, double, datetime, bigint, char } from "drizzle-orm/mysql-core";
import { sql } from "drizzle-orm";

/**
 * Core user table backing auth flow.
 */
export const users = mysqlTable("users", {
  id: int("id").autoincrement().primaryKey(),
  openId: varchar("openId", { length: 64 }).notNull().unique(),
  name: text("name"),
  // PR A.1 — UNIQUE: o e-mail é a identidade institucional (convite/recuperação de senha).
  // A coluna é nullable (contas sem e-mail) e o MySQL admite múltiplos NULL sob UNIQUE.
  // A collation utf8mb4_*_ci torna a unicidade case-insensitive (desejado).
  email: varchar("email", { length: 320 }).unique(),
  loginMethod: varchar("loginMethod", { length: 64 }),
  role: mysqlEnum("role", ["user", "admin"]).default("user").notNull(),
  theme: mysqlEnum("theme", ["light", "dark", "system"]).default("system").notNull(),
  passwordHash: varchar("passwordHash", { length: 255 }),           // Hash bcrypt do login (auth próprio)
  signaturePassword: varchar("signaturePassword", { length: 255 }), // Hash bcrypt da senha de assinatura
  // PR A.1 — Revogação de sessão: o JWT carrega o claim `tv`; quando este contador é
  // incrementado (ex.: redefinição de senha), todas as sessões emitidas antes deixam de valer.
  tokenVersion: int("tokenVersion").default(0).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
});

export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;

/**
 * Processos licitatórios
 */
export const processes = mysqlTable("processes", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"), // Sprint 1: nullable → NOT NULL em sprint futura
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  object: text("object"), // Objeto da contratação
  estimatedValue: int("estimatedValue"), // Valor estimado em centavos
  modality: varchar("modality", { length: 100 }), // Modalidade: pregão, concorrência, etc
  category: varchar("category", { length: 100 }), // Categoria: obras, serviços, compras
  platformId: int("platformId"), // Plataforma de pregão selecionada (Compras.gov.br, BLL, etc)
  status: mysqlEnum("status", ["em_dfd", "em_etp", "em_tr", "em_edital", "em_contrato", "em_ata", "em_parecer", "concluido"]).default("em_dfd").notNull(),
  ownerId: int("ownerId").notNull(), // Usuário que criou o processo
  // Sprint 1.8 — Optimistic locking
  version: int("version").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Process = typeof processes.$inferSelect;
export type InsertProcess = typeof processes.$inferInsert;

/**
/**
 * Documentos gerados (ETP, TR, DFD, Edital)
 */
export const documents = mysqlTable("documents", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"), // Sprint 1: nullable → NOT NULL em sprint futura
  processId: int("processId").notNull(),
  // Sprint 2: tipo estendido com aditivo + minuta
  type: mysqlEnum("type", ["etp", "tr", "dfd", "edital", "contrato", "ata", "parecer", "aditivo", "minuta"]).notNull(),
  title: varchar("title", { length: 500 }),
  content: text("content"), // Conteúdo legado em markdown (gerado por IA)
  structuredContent: json("structuredContent"), // Sprint 2: modelo estruturado (IA-ready)
  sourceType: mysqlEnum("sourceType", ["ai", "upload"]).default("ai").notNull(),
  s3Key: varchar("s3Key", { length: 500 }),
  fileUrl: varchar("fileUrl", { length: 1000 }),
  version: int("version").default(1).notNull(),
  currentVersionId: int("currentVersionId"),
  createdBy: int("createdBy"),
  updatedBy: int("updatedBy"),
  approvedBy: int("approvedBy"),
  // Sprint 2: status estendido com archived
  documentStatus: mysqlEnum("documentStatus", ["draft", "in_review", "approved", "rejected", "archived"]).default("draft").notNull(),
  // Sprint 2: edit locking
  isLocked: int("isLocked").default(0).notNull(),
  lockedBy: int("lockedBy"),
  lockReason: varchar("lockReason", { length: 255 }),
  lockExpiresAt: timestamp("lockExpiresAt"),
  // Sprint 2: metadata + archival
  metadata: json("metadata"),
  archivedAt: timestamp("archivedAt"),
  // Sprint 2.5: integrity
  contentHash:         varchar("contentHash",         { length: 64 }),
  snapshotFingerprint: varchar("snapshotFingerprint", { length: 64 }),
  // Sprint 2.5: retention
  retentionClass: varchar("retentionClass", { length: 50 }).default("operational_3years").notNull(),
  legalHold:      int("legalHold").default(0).notNull(),
  purgeAfter:     timestamp("purgeAfter"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Document = typeof documents.$inferSelect;
export type InsertDocument = typeof documents.$inferInsert;

/**
 * Parâmetros do edital
 */
export const editalParameters = mysqlTable("edital_parameters", {
  id: int("id").autoincrement().primaryKey(),
  processId: int("processId").notNull().unique(),
  modalidade: varchar("modalidade", { length: 100 }), // Ex: Pregão, Concorrência
  formato: mysqlEnum("formato", ["presencial", "eletronico"]),
  criterioJulgamento: varchar("criterioJulgamento", { length: 100 }), // Ex: Menor preço, Melhor técnica
  regimeContratacao: varchar("regimeContratacao", { length: 100 }), // Ex: Empreitada por preço global
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type EditalParameter = typeof editalParameters.$inferSelect;
export type InsertEditalParameter = typeof editalParameters.$inferInsert;

/**
 * Configurações de personalização de documentos por usuário
 */
/**
 * Identidade institucional aplicada aos documentos (cabeçalho/rodapé: nome, CNPJ, endereço,
 * contato, logo, rodapé). É TENANT-SCOPED (uma linha por organização, `organizationId` único):
 * informação institucional que aparece em documentos NÃO pode ser configuração pessoal por
 * usuário. Fonte determinística para a geração/exportação — todos os servidores da mesma
 * organização produzem documentos com a mesma identidade. Edição restrita a admin/owner
 * (RBAC no backend). A troca de per-user → per-org é feita pela migration 0302 (backfill
 * determinístico via organization_members). Lineage de quem alterou fica em activity_logs.
 */
// EXTENSÃO DOCUMENTAL tenant-scoped (1 linha por organização). NÃO duplica identidade canônica:
// `nome`/`cnpj` (e esfera/uf/municipio) vivem SÓ em `organizations` — aqui ficam apenas atributos
// que a organização não possui e que servem à diagramação do documento (logo, endereço completo,
// contato, rodapé). Composição via `InstitutionalIdentityService.resolveInstitutionalIdentity`.
export const documentSettings = mysqlTable("documentSettings", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId").notNull(),
  // Cabeçalho (extensão)
  logoUrl: text("logoUrl"),
  address: text("address"),
  // Rodapé (extensão)
  phone: varchar("phone", { length: 20 }),
  email: varchar("email", { length: 320 }),
  website: varchar("website", { length: 255 }),
  footerText: text("footerText"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("documentSettings_org_unique").on(table.organizationId),
]);

export type DocumentSettings = typeof documentSettings.$inferSelect;
export type InsertDocumentSettings = typeof documentSettings.$inferInsert;

/**
 * Membros de processos (colaboração)
 */
export const processMembers = mysqlTable("process_members", {
  id: int("id").autoincrement().primaryKey(),
  processId: int("processId").notNull(),
  userId: int("userId").notNull(),
  permission: mysqlEnum("permission", ["viewer", "editor", "approver", "owner"]).default("viewer").notNull(),
  functionalRole: mysqlEnum("functionalRole", ["solicitante", "compras", "juridico", "controle_interno", "gestor", "fiscal", "administrador"]),
  invitedBy: int("invitedBy").notNull(), // ID do usuário que convidou
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ProcessMember = typeof processMembers.$inferSelect;
export type InsertProcessMember = typeof processMembers.$inferInsert;

/**
 * Responsáveis por etapa de documento (Fase 5 — Workflow Multiusuário)
 */
export const stageAssignments = mysqlTable("stage_assignments", {
  id: int("id").autoincrement().primaryKey(),
  processId: int("processId").notNull(),
  docType: mysqlEnum("docType", ["dfd", "etp", "tr", "edital", "contrato", "ata", "parecer"]).notNull(),
  assignedUserId: int("assignedUserId").notNull(),
  assignedBy: int("assignedBy").notNull(),
  note: text("note"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type StageAssignment = typeof stageAssignments.$inferSelect;
export type InsertStageAssignment = typeof stageAssignments.$inferInsert;

/**
 * Notificações
 */
export const notifications = mysqlTable("notifications", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  type: mysqlEnum("type", ["member_added", "document_edited", "document_approved", "comment_added", "stage_assigned", "general"]).default("general").notNull(),
  processId: int("processId"), // Opcional: link para processo relacionado
  documentId: int("documentId"), // Opcional: link para documento relacionado
  isRead: boolean("isRead").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Notification = typeof notifications.$inferSelect;
export type InsertNotification = typeof notifications.$inferInsert;

/**
/**
 * Comentários em documentos — Sprint 2: threading, resolução e ancoragem
 */
export const comments = mysqlTable("comments", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"),
  // Sprint 2: threading
  parentId: int("parentId"),
  // Sprint 2: ancoragem em seção do documento
  anchorSection: varchar("anchorSection", { length: 100 }),
  // Sprint 2: status de resolução
  status: mysqlEnum("status", ["open", "resolved", "dismissed"]).default("open").notNull(),
  resolvedBy: int("resolvedBy"),
  resolvedAt: timestamp("resolvedAt"),
  resolvedNote: text("resolvedNote"),
  documentId: int("documentId").notNull(),
  processId: int("processId").notNull(),
  userId: int("userId").notNull(),
  content: text("content").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Comment = typeof comments.$inferSelect;
export type InsertComment = typeof comments.$inferInsert;

/**
 * Consentimentos LGPD
 */
export const userConsents = mysqlTable("user_consents", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  consentType: mysqlEnum("consentType", ["terms_of_use", "privacy_policy", "data_processing"]).notNull(),
  version: varchar("version", { length: 20 }).notNull(), // ex: "1.0", "1.1"
  accepted: boolean("accepted").default(true).notNull(),
  ipAddress: varchar("ipAddress", { length: 45 }),
  userAgent: text("userAgent"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type UserConsent = typeof userConsents.$inferSelect;
export type InsertUserConsent = typeof userConsents.$inferInsert;

/**
 * Logs de auditoria administrativa
 */
export const auditLogs = mysqlTable("audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  adminId: int("adminId").notNull(), // ID do admin que executou a ação
  targetUserId: int("targetUserId"), // ID do usuário afetado (se aplicável)
  action: mysqlEnum("action", [
    "promote_to_admin",
    "demote_from_admin",
    "deactivate_user",
    "activate_user",
    "delete_user",
    "view_user_data",
    "export_user_data",
    "other"
  ]).notNull(),
  details: text("details"),
  ipAddress: varchar("ipAddress", { length: 45 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type AuditLog = typeof auditLogs.$inferSelect;
export type InsertAuditLog = typeof auditLogs.$inferInsert;

/**
 * Log de atividades
 */
export const activityLogs = mysqlTable("activity_logs", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"),
  correlationId: varchar("correlationId", { length: 36 }),
  requestId: varchar("requestId", { length: 36 }),
  actorName: varchar("actorName", { length: 255 }),
  // Sprint 1.5 — snapshots imutáveis (sobrevivem a mutações do usuário/org)
  actorEmail: varchar("actorEmail", { length: 320 }),
  actorRole: varchar("actorRole", { length: 50 }),
  orgName: varchar("orgName", { length: 255 }),
  sourceContext: mysqlEnum("sourceContext", ["api", "job", "system", "test", "webhook"]).default("api").notNull(),
  ipAddress: varchar("ipAddress", { length: 45 }),
  entityType: varchar("entityType", { length: 50 }),
  entityId: int("entityId"),
  processId: int("processId"), // nullable: suporta logs org-level sem processo
  userId: int("userId").notNull(),
  action: varchar("action", { length: 255 }).notNull(),
  details: text("details"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ActivityLog = typeof activityLogs.$inferSelect;
export type InsertActivityLog = typeof activityLogs.$inferInsert;

/**
 * Planos de assinatura disponíveis
 */
export const subscriptionPlans = mysqlTable("subscription_plans", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(), // Ex: "Individual", "Municipal Básico"
  slug: varchar("slug", { length: 100 }).notNull().unique(), // Ex: "individual", "municipal-basico"
  description: text("description"),
  price: int("price").notNull(), // Preço em centavos (R$ 97,00 = 9700)
  interval: mysqlEnum("interval", ["monthly", "yearly"]).default("monthly").notNull(),
  // Limites do plano
  maxUsers: int("maxUsers").default(1).notNull(), // -1 = ilimitado
  maxProcessesPerMonth: int("maxProcessesPerMonth").default(10).notNull(), // -1 = ilimitado
  maxStorageGB: int("maxStorageGB").default(2).notNull(), // -1 = ilimitado
  // Módulos habilitados
  hasDocumentGeneration: boolean("hasDocumentGeneration").default(true).notNull(),
  hasDirectContracting: boolean("hasDirectContracting").default(false).notNull(),
  hasLegalOpinion: boolean("hasLegalOpinion").default(false).notNull(),
  hasPCA: boolean("hasPCA").default(false).notNull(),
  hasContracts: boolean("hasContracts").default(false).notNull(),
  hasDepartmentManagement: boolean("hasDepartmentManagement").default(false).notNull(),
  // Recursos
  hasCollaboration: boolean("hasCollaboration").default(false).notNull(),
  hasComments: boolean("hasComments").default(false).notNull(),
  hasVersioning: boolean("hasVersioning").default(false).notNull(),
  hasPrioritySupport: boolean("hasPrioritySupport").default(false).notNull(),
  hasSLA: boolean("hasSLA").default(false).notNull(),
  // Metadata
  isActive: boolean("isActive").default(true).notNull(),
  stripeProductId: varchar("stripeProductId", { length: 255 }), // ID do produto no Stripe
  stripePriceId: varchar("stripePriceId", { length: 255 }), // ID do preço no Stripe
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SubscriptionPlan = typeof subscriptionPlans.$inferSelect;
export type InsertSubscriptionPlan = typeof subscriptionPlans.$inferInsert;

/**
 * Assinaturas dos usuários
 */
export const subscriptions = mysqlTable("subscriptions", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  planId: int("planId").notNull(),
  status: mysqlEnum("status", [
    "active",
    "canceled",
    "past_due",
    "unpaid",
    "trialing",
    "incomplete"
  ]).default("active").notNull(),
  // Stripe
  stripeSubscriptionId: varchar("stripeSubscriptionId", { length: 255 }).unique(),
  stripeCustomerId: varchar("stripeCustomerId", { length: 255 }),
  // Datas
  currentPeriodStart: timestamp("currentPeriodStart"),
  currentPeriodEnd: timestamp("currentPeriodEnd"),
  trialStart: timestamp("trialStart"),
  trialEnd: timestamp("trialEnd"),
  canceledAt: timestamp("canceledAt"),
  cancelAtPeriodEnd: boolean("cancelAtPeriodEnd").default(false).notNull(),
  // Campos de renovação (para contratos via empenho)
  renewalCount: int("renewalCount").default(0).notNull(), // Número de renovações (máx 9 = 10 anos total)
  originalStartDate: timestamp("originalStartDate"), // Data inicial do contrato original
  lastRenewalDate: timestamp("lastRenewalDate"), // Data da última renovação
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Subscription = typeof subscriptions.$inferSelect;
export type InsertSubscription = typeof subscriptions.$inferInsert;

/**
 * Rastreamento de uso (para limites)
 */
export const usageTracking = mysqlTable("usage_tracking", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  month: varchar("month", { length: 7 }).notNull(), // Ex: "2025-01"
  processesCreated: int("processesCreated").default(0).notNull(),
  storageUsedMB: int("storageUsedMB").default(0).notNull(),
  activeUsers: int("activeUsers").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type UsageTracking = typeof usageTracking.$inferSelect;
export type InsertUsageTracking = typeof usageTracking.$inferInsert;

/**
 * Histórico de pagamentos
 */
export const payments = mysqlTable("payments", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  subscriptionId: int("subscriptionId").notNull(),
  amount: int("amount").notNull(), // Valor em centavos
  currency: varchar("currency", { length: 3 }).default("BRL").notNull(),
  status: mysqlEnum("status", ["succeeded", "pending", "failed", "refunded"]).default("pending").notNull(),
  stripePaymentIntentId: varchar("stripePaymentIntentId", { length: 255 }).unique(),
  stripeInvoiceId: varchar("stripeInvoiceId", { length: 255 }),
  invoiceUrl: text("invoiceUrl"), // URL da nota fiscal
  paidAt: timestamp("paidAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type Payment = typeof payments.$inferSelect;
export type InsertPayment = typeof payments.$inferInsert;

/**
 * Base de conhecimento para RAG (preparada para futuro)
 */
export const knowledgeBase = mysqlTable("knowledge_base", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId"), // null = conhecimento global (leis, jurisprudência)
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(),
  type: mysqlEnum("type", ["law", "jurisprudence", "template", "user_document"]).notNull(),
  source: varchar("source", { length: 255 }), // Ex: "Lei 14.133/21 Art. 18"
  metadata: text("metadata"), // JSON com metadados adicionais
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type KnowledgeBase = typeof knowledgeBase.$inferSelect;
export type InsertKnowledgeBase = typeof knowledgeBase.$inferInsert;

/**
 * Embeddings de documentos para RAG (preparada para futuro)
 */
export const documentEmbeddings = mysqlTable("document_embeddings", {
  id: int("id").autoincrement().primaryKey(),
  knowledgeBaseId: int("knowledgeBaseId").notNull(),
  embedding: text("embedding").notNull(), // JSON array de vetores
  chunkIndex: int("chunkIndex").default(0).notNull(), // Índice do chunk (para documentos grandes)
  chunkText: text("chunkText").notNull(), // Texto do chunk
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type DocumentEmbedding = typeof documentEmbeddings.$inferSelect;
export type InsertDocumentEmbedding = typeof documentEmbeddings.$inferInsert;

/**
 * Solicitações de proposta comercial
 */
export const proposalRequests = mysqlTable("proposal_requests", {
  id: int("id").autoincrement().primaryKey(),
  // Dados do órgão solicitante
  orgaoNome: varchar("orgaoNome", { length: 255 }).notNull(),
  orgaoCnpj: varchar("orgaoCnpj", { length: 18 }).notNull(),
  orgaoEndereco: text("orgaoEndereco").notNull(),
  orgaoCidade: varchar("orgaoCidade", { length: 100 }).notNull(),
  orgaoEstado: varchar("orgaoEstado", { length: 2 }).notNull(),
  orgaoCep: varchar("orgaoCep", { length: 9 }).notNull(),
  // Dados do responsável
  responsavelNome: varchar("responsavelNome", { length: 255 }).notNull(),
  responsavelCargo: varchar("responsavelCargo", { length: 100 }),
  responsavelEmail: varchar("responsavelEmail", { length: 320 }).notNull(),
  responsavelTelefone: varchar("responsavelTelefone", { length: 20 }).notNull(),
  // Plano solicitado
  // LR-02 (LICIGOV-LAUNCH-READY, migration 0320) — a manifestação de interesse NÃO depende de plano/preço/seed: anuláveis.
  // Linhas antigas mantêm os valores gravados; novas solicitações não gravam plano nem preço.
  planSlug: varchar("planSlug", { length: 50 }),
  planName: varchar("planName", { length: 100 }),
  planPrice: int("planPrice"), // Preço em centavos (legado)
  // Status da solicitação
  status: mysqlEnum("status", ["pending", "documents_sent", "empenho_received", "activated", "cancelled"])
    .default("pending")
    .notNull(),
  // Observações
  observacoes: text("observacoes"),
  // Dados do empenho (preenchido após receber)
  numeroEmpenho: varchar("numeroEmpenho", { length: 50 }),
  dataEmpenho: timestamp("dataEmpenho"),
  valorEmpenho: int("valorEmpenho"), // Valor em centavos
  // Documentos contratuais
  empenhoFileUrl: text("empenhoFileUrl"), // URL da nota de empenho no S3
  empenhoFileKey: varchar("empenhoFileKey", { length: 255 }), // Chave do arquivo no S3
  contratoFileUrl: text("contratoFileUrl"), // URL do contrato assinado no S3
  contratoFileKey: varchar("contratoFileKey", { length: 255 }), // Chave do arquivo no S3
  // Vigência contratual
  dataAssinatura: timestamp("dataAssinatura"), // Data de assinatura do contrato
  dataInicioVigencia: timestamp("dataInicioVigencia"), // Início da vigência
  dataFimVigencia: timestamp("dataFimVigencia"), // Término da vigência
  statusVigencia: mysqlEnum("statusVigencia", ["vigente", "vence_30_dias", "vence_60_dias", "vence_90_dias", "vencido"]).default("vigente"),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  activatedAt: timestamp("activatedAt"), // Quando a assinatura foi ativada
  /** ADMIN-1 — cliente comercial (`commercial_clients.id`) ao qual a solicitação foi vinculada; NULL até a conversão. */
  commercialClientId: int("commercial_client_id"),
}, (table) => [
  index("idx_proposal_requests_commercial_client").on(table.commercialClientId),
]);

export type ProposalRequest = typeof proposalRequests.$inferSelect;
export type InsertProposalRequest = typeof proposalRequests.$inferInsert;

/**
 * Documentos da empresa (LiciGov Pro) para envio em propostas
 */
export const companyDocuments = mysqlTable("company_documents", {
  id: int("id").autoincrement().primaryKey(),
  // Tipo de documento
  type: mysqlEnum("type", [
    "contrato_social",
    "cartao_cnpj",
    "certidao_federal",
    "certidao_estadual",
    "certidao_municipal",
    "certidao_fgts",
    "certidao_trabalhista",
    "alvara_funcionamento",
    "outros"
  ]).notNull(),
  name: varchar("name", { length: 255 }).notNull(), // Nome do documento
  description: text("description"), // Descrição opcional
  // Arquivo
  fileUrl: text("fileUrl").notNull(), // URL do arquivo no S3
  fileKey: varchar("fileKey", { length: 255 }).notNull(), // Chave do arquivo no S3
  fileName: varchar("fileName", { length: 255 }).notNull(), // Nome original do arquivo
  fileSize: int("fileSize").notNull(), // Tamanho em bytes
  mimeType: varchar("mimeType", { length: 100 }).notNull(),
  // Validade
  expiresAt: timestamp("expiresAt"), // null = sem validade (Contrato Social, CNPJ)
  status: mysqlEnum("status", ["valid", "expiring_soon", "expired"]).default("valid").notNull(),
  // Versão (para histórico)
  version: int("version").default(1).notNull(),
  previousVersionId: int("previousVersionId"), // ID da versão anterior
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  uploadedBy: int("uploadedBy").notNull(), // ID do admin que fez upload
  // ADMIN-2 — upload GOVERNADO (só linhas novas; linhas legadas ficam NULL e não são reinterpretadas):
  // SHA-256 calculado pelo servidor; validade como data de calendário (AAAA-MM-DD, término inclusivo);
  // versão única por tipo (`version_key` = "{type}:{version}", UNIQUE com NULL nas legadas); arquivamento lógico.
  fileSha256: varchar("file_sha256", { length: 64 }),
  validUntil: varchar("valid_until", { length: 10 }),
  versionKey: varchar("version_key", { length: 64 }),
  uploadIdempotencyKey: varchar("upload_idempotency_key", { length: 64 }),
  archivedAt: datetime("archived_at", { mode: "string", fsp: 3 }),
  archivedByUserId: int("archived_by_user_id"),
  archiveReason: varchar("archive_reason", { length: 500 }),
  correlationId: varchar("correlation_id", { length: 64 }),
}, (table) => [
  unique("company_documents_version_key").on(table.versionKey),
  unique("company_documents_upload_idempotency_key").on(table.uploadIdempotencyKey),
]);

export type CompanyDocument = typeof companyDocuments.$inferSelect;
export type InsertCompanyDocument = typeof companyDocuments.$inferInsert;

/**
 * Parcelas mensais de assinaturas (para pagamento por empenho)
 */

/**
 * Histórico de renovações de contratos (empenho)
 */
export const contractRenewals = mysqlTable("contract_renewals", {
  id: int("id").autoincrement().primaryKey(),
  subscriptionId: int("subscriptionId").notNull(), // Referência à assinatura
  renewalNumber: int("renewalNumber").notNull(), // Número da renovação (1, 2, 3... até 9)
  previousEndDate: timestamp("previousEndDate").notNull(), // Data de fim anterior
  newEndDate: timestamp("newEndDate").notNull(), // Nova data de fim (+ 12 meses)
  // Documentos da renovação
  termoAditivoFileUrl: text("termoAditivoFileUrl"), // URL do termo aditivo
  termoAditivoFileKey: text("termoAditivoFileKey"), // Chave S3 do termo aditivo
  numeroEmpenho: varchar("numeroEmpenho", { length: 100 }), // Número do novo empenho (se houver)
  valorRenovacao: int("valorRenovacao"), // Valor da renovação em centavos
  // Auditoria
  renewedBy: int("renewedBy").notNull(), // ID do admin que fez a renovação
  observacoes: text("observacoes"), // Observações sobre a renovação
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ContractRenewal = typeof contractRenewals.$inferSelect;
export type InsertContractRenewal = typeof contractRenewals.$inferInsert;

/**
/**
 * Templates personalizáveis para documentos — Sprint 2: multi-tenant + structured
 */
export const documentTemplates = mysqlTable("document_templates", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  // Sprint 2: suporte multi-tenant (null = template global)
  organizationId: int("organizationId"),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  // Sprint 2: tipo estendido
  type: mysqlEnum("type", ["etp", "tr", "dfd", "edital", "contrato", "ata", "parecer", "aditivo", "minuta"]).notNull(),
  content: text("content").notNull(),
  // Sprint 2: modelo estruturado com placeholders e variáveis
  structuredContent: json("structuredContent"),
  variables: json("variables"),
  isDefault: int("isDefault").default(0).notNull(),
  // Sprint 2: versionamento de templates
  version: int("version").default(1).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DocumentTemplate = typeof documentTemplates.$inferSelect;
export type InsertDocumentTemplate = typeof documentTemplates.$inferInsert;

/**
 * Itens CATMAT/CATSER selecionados para processos
 */
export const processItems = mysqlTable("process_items", {
  id: int("id").autoincrement().primaryKey(),
  processId: int("processId").notNull(), // Referência ao processo
  itemType: mysqlEnum("itemType", ["material", "service"]).notNull(), // Material (CATMAT) ou Serviço (CATSER)
  // Dados do CATMAT/CATSER
  catmatCode: int("catmatCode"), // Código CATMAT (se material)
  catserCode: int("catserCode"), // Código CATSER (se serviço)
  description: text("description").notNull(), // Descrição detalhada do item
  unit: varchar("unit", { length: 50 }).notNull(), // Unidade de medida/fornecimento
  // Dados adicionais (opcionais)
  groupCode: int("groupCode"), // Código do grupo
  groupDescription: text("groupDescription"), // Descrição do grupo
  classCode: int("classCode"), // Código da classe
  classDescription: text("classDescription"), // Descrição da classe
  // Quantidade e preço (preenchidos pelo usuário)
  quantity: int("quantity"), // Quantidade estimada
  estimatedPrice: int("estimatedPrice"), // Preço estimado em centavos
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ProcessItem = typeof processItems.$inferSelect;
export type InsertProcessItem = typeof processItems.$inferInsert;


/**
 * ========================================
 * MÓDULO DE GESTÃO DO DEPARTAMENTO
 * ========================================
 */

/**
 * Tarefas do departamento de licitações
 */
export const tasks = mysqlTable("tasks", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"), // Sprint 1: nullable → NOT NULL em sprint futura
  title: varchar("title", { length: 200 }).notNull(), // Título da tarefa
  description: text("description"), // Descrição detalhada
  type: varchar("type", { length: 50 }).notNull(), // Tipo de atividade (Pregão Eletrônico, Análise de Documentação, etc.)
  status: mysqlEnum("status", [
    "pendente",
    "em_andamento",
    "pausada",
    "atrasada",
    "aguardando_informacao",
    "concluida",
    "cancelada"
  ]).default("pendente").notNull(),
  priority: mysqlEnum("priority", ["baixa", "media", "alta", "urgente"]).default("media").notNull(),
  assignedTo: int("assignedTo").notNull(), // ID do usuário responsável
  deadline: timestamp("deadline"), // Prazo final
  processId: int("processId"), // Vinculação com processo licitatório (opcional)
  tags: text("tags"), // JSON array de tags personalizadas
  createdBy: int("createdBy").notNull(), // Usuário que criou
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Task = typeof tasks.$inferSelect;
export type InsertTask = typeof tasks.$inferInsert;

/**
 * Comentários em tarefas
 */
export const taskComments = mysqlTable("task_comments", {
  id: int("id").autoincrement().primaryKey(),
  taskId: int("taskId").notNull(), // Referência à tarefa
  userId: int("userId").notNull(), // Usuário que comentou
  content: text("content").notNull(), // Conteúdo do comentário
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type TaskComment = typeof taskComments.$inferSelect;
export type InsertTaskComment = typeof taskComments.$inferInsert;

/**
 * Anexos de tarefas
 */
export const taskAttachments = mysqlTable("task_attachments", {
  id: int("id").autoincrement().primaryKey(),
  taskId: int("taskId").notNull(), // Referência à tarefa
  fileName: varchar("fileName", { length: 255 }).notNull(), // Nome do arquivo
  fileUrl: varchar("fileUrl", { length: 500 }).notNull(), // URL do arquivo no S3
  fileSize: int("fileSize"), // Tamanho em bytes
  uploadedBy: int("uploadedBy").notNull(), // Usuário que fez upload
  uploadedAt: timestamp("uploadedAt").defaultNow().notNull(),
});

export type TaskAttachment = typeof taskAttachments.$inferSelect;
export type InsertTaskAttachment = typeof taskAttachments.$inferInsert;

/**
 * Histórico de alterações em tarefas
 */
export const taskHistory = mysqlTable("task_history", {
  id: int("id").autoincrement().primaryKey(),
  taskId: int("taskId").notNull(), // Referência à tarefa
  userId: int("userId").notNull(), // Usuário que fez a alteração
  action: varchar("action", { length: 100 }).notNull(), // Tipo de ação (criou, editou, comentou, etc.)
  details: text("details"), // JSON com detalhes da alteração (valores antigos e novos)
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type TaskHistory = typeof taskHistory.$inferSelect;
export type InsertTaskHistory = typeof taskHistory.$inferInsert;

/**
 * Locks de edição colaborativa
 */
export const taskEditLocks = mysqlTable("task_edit_locks", {
  id: int("id").autoincrement().primaryKey(),
  taskId: int("taskId").notNull().unique(), // Referência à tarefa (único por tarefa)
  userId: int("userId").notNull(), // Usuário que está editando
  userName: varchar("userName", { length: 100 }).notNull(), // Nome do usuário (para exibição)
  expiresAt: timestamp("expiresAt").notNull(), // Quando o lock expira (5 minutos)
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type TaskEditLock = typeof taskEditLocks.$inferSelect;
export type InsertTaskEditLock = typeof taskEditLocks.$inferInsert;

/**
 * Chunks da Lei 14.133/21 para sistema RAG
 */
export const lawChunks = mysqlTable("law_chunks", {
  id: int("id").autoincrement().primaryKey(),
  lawName: varchar("lawName", { length: 100 }).notNull(), // "Lei 14.133/21"
  chunkIndex: int("chunkIndex").notNull(), // Ordem do chunk
  articleNumber: varchar("articleNumber", { length: 20 }), // "Art. 6º"
  content: text("content").notNull(), // Texto do chunk
  embedding: json("embedding").notNull(), // Vector de embeddings
  // F-EMB1 — lineage explícita: vetores só podem ser comparados no mesmo espaço vetorial.
  embeddingModel: varchar("embeddingModel", { length: 100 }).notNull(),
  embeddingDimensions: int("embeddingDimensions").notNull(),
  metadata: json("metadata"), // { section: "...", topic: "..." }
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type LawChunk = typeof lawChunks.$inferSelect;
export type InsertLawChunk = typeof lawChunks.$inferInsert;

/**
 * F-EMB1 — ledger operacional persistido de reindexações do corpus jurídico global.
 * Não armazena texto-fonte, chave de API ou vetor; somente lineage/contadores/estado.
 */
export const embeddingReindexRuns = mysqlTable("embedding_reindex_runs", {
  id: int("id").autoincrement().primaryKey(),
  runId: varchar("runId", { length: 36 }).notNull().unique(),
  environment: varchar("environment", { length: 20 }).notNull(),
  model: varchar("model", { length: 100 }).notNull(),
  dimensions: int("dimensions").notNull(),
  status: mysqlEnum("status", ["running", "completed", "failed"]).default("running").notNull(),
  totalChunks: int("totalChunks").default(0).notNull(),
  processedChunks: int("processedChunks").default(0).notNull(),
  failedChunks: int("failedChunks").default(0).notNull(),
  errorCode: varchar("errorCode", { length: 100 }),
  startedAt: timestamp("startedAt").defaultNow().notNull(),
  completedAt: timestamp("completedAt"),
});

export type EmbeddingReindexRun = typeof embeddingReindexRuns.$inferSelect;
export type InsertEmbeddingReindexRun = typeof embeddingReindexRuns.$inferInsert;

/**
 * Sugestões de códigos CATMAT/CATSER geradas por IA
 */
export const catmatSuggestions = mysqlTable("catmat_suggestions", {
  id: int("id").autoincrement().primaryKey(),
  processItemId: int("processItemId").notNull(), // FK para processItems
  catmatCode: varchar("catmatCode", { length: 20 }).notNull(),
  description: text("description").notNull(),
  confidenceScore: int("confidenceScore").notNull(), // 0-100
  reasoning: text("reasoning"), // Explicação da IA
  status: mysqlEnum("status", ["pending", "approved", "rejected"]).default("pending").notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type CatmatSuggestion = typeof catmatSuggestions.$inferSelect;
export type InsertCatmatSuggestion = typeof catmatSuggestions.$inferInsert;

/**
 * Rastreamento de uso de IA (custos e métricas)
 */
export const aiUsageTracking = mysqlTable("ai_usage_tracking", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(), // Usuário que executou a operação
  processId: int("processId"), // Processo relacionado (opcional)
  operationType: mysqlEnum("operationType", [
    "embedding", // Geração de embeddings
    "rag_query", // Consulta RAG
    "catmat_matching", // Matching CATMAT com IA
    "document_generation", // Geração de documentos (ETP, TR, DFD, Edital)
  ]).notNull(),
  model: varchar("model", { length: 50 }).notNull(), // "text-embedding-004", "gemini-1.5-flash", etc
  inputTokens: int("inputTokens").notNull(), // Tokens de entrada
  outputTokens: int("outputTokens").notNull(), // Tokens de saída
  estimatedCostUSD: decimal("estimatedCostUSD", { precision: 10, scale: 6 }).notNull(), // Custo estimado em USD
  metadata: json("metadata"), // { documentType: "ETP", itemsCount: 10, etc }
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type AIUsageTracking = typeof aiUsageTracking.$inferSelect;
export type InsertAIUsageTracking = typeof aiUsageTracking.$inferInsert;

/**
 * Cache de embeddings para queries frequentes
 * Reduz custos de API armazenando embeddings de textos já processados
 */
export const embeddingCache = mysqlTable("embedding_cache", {
  id: int("id").autoincrement().primaryKey(),
  textHash: varchar("textHash", { length: 64 }).notNull().unique(), // SHA-256 do texto
  text: text("text").notNull(), // Texto original (para debug)
  embedding: json("embedding").notNull(), // Vector de embeddings
  model: varchar("model", { length: 50 }).notNull(), // identidade do espaço vetorial
  // F-EMB1 — dimensão persistida impede cache cross-space mesmo se o texto for idêntico.
  dimensions: int("dimensions").notNull(),
  hitCount: int("hitCount").default(0).notNull(), // Número de vezes que foi reutilizado
  lastUsedAt: timestamp("lastUsedAt").defaultNow().notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type EmbeddingCache = typeof embeddingCache.$inferSelect;
export type InsertEmbeddingCache = typeof embeddingCache.$inferInsert;

/**
 * Plataformas de pregão eletrônico
 * Armazena informações sobre plataformas (Compras.gov.br, BLL, Licitanet, BBMnet, etc)
 */
export const platforms = mysqlTable("platforms", {
  id: int("id").autoincrement().primaryKey(),
  name: varchar("name", { length: 100 }).notNull(), // Ex: "Compras.gov.br"
  slug: varchar("slug", { length: 100 }).notNull().unique(), // Ex: "compras-gov-br"
  description: text("description"), // Descrição da plataforma
  logoUrl: text("logoUrl"), // URL do logo da plataforma
  websiteUrl: text("websiteUrl"), // URL do site da plataforma
  // Configurações específicas da plataforma
  config: json("config"), // { requiresLogin: true, supportedModalities: ["pregao", "concorrencia"], etc }
  // Integração API (Nível 3 - Futuro)
  hasApiIntegration: boolean("hasApiIntegration").default(false).notNull(),
  apiBaseUrl: text("apiBaseUrl"), // URL base da API
  apiAuthType: mysqlEnum("apiAuthType", ["none", "api_key", "oauth2", "basic_auth"]),
  apiDocumentationUrl: text("apiDocumentationUrl"), // URL da documentação da API
  // Status
  isActive: boolean("isActive").default(true).notNull(),
  displayOrder: int("displayOrder").default(0).notNull(), // Ordem de exibição
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type Platform = typeof platforms.$inferSelect;
export type InsertPlatform = typeof platforms.$inferInsert;

/**
 * Templates de documentos específicos por plataforma
 * Armazena variações de templates (ETP, TR, DFD, Edital) adaptadas para cada plataforma
 */
export const platformTemplates = mysqlTable("platform_templates", {
  id: int("id").autoincrement().primaryKey(),
  platformId: int("platformId").notNull(), // Referência à plataforma
  documentType: mysqlEnum("documentType", ["etp", "tr", "dfd", "edital"]).notNull(),
  name: varchar("name", { length: 255 }).notNull(), // Ex: "Template Edital BLL Compras"
  description: text("description"), // Descrição do template
  // Conteúdo do template (instruções para IA)
  templateInstructions: text("templateInstructions").notNull(), // Instruções específicas para IA adaptar o documento
  // Metadados específicos da plataforma
  metadata: json("metadata"), // { requiredFields: [], formatRules: {}, annexNaming: {}, etc }
  // Cláusulas obrigatórias
  mandatoryClauses: json("mandatoryClauses"), // Array de cláusulas obrigatórias específicas da plataforma
  // Nomenclaturas específicas
  terminology: json("terminology"), // { "sessao_publica": "disputa de lances", "licitante": "fornecedor", etc }
  // Versão do template
  version: int("version").default(1).notNull(),
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PlatformTemplate = typeof platformTemplates.$inferSelect;
export type InsertPlatformTemplate = typeof platformTemplates.$inferInsert;

/**
 * Checklists de publicação por plataforma
 * Guia passo-a-passo para publicar edital em cada plataforma
 */
export const platformChecklists = mysqlTable("platform_checklists", {
  id: int("id").autoincrement().primaryKey(),
  platformId: int("platformId").notNull(), // Referência à plataforma
  stepNumber: int("stepNumber").notNull(), // Ordem do passo (1, 2, 3...)
  title: varchar("title", { length: 255 }).notNull(), // Ex: "Login na plataforma"
  description: text("description").notNull(), // Descrição detalhada do passo
  // Campos a serem preenchidos neste passo
  fields: json("fields"), // [{ name: "numero_processo", label: "Número do Processo", copyFrom: "process.name" }]
  // Documentos a serem anexados neste passo
  requiredDocuments: json("requiredDocuments"), // [{ type: "edital", filename: "EDITAL_PREGAO_001_2024.pdf" }]
  // URL ou screenshot de ajuda
  helpUrl: text("helpUrl"), // URL de tutorial
  screenshotUrl: text("screenshotUrl"), // URL de screenshot do passo
  // Ordem e agrupamento
  category: varchar("category", { length: 100 }), // Ex: "Dados Básicos", "Upload de Documentos", "Configurações"
  isOptional: boolean("isOptional").default(false).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PlatformChecklist = typeof platformChecklists.$inferSelect;
export type InsertPlatformChecklist = typeof platformChecklists.$inferInsert;

/**
 * Configurações de API por plataforma (Nível 3 - Futuro)
 * Armazena credenciais e configurações de integração API
 */
export const platformApiConfigs = mysqlTable("platform_api_configs", {
  id: int("id").autoincrement().primaryKey(),
  platformId: int("platformId").notNull().unique(), // Referência à plataforma
  // Credenciais (armazenar criptografadas em produção)
  apiKey: text("apiKey"), // API Key
  apiSecret: text("apiSecret"), // API Secret
  clientId: text("clientId"), // OAuth Client ID
  clientSecret: text("clientSecret"), // OAuth Client Secret
  accessToken: text("accessToken"), // Token de acesso (OAuth)
  refreshToken: text("refreshToken"), // Token de refresh (OAuth)
  tokenExpiresAt: timestamp("tokenExpiresAt"), // Expiração do token
  // Configurações adicionais
  webhookUrl: text("webhookUrl"), // URL para receber webhooks da plataforma
  webhookSecret: text("webhookSecret"), // Secret para validar webhooks
  // Status
  isActive: boolean("isActive").default(false).notNull(),
  lastTestedAt: timestamp("lastTestedAt"), // Última vez que a conexão foi testada
  lastTestStatus: mysqlEnum("lastTestStatus", ["success", "failed", "not_tested"]).default("not_tested"),
  lastTestError: text("lastTestError"), // Mensagem de erro do último teste
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PlatformApiConfig = typeof platformApiConfigs.$inferSelect;
export type InsertPlatformApiConfig = typeof platformApiConfigs.$inferInsert;

/**
 * Publicações de processos em plataformas (Nível 3 - Futuro)
 * Rastreia processos publicados via API em plataformas externas
 */
export const platformPublications = mysqlTable("platform_publications", {
  id: int("id").autoincrement().primaryKey(),
  processId: int("processId").notNull(), // Referência ao processo
  platformId: int("platformId").notNull(), // Referência à plataforma
  // Identificadores externos
  externalId: varchar("externalId", { length: 255 }), // ID do pregão na plataforma externa
  externalUrl: text("externalUrl"), // URL do pregão na plataforma externa
  // Status da publicação
  status: mysqlEnum("status", [
    "draft", // Rascunho criado
    "published", // Publicado com sucesso
    "scheduled", // Agendado para publicação
    "failed", // Falha na publicação
    "cancelled", // Cancelado
    "closed" // Encerrado
  ]).default("draft").notNull(),
  // Dados da publicação
  publishedAt: timestamp("publishedAt"), // Data/hora da publicação
  scheduledFor: timestamp("scheduledFor"), // Data/hora agendada (se aplicável)
  closedAt: timestamp("closedAt"), // Data/hora de encerramento
  // Resposta da API
  apiResponse: json("apiResponse"), // Resposta completa da API (para debug)
  errorMessage: text("errorMessage"), // Mensagem de erro (se houver)
  // Metadados
  metadata: json("metadata"), // { proposalCount: 5, winnerCompany: "...", etc }
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type PlatformPublication = typeof platformPublications.$inferSelect;
export type InsertPlatformPublication = typeof platformPublications.$inferInsert;

/**
 * Notificações recebidas de plataformas via webhook (Nível 3 - Futuro)
 * Armazena eventos recebidos das plataformas (nova proposta, impugnação, etc)
 */
export const platformNotifications = mysqlTable("platform_notifications", {
  id: int("id").autoincrement().primaryKey(),
  publicationId: int("publicationId").notNull(), // Referência à publicação
  platformId: int("platformId").notNull(), // Referência à plataforma
  // Tipo de notificação
  type: mysqlEnum("type", [
    "new_proposal", // Nova proposta recebida
    "proposal_updated", // Proposta atualizada
    "impugnation", // Impugnação recebida
    "clarification_request", // Pedido de esclarecimento
    "session_started", // Sessão pública iniciada
    "session_ended", // Sessão pública encerrada
    "winner_declared", // Vencedor declarado
    "other" // Outro tipo
  ]).notNull(),
  // Conteúdo da notificação
  title: varchar("title", { length: 255 }).notNull(),
  message: text("message").notNull(),
  // Dados brutos do webhook
  webhookPayload: json("webhookPayload"), // Payload completo do webhook
  // Status
  isRead: boolean("isRead").default(false).notNull(),
  readAt: timestamp("readAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type PlatformNotification = typeof platformNotifications.$inferSelect;
export type InsertPlatformNotification = typeof platformNotifications.$inferInsert;


/**
 * ========================================
 * MÓDULO: CONTRATAÇÃO DIRETA
 * ========================================
 * Tabelas para gerenciar dispensas e inexigibilidades de licitação
 */

/**
 * Artigos legais para enquadramento de contratações diretas
 * Base: Lei 14.133/2021 - Art. 74 (Inexigibilidade) e Art. 75 (Dispensa)
 */
export const directContractLegalArticles = mysqlTable("direct_contract_legal_articles", {
  id: int("id").autoincrement().primaryKey(),
  // Tipo de contratação
  type: mysqlEnum("type", ["dispensa", "inexigibilidade"]).notNull(),
  // Artigo e inciso
  article: varchar("article", { length: 20 }).notNull(), // Ex: "Art. 75, I"
  inciso: varchar("inciso", { length: 10 }), // Ex: "I", "II", "III"
  // Descrição legal
  description: text("description").notNull(), // Texto completo do artigo
  summary: varchar("summary", { length: 500 }).notNull(), // Resumo para exibição
  // Limites de valor (em centavos)
  valueLimit: int("valueLimit"), // Limite de valor (null = sem limite)
  // Exemplos práticos
  examples: json("examples"), // Array de exemplos de aplicação
  // Documentação obrigatória
  requiredDocuments: json("requiredDocuments"), // Array de documentos necessários
  // Status
  isActive: boolean("isActive").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DirectContractLegalArticle = typeof directContractLegalArticles.$inferSelect;
export type InsertDirectContractLegalArticle = typeof directContractLegalArticles.$inferInsert;

/**
 * Contratações diretas (dispensas e inexigibilidades)
 */
export const directContracts = mysqlTable("direct_contracts", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"), // Sprint 1: nullable → NOT NULL em sprint futura
  // Vinculação com processo (se houver)
  processId: int("processId"), // FK para processes (opcional)
  // Identificação
  number: varchar("number", { length: 50 }).notNull(), // Ex: "001/2025"
  year: int("year").notNull(),
  // Tipo de contratação
  type: mysqlEnum("type", ["dispensa", "inexigibilidade"]).notNull(),
  // Enquadramento legal — LEGADO. Nullable a partir da 0300 (bridge governada A3-RD1): um novo
  // registro GOVERNADO não fabrica legalArticleId legado; registros históricos permanecem LEGACY.
  legalArticleId: int("legalArticleId"), // FK para direct_contract_legal_articles (legado)
  // A3-RD1 — bridge GOVERNADA (aditiva). Registro GOVERNADO usa estes campos; LEGADO usa legalArticleId.
  // Regra de identidade (exatamente-um): governed => legalReferenceEntryId != null & legalArticleId = null;
  // legacy => legalArticleId != null & legalReferenceEntryId = null. NUNCA comparar IDs de tabelas distintas.
  legalReferenceEntryId: int("legalReferenceEntryId"), // FK para legal_reference_entries (governado)
  legalReferenceSetVersion: int("legalReferenceSetVersion"), // snapshot de lineage: versão do reference set resolvido
  legalReferenceLocator: varchar("legalReferenceLocator", { length: 120 }), // snapshot de lineage: locator canônico
  // Dados da contratação
  object: text("object").notNull(), // Objeto da contratação
  justification: text("justification").notNull(), // Justificativa legal
  value: int("value").notNull(), // Valor estimado (em centavos)
  executionDeadline: int("executionDeadline"), // Prazo de execução (em dias)
  // Fornecedor (obrigatório em inexigibilidade, opcional em dispensa)
  supplierName: varchar("supplierName", { length: 255 }),
  supplierCNPJ: varchar("supplierCNPJ", { length: 18 }),
  supplierAddress: text("supplierAddress"),
  supplierContact: varchar("supplierContact", { length: 100 }),
  // Modo de execução
  mode: mysqlEnum("mode", ["presencial", "eletronico"]).default("presencial").notNull(),
  platformId: int("platformId"), // FK para platforms (se eletrônico)
  // Status
  status: mysqlEnum("status", [
    "draft", // Rascunho
    "pending_approval", // Aguardando aprovação
    "approved", // Aprovado
    "published", // Publicado
    "in_execution", // Em execução
    "completed", // Concluído
    "cancelled" // Cancelado
  ]).default("draft").notNull(),
  // Datas
  approvedAt: timestamp("approvedAt"),
  publishedAt: timestamp("publishedAt"),
  ratifiedAt: timestamp("ratifiedAt"), // Data de ratificação
  completedAt: timestamp("completedAt"),
  // Metadados
  metadata: json("metadata"), // { urgency: "alta", category: "obras", etc }
  // Responsável
  createdBy: int("createdBy").notNull(), // FK para users
  approvedBy: int("approvedBy"), // FK para users
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DirectContract = typeof directContracts.$inferSelect;
export type InsertDirectContract = typeof directContracts.$inferInsert;

/**
 * Documentos gerados para contratações diretas
 */
export const directContractDocuments = mysqlTable("direct_contract_documents", {
  id: int("id").autoincrement().primaryKey(),
  directContractId: int("directContractId").notNull(), // FK para direct_contracts
  // Tipo de documento
  type: mysqlEnum("type", [
    "termo_dispensa", // Termo de Dispensa
    "termo_inexigibilidade", // Termo de Inexigibilidade
    "dfd", // Documento de Formalização da Demanda
    "tr", // Termo de Referência
    "minuta_contrato", // Minuta de Contrato
    "planilha_cotacao", // Planilha de Cotação (3 orçamentos)
    "mapa_comparativo", // Mapa Comparativo de Preços
    "ata_ratificacao", // Ata de Ratificação
    "outro" // Outro tipo
  ]).notNull(),
  // Conteúdo
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(), // Conteúdo em Markdown
  // Versão
  version: int("version").default(1).notNull(),
  // Status
  status: mysqlEnum("status", ["draft", "final", "archived"]).default("draft").notNull(),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DirectContractDocument = typeof directContractDocuments.$inferSelect;
export type InsertDirectContractDocument = typeof directContractDocuments.$inferInsert;

/**
 * Cotações de preço (para dispensas que exigem 3 orçamentos)
 */
export const directContractQuotations = mysqlTable("direct_contract_quotations", {
  id: int("id").autoincrement().primaryKey(),
  directContractId: int("directContractId").notNull(), // FK para direct_contracts
  // Fornecedor
  supplierName: varchar("supplierName", { length: 255 }).notNull(),
  supplierCNPJ: varchar("supplierCNPJ", { length: 18 }),
  supplierContact: varchar("supplierContact", { length: 100 }),
  // Proposta
  value: int("value").notNull(), // Valor proposto (em centavos)
  deliveryDeadline: int("deliveryDeadline"), // Prazo de entrega (em dias)
  paymentTerms: varchar("paymentTerms", { length: 255 }), // Condições de pagamento
  // Arquivo da proposta
  attachmentUrl: varchar("attachmentUrl", { length: 500 }),
  // Observações
  notes: text("notes"),
  // Status
  isSelected: boolean("isSelected").default(false).notNull(), // Se foi o vencedor
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DirectContractQuotation = typeof directContractQuotations.$inferSelect;
export type InsertDirectContractQuotation = typeof directContractQuotations.$inferInsert;

/**
 * Logs de auditoria para contratações diretas
 * Registra todas as ações realizadas (criar, editar, gerar documento, download, etc)
 */
export const directContractAuditLogs = mysqlTable("direct_contract_audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  directContractId: int("directContractId").notNull(), // FK para direct_contracts
  // Ação realizada
  action: mysqlEnum("action", [
    "created", // Contratação criada
    "updated", // Contratação editada
    "status_changed", // Status alterado
    "document_generated", // Documento gerado
    "document_downloaded", // Documento baixado
    "quotation_added", // Cotação adicionada
    "quotation_deleted", // Cotação removida
    "package_generated", // Pacote presencial gerado
    "checklist_updated", // Checklist atualizado
    "approved", // Contratação aprovada
    "published", // Contratação publicada
    "ratified", // Contratação ratificada
    "completed", // Contratação concluída
  ]).notNull(),
  // Usuário que realizou a ação
  userId: int("userId").notNull(), // FK para users
  userName: varchar("userName", { length: 255 }), // Nome do usuário (cache)
  // Detalhes da ação (JSON)
  details: json("details"), // { documentType: "termo_dispensa", oldStatus: "draft", newStatus: "approved", etc }
  // Timestamp
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type DirectContractAuditLog = typeof directContractAuditLogs.$inferSelect;
export type InsertDirectContractAuditLog = typeof directContractAuditLogs.$inferInsert;
/**
 * Progresso do checklist de plataforma por contratação direta
 * Salva quais passos foram concluídos
 */
export const directContractChecklistProgress = mysqlTable("direct_contract_checklist_progress", {
  id: int("id").autoincrement().primaryKey(),
  directContractId: int("directContractId").notNull(), // FK para direct_contracts
  stepNumber: int("stepNumber").notNull(), // Número do passo (1, 2, 3, 4)
  isCompleted: boolean("isCompleted").default(false).notNull(),
  completedBy: int("completedBy"), // FK para users
  completedAt: timestamp("completedAt"),
  notes: text("notes"), // Observações sobre o passo
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DirectContractChecklistProgress = typeof directContractChecklistProgress.$inferSelect;
export type InsertDirectContractChecklistProgress = typeof directContractChecklistProgress.$inferInsert;

// ============================================================================
// MÓDULO DE CONTRATOS
// ============================================================================

/**
 * Contratos administrativos
 * Gerencia contratos originados de processos licitatórios ou contratações diretas
 */
export const contracts = mysqlTable("contracts", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"), // Sprint 1: nullable → NOT NULL em sprint futura
  // Número e identificação
  number: varchar("number", { length: 50 }).notNull().unique(), // Ex: "001/2025"
  year: int("year").notNull(),
  // Objeto
  object: text("object").notNull(), // Descrição do objeto contratado
  // Tipo de contrato
  type: mysqlEnum("type", [
    "fornecimento", // Fornecimento de materiais
    "servico", // Prestação de serviços
    "obra", // Execução de obra
    "concessao", // Concessão de serviço público
    "outro" // Outro tipo
  ]).notNull(),
  // Origem (opcional - pode ser criado manualmente)
  originType: mysqlEnum("originType", ["processo", "contratacao_direta", "manual"]),
  originId: int("originId"), // ID do processo ou contratação direta
  // Contratado
  contractorName: varchar("contractorName", { length: 255 }).notNull(),
  contractorCNPJ: varchar("contractorCNPJ", { length: 18 }),
  contractorAddress: text("contractorAddress"),
  contractorContact: varchar("contractorContact", { length: 100 }),
  // Valores
  value: int("value").notNull(), // Valor original (em centavos)
  currentValue: int("currentValue").notNull(), // Valor atual (após aditivos)
  // Vigência
  startDate: timestamp("startDate").notNull(), // Data de início
  endDate: timestamp("endDate").notNull(), // Data de término
  // Renovação automática
  autoRenewal: boolean("autoRenewal").default(false).notNull(),
  maxRenewals: int("maxRenewals").default(0), // Número máximo de renovações
  currentRenewals: int("currentRenewals").default(0), // Renovações já realizadas
  // Fiscal do contrato
  fiscalUserId: int("fiscalUserId"), // FK para users
  fiscalUserName: varchar("fiscalUserName", { length: 255 }),
  // Status
  status: mysqlEnum("status", [
    "draft", // Rascunho
    "active", // Ativo/Vigente
    "suspended", // Suspenso
    "terminated", // Rescindido
    "expired", // Vencido
    "completed" // Concluído
  ]).default("draft").notNull(),
  // Observações
  notes: text("notes"),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  createdBy: int("createdBy").notNull(), // FK para users
});

export type Contract = typeof contracts.$inferSelect;
export type InsertContract = typeof contracts.$inferInsert;

/**
 * Aditivos de contrato
 * Registra alterações de prazo, valor ou escopo
 */
export const contractAmendments = mysqlTable("contract_amendments", {
  id: int("id").autoincrement().primaryKey(),
  contractId: int("contractId").notNull(), // FK para contracts
  // Número do aditivo
  number: int("number").notNull(), // 1º, 2º, 3º aditivo
  // Tipo de aditivo
  type: mysqlEnum("type", [
    "prazo", // Aditivo de prazo
    "valor", // Aditivo de valor
    "escopo", // Aditivo de escopo/objeto
    "misto" // Aditivo misto (prazo + valor, etc)
  ]).notNull(),
  // Justificativa
  justification: text("justification").notNull(),
  // Alterações de prazo
  newEndDate: timestamp("newEndDate"), // Nova data de término
  daysAdded: int("daysAdded"), // Dias adicionados
  // Alterações de valor
  valueChange: int("valueChange"), // Valor adicionado/reduzido (em centavos)
  newTotalValue: int("newTotalValue"), // Novo valor total do contrato
  // Alterações de escopo
  scopeChanges: text("scopeChanges"), // Descrição das mudanças no escopo
  // Data de assinatura
  signedAt: timestamp("signedAt"),
  // Observações
  notes: text("notes"),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  createdBy: int("createdBy").notNull(), // FK para users
});

export type ContractAmendment = typeof contractAmendments.$inferSelect;
export type InsertContractAmendment = typeof contractAmendments.$inferInsert;

/**
 * Apostilamentos de contrato
 * Registra alterações que não exigem termo aditivo
 */
export const contractApostilles = mysqlTable("contract_apostilles", {
  id: int("id").autoincrement().primaryKey(),
  contractId: int("contractId").notNull(), // FK para contracts
  // Número do apostilamento
  number: int("number").notNull(), // 1º, 2º, 3º apostilamento
  // Tipo de apostilamento
  type: mysqlEnum("type", [
    "reajuste", // Reajuste de preços por índice
    "correcao", // Correção de dados cadastrais
    "designacao", // Designação de fiscal
    "outro" // Outro tipo
  ]).notNull(),
  // Descrição
  description: text("description").notNull(),
  // Valor (para reajustes)
  valueChange: int("valueChange"), // Valor do reajuste (em centavos)
  newTotalValue: int("newTotalValue"), // Novo valor total
  // Índice de reajuste (para reajustes)
  indexType: varchar("indexType", { length: 50 }), // IPCA, IGP-M, etc
  indexValue: varchar("indexValue", { length: 20 }), // Ex: "5.79%"
  // Data de assinatura
  signedAt: timestamp("signedAt"),
  // Observações
  notes: text("notes"),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  createdBy: int("createdBy").notNull(), // FK para users
});

export type ContractApostille = typeof contractApostilles.$inferSelect;
export type InsertContractApostille = typeof contractApostilles.$inferInsert;

/**
 * Documentos gerados para contratos
 */
export const contractDocuments = mysqlTable("contract_documents", {
  id: int("id").autoincrement().primaryKey(),
  contractId: int("contractId").notNull(), // FK para contracts
  // Tipo de documento
  type: mysqlEnum("type", [
    "minuta", // Minuta de contrato
    "aditivo", // Termo de aditivo
    "apostilamento", // Termo de apostilamento
    "rescisao", // Termo de rescisão
    "outro" // Outro tipo
  ]).notNull(),
  // Referência (para aditivos e apostilamentos)
  referenceId: int("referenceId"), // ID do aditivo ou apostilamento
  // Conteúdo
  title: varchar("title", { length: 255 }).notNull(),
  content: text("content").notNull(), // Conteúdo em Markdown
  // Versão
  version: int("version").default(1).notNull(),
  // Status
  status: mysqlEnum("status", ["draft", "final", "archived"]).default("draft").notNull(),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ContractDocument = typeof contractDocuments.$inferSelect;
export type InsertContractDocument = typeof contractDocuments.$inferInsert;

/**
 * Logs de auditoria para contratos
 * Registra todas as ações realizadas
 */
export const contractAuditLogs = mysqlTable("contract_audit_logs", {
  id: int("id").autoincrement().primaryKey(),
  contractId: int("contractId").notNull(), // FK para contracts
  // Ação realizada
  action: mysqlEnum("action", [
    "created", // Contrato criado
    "updated", // Contrato editado
    "status_changed", // Status alterado
    "amendment_added", // Aditivo adicionado
    "apostille_added", // Apostilamento adicionado
    "document_generated", // Documento gerado
    "document_downloaded", // Documento baixado
    "renewed", // Contrato renovado
    "suspended", // Contrato suspenso
    "terminated", // Contrato rescindido
    "completed", // Contrato concluído
  ]).notNull(),
  // Usuário que realizou a ação
  userId: int("userId").notNull(), // FK para users
  userName: varchar("userName", { length: 255 }), // Nome do usuário (cache)
  // Detalhes da ação (JSON)
  details: json("details"), // { documentType: "minuta", oldStatus: "draft", newStatus: "active", etc }
  // Timestamp
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type ContractAuditLog = typeof contractAuditLogs.$inferSelect;
export type InsertContractAuditLog = typeof contractAuditLogs.$inferInsert;

/**
 * Pareceres Jurídicos
 * Análises jurídicas automatizadas com IA baseadas na Lei 14.133/2021
 */
export const legalOpinions = mysqlTable("legal_opinions", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"), // Sprint 1: nullable → NOT NULL em sprint futura
  // Título e descrição
  title: varchar("title", { length: 255 }).notNull(),
  description: text("description"),
  // Tipo de origem (processo licitatório ou contratação direta)
  sourceType: mysqlEnum("sourceType", ["process", "direct_contract", "contract", "other"]).notNull(),
  sourceId: int("sourceId"), // ID do processo, contratação direta ou contrato relacionado
  // Questão jurídica a ser analisada
  legalQuestion: text("legalQuestion").notNull(),
  // Contexto adicional fornecido pelo usuário
  context: text("context"),
  // Parecer gerado pela IA
  opinion: text("opinion"), // Conteúdo do parecer em Markdown
  // Conclusão (Favorável, Desfavorável, Com Ressalvas)
  conclusion: mysqlEnum("conclusion", ["favorable", "unfavorable", "with_reservations"]),
  // Artigos da Lei 14.133/2021 citados (JSON array)
  citedArticles: json("citedArticles"), // ["Art. 6º", "Art. 75", etc]
  // Jurisprudências citadas (JSON array)
  jurisprudence: json("jurisprudence"), // [{court: "TCU", number: "123/2022", summary: "..."}]
  // Status
  status: mysqlEnum("status", ["draft", "in_review", "approved", "archived"]).default("draft").notNull(),
  // Template (se este parecer é um template reutilizável)
  isTemplate: boolean("isTemplate").default(false).notNull(),
  // Número de assinaturas necessárias (1-3)
  requiredSignatures: int("requiredSignatures").default(1).notNull(),
  // Usuário que solicitou
  requestedBy: int("requestedBy").notNull(), // FK para users
  // Usuário que revisou (se houver)
  reviewedBy: int("reviewedBy"),
  reviewedAt: timestamp("reviewedAt"),
  // Timestamps
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type LegalOpinion = typeof legalOpinions.$inferSelect;
export type InsertLegalOpinion = typeof legalOpinions.$inferInsert;

/**
 * Assinaturas Digitais
 * Sistema de assinatura digital para validação jurídica de documentos
 */
export const digitalSignatures = mysqlTable("digital_signatures", {
  id: int("id").autoincrement().primaryKey(),
  // Tipo de documento assinado
  documentType: mysqlEnum("documentType", ["legal_opinion", "contract", "amendment", "apostille", "rescission"]).notNull(),
  // ID do documento assinado
  documentId: int("documentId").notNull(),
  // Hash SHA-256 do conteúdo do documento
  contentHash: varchar("contentHash", { length: 64 }).notNull(),
  // Assinatura digital (simulada com hash + chave privada)
  signature: text("signature").notNull(),
  // Usuário que assinou
  signedBy: int("signedBy").notNull(), // FK para users
  signedByName: text("signedByName").notNull(),
  signedByEmail: varchar("signedByEmail", { length: 320 }),
  // Informações do certificado (simulado)
  certificateInfo: json("certificateInfo"), // { issuer: "...", validFrom: "...", validUntil: "..." }
  // Timestamp da assinatura
  signedAt: timestamp("signedAt").defaultNow().notNull(),
  // Validade da assinatura
  isValid: boolean("isValid").default(true).notNull(),
  // Observações
  notes: text("notes"),
});

export type DigitalSignature = typeof digitalSignatures.$inferSelect;
export type InsertDigitalSignature = typeof digitalSignatures.$inferInsert;

/**
 * Histórico de assinaturas digitais (múltiplas assinaturas por parecer)
 */
export const signatureHistory = mysqlTable("signature_history", {
  id: int("id").autoincrement().primaryKey(),
  // Parecer assinado
  opinionId: int("opinionId").notNull(), // FK para legalOpinions
  // Usuário que assinou
  userId: int("userId").notNull(), // FK para users
  userName: varchar("userName", { length: 255 }).notNull(), // Nome do usuário no momento da assinatura
  userEmail: varchar("userEmail", { length: 320 }), // Email do usuário no momento da assinatura
  // Role escolhido pelo assinante (Advogado Revisor, Advogado Responsável, Gestor Jurídico)
  signerRole: mysqlEnum("signerRole", ["revisor", "responsavel", "gestor"]).notNull(),
  // Hash SHA-256 do documento no momento da assinatura
  documentHash: varchar("documentHash", { length: 64 }).notNull(),
  // Assinatura criptográfica (hash assinado com chave privada simulada)
  signature: text("signature").notNull(),
  // Informações do certificado (simulado)
  certificateInfo: json("certificateInfo"),
  // Validação
  isValid: boolean("isValid").default(true).notNull(),
  // Timestamp
  signedAt: timestamp("signedAt").defaultNow().notNull(),
});

export type SignatureHistory = typeof signatureHistory.$inferSelect;
export type InsertSignatureHistory = typeof signatureHistory.$inferInsert;

// ============================================================================
// SPRINT 1 — MULTI-TENANT FOUNDATION
// ============================================================================

/**
 * Organizações (tenants)
 * Âncora do modelo multi-tenant. Cada organização é um município/órgão isolado.
 */
export const organizations = mysqlTable("organizations", {
  id: int("id").autoincrement().primaryKey(),
  nome: varchar("nome", { length: 255 }).notNull(),
  cnpj: varchar("cnpj", { length: 18 }),
  slug: varchar("slug", { length: 100 }).notNull(),
  esfera: mysqlEnum("esfera", ["federal", "estadual", "municipal", "outro"]).default("municipal"),
  uf: varchar("uf", { length: 2 }),
  municipio: varchar("municipio", { length: 100 }),
  ativo: boolean("ativo").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("organizations_cnpj_unique").on(table.cnpj),
  unique("organizations_slug_unique").on(table.slug),
]);

export type Organization = typeof organizations.$inferSelect;
export type InsertOrganization = typeof organizations.$inferInsert;

/**
 * Membros de organizações com papel (RBAC nível organização)
 */
export const organizationMembers = mysqlTable("organization_members", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId").notNull(),
  userId: int("userId").notNull(),
  role: mysqlEnum("role", ["owner", "admin", "manager", "operator", "viewer"]).default("operator").notNull(),
  invitedBy: int("invitedBy"),
  ativo: boolean("ativo").default(true).notNull(),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("org_members_org_user_unique").on(table.organizationId, table.userId),
]);

export type OrganizationMember = typeof organizationMembers.$inferSelect;
export type InsertOrganizationMember = typeof organizationMembers.$inferInsert;
export type OrgRole = OrganizationMember["role"];

// ============================================================================
// SPRINT 1 — OUTBOX FOUNDATION
// ============================================================================

/**
 * Eventos do outbox transacional.
 * Garantia de entrega: escrita no mesmo tx do agregado → dispatcher consome assincronamente.
 */
export const outboxEvents = mysqlTable("outbox_events", {
  id: varchar("id", { length: 36 }).primaryKey(),
  organizationId: int("organizationId"),
  eventType: varchar("eventType", { length: 100 }).notNull(),
  aggregateType: varchar("aggregateType", { length: 50 }).notNull(),
  aggregateId: varchar("aggregateId", { length: 50 }).notNull(),
  correlationId: varchar("correlationId", { length: 36 }),
  requestId: varchar("requestId", { length: 36 }),
  // Sprint 1.5 — Envelope v2: actor + tenant propagados até o dispatcher
  actorId: int("actorId"),
  actorName: varchar("actorName", { length: 255 }),
  tenantContext: json("tenantContext"),
  payload: json("payload").notNull(),
  status: mysqlEnum("status", ["pending", "processing", "delivered", "failed"]).default("pending").notNull(),
  attempts: int("attempts").default(0).notNull(),
  lastError: text("lastError"),
  lockedBy: varchar("lockedBy", { length: 100 }),
  lockedUntil: timestamp("lockedUntil"),
  scheduledAfter: timestamp("scheduledAfter"),
  processedAt: timestamp("processedAt"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
});

export type OutboxEvent = typeof outboxEvents.$inferSelect;
export type InsertOutboxEvent = typeof outboxEvents.$inferInsert;

/**
 * Dead letter queue para eventos do outbox que falharam após max retries.
 */
export const outboxDeadLetters = mysqlTable("outbox_dead_letters", {
  id: varchar("id", { length: 36 }).primaryKey(),
  organizationId: int("organizationId"),
  eventType: varchar("eventType", { length: 100 }).notNull(),
  aggregateType: varchar("aggregateType", { length: 50 }).notNull(),
  aggregateId: varchar("aggregateId", { length: 50 }).notNull(),
  correlationId: varchar("correlationId", { length: 36 }),
  payload: json("payload").notNull(),
  attempts: int("attempts").notNull(),
  lastError: text("lastError"),
  movedAt: timestamp("movedAt").defaultNow().notNull(),
  resolution: mysqlEnum("resolution", ["pending", "resolved", "discarded"]).default("pending").notNull(),
  resolvedBy: int("resolvedBy"),
  resolvedAt: timestamp("resolvedAt"),
  resolvedNote: text("resolvedNote"),
});

export type OutboxDeadLetter = typeof outboxDeadLetters.$inferSelect;
export type InsertOutboxDeadLetter = typeof outboxDeadLetters.$inferInsert;

/**
 * Chaves de idempotência para prevenir duplo processamento.
 * Expiração: 24h. Limpeza via job agendado.
 */
export const idempotencyKeys = mysqlTable("idempotency_keys", {
  id: varchar("id", { length: 36 }).primaryKey(),
  organizationId: int("organizationId").notNull(),
  userId: int("userId").notNull(),
  key: varchar("key", { length: 255 }).notNull(),
  operation: varchar("operation", { length: 100 }).notNull(),
  status: mysqlEnum("status", ["processing", "completed", "failed"]).default("processing").notNull(),
  requestPayloadHash: varchar("requestPayloadHash", { length: 64 }),
  responsePayload: json("responsePayload"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
}, (table) => [
  unique("idempotency_org_user_key").on(table.organizationId, table.userId, table.key),
]);

export type IdempotencyKey = typeof idempotencyKeys.$inferSelect;
export type InsertIdempotencyKey = typeof idempotencyKeys.$inferInsert;

// ============================================================================
// PR A.1 — ACESSO INSTITUCIONAL: CONVITES, RECUPERAÇÃO DE SENHA E OUTBOX DE E-MAIL
// ============================================================================

/**
 * Convite institucional: único caminho de entrada de um servidor no sistema
 * (não há cadastro público). O token vive apenas no e-mail; aqui guardamos o
 * hash SHA-256 — o token em claro nunca é persistido nem registrado em log.
 *
 * `activeKey` implementa, no nível do banco, a regra "no máximo um convite
 * pendente por (organização, e-mail)": vale `"{orgId}:{email}"` enquanto o
 * convite está `pending` e NULL em qualquer outro estado (o MySQL admite
 * múltiplos NULL sob UNIQUE). Substituir um convite é, portanto, atômico.
 */
export const institutionalInvitations = mysqlTable("institutional_invitations", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId").notNull(),
  emailNormalized: varchar("emailNormalized", { length: 320 }).notNull(),
  role: mysqlEnum("role", ["owner", "admin", "manager", "operator", "viewer"]).default("operator").notNull(),
  status: mysqlEnum("status", ["pending", "accepted", "expired", "cancelled", "superseded"]).default("pending").notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  /** `"{organizationId}:{emailNormalized}"` enquanto pendente; NULL nos demais estados. */
  activeKey: varchar("activeKey", { length: 350 }),
  invitedName: varchar("invitedName", { length: 255 }),
  expiresAt: timestamp("expiresAt").notNull(),
  acceptedAt: timestamp("acceptedAt"),
  cancelledAt: timestamp("cancelledAt"),
  createdByUserId: int("createdByUserId"),
  acceptedByUserId: int("acceptedByUserId"),
  resendCount: int("resendCount").default(0).notNull(),
  lastSentAt: timestamp("lastSentAt"),
  correlationId: varchar("correlationId", { length: 36 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("institutional_invitations_active_key").on(table.activeKey),
  unique("institutional_invitations_token_hash").on(table.tokenHash),
]);

export type InstitutionalInvitation = typeof institutionalInvitations.$inferSelect;
export type InsertInstitutionalInvitation = typeof institutionalInvitations.$inferInsert;

/**
 * Token de redefinição de senha — uso único, com expiração curta. Somente o
 * hash SHA-256 é persistido. `consumedAt`/`revokedAt` são o que impede o
 * replay: um token consumido nunca volta a valer, e emitir um novo revoga os
 * anteriores do mesmo usuário.
 */
export const passwordResetTokens = mysqlTable("password_reset_tokens", {
  id: int("id").autoincrement().primaryKey(),
  userId: int("userId").notNull(),
  tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
  expiresAt: timestamp("expiresAt").notNull(),
  consumedAt: timestamp("consumedAt"),
  revokedAt: timestamp("revokedAt"),
  requestedAt: timestamp("requestedAt").defaultNow().notNull(),
  /** IP da solicitação — mesmo formato de `activity_logs.ipAddress` (em claro, IPv4/IPv6). */
  ipAddress: varchar("ipAddress", { length: 45 }),
  correlationId: varchar("correlationId", { length: 36 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("password_reset_tokens_token_hash").on(table.tokenHash),
]);

export type PasswordResetToken = typeof passwordResetTokens.$inferSelect;
export type InsertPasswordResetToken = typeof passwordResetTokens.$inferInsert;

/**
 * Outbox transacional de e-mail. O comando (criar convite, pedir redefinição)
 * grava a mensagem na MESMA transação do seu efeito: ou os dois acontecem, ou
 * nenhum. O envio em si é assíncrono, com retentativa e backoff.
 *
 * `idempotencyKey` é UNIQUE: reenviar o mesmo comando não gera segundo e-mail.
 * O payload guarda apenas o necessário para renderizar o template — nunca
 * senha, e o token só enquanto a mensagem aguarda envio.
 */
export const emailOutbox = mysqlTable("email_outbox", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId"),
  messageType: varchar("messageType", { length: 60 }).notNull(),
  recipient: varchar("recipient", { length: 320 }).notNull(),
  templateKey: varchar("templateKey", { length: 60 }).notNull(),
  payload: json("payload").notNull(),
  idempotencyKey: varchar("idempotencyKey", { length: 190 }).notNull(),
  status: mysqlEnum("status", ["pending", "processing", "sent", "retryable_failure", "permanent_failure", "cancelled"]).default("pending").notNull(),
  provider: varchar("provider", { length: 40 }),
  providerMessageId: varchar("providerMessageId", { length: 255 }),
  attempts: int("attempts").default(0).notNull(),
  maxAttempts: int("maxAttempts").default(5).notNull(),
  nextAttemptAt: timestamp("nextAttemptAt"),
  sentAt: timestamp("sentAt"),
  failedAt: timestamp("failedAt"),
  lastErrorCode: varchar("lastErrorCode", { length: 60 }),
  lastErrorMessage: varchar("lastErrorMessage", { length: 500 }),
  correlationId: varchar("correlationId", { length: 36 }),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("email_outbox_idempotency_key").on(table.idempotencyKey),
]);

export type EmailOutboxMessage = typeof emailOutbox.$inferSelect;
export type InsertEmailOutboxMessage = typeof emailOutbox.$inferInsert;

// ============================================================================
// SPRINT 1 — FEATURE FLAGS FOUNDATION
// ============================================================================

/**
 * Feature flags globais (afetam todos os tenants).
 * Tipos: Release flags, Ops flags (emergência), Experiment flags, Plan flags.
 */
export const featureFlags = mysqlTable("feature_flags", {
  name: varchar("name", { length: 100 }).primaryKey(),
  enabled: boolean("enabled").default(false).notNull(),
  reason: varchar("reason", { length: 255 }),
  updatedBy: int("updatedBy"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type FeatureFlag = typeof featureFlags.$inferSelect;
export type InsertFeatureFlag = typeof featureFlags.$inferInsert;

/**
 * Feature flags por tenant (override do flag global para organização específica).
 * Suporta rollout gradual via campo `percentage` (0-100).
 */
export const tenantFeatureFlags = mysqlTable("tenant_feature_flags", {
  organizationId: int("organizationId").notNull(),
  flagName: varchar("flagName", { length: 100 }).notNull(),
  enabled: boolean("enabled").default(false).notNull(),
  percentage: int("percentage").default(100),
  expiresAt: timestamp("expiresAt"),
  createdBy: int("createdBy"),
  createdAt: timestamp("createdAt").defaultNow().notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.flagName] }),
]);

export type TenantFeatureFlag = typeof tenantFeatureFlags.$inferSelect;
export type InsertTenantFeatureFlag = typeof tenantFeatureFlags.$inferInsert;

// ─── Sprint 2: Core Documental ────────────────────────────────────────────────

/**
 * Versões imutáveis de documentos.
 * Cada snapshot captura o estado completo do documento num ponto no tempo.
 */
export const documentVersions = mysqlTable("document_versions", {
  id:                 int("id").autoincrement().primaryKey(),
  organizationId:     int("organizationId").notNull(),
  documentId:         int("documentId").notNull(),
  versionNumber:      int("versionNumber").notNull(),
  contentSnapshot:    text("contentSnapshot"),
  structuredSnapshot: json("structuredSnapshot"),
  diffMetadata:       json("diffMetadata"),
  changeReason:       varchar("changeReason", { length: 500 }),
  sourceContext:      mysqlEnum("sourceContext", ["manual", "autosave_publish", "ai", "import", "restore", "workflow"]).default("manual").notNull(),
  actorSnapshot:      json("actorSnapshot").notNull(),
  workflowSnapshot:    json("workflowSnapshot"),
  correlationId:       varchar("correlationId",       { length: 36 }),
  requestId:           varchar("requestId",           { length: 36 }),
  snapshotFingerprint: varchar("snapshotFingerprint", { length: 64 }),
  createdBy:           int("createdBy").notNull(),
  createdAt:           timestamp("createdAt").defaultNow().notNull(),
});

export type DocumentVersion = typeof documentVersions.$inferSelect;
export type InsertDocumentVersion = typeof documentVersions.$inferInsert;

/**
 * Rascunhos de autosave — um por usuário por documento.
 * Expiram automaticamente após 7 dias sem atividade.
 */
export const documentDrafts = mysqlTable("document_drafts", {
  id:              int("id").autoincrement().primaryKey(),
  organizationId:  int("organizationId").notNull(),
  documentId:      int("documentId").notNull(),
  userId:          int("userId").notNull(),
  contentDraft:    text("contentDraft"),
  structuredDraft: json("structuredDraft"),
  baseVersionId:   int("baseVersionId"),
  version:         int("version").default(1).notNull(),
  lastSavedAt:     timestamp("lastSavedAt").defaultNow().notNull(),
  expiresAt:       timestamp("expiresAt").notNull(),
  correlationId:   varchar("correlationId", { length: 36 }),
  createdAt:       timestamp("createdAt").defaultNow().notNull(),
  updatedAt:       timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type DocumentDraft = typeof documentDrafts.$inferSelect;
export type InsertDocumentDraft = typeof documentDrafts.$inferInsert;

/**
 * Timeline operacional de documentos — registro cronológico imutável.
 */
export const documentTimeline = mysqlTable("document_timeline", {
  id:             int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId").notNull(),
  documentId:     int("documentId").notNull(),
  eventType:      varchar("eventType", { length: 100 }).notNull(),
  actorId:        int("actorId").notNull(),
  actorName:      varchar("actorName", { length: 255 }),
  actorEmail:     varchar("actorEmail", { length: 320 }),
  actorRole:      varchar("actorRole", { length: 50 }),
  versionId:      int("versionId"),
  fromState:      varchar("fromState", { length: 50 }),
  toState:        varchar("toState", { length: 50 }),
  details:        json("details"),
  correlationId:  varchar("correlationId", { length: 36 }),
  requestId:      varchar("requestId", { length: 36 }),
  occurredAt:     timestamp("occurredAt").defaultNow().notNull(),
});

export type DocumentTimelineEvent = typeof documentTimeline.$inferSelect;
export type InsertDocumentTimelineEvent = typeof documentTimeline.$inferSelect;

/**
 * Sprint 2.5 — Anexos documentais tenant-safe.
 */
export const documentAttachments = mysqlTable("document_attachments", {
  id:               int("id").autoincrement().primaryKey(),
  organizationId:   int("organizationId").notNull(),
  documentId:       int("documentId").notNull(),
  versionId:        int("versionId"),
  filename:         varchar("filename",         { length: 255 }).notNull(),
  originalFilename: varchar("originalFilename", { length: 255 }).notNull(),
  mimeType:         varchar("mimeType",         { length: 100 }).notNull(),
  fileSize:         int("fileSize").notNull(),
  storageKey:       varchar("storageKey",       { length: 500 }).notNull(),
  contentHash:      varchar("contentHash",      { length: 64 }),
  scanStatus:       mysqlEnum("scanStatus", ["pending", "clean", "infected", "error"]).default("pending").notNull(),
  uploadedBy:       int("uploadedBy").notNull(),
  deletedAt:        timestamp("deletedAt"),
  createdAt:        timestamp("createdAt").defaultNow().notNull(),
});

export type DocumentAttachment = typeof documentAttachments.$inferSelect;
export type InsertDocumentAttachment = typeof documentAttachments.$inferInsert;

/**
 * Sprint 2.5 — Cache de renders documentais (HTML/DOCX/PDF) por versão.
 */
export const documentRenderCache = mysqlTable("document_render_cache", {
  id:              int("id").autoincrement().primaryKey(),
  organizationId:  int("organizationId").notNull(),
  documentId:      int("documentId").notNull(),
  versionId:       int("versionId"),
  format:          mysqlEnum("format", ["html", "docx", "pdf"]).notNull(),
  renderHash:      varchar("renderHash",      { length: 32 }).notNull(),
  renderedContent: longtext("renderedContent"),
  renderedAt:      timestamp("renderedAt"),
  expiresAt:       timestamp("expiresAt"),
  status:          mysqlEnum("status", ["pending", "processing", "ready", "failed"]).default("pending").notNull(),
  storageKey:      varchar("storageKey",      { length: 500 }),
  fileSize:        int("fileSize"),
  errorMessage:    text("errorMessage"),
  createdAt:       timestamp("createdAt").defaultNow().notNull(),
});

export type DocumentRenderCacheEntry = typeof documentRenderCache.$inferSelect;
export type InsertDocumentRenderCacheEntry = typeof documentRenderCache.$inferInsert;

/**
 * Sprint 2.8 — Import Sessions aggregate.
 * Lifecycle: uploaded → queued → parsing → extracted → normalized → awaiting_review → approved/rejected
 */
export const importSessions = mysqlTable("import_sessions", {
  id:                 int("id").autoincrement().primaryKey(),
  organizationId:     int("organizationId").notNull(),
  uploadedBy:         int("uploadedBy").notNull(),
  sourceFileId:       varchar("sourceFileId",   { length: 255 }).notNull(),
  sourceFileName:     varchar("sourceFileName", { length: 255 }).notNull(),
  sourceMimeType:     varchar("sourceMimeType", { length: 100 }).notNull(),
  sourceSize:         int("sourceSize").notNull().default(0),
  // PR B.2.1 — Ingestão canônica: checksum (dedup), vínculo de processo e finalidade da importação.
  // Colunas aditivas/nullable, aplicadas via ensureSchema (server/bootstrap.ts) por serem
  // alterações em tabela preexistente (convenção do projeto — ver cabeçalho de drizzle/0285/0287).
  checksum:           varchar("checksum",       { length: 64  }),
  processId:          int("processId"),
  // PR B.2.2 — vínculo com o PROCESSO CANÔNICO (procurement_processes.id é varchar(20)).
  // Semanticamente SEPARADO do `processId` legado (int → tabela `processes`). Nullable/aditivo;
  // ownership validado no serviço por (procurementProcessId + organizationId). Ver drizzle/0289.
  procurementProcessId: varchar("procurementProcessId", { length: 20 }),
  importPurpose:      varchar("importPurpose",  { length: 50  }),
  importType:         varchar("importType",     { length: 50  }).notNull().default("generic"),
  parserType:         varchar("parserType",     { length: 20  }).notNull().default("auto"),
  parserVersion:      varchar("parserVersion",  { length: 20  }).notNull().default("1.0.0"),
  status:             mysqlEnum("status", [
    "uploaded","queued","parsing","extracted",
    "normalized","awaiting_review","approved","rejected",
    "failed","archived",
  ]).notNull().default("uploaded"),
  progress:           int("progress").notNull().default(0),
  stage:              varchar("stage",            { length: 100 }),
  confidenceScore:    decimal("confidenceScore",  { precision: 5, scale: 4 }),
  extractionSummary:  json("extractionSummary"),
  warnings:           json("warnings"),
  errors:             json("errors"),
  correlationId:      varchar("correlationId",    { length: 36 }),
  retryCount:         int("retryCount").notNull().default(0),
  startedAt:          timestamp("startedAt"),
  finishedAt:         timestamp("finishedAt"),
  failedAt:           timestamp("failedAt"),
  // PR B.2.4 — projeção do estado de promoção transacional ao domínio (ledger em import_promotions).
  // 'none' → nunca promovida; 'promoted' → promovida (uma única vez). Ver drizzle/0291.
  promotionStatus:    varchar("promotionStatus",  { length: 20 }).notNull().default("none"),
  promotedAt:         timestamp("promotedAt"),
  promotedByUserId:   int("promotedByUserId"),
  promotionRef:       varchar("promotionRef",     { length: 20 }),
  createdAt:          timestamp("createdAt").defaultNow().notNull(),
  updatedAt:          timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ImportSession       = typeof importSessions.$inferSelect;
export type InsertImportSession = typeof importSessions.$inferInsert;

/**
 * PR B.2.4 — Ledger IMUTÁVEL de promoções de sessão de ingestão ao domínio canônico.
 * Uma linha por promoção; UNIQUE (organizationId, importSessionId) garante UMA promoção por sessão
 * (impede dupla promoção concorrente) e UNIQUE (organizationId, idempotencyKey) dá idempotência
 * tenant-aware. `targetKind` = agregado de destino (ex.: "price_research"); `targetRef` = id criado.
 */
export const importPromotions = mysqlTable("import_promotions", {
  id:                   int("id").autoincrement().primaryKey(),
  organizationId:       int("organizationId").notNull(),
  procurementProcessId: varchar("procurementProcessId", { length: 20 }),
  importSessionId:      int("importSessionId").notNull(),
  importType:           varchar("importType",  { length: 30 }).notNull(),
  targetKind:           varchar("targetKind",  { length: 30 }).notNull(),
  targetRef:            varchar("targetRef",   { length: 20 }),
  itemsPromoted:        int("itemsPromoted").notNull().default(0),
  idempotencyKey:       varchar("idempotencyKey", { length: 64 }),
  correlationId:        varchar("correlationId",  { length: 36 }),
  actorUserId:          int("actorUserId"),
  // Hardening P0 (0304) — EXCLUSIVIDADE COMPARTILHADA da promoção de pesquisa: o mesmo arquivo (checksum)
  // é promovido UMA vez por (tenant, processo, tipo), mesmo com sessões concorrentes (UNIQUE no banco).
  // Nullable: promoções documentais e linhas anteriores não participam (NULL não colide em UNIQUE).
  sourceChecksum:       varchar("sourceChecksum", { length: 64 }),
  createdAt:            timestamp("createdAt").defaultNow().notNull(),
}, (table) => [
  unique("uq_import_promotions_source").on(table.organizationId, table.procurementProcessId, table.importType, table.sourceChecksum),
]);

export type ImportPromotionRow       = typeof importPromotions.$inferSelect;
export type InsertImportPromotionRow = typeof importPromotions.$inferInsert;

/**
 * Sprint 2.8 — Import Staging Items.
 * Raw extracted items awaiting validation → normalization → human review.
 * NEVER maps directly to domain tables — staging isolation layer only.
 */
export const importStagingItems = mysqlTable("import_staging_items", {
  id:                  int("id").autoincrement().primaryKey(),
  importSessionId:     int("importSessionId").notNull(),
  organizationId:      int("organizationId").notNull(),
  rawDescription:      text("rawDescription"),
  rawQuantity:         varchar("rawQuantity",    { length: 100 }),
  rawUnit:             varchar("rawUnit",        { length: 50  }),
  rawUnitPrice:        varchar("rawUnitPrice",   { length: 100 }),
  rawTotalPrice:       varchar("rawTotalPrice",  { length: 100 }),
  // P0 piloto (0303) — campos de COTAÇÃO como colunas de 1ª classe, IMUTÁVEIS como os demais raw*. Antes
  // eram perdidos (só sobreviviam dentro de parserMetadata.rawCellValues). Nullable/aditivo.
  rawSupplier:         varchar("rawSupplier",    { length: 255 }),
  rawBrand:            varchar("rawBrand",       { length: 255 }),
  rawModel:            varchar("rawModel",       { length: 255 }),
  rawNotes:            text("rawNotes"),
  rawSource:           varchar("rawSource",      { length: 255 }),
  // Hardening P0 (0304) — valor NATIVO de células numéricas ({ rawUnitPrice: { type: "number", value: "1.234" } }).
  // raw* guardam a exibição; o contrato monetário usa o valor tipado (nunca reparseia NUMBER como texto pt-BR).
  rawTypedValues:      json("rawTypedValues"),
  rawMetadata:         json("rawMetadata"),
  sourceLocation:      json("sourceLocation"),
  parserMetadata:      json("parserMetadata"),
  confidenceMetadata:  json("confidenceMetadata"),
  extractionWarnings:  json("extractionWarnings"),
  extractionErrors:    json("extractionErrors"),
  reviewStatus:        mysqlEnum("reviewStatus", ["pending","approved","rejected","skipped"]).notNull().default("pending"),
  reviewedBy:          int("reviewedBy"),
  reviewedAt:          timestamp("reviewedAt"),
  reviewNote:          text("reviewNote"),
  // PR B.2.2 (correção humana auditável) — os `raw*` permanecem IMUTÁVEIS (original/provenance).
  // A correção é um OVERLAY validado; o conteúdo efetivo = raw* + correctedPayload. Concorrência
  // otimista por `correctionRevision`. Ver drizzle/0290 e import_item_corrections (histórico).
  correctionRevision:  int("correctionRevision").notNull().default(0),
  correctedPayload:    json("correctedPayload"),
  correctedAt:         timestamp("correctedAt"),
  correctedByUserId:   int("correctedByUserId"),
  expiresAt:           timestamp("expiresAt"),
  createdAt:           timestamp("createdAt").defaultNow().notNull(),
  updatedAt:           timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ImportStagingItem       = typeof importStagingItems.$inferSelect;
export type InsertImportStagingItem = typeof importStagingItems.$inferInsert;

/**
 * Sprint 2.9 — Import Review Transitions.
 * Histórico imutável de transições de estado de revisão por item de staging.
 */
export const importReviewTransitions = mysqlTable("import_review_transitions", {
  id:             varchar("id",             { length: 26 }).notNull().primaryKey(),
  stagingItemId:  varchar("stagingItemId",  { length: 26 }).notNull(),
  fromState:      mysqlEnum("fromState", [
    "extracted","normalized","review_pending","reviewed",
    "approved","rejected","corrected","catmat_linked","finalized",
  ]).notNull(),
  toState:        mysqlEnum("toState", [
    "extracted","normalized","review_pending","reviewed",
    "approved","rejected","corrected","catmat_linked","finalized",
  ]).notNull(),
  actorType:      mysqlEnum("actorType",  ["system","human","ai_assist"]).notNull().default("system"),
  actorUserId:    int("actorUserId"),
  actorOrgId:     int("actorOrgId").notNull(),
  actorAgentId:   varchar("actorAgentId", { length: 128 }),
  reason:         text("reason"),
  metadata:       json("metadata"),
  occurredAt:     timestamp("occurredAt").defaultNow().notNull(),
});

export type ImportReviewTransitionRow       = typeof importReviewTransitions.$inferSelect;
export type InsertImportReviewTransitionRow = typeof importReviewTransitions.$inferInsert;

/**
 * PR B.2.2 (correção humana auditável) — Histórico IMUTÁVEL de correções de item de staging.
 * Cada linha registra uma transição de revisão de correção (fromRevision → toRevision) com
 * before/after/changedFields e a justificativa do revisor. Consultável (não é log textual).
 * Ownership/lineage: organizationId + procurementProcessId + importSessionId + stagingItemId.
 * Índices e unicidade da revisão por item (tenant-aware) são criados na migration drizzle/0290.
 */
export const importItemCorrections = mysqlTable("import_item_corrections", {
  id:                   int("id").autoincrement().primaryKey(),
  organizationId:       int("organizationId").notNull(),
  procurementProcessId: varchar("procurementProcessId", { length: 20 }),
  importSessionId:      int("importSessionId").notNull(),
  stagingItemId:        int("stagingItemId").notNull(),
  fromRevision:         int("fromRevision").notNull(),
  toRevision:           int("toRevision").notNull(),
  beforePayload:        json("beforePayload"),
  afterPayload:         json("afterPayload"),
  changedFields:        json("changedFields"),
  justification:        text("justification").notNull(),
  actorUserId:          int("actorUserId"),
  idempotencyKey:       varchar("idempotencyKey", { length: 64 }),
  correlationId:        varchar("correlationId",  { length: 36 }),
  createdAt:            timestamp("createdAt").defaultNow().notNull(),
});

export type ImportItemCorrectionRow       = typeof importItemCorrections.$inferSelect;
export type InsertImportItemCorrectionRow = typeof importItemCorrections.$inferInsert;

/**
 * P0 piloto (0303) — STAGING DOCUMENTAL do Import Engine (DFD/ETP/TR importados como DOCUMENTO).
 * UMA linha por sessão de importação documental (mesma import_sessions/upload/storage/checksum/parser —
 * não há pipeline paralelo). `rawContent`/`rawBlocks` = projeção extraída, IMUTÁVEL (nenhum caminho de
 * escrita os altera após o insert). `reviewedContent` = revisão humana (overlay), com concorrência otimista
 * por `revision`. Aprovação fixa o `approvedContentHash`; a promoção governada cria/substitui o rascunho em
 * generated_documents (nunca documento oficial). O binário permanece no Storage Service (não é duplicado).
 */
export const importDocumentStaging = mysqlTable("import_document_staging", {
  id:                   int("id").autoincrement().primaryKey(),
  organizationId:       int("organizationId").notNull(),
  procurementProcessId: varchar("procurementProcessId", { length: 20 }).notNull(),
  importSessionId:      int("importSessionId").notNull(),
  documentKind:         varchar("documentKind",      { length: 10 }).notNull(),
  originalFileName:     varchar("originalFileName",  { length: 255 }).notNull(),
  sourceChecksum:       varchar("sourceChecksum",    { length: 64 }).notNull().default(""),
  parserType:           varchar("parserType",        { length: 20 }).notNull(),
  parserVersion:        varchar("parserVersion",     { length: 20 }).notNull(),
  projectionVersion:    varchar("projectionVersion", { length: 40 }).notNull(),
  rawContent:           longtext("rawContent").notNull(),
  rawContentHash:       varchar("rawContentHash",    { length: 64 }).notNull(),
  rawBlocks:            json("rawBlocks"),
  reviewedContent:      longtext("reviewedContent"),
  /** Hash do conteúdo VIGENTE (reviewed ?? raw) — base da concorrência otimista e da aprovação. */
  contentHash:          varchar("contentHash",       { length: 64 }).notNull(),
  revision:             int("revision").notNull().default(0),
  // pending_review | approved | promoted | rejected
  status:               varchar("status",            { length: 20 }).notNull().default("pending_review"),
  warnings:             json("warnings"),
  reviewedBy:           int("reviewedBy"),
  reviewedAt:           timestamp("reviewedAt"),
  approvedBy:           int("approvedBy"),
  approvedAt:           timestamp("approvedAt"),
  approvedContentHash:  varchar("approvedContentHash", { length: 64 }),
  promotedBy:           int("promotedBy"),
  promotedAt:           timestamp("promotedAt"),
  promotionMode:        varchar("promotionMode",     { length: 20 }),
  targetDocumentId:     varchar("targetDocumentId",  { length: 20 }),
  correlationId:        varchar("correlationId",     { length: 36 }),
  createdAt:            timestamp("createdAt").defaultNow().notNull(),
  updatedAt:            timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
}, (table) => [
  unique("uq_import_doc_staging_session").on(table.organizationId, table.importSessionId),
  index("idx_import_doc_staging_process").on(table.organizationId, table.procurementProcessId, table.documentKind),
]);

/**
 * Hardening P0 (0304) — LEDGER APPEND-ONLY da revisão documental (pré-promoção). O estado corrente segue
 * materializado em import_document_staging; ESTE ledger é a fonte histórica imutável (gravado na MESMA
 * transação da mudança de estado). Eventos: extracted | reviewed | approval_invalidated | approved |
 * rejected | promoted. `contentSnapshot` = conteúdo COMPLETO da versão (reconstrução integral).
 */
export const importDocumentReviewLedger = mysqlTable("import_document_review_ledger", {
  id:                   int("id").autoincrement().primaryKey(),
  organizationId:       int("organizationId").notNull(),
  procurementProcessId: varchar("procurementProcessId", { length: 20 }).notNull(),
  importSessionId:      int("importSessionId").notNull(),
  documentStagingId:    int("documentStagingId").notNull(),
  documentKind:         varchar("documentKind", { length: 10 }).notNull(),
  sequence:             int("sequence").notNull(),
  revision:             int("revision").notNull(),
  eventType:            varchar("eventType", { length: 30 }).notNull(),
  actorUserId:          int("actorUserId"),
  correlationId:        varchar("correlationId", { length: 64 }).notNull().default(""),
  contentHash:          varchar("contentHash", { length: 64 }).notNull(),
  previousContentHash:  varchar("previousContentHash", { length: 64 }),
  contentSnapshot:      longtext("contentSnapshot"),
  reason:               text("reason"),
  targetDocumentId:     varchar("targetDocumentId", { length: 20 }),
  createdAt:            datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_import_doc_review_seq").on(table.organizationId, table.documentStagingId, table.sequence),
  index("idx_import_doc_review_process").on(table.organizationId, table.procurementProcessId, table.documentKind),
]);

export type ImportDocumentReviewLedgerRow = typeof importDocumentReviewLedger.$inferSelect;

export type ImportDocumentStagingRow       = typeof importDocumentStaging.$inferSelect;
export type InsertImportDocumentStagingRow = typeof importDocumentStaging.$inferInsert;

/**
 * Sprint 2.9 — Semantic Candidates.
 * Candidatos de normalização semântica gerados pelo pipeline.
 */
export const semanticCandidates = mysqlTable("semantic_candidates", {
  id:                   varchar("id",                   { length: 26 }).notNull().primaryKey(),
  stagingItemId:        varchar("stagingItemId",        { length: 26 }).notNull(),
  importSessionId:      int("importSessionId").notNull(),
  organizationId:       int("organizationId").notNull(),
  proposedDescription:  text("proposedDescription").notNull(),
  proposedUnit:         varchar("proposedUnit",         { length: 50  }),
  proposedQuantity:     decimal("proposedQuantity",     { precision: 15, scale: 4 }),
  proposedUnitPrice:    decimal("proposedUnitPrice",    { precision: 15, scale: 4 }),
  score:                decimal("score",                { precision: 5,  scale: 4 }).notNull(),
  rank:                 int("rank").notNull().default(1),
  source:               mysqlEnum("source", [
    "exact_match","alias_match","fuzzy_match","prefix_match",
    "token_match","ngram_match","rule_based","catmat_lookup",
  ]).notNull(),
  status:               mysqlEnum("status", ["pending","accepted","rejected","superseded","expired"]).notNull().default("pending"),
  explanationReason:    text("explanationReason"),
  explanationMatched:   json("explanationMatched"),
  explanationPenalty:   decimal("explanationPenalty",   { precision: 4, scale: 3 }).default("0"),
  explanationBonus:     decimal("explanationBonus",     { precision: 4, scale: 3 }).default("0"),
  originalRaw:          text("originalRaw").notNull(),
  catmatCode:           varchar("catmatCode",           { length: 20  }),
  catmatDesc:           text("catmatDesc"),
  catmatGroup:          varchar("catmatGroup",          { length: 128 }),
  indexEntryId:         varchar("indexEntryId",         { length: 26  }),
  generatedAt:          timestamp("generatedAt").defaultNow().notNull(),
  evaluatedAt:          timestamp("evaluatedAt"),
  evaluatedBy:          int("evaluatedBy"),
});

export type SemanticCandidateRow       = typeof semanticCandidates.$inferSelect;
export type InsertSemanticCandidateRow = typeof semanticCandidates.$inferInsert;

/**
 * Sprint 2.9 — Extraction Evidence.
 * Cadeia de evidências de transformação por item (rastreabilidade jurídica).
 */
export const extractionEvidenceTable = mysqlTable("extraction_evidence", {
  id:                varchar("id",               { length: 26 }).notNull().primaryKey(),
  stagingItemId:     varchar("stagingItemId",    { length: 26 }).notNull().unique(),
  importSessionId:   int("importSessionId").notNull(),
  organizationId:    int("organizationId").notNull(),
  provenanceSheet:   varchar("provenanceSheet",  { length: 128 }),
  provenancePage:    int("provenancePage"),
  provenanceRow:     int("provenanceRow"),
  provenanceCol:     varchar("provenanceCol",    { length: 32  }),
  chain:             json("chain").notNull(),
  createdAt:         timestamp("createdAt").defaultNow().notNull(),
  updatedAt:         timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type ExtractionEvidenceRow       = typeof extractionEvidenceTable.$inferSelect;
export type InsertExtractionEvidenceRow = typeof extractionEvidenceTable.$inferInsert;

/**
 * Sprint 2.9 — Semantic Search Entries.
 * Índice de busca semântica local por organização.
 */
export const semanticSearchEntries = mysqlTable("semantic_search_entries", {
  id:             varchar("id",             { length: 26  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  canonicalText:  text("canonicalText").notNull(),
  displayText:    text("displayText").notNull(),
  category:       varchar("category",       { length: 128 }),
  subcategory:    varchar("subcategory",    { length: 128 }),
  tokens:         json("tokens").notNull(),
  aliases:        json("aliases").notNull(),
  synonymTokens:  json("synonymTokens").notNull(),
  frequency:      int("frequency").notNull().default(0),
  lastSeenAt:     timestamp("lastSeenAt"),
  source:         mysqlEnum("source", ["manual","learned","catmat","imported"]).notNull().default("manual"),
  catmatCode:     varchar("catmatCode",     { length: 20  }),
  catmatGroup:    varchar("catmatGroup",    { length: 128 }),
  catmatClass:    varchar("catmatClass",    { length: 128 }),
  isActive:       boolean("isActive").notNull().default(true),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
  updatedAt:      timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type SemanticSearchEntryRow       = typeof semanticSearchEntries.$inferSelect;
export type InsertSemanticSearchEntryRow = typeof semanticSearchEntries.$inferInsert;

/**
 * Sprint 2.9 — Parser Capabilities.
 * Registro de capacidades e limitações de cada parser.
 */
export const parserCapabilitiesTable = mysqlTable("parser_capabilities", {
  id:                          varchar("id",           { length: 26 }).notNull().primaryKey(),
  parserType:                  mysqlEnum("parserType", ["xlsx","xls","csv","docx","pdf","auto"]).notNull(),
  parserVersion:               varchar("parserVersion",{ length: 20 }).notNull(),
  supportsMultiSheet:          boolean("supportsMultiSheet").notNull().default(false),
  supportsMultiPage:           boolean("supportsMultiPage").notNull().default(false),
  supportsFormulas:            boolean("supportsFormulas").notNull().default(false),
  supportsMergedCells:         boolean("supportsMergedCells").notNull().default(false),
  supportsImages:              boolean("supportsImages").notNull().default(false),
  supportsHeaders:             boolean("supportsHeaders").notNull().default(true),
  supportsFooters:             boolean("supportsFooters").notNull().default(false),
  descriptionConfidence:       decimal("descriptionConfidence", { precision: 4, scale: 3 }).notNull(),
  quantityConfidence:          decimal("quantityConfidence",    { precision: 4, scale: 3 }).notNull(),
  unitConfidence:              decimal("unitConfidence",        { precision: 4, scale: 3 }).notNull(),
  priceConfidence:             decimal("priceConfidence",       { precision: 4, scale: 3 }).notNull(),
  limitations:                 json("limitations"),
  requiresManualUnitReview:    boolean("requiresManualUnitReview").notNull().default(false),
  requiresManualPriceReview:   boolean("requiresManualPriceReview").notNull().default(false),
  likelihoodMergedHeaders:     decimal("likelihoodMergedHeaders", { precision: 4, scale: 3 }).notNull().default("0"),
  likelihoodFooterRows:        decimal("likelihoodFooterRows",    { precision: 4, scale: 3 }).notNull().default("0"),
  registeredAt:                timestamp("registeredAt").defaultNow().notNull(),
});

export type ParserCapabilityRow       = typeof parserCapabilitiesTable.$inferSelect;
export type InsertParserCapabilityRow = typeof parserCapabilitiesTable.$inferInsert;

/**
 * Sprint 2.9 — Import Analytics Snapshots.
 * Snapshots periódicos dos 10 KPIs por organização.
 */
export const importAnalyticsSnapshots = mysqlTable("import_analytics_snapshots", {
  id:             varchar("id",           { length: 26 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  periodStart:    timestamp("periodStart").notNull(),
  periodEnd:      timestamp("periodEnd").notNull(),
  sessionCount:   int("sessionCount").notNull().default(0),
  itemCount:      int("itemCount").notNull().default(0),
  kpis:           json("kpis").notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type ImportAnalyticsSnapshotRow       = typeof importAnalyticsSnapshots.$inferSelect;
export type InsertImportAnalyticsSnapshotRow = typeof importAnalyticsSnapshots.$inferInsert;

/**
 * Sprint 2.95 — Candidate Consensus.
 * Resultado determinístico de consenso entre candidatos semânticos.
 */
export const candidateConsensusTable = mysqlTable("candidate_consensus", {
  id:                  varchar("id",               { length: 26 }).notNull().primaryKey(),
  stagingItemId:       varchar("staging_item_id",    { length: 26 }).notNull(),
  importSessionId:     int("import_session_id").notNull(),
  organizationId:      int("organization_id").notNull(),
  winningCandidateId:  varchar("winning_candidate_id", { length: 26 }),
  consensusScore:      decimal("consensus_score",   { precision: 5, scale: 4 }).notNull(),
  consensusReasoning:  text("consensus_reasoning").notNull(),
  confidenceBreakdown: json("confidence_breakdown").notNull(),
  rankingMetadata:     json("ranking_metadata").notNull(),
  evidenceSummary:     text("evidence_summary").notNull(),
  createdAt:           timestamp("created_at").defaultNow().notNull(),
});

export type CandidateConsensusRow       = typeof candidateConsensusTable.$inferSelect;
export type InsertCandidateConsensusRow = typeof candidateConsensusTable.$inferInsert;

/**
 * Sprint 2.95 — Review Decisions.
 * Decisões imutáveis de revisão por item de staging.
 */
export const reviewDecisionsTable = mysqlTable("review_decisions", {
  id:              varchar("id",           { length: 26  }).notNull().primaryKey(),
  stagingItemId:   varchar("staging_item_id",{ length: 26  }).notNull(),
  importSessionId: int("import_session_id").notNull(),
  organizationId:  int("organization_id").notNull(),
  operation:       mysqlEnum("operation", [
    "compare_candidates","approve_candidate","reject_candidate","override_candidate",
    "request_manual_entry","request_new_search","attach_evidence","justify_decision","escalate_review",
  ]).notNull(),
  actorType:       mysqlEnum("actor_type", ["system","human","ai_assist"]).notNull().default("human"),
  actorUserId:     int("actor_user_id"),
  actorOrgId:      int("actor_org_id").notNull(),
  candidateId:     varchar("candidate_id",  { length: 26  }),
  overrideValue:   json("override_value"),
  justification:   text("justification").notNull(),
  evidenceRefs:    json("evidence_refs").notNull(),
  escalateTo:      int("escalate_to"),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export type ReviewDecisionRow       = typeof reviewDecisionsTable.$inferSelect;
export type InsertReviewDecisionRow = typeof reviewDecisionsTable.$inferInsert;

/**
 * Sprint 2.95 — Semantic Drift Snapshots.
 * Snapshots periódicos de métricas de drift semântico.
 */
export const semanticDriftSnapshotsTable = mysqlTable("semantic_drift_snapshots", {
  id:             varchar("id",           { length: 26 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  periodStart:    timestamp("period_start").notNull(),
  periodEnd:      timestamp("period_end").notNull(),
  metrics:        json("metrics").notNull(),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
});

export type SemanticDriftSnapshotRow       = typeof semanticDriftSnapshotsTable.$inferSelect;
export type InsertSemanticDriftSnapshotRow = typeof semanticDriftSnapshotsTable.$inferInsert;

/**
 * Sprint 2.95 — Catalog Sync Snapshots.
 * Snapshots de sincronização de catálogos CATMAT/CATSER.
 */
export const catalogSyncSnapshotsTable = mysqlTable("catalog_sync_snapshots", {
  id:               varchar("id",              { length: 26  }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  catalogType:      mysqlEnum("catalog_type",   ["catmat","catser","custom"]).notNull(),
  version:          varchar("version",         { length: 50  }).notNull(),
  sourceUrl:        varchar("source_url",       { length: 500 }),
  checksum:         varchar("checksum",        { length: 64  }).notNull(),
  totalEntries:     int("total_entries").notNull().default(0),
  indexedEntries:   int("indexed_entries").notNull().default(0),
  syncStatus:       mysqlEnum("sync_status",    ["pending","syncing","synced","failed","stale"]).notNull().default("pending"),
  snapshotLineage:  varchar("snapshot_lineage", { length: 26  }),
  importLineage:    json("import_lineage").notNull(),
  integrityMetadata: json("integrity_metadata").notNull(),
  cacheMetadata:    json("cache_metadata").notNull(),
  createdAt:        timestamp("created_at").defaultNow().notNull(),
  updatedAt:        timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type CatalogSyncSnapshotRow       = typeof catalogSyncSnapshotsTable.$inferSelect;
export type InsertCatalogSyncSnapshotRow = typeof catalogSyncSnapshotsTable.$inferInsert;

/**
 * Sprint 2.95 — Catalog Sync History.
 * Histórico de operações de sincronização de catálogo.
 */
export const catalogSyncHistoryTable = mysqlTable("catalog_sync_history", {
  id:             varchar("id",            { length: 26  }).notNull().primaryKey(),
  snapshotId:     varchar("snapshot_id",    { length: 26  }).notNull(),
  organizationId: int("organization_id").notNull(),
  operation:      mysqlEnum("operation",   ["create","update","verify","invalidate","expire"]).notNull(),
  beforeVersion:  varchar("before_version", { length: 50  }),
  afterVersion:   varchar("after_version",  { length: 50  }).notNull(),
  actor:          varchar("actor",         { length: 128 }).notNull(),
  reason:         text("reason").notNull(),
  occurredAt:     timestamp("occurred_at").defaultNow().notNull(),
});

export type CatalogSyncHistoryRow       = typeof catalogSyncHistoryTable.$inferSelect;
export type InsertCatalogSyncHistoryRow = typeof catalogSyncHistoryTable.$inferInsert;

/**
 * Sprint 2.95 — Candidate Explainability.
 * Explainability completa por candidato semântico.
 */
export const candidateExplainabilityTable = mysqlTable("candidate_explainability", {
  id:                    varchar("id",           { length: 26 }).notNull().primaryKey(),
  candidateId:           varchar("candidate_id",  { length: 26 }).notNull(),
  stagingItemId:         varchar("staging_item_id",{ length: 26 }).notNull(),
  organizationId:        int("organization_id").notNull(),
  whySuggested:          text("why_suggested").notNull(),
  whyRanked:             text("why_ranked").notNull(),
  whyRejected:           text("why_rejected"),
  influencingTokens:     json("influencing_tokens").notNull(),
  aliasesUsed:           json("aliases_used").notNull(),
  parserInfluence:       json("parser_influence").notNull(),
  normalizationInfluence: json("normalization_influence").notNull(),
  semanticInfluence:     json("semantic_influence").notNull(),
  rankingRationale:      text("ranking_rationale").notNull(),
  consensusRationale:    text("consensus_rationale"),
  confidenceRationale:   text("confidence_rationale").notNull(),
  generatedAt:           timestamp("generated_at").defaultNow().notNull(),
});

export type CandidateExplainabilityRow       = typeof candidateExplainabilityTable.$inferSelect;
export type InsertCandidateExplainabilityRow = typeof candidateExplainabilityTable.$inferInsert;

/**
 * Sprint 2.95 — TR Composition Rules.
 * Regras de composição de Termos de Referência por organização.
 */
export const trCompositionRulesTable = mysqlTable("tr_composition_rules", {
  id:             varchar("id",           { length: 26  }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  name:           varchar("name",         { length: 255 }).notNull(),
  conditionExpr:  text("condition_expr").notNull(),
  action:         mysqlEnum("action",     ["include_section","exclude_section","replace_clause","append_clause"]).notNull(),
  targetId:       varchar("target_id",     { length: 26  }).notNull(),
  priority:       int("priority").notNull().default(0),
  isActive:       boolean("is_active").notNull().default(true),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
  updatedAt:      timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type TrCompositionRuleRow       = typeof trCompositionRulesTable.$inferSelect;
export type InsertTrCompositionRuleRow = typeof trCompositionRulesTable.$inferInsert;

/**
 * Sprint 3.0 — ItemTR aggregate root.
 * Item consolidado do Termo de Referência (promovido do staging ao domínio).
 */
export const itemTrTable = mysqlTable("item_tr", {
  id:                    varchar("id",                    { length: 64 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  processId:             int("process_id").notNull(),
  sourceImportSessionId: int("source_import_session_id"),
  itemNumber:            int("item_number").notNull(),
  description:           text("description").notNull(),
  normalizedDescription: text("normalized_description").notNull(),
  detailedSpecification: text("detailed_specification"),
  quantity:              decimal("quantity",            { precision: 18, scale: 4 }).notNull().default("0"),
  unit:                  varchar("unit",                  { length: 32 }).notNull(),
  canonicalUnit:         varchar("canonical_unit",         { length: 32 }),
  estimatedUnitPrice:    decimal("estimated_unit_price",   { precision: 18, scale: 4 }),
  estimatedTotalPrice:   decimal("estimated_total_price",  { precision: 18, scale: 4 }),
  catmatCode:            varchar("catmat_code",            { length: 32 }),
  catmatDescription:     text("catmat_description"),
  catserCode:            varchar("catser_code",            { length: 32 }),
  selectedCandidateId:   varchar("selected_candidate_id",   { length: 32 }),
  consensusId:           varchar("consensus_id",           { length: 32 }),
  confidenceScore:       decimal("confidence_score",      { precision: 6, scale: 4 }).notNull().default("0"),
  reviewState:           mysqlEnum("review_state", ["pending_match","candidate_generated","awaiting_review","approved","rejected","overridden","manual_entry","finalized"]).notNull().default("pending_match"),
  approvedBy:            int("approved_by"),
  approvedAt:            timestamp("approved_at"),
  evidenceRef:           varchar("evidence_ref",           { length: 64 }),
  provenance:            json("provenance").notNull(),
  warnings:              json("warnings").notNull(),
  metadata:              json("metadata").notNull(),
  correlationId:         varchar("correlation_id",         { length: 64 }),
  createdAt:             timestamp("created_at").defaultNow().notNull(),
  updatedAt:             timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type ItemTrRow       = typeof itemTrTable.$inferSelect;
export type InsertItemTrRow = typeof itemTrTable.$inferInsert;

/**
 * Sprint 3.0 — Item Review History (append-only).
 * Histórico imutável de transições de estado de revisão de ItemTR.
 */
export const itemReviewHistoryTable = mysqlTable("item_review_history", {
  id:             varchar("id",            { length: 32 }).notNull().primaryKey(),
  itemId:         varchar("item_id",        { length: 64 }).notNull(),
  organizationId: int("organization_id").notNull(),
  fromState:      mysqlEnum("from_state", ["pending_match","candidate_generated","awaiting_review","approved","rejected","overridden","manual_entry","finalized"]).notNull(),
  toState:        mysqlEnum("to_state",   ["pending_match","candidate_generated","awaiting_review","approved","rejected","overridden","manual_entry","finalized"]).notNull(),
  actorType:      mysqlEnum("actor_type", ["system","human","ai_assist"]).notNull(),
  actorUserId:    int("actor_user_id"),
  actorEmail:     varchar("actor_email",   { length: 255 }),
  reason:         text("reason"),
  justification:  text("justification"),
  evidenceRefs:   json("evidence_refs").notNull(),
  metadata:       json("metadata"),
  correlationId:  varchar("correlation_id", { length: 64 }),
  occurredAt:     timestamp("occurred_at").defaultNow().notNull(),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
});

export type ItemReviewHistoryRow       = typeof itemReviewHistoryTable.$inferSelect;
export type InsertItemReviewHistoryRow = typeof itemReviewHistoryTable.$inferInsert;

/**
 * Sprint 3.0 — Catalog Snapshots (CATMAT/CATSER versioned snapshots).
 */
export const catalogSnapshotsTable = mysqlTable("catalog_snapshots", {
  id:               varchar("id",               { length: 32 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  catalogType:      mysqlEnum("catalog_type", ["catmat","catser","custom"]).notNull(),
  version:          varchar("version",          { length: 50 }).notNull(),
  checksum:         varchar("checksum",         { length: 64 }).notNull(),
  totalEntries:     int("total_entries").notNull().default(0),
  indexedEntries:   int("indexed_entries").notNull().default(0),
  syncStatus:       mysqlEnum("sync_status", ["pending","syncing","synced","failed","stale"]).notNull().default("pending"),
  snapshotLineage:  varchar("snapshot_lineage",  { length: 32 }),
  importLineage:    json("import_lineage").notNull(),
  integrityMetadata: json("integrity_metadata").notNull(),
  cacheMetadata:    json("cache_metadata").notNull(),
  correlationId:    varchar("correlation_id",    { length: 64 }),
  createdAt:        timestamp("created_at").defaultNow().notNull(),
  updatedAt:        timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type CatalogSnapshotRow       = typeof catalogSnapshotsTable.$inferSelect;
export type InsertCatalogSnapshotRow = typeof catalogSnapshotsTable.$inferInsert;

/**
 * Sprint 3.0 — Catalog Entries (CATMAT/CATSER normalized entries).
 */
export const catalogEntriesTable = mysqlTable("catalog_entries", {
  id:                    varchar("id",                    { length: 32 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  code:                  varchar("code",                  { length: 32 }).notNull(),
  catalogType:           mysqlEnum("catalog_type", ["catmat","catser"]).notNull(),
  description:           text("description").notNull(),
  normalizedDescription: text("normalized_description").notNull(),
  unit:                  varchar("unit",                  { length: 32 }),
  canonicalUnit:         varchar("canonical_unit",         { length: 32 }),
  catalogGroup:          varchar("catalog_group",          { length: 255 }),
  aliases:               json("aliases").notNull(),
  tokens:                json("tokens").notNull(),
  active:                boolean("active").notNull().default(true),
  snapshotId:            varchar("snapshot_id",            { length: 32 }),
  createdAt:             timestamp("created_at").defaultNow().notNull(),
  updatedAt:             timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type CatalogEntryRow       = typeof catalogEntriesTable.$inferSelect;
export type InsertCatalogEntryRow = typeof catalogEntriesTable.$inferInsert;

/**
 * Sprint 3.0 — Clause Templates (TR clause recommendation templates).
 */
export const clauseTemplatesTable = mysqlTable("clause_templates", {
  id:             varchar("id",            { length: 32 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  clauseType:     mysqlEnum("clause_type", ["header","body","item_list","legal_basis","justification","specification","price_ref","footer"]).notNull(),
  title:          varchar("title",         { length: 255 }).notNull(),
  content:        text("content").notNull(),
  legalBasis:     varchar("legal_basis",    { length: 255 }),
  priority:       int("priority").notNull().default(0),
  appliesTo:      json("applies_to").notNull(),
  baseRelevance:  decimal("base_relevance", { precision: 6, scale: 4 }).notNull().default("0"),
  isActive:       boolean("is_active").notNull().default(true),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
  updatedAt:      timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type ClauseTemplateRow       = typeof clauseTemplatesTable.$inferSelect;
export type InsertClauseTemplateRow = typeof clauseTemplatesTable.$inferInsert;

/**
 * Sprint 3.0 — TR Compositions (intelligent TR composition results).
 */
export const trCompositionsTable = mysqlTable("tr_compositions", {
  id:                  varchar("id",                  { length: 32 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  processId:           int("process_id").notNull(),
  replayKey:           varchar("replay_key",           { length: 64 }).notNull(),
  correlationId:       varchar("correlation_id",       { length: 64 }),
  composedSections:    json("composed_sections").notNull(),
  recommendedClauses:  json("recommended_clauses").notNull(),
  itemGroups:          json("item_groups").notNull(),
  compositionRationale: text("composition_rationale").notNull(),
  itemCount:           int("item_count").notNull().default(0),
  createdBy:           int("created_by"),
  createdAt:           timestamp("created_at").defaultNow().notNull(),
  updatedAt:           timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type TrCompositionRow       = typeof trCompositionsTable.$inferSelect;
export type InsertTrCompositionRow = typeof trCompositionsTable.$inferInsert;

/**
 * Sprint 3.0 — Item Candidate Links (item ↔ semantic candidate lineage).
 */
export const itemCandidateLinksTable = mysqlTable("item_candidate_links", {
  id:              varchar("id",              { length: 32 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  itemId:          varchar("item_id",          { length: 64 }).notNull(),
  candidateId:     varchar("candidate_id",     { length: 32 }).notNull(),
  stagingItemId:   varchar("staging_item_id",   { length: 26 }),
  importSessionId: int("import_session_id"),
  score:           decimal("score",           { precision: 6, scale: 4 }).notNull().default("0"),
  candidateRank:   int("candidate_rank").notNull().default(1),
  source:          varchar("source",          { length: 32 }).notNull(),
  status:          mysqlEnum("status", ["pending","accepted","rejected","superseded","expired"]).notNull().default("pending"),
  catmatCode:      varchar("catmat_code",      { length: 32 }),
  isSelected:      boolean("is_selected").notNull().default(false),
  replayKey:       varchar("replay_key",       { length: 64 }),
  correlationId:   varchar("correlation_id",   { length: 64 }),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export type ItemCandidateLinkRow       = typeof itemCandidateLinksTable.$inferSelect;
export type InsertItemCandidateLinkRow = typeof itemCandidateLinksTable.$inferInsert;

/**
 * Sprint 3.0 — Item Explainability (per-candidate explainability for ItemTR).
 */
export const itemExplainabilityTable = mysqlTable("item_explainability", {
  id:                    varchar("id",                    { length: 32 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  itemId:                varchar("item_id",                { length: 64 }).notNull(),
  candidateId:           varchar("candidate_id",           { length: 32 }).notNull(),
  whySuggested:          text("why_suggested").notNull(),
  whyRanked:             text("why_ranked").notNull(),
  whyRejected:           text("why_rejected"),
  influencingTokens:     json("influencing_tokens").notNull(),
  parserInfluence:       json("parser_influence").notNull(),
  normalizationInfluence: json("normalization_influence").notNull(),
  semanticInfluence:     json("semantic_influence").notNull(),
  rankingRationale:      text("ranking_rationale").notNull(),
  consensusRationale:    text("consensus_rationale"),
  confidenceRationale:   text("confidence_rationale").notNull(),
  replayKey:             varchar("replay_key",             { length: 64 }),
  correlationId:         varchar("correlation_id",         { length: 64 }),
  generatedAt:           timestamp("generated_at").defaultNow().notNull(),
  createdAt:             timestamp("created_at").defaultNow().notNull(),
});

export type ItemExplainabilityRow       = typeof itemExplainabilityTable.$inferSelect;
export type InsertItemExplainabilityRow = typeof itemExplainabilityTable.$inferInsert;

// ============================================================================
// SPRINT 3.2 — PRODUCTION HARDENING
// ============================================================================

/**
 * Sprint 3.2 — Catalog Ingestion Jobs.
 */
export const catalogIngestionJobsTable = mysqlTable("catalog_ingestion_jobs", {
  id:                varchar("id",               { length: 32 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  catalogType:       mysqlEnum("catalog_type",   ["catmat","catser"]).notNull(),
  status:            mysqlEnum("status",         ["pending","processing","completed","failed","partial"]).notNull().default("pending"),
  totalEntries:      int("total_entries").notNull().default(0),
  processedEntries:  int("processed_entries").notNull().default(0),
  failedEntries:     int("failed_entries").notNull().default(0),
  duplicatesSkipped: int("duplicates_skipped").notNull().default(0),
  snapshotId:        varchar("snapshot_id",      { length: 32 }),
  correlationId:     varchar("correlation_id",   { length: 64 }),
  resumeToken:       varchar("resume_token",     { length: 255 }),
  checksumBefore:    varchar("checksum_before",  { length: 64 }).notNull(),
  checksumAfter:     varchar("checksum_after",   { length: 64 }),
  startedAt:         timestamp("started_at").defaultNow().notNull(),
  completedAt:       timestamp("completed_at"),
  errors:            json("errors"),
  createdAt:         timestamp("created_at").defaultNow().notNull(),
});

export type CatalogIngestionJobRow       = typeof catalogIngestionJobsTable.$inferSelect;
export type InsertCatalogIngestionJobRow = typeof catalogIngestionJobsTable.$inferInsert;

/**
 * Sprint 3.2 — Distributed Cache Entries.
 */
export const distributedCacheEntriesTable = mysqlTable("distributed_cache_entries", {
  key:              varchar("key",              { length: 512 }).notNull(),
  organizationId:   int("organization_id").notNull(),
  value:            json("value").notNull(),
  ttlMs:            int("ttl_ms").notNull().default(300000),
  snapshotVersion:  varchar("snapshot_version", { length: 64 }),
  createdAt:        timestamp("created_at").defaultNow().notNull(),
  expiresAt:        timestamp("expires_at").notNull(),
}, (table) => [
  primaryKey({ columns: [table.organizationId, table.key] }),
]);

export type DistributedCacheEntryRow       = typeof distributedCacheEntriesTable.$inferSelect;
export type InsertDistributedCacheEntryRow = typeof distributedCacheEntriesTable.$inferInsert;

/**
 * Sprint 3.2 — Official Exports.
 */
export const officialExportsTable = mysqlTable("official_exports", {
  id:              varchar("id",              { length: 64 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  processId:       int("process_id").notNull(),
  format:          mysqlEnum("format",        ["docx","pdf"]).notNull(),
  filename:        varchar("filename",        { length: 255 }).notNull(),
  contentHash:     varchar("content_hash",    { length: 64 }).notNull(),
  pageCount:       int("page_count").notNull().default(1),
  templateId:      varchar("template_id",     { length: 64 }),
  watermark:       varchar("watermark",       { length: 255 }),
  correlationId:   varchar("correlation_id",  { length: 64 }),
  generatedAt:     timestamp("generated_at").defaultNow().notNull(),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export type OfficialExportRow       = typeof officialExportsTable.$inferSelect;
export type InsertOfficialExportRow = typeof officialExportsTable.$inferInsert;

/**
 * Sprint 3.2 — Institutional Workflows.
 */
export const institutionalWorkflowsTable = mysqlTable("institutional_workflows", {
  id:              varchar("id",              { length: 64 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  processId:       int("process_id").notNull(),
  currentStage:    mysqlEnum("current_stage", ["elaboration","technical_review","legal_review","authority_approval","director_approval","publication","completed","cancelled"]).notNull().default("elaboration"),
  stages:          json("stages").notNull(),
  assignedTo:      json("assigned_to").notNull(),
  deadlines:       json("deadlines").notNull(),
  escalationRules: json("escalation_rules").notNull(),
  status:          varchar("status",          { length: 32 }).notNull().default("active"),
  correlationId:   varchar("correlation_id",  { length: 64 }),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
  updatedAt:       timestamp("updated_at").defaultNow().onUpdateNow().notNull(),
});

export type InstitutionalWorkflowRow       = typeof institutionalWorkflowsTable.$inferSelect;
export type InsertInstitutionalWorkflowRow = typeof institutionalWorkflowsTable.$inferInsert;

/**
 * Sprint 3.2 — Operational Audit Events.
 */
export const operationalAuditEventsTable = mysqlTable("operational_audit_events", {
  id:              varchar("id",              { length: 64 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  category:        mysqlEnum("category",      ["export","approval","override","clause_change","item_change","semantic_override","workflow_transition","tenant_operation"]).notNull(),
  action:          varchar("action",          { length: 255 }).notNull(),
  actorId:         int("actor_id").notNull(),
  actorRole:       varchar("actor_role",      { length: 100 }).notNull(),
  targetType:      varchar("target_type",     { length: 100 }).notNull(),
  targetId:        varchar("target_id",       { length: 100 }).notNull(),
  beforeState:     json("before_state"),
  afterState:      json("after_state"),
  justification:   text("justification"),
  correlationId:   varchar("correlation_id",  { length: 64 }),
  occurredAt:      timestamp("occurred_at").defaultNow().notNull(),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export type OperationalAuditEventRow       = typeof operationalAuditEventsTable.$inferSelect;
export type InsertOperationalAuditEventRow = typeof operationalAuditEventsTable.$inferInsert;

/**
 * Sprint 3.2 — Tenant Integrity Reports.
 */
export const tenantIntegrityReportsTable = mysqlTable("tenant_integrity_reports", {
  id:              varchar("id",              { length: 64 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  scanType:        varchar("scan_type",       { length: 64 }).notNull(),
  findingsCount:   int("findings_count").notNull().default(0),
  healthy:         boolean("healthy").notNull().default(true),
  findings:        json("findings").notNull(),
  scannedAt:       timestamp("scanned_at").defaultNow().notNull(),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export type TenantIntegrityReportRow       = typeof tenantIntegrityReportsTable.$inferSelect;
export type InsertTenantIntegrityReportRow = typeof tenantIntegrityReportsTable.$inferInsert;

/**
 * Sprint 3.2 — Security Incidents.
 */
export const securityIncidentsTable = mysqlTable("security_incidents", {
  id:              varchar("id",              { length: 64 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  eventType:       mysqlEnum("event_type",    ["brute_force","suspicious_access","permission_anomaly","session_anomaly","audit_anomaly","rate_limit_exceeded"]).notNull(),
  severity:        mysqlEnum("severity",      ["info","warning","critical"]).notNull().default("info"),
  actorId:         int("actor_id"),
  description:     text("description").notNull(),
  metadata:        json("metadata"),
  correlationId:   varchar("correlation_id",  { length: 64 }),
  detectedAt:      timestamp("detected_at").defaultNow().notNull(),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export type SecurityIncidentRow       = typeof securityIncidentsTable.$inferSelect;
export type InsertSecurityIncidentRow = typeof securityIncidentsTable.$inferInsert;

/**
 * Sprint 3.2 — Catalog Snapshots V2.
 */
export const catalogSnapshotsV2Table = mysqlTable("catalog_snapshots_v2", {
  id:                 varchar("id",                  { length: 64 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  catalogType:        mysqlEnum("catalog_type",      ["catmat","catser","custom"]).notNull(),
  version:            varchar("version",             { length: 50 }).notNull(),
  totalEntries:       int("total_entries").notNull().default(0),
  indexedEntries:     int("indexed_entries").notNull().default(0),
  checksum:           varchar("checksum",            { length: 64 }).notNull(),
  previousSnapshotId: varchar("previous_snapshot_id",{ length: 64 }),
  ingestionJobId:     varchar("ingestion_job_id",    { length: 32 }),
  createdAt:          timestamp("created_at").defaultNow().notNull(),
});

export type CatalogSnapshotV2Row       = typeof catalogSnapshotsV2Table.$inferSelect;
export type InsertCatalogSnapshotV2Row = typeof catalogSnapshotsV2Table.$inferInsert;

// ============================================================================
// Sprint 3.3 — Collaboration + Interoperability + Institutional Workflow
// ============================================================================

/**
 * Sprint 3.3 — Collaboration Comments.
 */
export const collaborationCommentsTable = mysqlTable("collaboration_comments", {
  id:              varchar("id",           { length: 64  }).notNull().primaryKey(),
  organizationId:  int("organizationId").notNull(),
  entityType:      varchar("entityType",   { length: 50  }).notNull(),
  entityId:        varchar("entityId",     { length: 64  }).notNull(),
  threadId:        varchar("threadId",     { length: 64  }),
  content:         text("content").notNull(),
  authorId:        int("authorId").notNull(),
  authorName:      varchar("authorName",   { length: 255 }).notNull(),
  mentions:        json("mentions").notNull(),
  status:          mysqlEnum("status", ["active","resolved","deleted"]).notNull().default("active"),
  editHistoryJson: json("editHistoryJson").notNull(),
  createdAt:       timestamp("createdAt").defaultNow().notNull(),
  updatedAt:       timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

export type CollaborationCommentRow       = typeof collaborationCommentsTable.$inferSelect;
export type InsertCollaborationCommentRow = typeof collaborationCommentsTable.$inferInsert;

/**
 * Sprint 3.3 — Discussion Threads.
 */
export const discussionThreadsTable = mysqlTable("discussion_threads", {
  id:             varchar("id",          { length: 64  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  entityType:     varchar("entityType",  { length: 50  }).notNull(),
  entityId:       varchar("entityId",    { length: 64  }).notNull(),
  title:          varchar("title",       { length: 500 }).notNull(),
  status:         mysqlEnum("status", ["open","resolved"]).notNull().default("open"),
  resolvedBy:     int("resolvedBy"),
  resolvedAt:     timestamp("resolvedAt"),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type DiscussionThreadRow       = typeof discussionThreadsTable.$inferSelect;
export type InsertDiscussionThreadRow = typeof discussionThreadsTable.$inferInsert;

/**
 * Sprint 3.3 — Webhook Deliveries.
 */
export const webhookDeliveriesTable = mysqlTable("webhook_deliveries", {
  id:             varchar("id",            { length: 64  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  endpointId:     varchar("endpointId",    { length: 64  }).notNull(),
  eventType:      varchar("eventType",     { length: 100 }).notNull(),
  payloadJson:    json("payloadJson").notNull(),
  signature:      varchar("signature",     { length: 256 }).notNull(),
  status:         mysqlEnum("status", ["pending","delivered","failed","dead_letter"]).notNull().default("pending"),
  attempts:       int("attempts").notNull().default(0),
  lastError:      text("lastError"),
  correlationId:  varchar("correlationId", { length: 64  }).notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
  deliveredAt:    timestamp("deliveredAt"),
});

export type WebhookDeliveryRow       = typeof webhookDeliveriesTable.$inferSelect;
export type InsertWebhookDeliveryRow = typeof webhookDeliveriesTable.$inferInsert;

/**
 * Sprint 3.3 — Public API Tokens.
 */
export const publicApiTokensTable = mysqlTable("public_api_tokens", {
  id:             varchar("id",          { length: 64  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  name:           varchar("name",        { length: 255 }).notNull(),
  tokenHash:      varchar("tokenHash",   { length: 255 }).notNull(),
  scopes:         json("scopes").notNull(),
  active:         boolean("active").notNull().default(true),
  expiresAt:      timestamp("expiresAt"),
  lastUsedAt:     timestamp("lastUsedAt"),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type PublicApiTokenRow       = typeof publicApiTokensTable.$inferSelect;
export type InsertPublicApiTokenRow = typeof publicApiTokensTable.$inferInsert;

/**
 * Sprint 3.3 — Document Version Diffs.
 */
export const documentVersionDiffsTable = mysqlTable("document_version_diffs", {
  id:             varchar("id",            { length: 64  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  entityType:     varchar("entityType",    { length: 50  }).notNull(),
  entityId:       varchar("entityId",      { length: 64  }).notNull(),
  fromVersionId:  varchar("fromVersionId", { length: 64  }).notNull(),
  toVersionId:    varchar("toVersionId",   { length: 64  }).notNull(),
  changesJson:    json("changesJson").notNull(),
  summary:        varchar("summary",       { length: 500 }).notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type DocumentVersionDiffRow       = typeof documentVersionDiffsTable.$inferSelect;
export type InsertDocumentVersionDiffRow = typeof documentVersionDiffsTable.$inferInsert;

/**
 * Sprint 3.3 — External Storage Snapshots.
 */
export const externalStorageSnapshotsTable = mysqlTable("external_storage_snapshots", {
  id:             varchar("id",          { length: 64  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  adapterId:      varchar("adapterId",   { length: 64  }).notNull(),
  totalFiles:     int("totalFiles").notNull().default(0),
  syncedFiles:    int("syncedFiles").notNull().default(0),
  conflictsCount: int("conflictsCount").notNull().default(0),
  checksum:       varchar("checksum",    { length: 255 }).notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type ExternalStorageSnapshotRow       = typeof externalStorageSnapshotsTable.$inferSelect;
export type InsertExternalStorageSnapshotRow = typeof externalStorageSnapshotsTable.$inferInsert;

/**
 * Sprint 3.3 — Structured Exports.
 */
export const structuredExportsTable = mysqlTable("structured_exports", {
  id:             varchar("id",            { length: 64  }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  schema:         varchar("schema",        { length: 100 }).notNull(),
  format:         varchar("format",        { length: 20  }).notNull(),
  version:        varchar("version",       { length: 20  }).notNull().default("1.0"),
  payloadJson:    json("payloadJson").notNull(),
  checksum:       varchar("checksum",      { length: 255 }).notNull(),
  correlationId:  varchar("correlationId", { length: 64  }).notNull(),
  generatedAt:    timestamp("generatedAt").notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type StructuredExportRow       = typeof structuredExportsTable.$inferSelect;
export type InsertStructuredExportRow = typeof structuredExportsTable.$inferInsert;

/**
 * Sprint 3.3 — Communication Events.
 */
export const communicationEventsTable = mysqlTable("communication_events", {
  id:              varchar("id",            { length: 64  }).notNull().primaryKey(),
  organizationId:  int("organizationId").notNull(),
  recipientUserId: int("recipientUserId").notNull(),
  senderUserId:    int("senderUserId"),
  type:            varchar("type",          { length: 100 }).notNull(),
  priority:        varchar("priority",      { length: 20  }).notNull().default("normal"),
  title:           varchar("title",         { length: 500 }).notNull(),
  message:         text("message").notNull(),
  entityType:      varchar("entityType",    { length: 50  }),
  entityId:        varchar("entityId",      { length: 64  }),
  readStatus:      boolean("readStatus").notNull().default(false),
  readAt:          timestamp("readAt"),
  correlationId:   varchar("correlationId", { length: 64  }).notNull(),
  createdAt:       timestamp("createdAt").defaultNow().notNull(),
});

export type CommunicationEventRow       = typeof communicationEventsTable.$inferSelect;
export type InsertCommunicationEventRow = typeof communicationEventsTable.$inferInsert;

/**
 * Sprint 3.4 — Operational Templates.
 */
export const operationalTemplatesTable = mysqlTable("operational_templates", {
  id:                    varchar("id",          { length: 128 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull().default(0),
  category:              varchar("category",    { length: 64  }).notNull(),
  name:                  varchar("name",        { length: 256 }).notNull(),
  description:           text("description").notNull(),
  clauseTemplates:       json("clause_templates").notNull(),
  itemTRTemplates:       json("item_tr_templates").notNull(),
  workflowTemplate:      json("workflow_template").notNull(),
  legalBasis:            json("legal_basis").notNull(),
  estimatedDurationDays: int("estimated_duration_days").notNull().default(30),
  approvalLevels:        int("approval_levels").notNull().default(2),
  version:               varchar("version",     { length: 32  }).notNull().default("1.0.0"),
  versionHistory:        json("version_history").notNull(),
  active:                boolean("active").notNull().default(true),
  createdAt:             timestamp("createdAt").defaultNow().notNull(),
  updatedAt:             timestamp("updatedAt").defaultNow().notNull(),
});

export type OperationalTemplateRow       = typeof operationalTemplatesTable.$inferSelect;
export type InsertOperationalTemplateRow = typeof operationalTemplatesTable.$inferInsert;

/**
 * Sprint 3.4 — Pilot Organizations.
 */
export const pilotOrganizationsTable = mysqlTable("pilot_organizations", {
  id:                varchar("id",          { length: 128 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  municipio:         varchar("municipio",   { length: 256 }).notNull(),
  estado:            varchar("estado",      { length: 2   }).notNull(),
  populacao:         int("populacao").notNull().default(0),
  pilotPhase:        varchar("pilot_phase", { length: 32  }).notNull().default("onboarding"),
  pilotStartedAt:    timestamp("pilot_started_at").defaultNow().notNull(),
  pilotGoLiveAt:     timestamp("pilot_go_live_at"),
  rolloutPercentage: int("rollout_percentage").notNull().default(0),
  features:          json("features").notNull(),
  metrics:           json("metrics").notNull(),
  health:            json("health").notNull(),
  auditTrail:        json("audit_trail").notNull(),
  createdAt:         timestamp("createdAt").defaultNow().notNull(),
  updatedAt:         timestamp("updatedAt").defaultNow().notNull(),
});

export type PilotOrganizationRow       = typeof pilotOrganizationsTable.$inferSelect;
export type InsertPilotOrganizationRow = typeof pilotOrganizationsTable.$inferInsert;

/**
 * Sprint 3.4 — Department Permissions.
 */
export const departmentPermissionsTable = mysqlTable("department_permissions", {
  id:             varchar("id",         { length: 128 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  userId:         int("user_id").notNull(),
  department:     varchar("department", { length: 128 }).notNull(),
  resource:       varchar("resource",   { length: 64  }).notNull(),
  actions:        json("actions").notNull(),
  scope:          varchar("scope",      { length: 32  }).notNull().default("own"),
  grantedBy:      int("granted_by").notNull(),
  grantedAt:      timestamp("granted_at").defaultNow().notNull(),
  expiresAt:      timestamp("expires_at"),
  active:         boolean("active").notNull().default(true),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type DepartmentPermissionRow       = typeof departmentPermissionsTable.$inferSelect;
export type InsertDepartmentPermissionRow = typeof departmentPermissionsTable.$inferInsert;

/**
 * Sprint 3.4 — Workflow Permissions.
 */
export const workflowPermissionsTable = mysqlTable("workflow_permissions", {
  id:             varchar("id",             { length: 128 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  userId:         int("user_id").notNull(),
  workflowStage:  varchar("workflow_stage", { length: 64  }).notNull(),
  canAdvance:     boolean("can_advance").notNull().default(false),
  canReject:      boolean("can_reject").notNull().default(false),
  canEscalate:    boolean("can_escalate").notNull().default(false),
  canDelegate:    boolean("can_delegate").notNull().default(false),
  maxDelegations: int("max_delegations").notNull().default(1),
  grantedBy:      int("granted_by").notNull(),
  grantedAt:      timestamp("granted_at").defaultNow().notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type WorkflowPermissionRow       = typeof workflowPermissionsTable.$inferSelect;
export type InsertWorkflowPermissionRow = typeof workflowPermissionsTable.$inferInsert;

/**
 * Sprint 3.4 — Environments.
 */
export const environmentsTable = mysqlTable("environments", {
  id:             varchar("id",   { length: 128 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  name:           varchar("name", { length: 256 }).notNull(),
  type:           varchar("type", { length: 32  }).notNull().default("development"),
  status:         varchar("status", { length: 32 }).notNull().default("active"),
  config:         json("config").notNull(),
  version:        varchar("version", { length: 32 }).notNull().default("1.0.0"),
  promotedFrom:   varchar("promoted_from", { length: 128 }),
  createdBy:      int("created_by").notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
  updatedAt:      timestamp("updatedAt").defaultNow().notNull(),
});

export type EnvironmentRow       = typeof environmentsTable.$inferSelect;
export type InsertEnvironmentRow = typeof environmentsTable.$inferInsert;

/**
 * Sprint 3.4 — UX Events.
 */
export const uxEventsTable = mysqlTable("ux_events", {
  id:             varchar("id",          { length: 128 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  userId:         int("user_id").notNull(),
  sessionId:      varchar("session_id",  { length: 128 }).notNull(),
  eventType:      varchar("event_type",  { length: 64  }).notNull(),
  feature:        varchar("feature",     { length: 128 }).notNull(),
  metadata:       json("metadata").notNull(),
  durationMs:     int("duration_ms"),
  occurredAt:     timestamp("occurred_at").defaultNow().notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type UXEventRow       = typeof uxEventsTable.$inferSelect;
export type InsertUXEventRow = typeof uxEventsTable.$inferInsert;

/**
 * Sprint 3.4 — Workflow Analytics Snapshots.
 */
export const workflowAnalyticsSnapshotsTable = mysqlTable("workflow_analytics_snapshots", {
  id:                   varchar("id", { length: 128 }).notNull().primaryKey(),
  organizationId:       int("organization_id").notNull(),
  periodStart:          timestamp("period_start").notNull(),
  periodEnd:            timestamp("period_end").notNull(),
  totalProcesses:       int("total_processes").notNull().default(0),
  completedProcesses:   int("completed_processes").notNull().default(0),
  avgCompletionDays:    decimal("avg_completion_days", { precision: 10, scale: 2 }).notNull().default("0"),
  bottleneckStages:     json("bottleneck_stages").notNull(),
  dropOffPoints:        json("drop_off_points").notNull(),
  userEngagementScore:  int("user_engagement_score").notNull().default(0),
  computedAt:           timestamp("computed_at").defaultNow().notNull(),
  createdAt:            timestamp("createdAt").defaultNow().notNull(),
});

export type WorkflowAnalyticsSnapshotRow       = typeof workflowAnalyticsSnapshotsTable.$inferSelect;
export type InsertWorkflowAnalyticsSnapshotRow = typeof workflowAnalyticsSnapshotsTable.$inferInsert;

/**
 * Sprint 3.5 — Pilot Execution Snapshots.
 */
export const pilotExecutionSnapshotsTable = mysqlTable("pilot_execution_snapshots", {
  id:               varchar("id",               { length: 128 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  municipio:        varchar("municipio",        { length: 256 }).notNull(),
  activationState:  varchar("activation_state", { length: 64  }).notNull().default("inactive"),
  maturityLevel:    varchar("maturity_level",   { length: 32  }).notNull().default("initial"),
  adoptionScore:    json("adoption_score").notNull(),
  healthIndicators: json("health_indicators").notNull(),
  riskIndicators:   json("risk_indicators").notNull(),
  rolloutStages:    json("rollout_stages").notNull(),
  executionHistory: json("execution_history").notNull(),
  startedAt:        timestamp("started_at").defaultNow().notNull(),
  lastActivityAt:   timestamp("last_activity_at").defaultNow().notNull(),
  createdAt:        timestamp("createdAt").defaultNow().notNull(),
  updatedAt:        timestamp("updatedAt").defaultNow().notNull(),
});

export type PilotExecutionSnapshotRow       = typeof pilotExecutionSnapshotsTable.$inferSelect;
export type InsertPilotExecutionSnapshotRow = typeof pilotExecutionSnapshotsTable.$inferInsert;

/**
 * Sprint 3.5 — Operational Feedback.
 */
export const operationalFeedbackTable = mysqlTable("operational_feedback", {
  id:             varchar("id",       { length: 128 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  userHash:       varchar("user_hash", { length: 32  }).notNull(),
  category:       varchar("category", { length: 64  }).notNull(),
  severity:       varchar("severity", { length: 16  }).notNull().default("low"),
  feature:        varchar("feature",  { length: 256 }).notNull(),
  message:        text("message").notNull(),
  rating:         int("rating"),
  metadata:       json("metadata").notNull(),
  collectedAt:    timestamp("collected_at").defaultNow().notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type OperationalFeedbackRow       = typeof operationalFeedbackTable.$inferSelect;
export type InsertOperationalFeedbackRow = typeof operationalFeedbackTable.$inferInsert;

/**
 * Sprint 3.5 — Workload Metrics.
 */
export const workloadMetricsTable = mysqlTable("workload_metrics", {
  id:                    varchar("id", { length: 128 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  periodStart:           timestamp("period_start").notNull(),
  periodEnd:             timestamp("period_end").notNull(),
  reviewerWorkloads:     json("reviewer_workloads").notNull(),
  alerts:                json("alerts").notNull(),
  queueHealth:           json("queue_health").notNull(),
  avgApprovalLatencyMs:  int("avg_approval_latency_ms").notNull().default(0),
  totalPending:          int("total_pending").notNull().default(0),
  throughputPerHour:     decimal("throughput_per_hour", { precision: 10, scale: 4 }).notNull().default("0"),
  productivityScore:     int("productivity_score").notNull().default(100),
  computedAt:            timestamp("computed_at").defaultNow().notNull(),
  createdAt:             timestamp("createdAt").defaultNow().notNull(),
});

export type WorkloadMetricsRow       = typeof workloadMetricsTable.$inferSelect;
export type InsertWorkloadMetricsRow = typeof workloadMetricsTable.$inferInsert;

/**
 * Sprint 3.5 — Support Incidents.
 */
export const supportIncidentsTable = mysqlTable("support_incidents", {
  id:                 varchar("id",          { length: 128 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  title:              varchar("title",       { length: 512 }).notNull(),
  description:        text("description").notNull(),
  severity:           varchar("severity",    { length: 16  }).notNull().default("low"),
  category:           varchar("category",    { length: 32  }).notNull(),
  status:             varchar("status",      { length: 32  }).notNull().default("open"),
  reportedBy:         int("reported_by").notNull(),
  assignedTo:         int("assigned_to"),
  escalations:        json("escalations").notNull(),
  history:            json("history").notNull(),
  relatedProcessIds:  json("related_process_ids").notNull(),
  resolution:         text("resolution"),
  resolvedAt:         timestamp("resolved_at"),
  closedAt:           timestamp("closed_at"),
  createdAt:          timestamp("createdAt").defaultNow().notNull(),
  updatedAt:          timestamp("updatedAt").defaultNow().notNull(),
});

export type SupportIncidentRow       = typeof supportIncidentsTable.$inferSelect;
export type InsertSupportIncidentRow = typeof supportIncidentsTable.$inferInsert;

/**
 * Sprint 3.5 — Pilot Readiness Scores.
 */
export const pilotReadinessScoresTable = mysqlTable("pilot_readiness_scores", {
  id:              varchar("id",         { length: 128 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  totalScore:      int("total_score").notNull().default(0),
  tier:            varchar("tier",       { length: 16  }).notNull().default("not_ready"),
  dimensions:      json("dimensions").notNull(),
  replayKey:       varchar("replay_key", { length: 64  }).notNull(),
  recommendations: json("recommendations").notNull(),
  computedAt:      timestamp("computed_at").defaultNow().notNull(),
  createdAt:       timestamp("createdAt").defaultNow().notNull(),
});

export type PilotReadinessScoreRow       = typeof pilotReadinessScoresTable.$inferSelect;
export type InsertPilotReadinessScoreRow = typeof pilotReadinessScoresTable.$inferInsert;

/**
 * Sprint 3.5 — Operational Health Snapshots.
 */
export const operationalHealthSnapshotsTable = mysqlTable("operational_health_snapshots", {
  id:               varchar("id", { length: 128 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  overallStatus:    varchar("overall_status",    { length: 16 }).notNull().default("healthy"),
  avgScore:         int("avg_score").notNull().default(100),
  workflowHealth:   int("workflow_health").notNull().default(100),
  reviewHealth:     int("review_health").notNull().default(100),
  approvalHealth:   int("approval_health").notNull().default(100),
  onboardingHealth: int("onboarding_health").notNull().default(100),
  supportHealth:    int("support_health").notNull().default(100),
  activeIncidents:  int("active_incidents").notNull().default(0),
  activeRisks:      int("active_risks").notNull().default(0),
  snapshotAt:       timestamp("snapshot_at").defaultNow().notNull(),
  createdAt:        timestamp("createdAt").defaultNow().notNull(),
});

export type OperationalHealthSnapshotRow       = typeof operationalHealthSnapshotsTable.$inferSelect;
export type InsertOperationalHealthSnapshotRow = typeof operationalHealthSnapshotsTable.$inferInsert;

/**
 * Sprint 3.5 — Training Analytics.
 */
export const trainingAnalyticsTable = mysqlTable("training_analytics", {
  id:             varchar("id",          { length: 128 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  userHash:       varchar("user_hash",   { length: 32  }).notNull(),
  moduleId:       varchar("module_id",   { length: 128 }).notNull(),
  moduleName:     varchar("module_name", { length: 256 }).notNull(),
  role:           varchar("role",        { length: 64  }).notNull(),
  startedAt:      timestamp("started_at").defaultNow().notNull(),
  completedAt:    timestamp("completed_at"),
  durationMs:     int("duration_ms").notNull().default(0),
  score:          int("score"),
  attempts:       int("attempts").notNull().default(1),
  isSimulation:   boolean("is_simulation").notNull().default(false),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
});

export type TrainingAnalyticsRow       = typeof trainingAnalyticsTable.$inferSelect;
export type InsertTrainingAnalyticsRow = typeof trainingAnalyticsTable.$inferInsert;

// ─── Sprint 3.6 ───────────────────────────────────────────────────────────────

export const institutionalDeploymentsTable = mysqlTable("institutional_deployments", {
  id:                 varchar("id", { length: 64 }).primaryKey(),
  organizationId:     int("organization_id").notNull(),
  municipio:          varchar("municipio", { length: 255 }).notNull(),
  phase:              varchar("phase", { length: 50 }).notNull().default("planning"),
  status:             varchar("status", { length: 50 }).notNull().default("scheduled"),
  targetVersion:      varchar("target_version", { length: 50 }).notNull(),
  currentVersion:     varchar("current_version", { length: 50 }).notNull(),
  rolloutPercentage:  tinyint("rollout_percentage").notNull().default(0),
  healthScore:        tinyint("health_score").notNull().default(100),
  validationResults:  json("validation_results"),
  rollbackPoint:      varchar("rollback_point", { length: 64 }),
  activatedAt:        datetime("activated_at", { fsp: 3 }),
  completedAt:        datetime("completed_at", { fsp: 3 }),
  createdAt:          timestamp("created_at").defaultNow().notNull(),
});

export const deploymentValidationSnapshotsTable = mysqlTable("deployment_validation_snapshots", {
  id:              varchar("id", { length: 64 }).primaryKey(),
  organizationId:  int("organization_id").notNull(),
  deploymentId:    varchar("deployment_id", { length: 64 }).notNull(),
  passedCount:     smallint("passed_count").notNull().default(0),
  warningCount:    smallint("warning_count").notNull().default(0),
  errorCount:      smallint("error_count").notNull().default(0),
  criticalCount:   smallint("critical_count").notNull().default(0),
  overallPassed:   tinyint("overall_passed").notNull().default(0),
  replayKey:       varchar("replay_key", { length: 64 }).notNull(),
  generatedAt:     datetime("generated_at", { fsp: 3 }).notNull(),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export const serviceHealthSnapshotsTable = mysqlTable("service_health_snapshots", {
  id:               varchar("id", { length: 64 }).primaryKey(),
  organizationId:   int("organization_id").notNull(),
  overallSlaScore:  tinyint("overall_sla_score").notNull().default(100),
  breachingMetrics: json("breaching_metrics"),
  warningMetrics:   json("warning_metrics"),
  snapshotAt:       datetime("snapshot_at", { fsp: 3 }).notNull(),
  createdAt:        timestamp("created_at").defaultNow().notNull(),
});

export const operationalStabilityMetricsTable = mysqlTable("operational_stability_metrics", {
  id:             varchar("id", { length: 64 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  metricType:     varchar("metric_type", { length: 50 }).notNull(),
  value:          double("value").notNull(),
  unit:           varchar("unit", { length: 20 }).notNull().default("count"),
  threshold:      double("threshold").notNull(),
  isAnomalous:    tinyint("is_anomalous").notNull().default(0),
  recordedAt:     datetime("recorded_at", { fsp: 3 }).notNull(),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
});

export const recoveryCheckpointsTable = mysqlTable("recovery_checkpoints", {
  id:             varchar("id", { length: 64 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  checkpointType: varchar("checkpoint_type", { length: 50 }).notNull(),
  snapshotData:   json("snapshot_data").notNull(),
  integrityHash:  varchar("integrity_hash", { length: 64 }).notNull(),
  isValid:        tinyint("is_valid").notNull().default(1),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
});

export const governancePoliciesTable = mysqlTable("governance_policies", {
  id:             varchar("id", { length: 64 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  policyType:     varchar("policy_type", { length: 50 }).notNull(),
  name:           varchar("name", { length: 255 }).notNull(),
  description:    text("description"),
  rules:          json("rules").notNull(),
  isActive:       tinyint("is_active").notNull().default(1),
  effectiveFrom:  datetime("effective_from", { fsp: 3 }).notNull(),
  effectiveTo:    datetime("effective_to", { fsp: 3 }),
  createdBy:      int("created_by").notNull(),
  createdAt:      timestamp("created_at").defaultNow().notNull(),
});

export const supportEscalationsTable = mysqlTable("support_escalations", {
  id:               int("id").autoincrement().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  incidentId:       varchar("incident_id", { length: 64 }).notNull(),
  escalationLevel:  tinyint("escalation_level").notNull().default(1),
  escalatedTo:      varchar("escalated_to", { length: 255 }).notNull(),
  reason:           text("reason").notNull(),
  status:           varchar("status", { length: 50 }).notNull().default("open"),
  escalatedAt:      datetime("escalated_at", { fsp: 3 }).notNull(),
  resolvedAt:       datetime("resolved_at", { fsp: 3 }),
  createdAt:        timestamp("created_at").defaultNow().notNull(),
});

export const continuousOperationMetricsTable = mysqlTable("continuous_operation_metrics", {
  id:              int("id").autoincrement().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  periodDays:      smallint("period_days").notNull().default(30),
  workflowDecay:   tinyint("workflow_decay").notNull().default(0),
  adoptionDecay:   tinyint("adoption_decay").notNull().default(0),
  fatigue:         tinyint("fatigue").notNull().default(0),
  supportOverload: tinyint("support_overload").notNull().default(0),
  degradedMetrics: json("degraded_metrics"),
  severity:        varchar("severity", { length: 20 }).notNull().default("none"),
  recordedAt:      datetime("recorded_at", { fsp: 3 }).notNull(),
  createdAt:       timestamp("created_at").defaultNow().notNull(),
});

export const stabilitySnapshotsTable = mysqlTable("stability_snapshots", {
  id:               varchar("id", { length: 64 }).primaryKey(),
  organizationId:   int("organization_id").notNull(),
  overallScore:     tinyint("overall_score").notNull().default(100),
  degradationLevel: varchar("degradation_level", { length: 20 }).notNull().default("none"),
  trend:            varchar("trend", { length: 20 }).notNull().default("stable"),
  activeAnomalies:  json("active_anomalies"),
  snapshotAt:       datetime("snapshot_at", { fsp: 3 }).notNull(),
  createdAt:        timestamp("created_at").defaultNow().notNull(),
});

export type InstitutionalDeploymentRow      = typeof institutionalDeploymentsTable.$inferSelect;
export type DeploymentValidationSnapshotRow = typeof deploymentValidationSnapshotsTable.$inferSelect;
export type ServiceHealthSnapshotRow        = typeof serviceHealthSnapshotsTable.$inferSelect;
export type OperationalStabilityMetricRow   = typeof operationalStabilityMetricsTable.$inferSelect;
export type RecoveryCheckpointRow           = typeof recoveryCheckpointsTable.$inferSelect;
export type GovernancePolicyRow             = typeof governancePoliciesTable.$inferSelect;
export type SupportEscalationRow            = typeof supportEscalationsTable.$inferSelect;
export type ContinuousOperationMetricRow    = typeof continuousOperationMetricsTable.$inferSelect;
export type StabilitySnapshotRow            = typeof stabilitySnapshotsTable.$inferSelect;

// ─── Sprint 4.0: AI Foundation Layer ────────────────────────────────────────

export const aiOrchestrationsTable = mysqlTable("ai_orchestrations", {
  id:             varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId:      varchar("session_id", { length: 40 }).notNull(),
  promptId:       varchar("prompt_id", { length: 20 }),
  provider:       varchar("provider", { length: 50 }).notNull().default("mock"),
  model:          varchar("model", { length: 100 }).notNull().default("mock-default"),
  status:         varchar("status", { length: 30 }).notNull().default("queued"),
  attempt:        smallint("attempt").notNull().default(1),
  maxAttempts:    smallint("max_attempts").notNull().default(3),
  lineage:        json("lineage"),
  inputs:         json("inputs"),
  outputs:        json("outputs"),
  error:          text("error"),
  history:        json("history"),
  replayKey:      varchar("replay_key", { length: 64 }).notNull(),
  startedAt:      datetime("started_at", { fsp: 3 }).notNull(),
  completedAt:    datetime("completed_at", { fsp: 3 }),
  updatedAt:      datetime("updated_at", { fsp: 3 }).notNull(),
  createdAt:      datetime("created_at", { fsp: 3 }).notNull(),
});

export const aiPromptVersionsTable = mysqlTable("ai_prompt_versions", {
  id:             varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  promptKey:      varchar("prompt_key", { length: 100 }).notNull(),
  version:        varchar("version", { length: 20 }).notNull().default("1.0.0"),
  content:        longtext("content").notNull(),
  variables:      json("variables"),
  status:         varchar("status", { length: 30 }).notNull().default("draft"),
  approvedBy:     int("approved_by"),
  rejectedBy:     int("rejected_by"),
  rollbackFrom:   varchar("rollback_from", { length: 20 }),
  lineage:        json("lineage"),
  history:        json("history"),
  legalBasis:     text("legal_basis"),
  checksum:       varchar("checksum", { length: 64 }).notNull(),
  metadata:       json("metadata"),
  createdBy:      int("created_by").notNull(),
  updatedAt:      datetime("updated_at", { fsp: 3 }).notNull(),
  createdAt:      datetime("created_at", { fsp: 3 }).notNull(),
});

export const semanticMemoriesTable = mysqlTable("semantic_memories", {
  id:             varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  memoryType:     varchar("memory_type", { length: 30 }).notNull().default("semantic"),
  key:            varchar("key", { length: 200 }).notNull(),
  value:          longtext("value").notNull(),
  sourceRef:      varchar("source_ref", { length: 255 }),
  context:        json("context"),
  relevanceScore: decimal("relevance_score", { precision: 4, scale: 3 }).notNull().default("0.500"),
  lastAccessedAt: datetime("last_accessed_at", { fsp: 3 }),
  accessCount:    int("access_count").notNull().default(0),
  ttlMs:          varchar("ttl_ms", { length: 20 }),
  isActive:       tinyint("is_active").notNull().default(1),
  updatedAt:      datetime("updated_at", { fsp: 3 }).notNull(),
  createdAt:      datetime("created_at", { fsp: 3 }).notNull(),
});

export const embeddingSnapshotsTable = mysqlTable("embedding_snapshots", {
  id:             varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  textHash:       varchar("text_hash", { length: 64 }).notNull(),
  model:          varchar("model", { length: 100 }).notNull().default("mock-embed-v1"),
  dimensions:     smallint("dimensions").notNull().default(1536),
  checksum:       varchar("checksum", { length: 64 }).notNull(),
  vectorPreview:  json("vector_preview"),
  createdAt:      datetime("created_at", { fsp: 3 }).notNull(),
});

export const vectorIndexSnapshotsTable = mysqlTable("vector_index_snapshots", {
  id:             varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  indexName:      varchar("index_name", { length: 100 }).notNull(),
  dimensions:     smallint("dimensions").notNull().default(1536),
  entryCount:     int("entry_count").notNull().default(0),
  metadata:       json("metadata"),
  updatedAt:      datetime("updated_at", { fsp: 3 }).notNull(),
  createdAt:      datetime("created_at", { fsp: 3 }).notNull(),
});

export const groundingEvidenceTable = mysqlTable("grounding_evidence", {
  id:             varchar("id", { length: 20 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  sourceRef:      varchar("source_ref", { length: 255 }).notNull(),
  content:        longtext("content").notNull(),
  relevanceScore: decimal("relevance_score", { precision: 4, scale: 3 }).notNull().default("0.500"),
  evidenceType:   varchar("evidence_type", { length: 30 }).notNull().default("document"),
  legalBasis:     text("legal_basis"),
  citationKey:    varchar("citation_key", { length: 100 }).notNull(),
  verified:       tinyint("verified").notNull().default(0),
  verifiedAt:     datetime("verified_at", { fsp: 3 }),
  metadata:       json("metadata"),
  createdAt:      datetime("created_at", { fsp: 3 }).notNull(),
});

export const aiExecutionAuditsTable = mysqlTable("ai_execution_audits", {
  id:                varchar("id", { length: 20 }).primaryKey(),
  organizationId:    int("organization_id").notNull(),
  sessionId:         varchar("session_id", { length: 40 }).notNull(),
  operation:         varchar("operation", { length: 30 }).notNull(),
  actorId:           int("actor_id"),
  provider:          varchar("provider", { length: 50 }),
  modelId:           varchar("model_id", { length: 100 }),
  promptId:          varchar("prompt_id", { length: 20 }),
  inputHash:         varchar("input_hash", { length: 64 }).notNull(),
  outputHash:        varchar("output_hash", { length: 64 }),
  durationMs:        int("duration_ms"),
  tokenCount:        int("token_count"),
  success:           tinyint("success").notNull().default(1),
  error:             text("error"),
  replayKey:         varchar("replay_key", { length: 64 }).notNull(),
  forensicSignature: varchar("forensic_signature", { length: 64 }).notNull(),
  immutable:         tinyint("immutable").notNull().default(1),
  recordedAt:        datetime("recorded_at", { fsp: 3 }).notNull(),
  createdAt:         datetime("created_at", { fsp: 3 }).notNull(),
});

export const aiTokenEstimationsTable = mysqlTable("ai_token_estimations", {
  id:               varchar("id", { length: 20 }).primaryKey(),
  organizationId:   int("organization_id").notNull(),
  sessionId:        varchar("session_id", { length: 40 }).notNull(),
  model:            varchar("model", { length: 100 }).notNull().default("mock-default"),
  maxTokens:        int("max_tokens").notNull().default(4096),
  usedTokens:       int("used_tokens").notNull().default(0),
  reservedTokens:   int("reserved_tokens").notNull().default(0),
  costEstimateUsd:  decimal("cost_estimate_usd", { precision: 10, scale: 6 }).notNull().default("0.000000"),
  warnings:         json("warnings"),
  hardLimit:        tinyint("hard_limit").notNull().default(0),
  updatedAt:        datetime("updated_at", { fsp: 3 }).notNull(),
  createdAt:        datetime("created_at", { fsp: 3 }).notNull(),
});

export const aiWorkflowStatesTable = mysqlTable("ai_workflow_states", {
  id:                     varchar("id", { length: 20 }).primaryKey(),
  organizationId:         int("organization_id").notNull(),
  workflowKey:            varchar("workflow_key", { length: 100 }).notNull(),
  currentStep:            varchar("current_step", { length: 30 }).notNull().default("ai_generation"),
  status:                 varchar("status", { length: 30 }).notNull().default("pending"),
  steps:                  json("steps"),
  overrides:              json("overrides"),
  approvals:              json("approvals"),
  actor:                  int("actor").notNull(),
  requiresHumanApproval:  tinyint("requires_human_approval").notNull().default(0),
  autoApprovalThreshold:  decimal("auto_approval_threshold", { precision: 4, scale: 3 }),
  explanation:            text("explanation"),
  lineage:                json("lineage"),
  history:                json("history"),
  updatedAt:              datetime("updated_at", { fsp: 3 }).notNull(),
  createdAt:              datetime("created_at", { fsp: 3 }).notNull(),
});

// ─── Sprint 4.1: Semantic Retrieval & Memory ─────────────────────────────────

export const semanticChunksTable = mysqlTable("semantic_chunks", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  documentId: varchar("document_id", { length: 100 }).notNull(),
  documentType: varchar("document_type", { length: 50 }).notNull(),
  content: text("content"),
  tokenCount: int("token_count").notNull().default(0),
  chunkIndex: int("chunk_index").notNull().default(0),
  totalChunks: int("total_chunks").notNull().default(0),
  strategy: varchar("strategy", { length: 50 }).notNull(),
  sectionTitle: varchar("section_title", { length: 255 }),
  legalRef: varchar("legal_ref", { length: 255 }),
  overlapWithPrev: int("overlap_with_prev").notNull().default(0),
  lineage: json("lineage"),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  metadata: json("metadata"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const retrievalQueriesTable = mysqlTable("retrieval_queries", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  rawQuery: text("raw_query"),
  expandedTerms: json("expanded_terms"),
  synonymExpansion: json("synonym_expansion"),
  correctedQuery: varchar("corrected_query", { length: 500 }),
  filters: json("filters"),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const retrievalResultsTable = mysqlTable("retrieval_results", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  queryId: varchar("query_id", { length: 20 }).notNull(),
  chunkId: varchar("chunk_id", { length: 20 }).notNull(),
  lexicalScore: decimal("lexical_score", { precision: 6, scale: 5 }).notNull().default("0"),
  semanticScore: decimal("semantic_score", { precision: 6, scale: 5 }).notNull().default("0"),
  contextualScore: decimal("contextual_score", { precision: 6, scale: 5 }).notNull().default("0"),
  hybridScore: decimal("hybrid_score", { precision: 6, scale: 5 }).notNull().default("0"),
  rankPosition: int("rank_position").notNull().default(0),
  retrievalStrategy: varchar("retrieval_strategy", { length: 50 }).notNull(),
  scoreBreakdown: json("score_breakdown"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const semanticRelationshipsTable = mysqlTable("semantic_relationships", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sourceNodeId: varchar("source_node_id", { length: 100 }).notNull(),
  sourceType: varchar("source_type", { length: 50 }).notNull(),
  targetNodeId: varchar("target_node_id", { length: 100 }).notNull(),
  targetType: varchar("target_type", { length: 50 }).notNull(),
  edgeType: varchar("edge_type", { length: 50 }).notNull(),
  weight: decimal("weight", { precision: 6, scale: 5 }).notNull().default("1"),
  propagatedScore: decimal("propagated_score", { precision: 6, scale: 5 }),
  hopDistance: int("hop_distance").notNull().default(0),
  metadata: json("metadata"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const institutionalMemoriesTable = mysqlTable("institutional_memories", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  memoryType: varchar("memory_type", { length: 50 }).notNull(),
  content: text("content"),
  sourceId: varchar("source_id", { length: 100 }),
  sourceType: varchar("source_type", { length: 50 }),
  confidence: decimal("confidence", { precision: 4, scale: 3 }).notNull().default("0"),
  accessCount: int("access_count").notNull().default(0),
  tags: json("tags"),
  ttlMs: bigint("ttl_ms", { mode: "number" }),
  lineage: json("lineage"),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  updatedAt: datetime("updated_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const evidenceChainsTable = mysqlTable("evidence_chains", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  chainType: varchar("chain_type", { length: 50 }).notNull(),
  headEvidenceId: varchar("head_evidence_id", { length: 100 }).notNull(),
  links: json("links"),
  totalLinks: int("total_links").notNull().default(0),
  confidence: decimal("confidence", { precision: 4, scale: 3 }).notNull().default("0"),
  provenance: json("provenance"),
  isSuperseded: tinyint("is_superseded").notNull().default(0),
  supersededBy: varchar("superseded_by", { length: 20 }),
  lineage: json("lineage"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const retrievalExplanationsTable = mysqlTable("retrieval_explanations", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  queryId: varchar("query_id", { length: 20 }).notNull(),
  correlationId: varchar("correlation_id", { length: 20 }).notNull(),
  explanationTree: json("explanation_tree"),
  rankingLineage: json("ranking_lineage"),
  traceSteps: json("trace_steps"),
  humanSummary: text("human_summary"),
  confidence: decimal("confidence", { precision: 4, scale: 3 }).notNull().default("0"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const semanticIndexesTable = mysqlTable("semantic_indexes", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  indexName: varchar("index_name", { length: 100 }).notNull(),
  entityType: varchar("entity_type", { length: 50 }).notNull(),
  entityId: varchar("entity_id", { length: 100 }).notNull(),
  tokens: json("tokens"),
  tokenCount: int("token_count").notNull().default(0),
  indexHash: varchar("index_hash", { length: 64 }).notNull(),
  contentPreview: varchar("content_preview", { length: 500 }),
  metadata: json("metadata"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const retrievalObservabilityTable = mysqlTable("retrieval_observability", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  correlationId: varchar("correlation_id", { length: 20 }).notNull(),
  operation: varchar("operation", { length: 100 }).notNull(),
  durationMs: int("duration_ms").notNull().default(0),
  resultCount: int("result_count").notNull().default(0),
  avgScore: decimal("avg_score", { precision: 6, scale: 5 }),
  p95LatencyMs: int("p95_latency_ms"),
  stageBreakdown: json("stage_breakdown"),
  tags: json("tags"),
  alertFired: tinyint("alert_fired").notNull().default(0),
  alertType: varchar("alert_type", { length: 50 }),
  recordedAt: datetime("recorded_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const memoryRetentionSnapshotsTable = mysqlTable("memory_retention_snapshots", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  policyId: varchar("policy_id", { length: 20 }).notNull(),
  snapshotType: varchar("snapshot_type", { length: 50 }).notNull(),
  totalMemories: int("total_memories").notNull().default(0),
  activeCount: int("active_count").notNull().default(0),
  expiringSoonCount: int("expiring_soon_count").notNull().default(0),
  expiredCount: int("expired_count").notNull().default(0),
  archivedCount: int("archived_count").notNull().default(0),
  avgConfidence: decimal("avg_confidence", { precision: 4, scale: 3 }),
  metrics: json("metrics"),
  lineage: json("lineage"),
  snapshotAt: datetime("snapshot_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const contextAssembliesTable = mysqlTable("context_assemblies", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId: varchar("session_id", { length: 100 }).notNull(),
  totalTokensUsed: int("total_tokens_used").notNull().default(0),
  fragmentCount: int("fragment_count").notNull().default(0),
  compressionApplied: tinyint("compression_applied").notNull().default(0),
  status: varchar("status", { length: 50 }).notNull().default("open"),
  assemblyReasonKey: varchar("assembly_reason_key", { length: 64 }),
  lineage: json("lineage"),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  assembledAt: datetime("assembled_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const contextFragmentsTable = mysqlTable("context_fragments", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  assemblyId: varchar("assembly_id", { length: 20 }).notNull(),
  source: varchar("source", { length: 50 }).notNull(),
  content: text("content"),
  tokenEstimate: int("token_estimate").notNull().default(0),
  priority: varchar("priority", { length: 20 }).notNull().default("medium"),
  relevanceScore: decimal("relevance_score", { precision: 4, scale: 3 }).notNull().default("0"),
  confidence: decimal("confidence", { precision: 4, scale: 3 }).notNull().default("0"),
  isStale: tinyint("is_stale").notNull().default(0),
  staleness: decimal("staleness", { precision: 4, scale: 3 }).notNull().default("0"),
  legalBasis: text("legal_basis"),
  temporalContext: datetime("temporal_context", { mode: "string", fsp: 3 }),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const promptChainsTable = mysqlTable("prompt_chains", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  stages: json("stages"),
  transitions: json("transitions"),
  maxTotalTokens: int("max_total_tokens").notNull().default(4096),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const promptStagesTable = mysqlTable("prompt_stages", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  chainId: varchar("chain_id", { length: 20 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  stageType: varchar("stage_type", { length: 50 }).notNull(),
  templateId: varchar("template_id", { length: 20 }).notNull(),
  inputVariables: json("input_variables"),
  outputSchema: json("output_schema"),
  maxTokens: int("max_tokens").notNull().default(1024),
  timeoutMs: int("timeout_ms").notNull().default(30000),
  retryCount: int("retry_count").notNull().default(3),
  fallbackStrategy: varchar("fallback_strategy", { length: 50 }).notNull().default("retry"),
  dependsOn: json("depends_on"),
  guardrails: json("guardrails"),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const promptTemplatesTable = mysqlTable("prompt_templates", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  templateKey: varchar("template_key", { length: 100 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  content: text("content"),
  variables: json("variables"),
  version: varchar("version", { length: 20 }).notNull().default("1.0.0"),
  legalBasis: text("legal_basis"),
  role: varchar("role", { length: 50 }),
  isApproved: tinyint("is_approved").notNull().default(0),
  approvedBy: int("approved_by"),
  approvedAt: datetime("approved_at", { mode: "string", fsp: 3 }),
  lineage: json("lineage"),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdBy: int("created_by").notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const reasoningTracesTable = mysqlTable("reasoning_traces", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId: varchar("session_id", { length: 100 }).notNull(),
  stages: json("stages"),
  finalConclusion: text("final_conclusion"),
  overallConfidence: decimal("overall_confidence", { precision: 4, scale: 3 }).notNull().default("0"),
  contradictionsFound: int("contradictions_found").notNull().default(0),
  ambiguitiesFound: int("ambiguities_found").notNull().default(0),
  citationCount: int("citation_count").notNull().default(0),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const groundingEvidencesTable = mysqlTable("grounding_evidences", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  queryId: varchar("query_id", { length: 100 }).notNull(),
  sourceType: varchar("source_type", { length: 50 }).notNull(),
  content: text("content"),
  citation: varchar("citation", { length: 500 }).notNull(),
  authority: decimal("authority", { precision: 4, scale: 3 }).notNull().default("0"),
  relevanceScore: decimal("relevance_score", { precision: 4, scale: 3 }).notNull().default("0"),
  legalBasis: text("legal_basis"),
  provenance: json("provenance"),
  isVerified: tinyint("is_verified").notNull().default(0),
  hallucinationRisk: decimal("hallucination_risk", { precision: 4, scale: 3 }).notNull().default("0"),
  groundingConfidence: decimal("grounding_confidence", { precision: 4, scale: 3 }).notNull().default("0"),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const contextObservabilityTable = mysqlTable("context_observability", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId: varchar("session_id", { length: 100 }).notNull(),
  metricName: varchar("metric_name", { length: 100 }).notNull(),
  value: decimal("value", { precision: 10, scale: 4 }).notNull().default("0"),
  unit: varchar("unit", { length: 20 }).notNull(),
  tags: json("tags"),
  recordedAt: datetime("recorded_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const orchestrationExecutionsTable = mysqlTable("orchestration_executions", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId: varchar("session_id", { length: 100 }).notNull(),
  chainId: varchar("chain_id", { length: 20 }).notNull(),
  status: varchar("status", { length: 50 }).notNull().default("pending"),
  stageExecutions: json("stage_executions"),
  finalOutput: text("final_output"),
  totalTokensUsed: int("total_tokens_used").notNull().default(0),
  totalDurationMs: int("total_duration_ms").notNull().default(0),
  correlationId: varchar("correlation_id", { length: 20 }).notNull(),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  executedAt: datetime("executed_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const semanticCompressionsTable = mysqlTable("semantic_compressions", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId: varchar("session_id", { length: 100 }).notNull(),
  originalTokens: int("original_tokens").notNull().default(0),
  compressedTokens: int("compressed_tokens").notNull().default(0),
  compressionRatio: decimal("compression_ratio", { precision: 4, scale: 3 }).notNull().default("1"),
  deduplicatedCount: int("deduplicated_count").notNull().default(0),
  overlapRemovedCount: int("overlap_removed_count").notNull().default(0),
  replayKey: varchar("replay_key", { length: 64 }).notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export const contextPoliciesTable = mysqlTable("context_policies", {
  id: varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  policyType: varchar("policy_type", { length: 50 }).notNull(),
  name: varchar("name", { length: 255 }).notNull(),
  description: text("description"),
  appliesTo: json("applies_to"),
  sensitivityLevel: varchar("sensitivity_level", { length: 50 }).notNull().default("internal"),
  maskingStrategy: varchar("masking_strategy", { length: 50 }),
  requiresEvidence: tinyint("requires_evidence").notNull().default(0),
  retentionMs: bigint("retention_ms", { mode: "number" }),
  legalBasis: text("legal_basis"),
  isActive: tinyint("is_active").notNull().default(1),
  priority: int("priority").notNull().default(0),
  createdBy: int("created_by").notNull(),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).notNull().default(sql`CURRENT_TIMESTAMP(3)`),
});

export type AIOrchestrationRow      = typeof aiOrchestrationsTable.$inferSelect;
export type AIPromptVersionRow      = typeof aiPromptVersionsTable.$inferSelect;
export type SemanticMemoryRow       = typeof semanticMemoriesTable.$inferSelect;
export type EmbeddingSnapshotRow    = typeof embeddingSnapshotsTable.$inferSelect;
export type VectorIndexSnapshotRow  = typeof vectorIndexSnapshotsTable.$inferSelect;
export type GroundingEvidenceRow    = typeof groundingEvidenceTable.$inferSelect;
export type AIExecutionAuditRow     = typeof aiExecutionAuditsTable.$inferSelect;
export type AITokenEstimationRow    = typeof aiTokenEstimationsTable.$inferSelect;
export type AIWorkflowStateRow      = typeof aiWorkflowStatesTable.$inferSelect;

// ─── Sprint 4.3: Legal AI Tables ─────────────────────────────────────────────

export const legalReasoningTracesTable = mysqlTable("legal_reasoning_traces", {
  id:                     varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:         int("organization_id").notNull(),
  sessionId:              varchar("session_id", { length: 255 }).notNull(),
  overallComplianceScore: decimal("overall_compliance_score", { precision: 5, scale: 4 }).notNull().default("0"),
  overallRiskScore:       decimal("overall_risk_score", { precision: 5, scale: 4 }).notNull().default("0"),
  replayKey:              varchar("replay_key", { length: 64 }).notNull(),
  createdAt:              datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalInferencesTable = mysqlTable("legal_inferences", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  traceId:        varchar("trace_id", { length: 20 }).notNull(),
  conclusion:     text("conclusion"),
  inferenceType:  mysqlEnum("inference_type", ["deductive","inductive","analogical","abductive"]).notNull().default("deductive"),
  confidence:     decimal("confidence", { precision: 5, scale: 4 }).notNull().default("0.75"),
  legalBasis:     varchar("legal_basis", { length: 500 }).notNull().default(""),
  justification:  text("justification"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const complianceChecksTable = mysqlTable("compliance_checks", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  traceId:        varchar("trace_id", { length: 20 }).notNull(),
  ruleId:         varchar("rule_id", { length: 100 }).notNull(),
  ruleName:       varchar("rule_name", { length: 255 }).notNull(),
  legalBasis:     varchar("legal_basis", { length: 500 }).notNull().default(""),
  status:         mysqlEnum("status", ["compliant","non_compliant","uncertain","not_applicable"]).notNull().default("uncertain"),
  findings:       text("findings"),
  remediation:    text("remediation"),
  checkScore:     decimal("check_score", { precision: 5, scale: 4 }).notNull().default("0"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalRisksTable = mysqlTable("legal_risks", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  traceId:        varchar("trace_id", { length: 20 }).notNull(),
  riskType:       varchar("risk_type", { length: 255 }).notNull(),
  description:    text("description"),
  level:          mysqlEnum("level", ["critical","high","medium","low","negligible"]).notNull().default("medium"),
  legalBasis:     varchar("legal_basis", { length: 500 }).notNull().default(""),
  probability:    decimal("probability", { precision: 5, scale: 4 }).notNull().default("0"),
  impact:         decimal("impact", { precision: 5, scale: 4 }).notNull().default("0"),
  riskScore:      decimal("risk_score", { precision: 5, scale: 4 }).notNull().default("0"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const draftTemplatesTable = mysqlTable("draft_templates", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  name:           varchar("name", { length: 255 }).notNull(),
  documentType:   varchar("document_type", { length: 100 }).notNull(),
  version:        varchar("version", { length: 20 }).notNull().default("1.0.0"),
  legalFramework: varchar("legal_framework", { length: 255 }).notNull().default("Lei 14133/2021"),
  isActive:       tinyint("is_active").notNull().default(1),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:      datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const draftSectionsTable = mysqlTable("draft_sections", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  templateId:          varchar("template_id", { length: 20 }).notNull(),
  title:               varchar("title", { length: 255 }).notNull(),
  orderIndex:          int("order_index").notNull().default(0),
  isOptional:          tinyint("is_optional").notNull().default(0),
  legalBasis:          varchar("legal_basis", { length: 500 }),
  conditionExpression: text("condition_expression"),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const draftGenerationsTable = mysqlTable("draft_generations", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  sessionId:       varchar("session_id", { length: 255 }).notNull(),
  templateId:      varchar("template_id", { length: 20 }).notNull(),
  resolvedContent: text("resolved_content"),
  generationScore: decimal("generation_score", { precision: 5, scale: 4 }).notNull().default("0"),
  replayKey:       varchar("replay_key", { length: 64 }).notNull(),
  generatedAt:     datetime("generated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const draftRecommendationsTable = mysqlTable("draft_recommendations", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  traceId:            varchar("trace_id", { length: 20 }).notNull(),
  recommendationType: mysqlEnum("recommendation_type", ["mandatory","advisory","optional","warning"]).notNull().default("advisory"),
  content:            text("content"),
  legalBasis:         varchar("legal_basis", { length: 500 }).notNull().default(""),
  priority:           int("priority").notNull().default(1),
  rationale:          text("rationale"),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const clauseRecommendationsTable = mysqlTable("clause_recommendations", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  sessionId:          varchar("session_id", { length: 255 }).notNull(),
  clauseId:           varchar("clause_id", { length: 100 }).notNull(),
  recommendationType: mysqlEnum("recommendation_type", ["add","remove","modify","reorder"]).notNull().default("modify"),
  content:            text("content"),
  rationale:          text("rationale"),
  priority:           int("priority").notNull().default(1),
  legalBasis:         varchar("legal_basis", { length: 500 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const clauseConflictsTable = mysqlTable("clause_conflicts", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  sessionId:          varchar("session_id", { length: 255 }).notNull(),
  clauseIdA:          varchar("clause_id_a", { length: 100 }).notNull(),
  clauseIdB:          varchar("clause_id_b", { length: 100 }).notNull(),
  compatibilityScore: decimal("compatibility_score", { precision: 5, scale: 4 }).notNull().default("1"),
  conflictType:       mysqlEnum("conflict_type", ["direct","indirect","conditional","none"]).notNull().default("none"),
  explanation:        text("explanation"),
  resolution:         text("resolution"),
  checkedAt:          datetime("checked_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const jurisprudenceReferencesTable = mysqlTable("jurisprudence_references", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  caseNumber:       varchar("case_number", { length: 255 }).notNull(),
  court:            varchar("court", { length: 255 }).notNull(),
  courtLevel:       mysqlEnum("court_level", ["supreme","superior","regional","federal","state","administrative"]).notNull().default("superior"),
  judgmentDate:     varchar("judgment_date", { length: 10 }),
  summary:          text("summary"),
  precedentStrength: mysqlEnum("precedent_strength", ["binding","persuasive","informative","overruled"]).notNull().default("informative"),
  isActive:         tinyint("is_active").notNull().default(1),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const jurisprudenceCorrelationsTable = mysqlTable("jurisprudence_correlations", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  sessionId:        varchar("session_id", { length: 255 }).notNull(),
  sourceId:         varchar("source_id", { length: 255 }).notNull(),
  referenceId:      varchar("reference_id", { length: 20 }).notNull(),
  citationType:     mysqlEnum("citation_type", ["direct","analogical","distinguishing","overruling"]).notNull().default("analogical"),
  relevanceScore:   decimal("relevance_score", { precision: 5, scale: 4 }).notNull().default("0"),
  correlationScore: decimal("correlation_score", { precision: 5, scale: 4 }).notNull().default("0"),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const draftingObservabilityTable = mysqlTable("drafting_observability", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  sessionId:        varchar("session_id", { length: 255 }).notNull(),
  correlationId:    varchar("correlation_id", { length: 20 }).notNull(),
  draftId:          varchar("draft_id", { length: 20 }).notNull(),
  documentType:     varchar("document_type", { length: 100 }).notNull(),
  totalMs:          int("total_ms").notNull().default(0),
  completenessScore: decimal("completeness_score", { precision: 5, scale: 4 }).notNull().default("0"),
  riskScore:        decimal("risk_score", { precision: 5, scale: 4 }).notNull().default("0"),
  complianceScore:  decimal("compliance_score", { precision: 5, scale: 4 }).notNull().default("0"),
  variableCount:    int("variable_count").notNull().default(0),
  missingVariables: int("missing_variables").notNull().default(0),
  recordedAt:       datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 4.4: Agent Execution Engine tables ────────────────────────────────

export const agentExecutionsTable = mysqlTable("agent_executions", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId:      varchar("session_id", { length: 255 }).notNull(),
  agentType:      varchar("agent_type", { length: 255 }).notNull(),
  status:         mysqlEnum("status", ["pending","running","paused","awaiting_approval","completed","failed","rolled_back","cancelled"]).notNull().default("pending"),
  currentStage:   varchar("current_stage", { length: 255 }),
  replayKey:      varchar("replay_key", { length: 64 }).notNull(),
  correlationId:  varchar("correlation_id", { length: 20 }).notNull(),
  requestId:      varchar("request_id", { length: 20 }).notNull(),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:      datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  completedAt:    datetime("completed_at", { mode: "string", fsp: 3 }),
  rollbackAt:     datetime("rollback_at", { mode: "string", fsp: 3 }),
});

export const executionStagesTable = mysqlTable("execution_stages", {
  id:           varchar("id", { length: 20 }).notNull().primaryKey(),
  executionId:  varchar("execution_id", { length: 20 }).notNull(),
  organizationId: int("organization_id").notNull(),
  stageName:    varchar("stage_name", { length: 255 }).notNull(),
  stageOrder:   int("stage_order").notNull().default(0),
  status:       mysqlEnum("status", ["pending","running","completed","failed","skipped"]).notNull().default("pending"),
  durationMs:   int("duration_ms"),
  errorMessage: text("error_message"),
  startedAt:    datetime("started_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  completedAt:  datetime("completed_at", { mode: "string", fsp: 3 }),
});

export const executionCheckpointsTable = mysqlTable("execution_checkpoints", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  executionId:    varchar("execution_id", { length: 20 }).notNull(),
  organizationId: int("organization_id").notNull(),
  checkpointName: varchar("checkpoint_name", { length: 255 }).notNull(),
  isRollbackPoint: tinyint("is_rollback_point").notNull().default(0),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const executionReplaysTable = mysqlTable("execution_replays", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  originalExecutionId: varchar("original_execution_id", { length: 20 }).notNull(),
  organizationId:      int("organization_id").notNull(),
  reason:              text("reason"),
  replayKey:           varchar("replay_key", { length: 64 }).notNull(),
  status:              mysqlEnum("status", ["pending","running","completed","failed"]).notNull().default("pending"),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const executionRollbacksTable = mysqlTable("execution_rollbacks", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  executionId:   varchar("execution_id", { length: 20 }).notNull(),
  organizationId: int("organization_id").notNull(),
  reason:        text("reason"),
  initiatedBy:   varchar("initiated_by", { length: 255 }).notNull(),
  checkpointId:  varchar("checkpoint_id", { length: 20 }),
  status:        mysqlEnum("status", ["pending","executing","completed","failed"]).notNull().default("pending"),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const executionPlansTable = mysqlTable("execution_plans", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  sessionId:           varchar("session_id", { length: 255 }).notNull(),
  planName:            varchar("plan_name", { length: 255 }).notNull(),
  goalDescription:     text("goal_description"),
  estimatedDurationMs: int("estimated_duration_ms").notNull().default(0),
  replayKey:           varchar("replay_key", { length: 64 }).notNull(),
  planVersion:         varchar("plan_version", { length: 20 }).notNull().default("1.0.0"),
  status:              mysqlEnum("status", ["draft","ready","executing","completed","failed"]).notNull().default("draft"),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const executionTasksTable = mysqlTable("execution_tasks", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  planId:         varchar("plan_id", { length: 20 }).notNull(),
  organizationId: int("organization_id").notNull(),
  taskName:       varchar("task_name", { length: 255 }).notNull(),
  taskType:       varchar("task_type", { length: 255 }).notNull(),
  description:    text("description"),
  priority:       mysqlEnum("priority", ["critical","high","medium","low"]).notNull().default("medium"),
  status:         mysqlEnum("status", ["pending","ready","running","completed","failed","skipped","blocked"]).notNull().default("pending"),
  parallelizable: tinyint("parallelizable").notNull().default(0),
  estimatedMs:    int("estimated_ms").notNull().default(1000),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  completedAt:    datetime("completed_at", { mode: "string", fsp: 3 }),
});

export const assistantProfilesTable = mysqlTable("assistant_profiles", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  role:                varchar("role", { length: 100 }).notNull(),
  name:                varchar("name", { length: 255 }).notNull(),
  description:         text("description"),
  version:             varchar("version", { length: 20 }).notNull().default("1.0.0"),
  isActive:            tinyint("is_active").notNull().default(1),
  requiresHumanReview: tinyint("requires_human_review").notNull().default(1),
  escalationThreshold: decimal("escalation_threshold", { precision: 5, scale: 4 }).notNull().default("0.7000"),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:           datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const assistantCapabilitiesTable = mysqlTable("assistant_capabilities", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  profileId:           varchar("profile_id", { length: 20 }).notNull(),
  organizationId:      int("organization_id").notNull(),
  capabilityType:      varchar("capability_type", { length: 100 }).notNull(),
  description:         text("description"),
  confidenceThreshold: decimal("confidence_threshold", { precision: 5, scale: 4 }).notNull().default("0.7000"),
  maxInputLength:      int("max_input_length").notNull().default(10000),
  isEnabled:           tinyint("is_enabled").notNull().default(1),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const approvalWorkflowsTable = mysqlTable("approval_workflows", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  executionId:    varchar("execution_id", { length: 20 }),
  planId:         varchar("plan_id", { length: 20 }),
  approvalType:   varchar("approval_type", { length: 255 }).notNull(),
  status:         mysqlEnum("status", ["pending","approved","rejected","escalated","delegated","expired","overridden"]).notNull().default("pending"),
  priority:       mysqlEnum("priority", ["urgent","high","normal","low"]).notNull().default("normal"),
  deadline:       datetime("deadline", { mode: "string", fsp: 3 }),
  escalateTo:     varchar("escalate_to", { length: 255 }),
  delegatedTo:    varchar("delegated_to", { length: 255 }),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:      datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  resolvedAt:     datetime("resolved_at", { mode: "string", fsp: 3 }),
});

export const approvalDecisionsTable = mysqlTable("approval_decisions", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  workflowId:     varchar("workflow_id", { length: 20 }).notNull(),
  organizationId: int("organization_id").notNull(),
  approver:       varchar("approver", { length: 255 }).notNull(),
  decision:       mysqlEnum("decision", ["approve","reject","delegate","escalate"]).notNull(),
  justification:  text("justification"),
  decidedAt:      datetime("decided_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const actionSafetyLogsTable = mysqlTable("action_safety_logs", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  actionType:     varchar("action_type", { length: 255 }).notNull(),
  executionId:    varchar("execution_id", { length: 20 }),
  safetyLevel:    mysqlEnum("safety_level", ["safe","low_risk","medium_risk","high_risk","critical","blocked"]).notNull().default("safe"),
  passed:         tinyint("passed").notNull().default(1),
  confidenceScore: decimal("confidence_score", { precision: 5, scale: 4 }).notNull().default("0"),
  recommendation: mysqlEnum("recommendation", ["proceed","pause","block","escalate"]).notNull().default("proceed"),
  checkedAt:      datetime("checked_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const executionObservabilityTable = mysqlTable("execution_observability", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  correlationId:    varchar("correlation_id", { length: 20 }).notNull(),
  executionId:      varchar("execution_id", { length: 20 }).notNull(),
  agentType:        varchar("agent_type", { length: 255 }).notNull(),
  totalStages:      int("total_stages").notNull().default(0),
  completedStages:  int("completed_stages").notNull().default(0),
  failedStages:     int("failed_stages").notNull().default(0),
  approvalRequired: tinyint("approval_required").notNull().default(0),
  safetyBlocked:    tinyint("safety_blocked").notNull().default(0),
  totalMs:          int("total_ms").notNull().default(0),
  recordedAt:       datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const simulationRunsTable = mysqlTable("simulation_runs", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId:      varchar("session_id", { length: 255 }).notNull(),
  simulationType: mysqlEnum("simulation_type", ["dry_run","full_preview","rollback_preview","impact_estimation"]).notNull().default("dry_run"),
  overallRisk:    mysqlEnum("overall_risk", ["safe","low_risk","medium_risk","high_risk","critical","blocked"]).notNull().default("safe"),
  taskCount:      int("task_count").notNull().default(0),
  impactSummary:  text("impact_summary"),
  rollbackSummary: text("rollback_summary"),
  replayKey:      varchar("replay_key", { length: 64 }).notNull(),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 4.5: Provider Activation Layer ────────────────────────────────────

export const aiProvidersTable = mysqlTable("ai_providers", {
  id:                   varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:       int("organization_id").notNull(),
  providerType:         mysqlEnum("provider_type", ["openai","claude","gemini","mock"]).notNull(),
  providerName:         varchar("provider_name", { length: 255 }).notNull(),
  enabled:              tinyint("enabled").notNull().default(1),
  priority:             int("priority").notNull().default(5),
  supportedCapabilities: text("supported_capabilities"),
  healthStatus:         mysqlEnum("health_status", ["healthy","degraded","unavailable","unknown"]).notNull().default("unknown"),
  latencyScore:         decimal("latency_score", { precision: 5, scale: 4 }).notNull().default("0.5"),
  reliabilityScore:     decimal("reliability_score", { precision: 5, scale: 4 }).notNull().default("0.8"),
  costScore:            decimal("cost_score", { precision: 5, scale: 4 }).notNull().default("0.5"),
  rateLimitConfig:      text("rate_limit_config"),
  retryPolicy:          text("retry_policy"),
  circuitBreakerState:  mysqlEnum("circuit_breaker_state", ["closed","open","half_open"]).notNull().default("closed"),
  createdAt:            datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:            datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerExecutionsTable = mysqlTable("provider_executions", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  workflowId:        varchar("workflow_id", { length: 255 }).notNull(),
  providerId:        varchar("provider_id", { length: 20 }).notNull(),
  model:             varchar("model", { length: 255 }).notNull(),
  executionType:     mysqlEnum("execution_type", ["inference","embedding","classification","completion"]).notNull().default("inference"),
  promptHash:        varchar("prompt_hash", { length: 64 }).notNull(),
  promptVersion:     varchar("prompt_version", { length: 50 }).notNull().default("1.0"),
  requestPayload:    text("request_payload"),
  responsePayload:   text("response_payload"),
  promptTokens:      int("prompt_tokens").notNull().default(0),
  completionTokens:  int("completion_tokens").notNull().default(0),
  totalTokens:       int("total_tokens").notNull().default(0),
  latencyMs:         int("latency_ms").notNull().default(0),
  retryCount:        int("retry_count").notNull().default(0),
  fallbackTriggered: tinyint("fallback_triggered").notNull().default(0),
  executionStatus:   mysqlEnum("execution_status", ["pending","running","completed","failed","fallback_triggered","replay"]).notNull().default("pending"),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull(),
  reasoningTrace:    text("reasoning_trace"),
  explainabilityData: text("explainability_data"),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerPoliciesTable = mysqlTable("provider_policies", {
  id:                     varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:         int("organization_id").notNull(),
  policyName:             varchar("policy_name", { length: 255 }).notNull(),
  allowedProviders:       text("allowed_providers"),
  blockedModels:          text("blocked_models"),
  maxTokensPerExecution:  int("max_tokens_per_execution").notNull().default(100000),
  maxCostPerExecution:    decimal("max_cost_per_execution", { precision: 10, scale: 4 }).notNull().default("10.0"),
  dailyCostLimit:         decimal("daily_cost_limit", { precision: 10, scale: 4 }).notNull().default("100.0"),
  approvalThreshold:      decimal("approval_threshold", { precision: 10, scale: 4 }).notNull().default("5.0"),
  requiresHumanApproval:  tinyint("requires_human_approval").notNull().default(0),
  restrictedCapabilities: text("restricted_capabilities"),
  active:                 tinyint("active").notNull().default(1),
  createdAt:              datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerRoutingTable = mysqlTable("provider_routing", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  routingStrategy:     mysqlEnum("routing_strategy", ["lowest_latency","lowest_cost","highest_reliability","deterministic_priority","capability_match"]).notNull().default("deterministic_priority"),
  fallbackStrategy:    mysqlEnum("fallback_strategy", ["next_provider","mock_fallback","fail_fast","degraded_mode"]).notNull().default("next_provider"),
  preferredProviders:  text("preferred_providers"),
  capabilityRouting:   text("capability_routing"),
  costOptimization:    tinyint("cost_optimization").notNull().default(0),
  latencyOptimization: tinyint("latency_optimization").notNull().default(0),
  resilienceMode:      tinyint("resilience_mode").notNull().default(1),
  active:              tinyint("active").notNull().default(1),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerHealthLogsTable = mysqlTable("provider_health_logs", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  providerId:     varchar("provider_id", { length: 20 }).notNull(),
  healthStatus:   mysqlEnum("health_status", ["healthy","degraded","unavailable","unknown"]).notNull(),
  latencyMs:      int("latency_ms").notNull().default(0),
  errorMessage:   text("error_message"),
  checkedAt:      datetime("checked_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerCostAnalyticsTable = mysqlTable("provider_cost_analytics", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  providerId:       varchar("provider_id", { length: 20 }).notNull(),
  model:            varchar("model", { length: 255 }).notNull(),
  promptTokens:     int("prompt_tokens").notNull().default(0),
  completionTokens: int("completion_tokens").notNull().default(0),
  totalCost:        decimal("total_cost", { precision: 10, scale: 6 }).notNull().default("0"),
  recordedAt:       datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerFailoverEventsTable = mysqlTable("provider_failover_events", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  failedProviderId: varchar("failed_provider_id", { length: 20 }).notNull(),
  newProviderId:    varchar("new_provider_id", { length: 20 }),
  reason:           text("reason"),
  occurredAt:       datetime("occurred_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerReplaySnapshotsTable = mysqlTable("provider_replay_snapshots", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  originalExecutionId: varchar("original_execution_id", { length: 20 }).notNull(),
  snapshotKey:         varchar("snapshot_key", { length: 64 }).notNull(),
  requestPayload:      text("request_payload"),
  responsePayload:     text("response_payload"),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerUsageQuotasTable = mysqlTable("provider_usage_quotas", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  dailyLimit:     decimal("daily_limit", { precision: 10, scale: 4 }).notNull().default("100.0"),
  monthlyLimit:   decimal("monthly_limit", { precision: 10, scale: 4 }).notNull().default("2000.0"),
  alertThreshold: decimal("alert_threshold", { precision: 5, scale: 4 }).notNull().default("0.8"),
  active:         tinyint("active").notNull().default(1),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const providerLatencyMetricsTable = mysqlTable("provider_latency_metrics", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  providerId:     varchar("provider_id", { length: 20 }).notNull(),
  model:          varchar("model", { length: 255 }).notNull(),
  latencyMs:      int("latency_ms").notNull().default(0),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull(),
  recordedAt:     datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 4.6: Semantic Vector Infrastructure ──────────────────────────────

export const semanticChunksV2Table = mysqlTable("semantic_chunks_v2", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  documentId:       varchar("document_id", { length: 255 }).notNull(),
  sourceType:       varchar("source_type", { length: 50 }).notNull().default("document"),
  sourceSnapshotId: varchar("source_snapshot_id", { length: 64 }),
  chunkIndex:       int("chunk_index").notNull().default(0),
  chunkHash:        varchar("chunk_hash", { length: 64 }).notNull(),
  chunkText:        text("chunk_text"),
  normalizedText:   text("normalized_text"),
  semanticMetadata: text("semantic_metadata"),
  chunkStrategy:    varchar("chunk_strategy", { length: 50 }).notNull().default("paragraph_chunking"),
  tokenCount:       int("token_count").notNull().default(0),
  language:         varchar("language", { length: 10 }).notNull().default("pt-BR"),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const vectorEmbeddingsTable = mysqlTable("vector_embeddings", {
  id:                    varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  chunkId:               varchar("chunk_id", { length: 20 }).notNull(),
  providerId:            varchar("provider_id", { length: 255 }).notNull(),
  model:                 varchar("model", { length: 255 }).notNull(),
  embeddingVersion:      varchar("embedding_version", { length: 20 }).notNull().default("v1"),
  embeddingVector:       text("embedding_vector"),
  embeddingHash:         varchar("embedding_hash", { length: 64 }).notNull(),
  tokenUsage:            int("token_usage").notNull().default(0),
  generationLatencyMs:   int("generation_latency_ms").notNull().default(0),
  deterministicSnapshot: varchar("deterministic_snapshot", { length: 64 }),
  correlationId:         varchar("correlation_id", { length: 64 }).notNull(),
  createdAt:             datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const retrievalSessionsV2Table = mysqlTable("retrieval_sessions_v2", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  queryText:         text("query_text"),
  normalizedQuery:   text("normalized_query"),
  retrievalStrategy: varchar("retrieval_strategy", { length: 50 }).notNull().default("vector_similarity"),
  rerankingEnabled:  tinyint("reranking_enabled").notNull().default(0),
  embeddingVersion:  varchar("embedding_version", { length: 20 }).notNull().default("v1"),
  retrievedChunks:   text("retrieved_chunks"),
  retrievalTrace:    text("retrieval_trace"),
  explainabilityData:text("explainability_data"),
  latencyMs:         int("latency_ms").notNull().default(0),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull(),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const retrievalEvidencesV2Table = mysqlTable("retrieval_evidences_v2", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  retrievalSessionId:  varchar("retrieval_session_id", { length: 20 }).notNull(),
  chunkId:             varchar("chunk_id", { length: 20 }).notNull(),
  similarityScore:     decimal("similarity_score", { precision: 10, scale: 6 }).notNull().default("0"),
  bm25Score:           decimal("bm25_score", { precision: 10, scale: 6 }).notNull().default("0"),
  rerankScore:         decimal("rerank_score", { precision: 10, scale: 6 }).notNull().default("0"),
  finalScore:          decimal("final_score", { precision: 10, scale: 6 }).notNull().default("0"),
  rankingReason:       text("ranking_reason"),
  semanticExplanation: text("semantic_explanation"),
  evidenceType:        varchar("evidence_type", { length: 50 }).notNull().default("semantic_match"),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const semanticCorporaTable = mysqlTable("semantic_corpora", {
  id:                     varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:         int("organization_id").notNull(),
  corpusType:             varchar("corpus_type", { length: 50 }).notNull().default("custom"),
  corpusName:             varchar("corpus_name", { length: 255 }).notNull(),
  corpusDescription:      text("corpus_description"),
  indexingStrategy:       varchar("indexing_strategy", { length: 50 }).notNull().default("incremental"),
  embeddingProvider:      varchar("embedding_provider", { length: 255 }).notNull().default("mock"),
  activeEmbeddingVersion: varchar("active_embedding_version", { length: 20 }).notNull().default("v1"),
  totalChunks:            int("total_chunks").notNull().default(0),
  totalEmbeddings:        int("total_embeddings").notNull().default(0),
  indexingStatus:         varchar("indexing_status", { length: 50 }).notNull().default("pending"),
  lastIndexedAt:          datetime("last_indexed_at", { mode: "string", fsp: 3 }),
  createdAt:              datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const embeddingJobsTable = mysqlTable("embedding_jobs", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  corpusId:        varchar("corpus_id", { length: 20 }).notNull(),
  providerId:      varchar("provider_id", { length: 255 }).notNull(),
  model:           varchar("model", { length: 255 }).notNull(),
  totalChunks:     int("total_chunks").notNull().default(0),
  processedChunks: int("processed_chunks").notNull().default(0),
  failedChunks:    int("failed_chunks").notNull().default(0),
  status:          varchar("status", { length: 50 }).notNull().default("pending"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull(),
  startedAt:       datetime("started_at", { mode: "string", fsp: 3 }),
  completedAt:     datetime("completed_at", { mode: "string", fsp: 3 }),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const retrievalLogsTable = mysqlTable("retrieval_logs", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId:      varchar("session_id", { length: 20 }).notNull(),
  operation:      varchar("operation", { length: 50 }).notNull().default("search"),
  latencyMs:      int("latency_ms").notNull().default(0),
  resultCount:    int("result_count").notNull().default(0),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull(),
  recordedAt:     datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const rerankingLogsTable = mysqlTable("reranking_logs", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  sessionId:       varchar("session_id", { length: 20 }).notNull(),
  strategy:        varchar("strategy", { length: 50 }).notNull().default("semantic"),
  candidatesCount: int("candidates_count").notNull().default(0),
  rerankedCount:   int("reranked_count").notNull().default(0),
  latencyMs:       int("latency_ms").notNull().default(0),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull(),
  recordedAt:      datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const semanticMemoryLinksTable = mysqlTable("semantic_memory_links", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sourceChunkId:  varchar("source_chunk_id", { length: 20 }).notNull(),
  targetChunkId:  varchar("target_chunk_id", { length: 20 }).notNull(),
  linkType:       varchar("link_type", { length: 50 }).notNull().default("correlation"),
  strength:       decimal("strength", { precision: 5, scale: 4 }).notNull().default("0.5"),
  context:        text("context"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull(),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const reindexJobsTable = mysqlTable("reindex_jobs", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  corpusId:         varchar("corpus_id", { length: 20 }).notNull(),
  reindexType:      varchar("reindex_type", { length: 50 }).notNull().default("full_reindex"),
  status:           varchar("status", { length: 50 }).notNull().default("pending"),
  fromVersion:      varchar("from_version", { length: 20 }).notNull(),
  toVersion:        varchar("to_version", { length: 20 }).notNull(),
  totalChunks:      int("total_chunks").notNull().default(0),
  processedChunks:  int("processed_chunks").notNull().default(0),
  failedChunks:     int("failed_chunks").notNull().default(0),
  requiresApproval: tinyint("requires_approval").notNull().default(0),
  approvedBy:       varchar("approved_by", { length: 255 }),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull(),
  startedAt:        datetime("started_at", { mode: "string", fsp: 3 }),
  completedAt:      datetime("completed_at", { mode: "string", fsp: 3 }),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const vectorHealthMetricsTable = mysqlTable("vector_health_metrics", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  corpusId:           varchar("corpus_id", { length: 20 }).notNull(),
  totalChunks:        int("total_chunks").notNull().default(0),
  totalEmbeddings:    int("total_embeddings").notNull().default(0),
  orphanEmbeddings:   int("orphan_embeddings").notNull().default(0),
  staleEmbeddings:    int("stale_embeddings").notNull().default(0),
  avgSimilarityScore: decimal("avg_similarity_score", { precision: 10, scale: 6 }).notNull().default("0"),
  indexHealth:        varchar("index_health", { length: 50 }).notNull().default("healthy"),
  recordedAt:         datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 4.7: Institutional RAG Engine ────────────────────────────────────

export const institutionalQueriesTable = mysqlTable("institutional_queries", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  workflowId:        varchar("workflow_id", { length: 20 }),
  userId:            varchar("user_id", { length: 255 }).notNull(),
  query:             text("query"),
  normalizedQuery:   text("normalized_query"),
  intent:            varchar("intent", { length: 50 }).notNull().default("general"),
  queryType:         varchar("query_type", { length: 50 }).notNull().default("factual"),
  contextStrategy:   varchar("context_strategy", { length: 50 }).notNull().default("selective"),
  retrievalStrategy: varchar("retrieval_strategy", { length: 50 }).notNull().default("hybrid"),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const contextAssembliesV2Table = mysqlTable("context_assemblies", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  queryId:            varchar("query_id", { length: 20 }).notNull(),
  retrievedChunks:    json("retrieved_chunks"),
  legalReferences:    json("legal_references"),
  municipalityHistory:json("municipality_history"),
  similarTrs:         json("similar_trs"),
  semanticEvidence:   json("semantic_evidence"),
  promptContext:      text("prompt_context"),
  totalTokens:        int("total_tokens").notNull().default(0),
  assemblyStrategy:   varchar("assembly_strategy", { length: 50 }).notNull().default("selective"),
  compressionApplied: tinyint("compression_applied").notNull().default(0),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalEvidencesTable = mysqlTable("legal_evidences", {
  id:                      varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:          int("organization_id").notNull(),
  sourceType:              varchar("source_type", { length: 50 }).notNull().default("lei_14133"),
  sourceId:                varchar("source_id", { length: 255 }).notNull().default(""),
  lawReference:            varchar("law_reference", { length: 255 }).notNull().default(""),
  article:                 varchar("article", { length: 100 }).notNull().default(""),
  clause:                  varchar("clause", { length: 100 }),
  paragraph:               varchar("paragraph", { length: 100 }),
  jurisprudenceReference:  varchar("jurisprudence_reference", { length: 500 }),
  text:                    text("text"),
  confidence:              decimal("confidence", { precision: 5, scale: 4 }).notNull().default("0.0"),
  explanation:             text("explanation"),
  tags:                    json("tags"),
  correlationId:           varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:               datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const groundingSessionsTable = mysqlTable("grounding_sessions", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  queryId:             varchar("query_id", { length: 20 }).notNull(),
  providerExecutionId: varchar("provider_execution_id", { length: 20 }),
  groundingVersion:    varchar("grounding_version", { length: 20 }).notNull().default("1.0.0"),
  evidenceGraph:       json("evidence_graph"),
  finalPrompt:         text("final_prompt"),
  groundingScore:      decimal("grounding_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  confidenceScore:     decimal("confidence_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  replaySnapshot:      text("replay_snapshot"),
  correlationId:       varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const responseCitationsTable = mysqlTable("response_citations", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  responseId:      varchar("response_id", { length: 20 }).notNull(),
  evidenceId:      varchar("evidence_id", { length: 20 }),
  chunkId:         varchar("chunk_id", { length: 20 }),
  citationText:    text("citation_text"),
  sourceDocument:  varchar("source_document", { length: 500 }).notNull().default(""),
  page:            varchar("page", { length: 50 }),
  section:         varchar("section", { length: 255 }),
  similarity:      decimal("similarity", { precision: 5, scale: 4 }).notNull().default("0.0"),
  citationType:    varchar("citation_type", { length: 50 }).notNull().default("direct_quote"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const responseValidationsTable = mysqlTable("response_validations", {
  id:                    varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  responseId:            varchar("response_id", { length: 20 }).notNull(),
  confidence:            decimal("confidence", { precision: 5, scale: 4 }).notNull().default("0.0"),
  hallucinationRisk:     varchar("hallucination_risk", { length: 50 }).notNull().default("none"),
  unsupportedClaims:     json("unsupported_claims"),
  contradictions:        json("contradictions"),
  missingEvidence:       json("missing_evidence"),
  validationResult:      varchar("validation_result", { length: 50 }).notNull().default("approved"),
  requiresHumanApproval: tinyint("requires_human_approval").notNull().default(0),
  validationExplanation: text("validation_explanation"),
  groundingCoverage:     decimal("grounding_coverage", { precision: 5, scale: 4 }).notNull().default("0.0"),
  evidenceUtilization:   decimal("evidence_utilization", { precision: 5, scale: 4 }).notNull().default("0.0"),
  correlationId:         varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:             datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const confidenceScoresTable = mysqlTable("confidence_scores", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  queryId:           varchar("query_id", { length: 20 }).notNull(),
  retrievalScore:    decimal("retrieval_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  evidenceScore:     decimal("evidence_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  legalScore:        decimal("legal_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  groundingScore:    decimal("grounding_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  responseScore:     decimal("response_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  consolidatedScore: decimal("consolidated_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  weights:           json("weights"),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const evidenceGraphsTable = mysqlTable("evidence_graphs", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  groundingSessionId:  varchar("grounding_session_id", { length: 20 }).notNull(),
  nodes:               json("nodes"),
  edges:               json("edges"),
  version:             varchar("version", { length: 20 }).notNull().default("1.0.0"),
  correlationId:       varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const ragMetricsTable = mysqlTable("rag_metrics", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  operation:         varchar("operation", { length: 100 }).notNull().default(""),
  retrievalMs:       int("retrieval_ms").notNull().default(0),
  groundingMs:       int("grounding_ms").notNull().default(0),
  inferenceMs:       int("inference_ms").notNull().default(0),
  totalMs:           int("total_ms").notNull().default(0),
  chunkCount:        int("chunk_count").notNull().default(0),
  evidenceCount:     int("evidence_count").notNull().default(0),
  tokenCount:        int("token_count").notNull().default(0),
  confidenceScore:   decimal("confidence_score", { precision: 5, scale: 4 }).notNull().default("0.0"),
  hallucinationRisk: varchar("hallucination_risk", { length: 50 }).notNull().default("none"),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const groundingLogsTable = mysqlTable("grounding_logs", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  groundingSessionId: varchar("grounding_session_id", { length: 20 }).notNull(),
  logLevel:           varchar("log_level", { length: 20 }).notNull().default("info"),
  message:            text("message"),
  metadata:           json("metadata"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 4.8 — Procurement Knowledge Graph ────────────────────────────────

export const knowledgeNodesTable = mysqlTable("knowledge_nodes", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  nodeType:        varchar("node_type", { length: 50 }).notNull().default("concept"),
  externalId:      varchar("external_id", { length: 255 }),
  title:           varchar("title", { length: 500 }).notNull().default(""),
  normalizedTitle: varchar("normalized_title", { length: 500 }).notNull().default(""),
  description:     text("description"),
  aliases:         text("aliases"),
  metadata:        text("metadata"),
  confidence:      decimal("confidence", { precision: 5, scale: 4 }).notNull().default("1.0"),
  source:          varchar("source", { length: 100 }).notNull().default("manual"),
  version:         int("version").notNull().default(1),
  active:          tinyint("active").notNull().default(1),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const knowledgeEdgesTable = mysqlTable("knowledge_edges", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  sourceNodeId:     varchar("source_node_id", { length: 20 }).notNull(),
  targetNodeId:     varchar("target_node_id", { length: 20 }).notNull(),
  relationshipType: varchar("relationship_type", { length: 50 }).notNull().default("related_to"),
  weight:           decimal("weight", { precision: 5, scale: 4 }).notNull().default("1.0"),
  confidence:       decimal("confidence", { precision: 5, scale: 4 }).notNull().default("1.0"),
  justification:    text("justification"),
  provenance:       varchar("provenance", { length: 100 }).notNull().default("manual"),
  direction:        varchar("direction", { length: 20 }).notNull().default("unidirectional"),
  active:           tinyint("active").notNull().default(1),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalReferenceNodesTable = mysqlTable("legal_reference_nodes", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  referenceType:  varchar("referenceType", { length: 50 }).notNull().default("lei"),
  numero:         varchar("numero", { length: 50 }).notNull().default(""),
  ano:            int("ano").notNull().default(0),
  orgao:          varchar("orgao", { length: 255 }).notNull().default(""),
  artigo:         varchar("artigo", { length: 100 }),
  inciso:         varchar("inciso", { length: 100 }),
  alinea:         varchar("alinea", { length: 100 }),
  texto:          text("texto"),
  vigencia:       varchar("vigencia", { length: 50 }).notNull().default("vigente"),
  ementa:         text("ementa"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const procurementConceptsTable = mysqlTable("procurement_concepts", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organizationId").notNull(),
  category:        varchar("category", { length: 50 }).notNull().default("conceito"),
  name:            varchar("name", { length: 255 }).notNull().default(""),
  normalizedName:  varchar("normalizedName", { length: 255 }).notNull().default(""),
  definition:      text("definition"),
  legalBasis:      varchar("legalBasis", { length: 500 }).notNull().default(""),
  parentConceptId: varchar("parent_concept_id", { length: 20 }),
  aliases:         text("aliases"),
  examples:        text("examples"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const clauseKnowledgeTable = mysqlTable("clause_knowledge", {
  id:                   varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:       int("organizationId").notNull(),
  category:             varchar("category", { length: 50 }).notNull().default("objeto"),
  title:                varchar("title", { length: 500 }).notNull().default(""),
  content:              text("content"),
  purpose:              text("purpose"),
  riskLevel:            varchar("riskLevel", { length: 20 }).notNull().default("baixo"),
  legalBasis:           varchar("legalBasis", { length: 500 }).notNull().default(""),
  relatedDocumentTypes: text("related_document_types"),
  prerequisites:        text("prerequisites"),
  active:               tinyint("active").notNull().default(1),
  correlationId:        varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:            datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const entityResolutionsTable = mysqlTable("entity_resolutions", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  sourceEntityId: varchar("sourceEntityId", { length: 20 }).notNull(),
  targetEntityId: varchar("targetEntityId", { length: 20 }).notNull(),
  strategy:       varchar("strategy", { length: 50 }).notNull().default("fuzzy"),
  status:         varchar("status", { length: 50 }).notNull().default("pending"),
  confidence:     decimal("confidence", { precision: 5, scale: 4 }).notNull().default("0.5"),
  reasoning:      text("reasoning"),
  resolvedBy:     varchar("resolvedBy", { length: 255 }).notNull().default("system"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const ontologyTaxonomyTable = mysqlTable("ontology_taxonomy", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  name:           varchar("name", { length: 255 }).notNull().default(""),
  category:       varchar("category", { length: 50 }).notNull().default(""),
  parentId:       varchar("parentId", { length: 20 }),
  definition:     text("definition"),
  legalBasis:     varchar("legal_basis", { length: 500 }).notNull().default(""),
  aliases:        text("aliases"),
  level:          int("level").notNull().default(0),
  sortOrder:      int("sortOrder").notNull().default(0),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const graphMetricsTable = mysqlTable("graph_metrics", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  correlationId:  varchar("correlationId", { length: 64 }).notNull().default(""),
  metricName:     varchar("metricName", { length: 100 }).notNull().default(""),
  metricValue:    decimal("metricValue", { precision: 10, scale: 4 }).notNull().default("0"),
  metricUnit:     varchar("metric_unit", { length: 50 }).notNull().default("count"),
  tags:           text("tags"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const graphVersionsTable = mysqlTable("graph_versions", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  versionNumber:  int("versionNumber").notNull().default(1),
  nodeCount:      int("nodeCount").notNull().default(0),
  edgeCount:      int("edgeCount").notNull().default(0),
  changeSummary:  text("change_summary"),
  createdBy:      varchar("createdBy", { length: 255 }).notNull().default("system"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("createdAt", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const graphChangeLogTable = mysqlTable("graph_change_log", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organizationId").notNull(),
  entityType:     varchar("entityType", { length: 50 }).notNull().default("node"),
  entityId:       varchar("entityId", { length: 20 }).notNull(),
  operation:      varchar("operation", { length: 50 }).notNull().default("create"),
  beforeState:    text("beforeState"),
  afterState:     text("afterState"),
  changedBy:      varchar("changed_by", { length: 255 }).notNull().default("system"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 4.9 — Institutional Cognitive Copilots ───────────────────────────

export const copilotsTable = mysqlTable("copilots", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  copilotType:      varchar("copilot_type", { length: 50 }).notNull().default("agente_contratacao"),
  name:             varchar("name", { length: 255 }).notNull().default(""),
  description:      text("description"),
  domain:           varchar("domain", { length: 100 }).notNull().default(""),
  capabilities:     text("capabilities"),
  permissions:      text("permissions"),
  forbiddenActions: text("forbidden_actions"),
  active:           tinyint("active").notNull().default(1),
  version:          int("version").notNull().default(1),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const copilotSessionsTable = mysqlTable("copilot_sessions", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workflowId:     varchar("workflow_id", { length: 64 }).notNull().default(""),
  copilotId:      varchar("copilot_id", { length: 20 }).notNull(),
  copilotType:    varchar("copilot_type", { length: 50 }).notNull().default("agente_contratacao"),
  userId:         int("user_id").notNull().default(0),
  contextId:      varchar("context_id", { length: 20 }).notNull().default(""),
  reasoningId:    varchar("reasoning_id", { length: 20 }).notNull().default(""),
  query:          text("query"),
  status:         varchar("status", { length: 30 }).notNull().default("open"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:      datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const copilotRecommendationsTable = mysqlTable("copilot_recommendations", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  sessionId:           varchar("session_id", { length: 20 }).notNull(),
  copilotType:         varchar("copilot_type", { length: 50 }).notNull().default("agente_contratacao"),
  kind:                varchar("kind", { length: 30 }).notNull().default("orientacao"),
  summary:             text("summary"),
  suggestions:         text("suggestions"),
  risks:               text("risks"),
  alternatives:        text("alternatives"),
  justification:       text("justification"),
  legalBasis:          text("legal_basis"),
  evidenceIds:         text("evidence_ids"),
  confidence:          decimal("confidence", { precision: 5, scale: 4 }).notNull().default("0.5"),
  requiresHumanReview: tinyint("requires_human_review").notNull().default(1),
  correlationId:       varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const copilotDecisionTracesTable = mysqlTable("copilot_decision_traces", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  sessionId:      varchar("session_id", { length: 20 }).notNull(),
  reasoningId:    varchar("reasoning_id", { length: 20 }).notNull().default(""),
  steps:          text("steps"),
  replaySnapshot: varchar("replay_snapshot", { length: 64 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const copilotPoliciesTable = mysqlTable("copilot_policies", {
  id:                    varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  copilotType:           varchar("copilot_type", { length: 50 }).notNull().default("agente_contratacao"),
  name:                  varchar("name", { length: 255 }).notNull().default(""),
  allowedActions:        text("allowed_actions"),
  forbiddenActions:      text("forbidden_actions"),
  minConfidence:         decimal("min_confidence", { precision: 5, scale: 4 }).notNull().default("0.4"),
  approvalRiskThreshold: varchar("approval_risk_threshold", { length: 20 }).notNull().default("alto"),
  active:                tinyint("active").notNull().default(1),
  version:               int("version").notNull().default(1),
  correlationId:         varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:             datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const copilotMetricsTable = mysqlTable("copilot_metrics", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  copilotType:    varchar("copilot_type", { length: 50 }).notNull().default("agente_contratacao"),
  metricName:     varchar("metric_name", { length: 100 }).notNull().default(""),
  metricValue:    decimal("metric_value", { precision: 10, scale: 4 }).notNull().default("0"),
  metricUnit:     varchar("metric_unit", { length: 50 }).notNull().default("count"),
  tags:           text("tags"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 5.0 — Cognitive Procurement Workspace ────────────────────────────

export const cognitiveWorkspacesTable = mysqlTable("cognitive_workspaces", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  processId:       varchar("process_id", { length: 64 }).notNull().default(""),
  workspaceType:   varchar("workspace_type", { length: 50 }).notNull().default("generico"),
  title:           varchar("title", { length: 500 }).notNull().default(""),
  status:          varchar("status", { length: 30 }).notNull().default("draft"),
  owner:           int("owner").notNull().default(0),
  participants:    text("participants"),
  currentStage:    varchar("current_stage", { length: 30 }).notNull().default("planejamento"),
  activeCopilots:  text("active_copilots"),
  activeTasks:     text("active_tasks"),
  activeDocuments: text("active_documents"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const workspaceTasksTable = mysqlTable("workspace_tasks", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  workspaceId:      varchar("workspace_id", { length: 20 }).notNull(),
  taskType:         varchar("task_type", { length: 50 }).notNull().default("generico"),
  title:            varchar("title", { length: 500 }).notNull().default(""),
  assignedCopilot:  varchar("assigned_copilot", { length: 50 }),
  assignedUser:     int("assigned_user"),
  priority:         varchar("priority", { length: 20 }).notNull().default("media"),
  status:           varchar("status", { length: 30 }).notNull().default("pending"),
  dependencies:     text("dependencies"),
  dueDate:          varchar("due_date", { length: 30 }),
  approvalRequired: tinyint("approval_required").notNull().default(0),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:        datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const workspaceTimelineTable = mysqlTable("workspace_timeline", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  eventOrder:     int("event_order").notNull().default(0),
  eventType:      varchar("event_type", { length: 40 }).notNull().default("change"),
  actor:          varchar("actor", { length: 100 }).notNull().default("system"),
  summary:        text("summary"),
  refId:          varchar("ref_id", { length: 40 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const workspaceDecisionsTable = mysqlTable("workspace_decisions", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  workspaceId:     varchar("workspace_id", { length: 20 }).notNull(),
  title:           varchar("title", { length: 500 }).notNull().default(""),
  decision:        text("decision"),
  justification:   text("justification"),
  responsibleUser: int("responsible_user").notNull().default(0),
  outcome:         varchar("outcome", { length: 30 }).notNull().default("adiada"),
  status:          varchar("status", { length: 30 }).notNull().default("registrada"),
  evidenceIds:     text("evidence_ids"),
  involvedCopilots: text("involved_copilots"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const workspaceRisksTable = mysqlTable("workspace_risks", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  workspaceId:       varchar("workspace_id", { length: 20 }).notNull(),
  category:          varchar("category", { length: 30 }).notNull().default("operacional"),
  description:       text("description"),
  severity:          varchar("severity", { length: 20 }).notNull().default("medio"),
  likelihood:        decimal("likelihood", { precision: 5, scale: 4 }).notNull().default("0.5"),
  status:            varchar("status", { length: 30 }).notNull().default("identificado"),
  mitigation:        text("mitigation"),
  correlatedRiskIds: text("correlated_risk_ids"),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const workspaceMetricsTable = mysqlTable("workspace_metrics", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  metricName:     varchar("metric_name", { length: 100 }).notNull().default(""),
  metricValue:    decimal("metric_value", { precision: 10, scale: 4 }).notNull().default("0"),
  metricUnit:     varchar("metric_unit", { length: 50 }).notNull().default("count"),
  tags:           text("tags"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 5.0.1 — Business Domain Architecture & Modular Licensing ─────────

export const businessDomainsTable = mysqlTable("business_domains", {
  id:                     varchar("id", { length: 20 }).notNull().primaryKey(),
  code:                   varchar("code", { length: 50 }).notNull().default(""),
  name:                   varchar("name", { length: 255 }).notNull().default(""),
  description:            text("description"),
  category:               varchar("category", { length: 30 }).notNull().default("core"),
  active:                 tinyint("active").notNull().default(1),
  version:                int("version").notNull().default(1),
  dependencies:           text("dependencies"),
  requiredKernelServices: text("required_kernel_services"),
  supportedWorkflows:     text("supported_workflows"),
  workspaceType:          varchar("workspace_type", { length: 50 }).notNull().default("generico"),
  createdAt:              datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const domainWorkspacesTable = mysqlTable("domain_workspaces", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  businessDomainId: varchar("business_domain_id", { length: 20 }).notNull(),
  businessDomainCode: varchar("business_domain_code", { length: 50 }).notNull().default(""),
  workspaceType:    varchar("workspace_type", { length: 50 }).notNull().default("generico"),
  currentWorkflow:  varchar("current_workflow", { length: 50 }).notNull().default(""),
  activeCopilots:   text("active_copilots"),
  activeDocuments:  text("active_documents"),
  activeTasks:      text("active_tasks"),
  permissions:      text("permissions"),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const licensedModulesTable = mysqlTable("licensed_modules", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  businessDomainCode: varchar("business_domain_code", { length: 50 }).notNull().default(""),
  plan:               varchar("plan", { length: 30 }).notNull().default("trial"),
  active:             tinyint("active").notNull().default(1),
  activationDate:     varchar("activation_date", { length: 30 }).notNull().default(""),
  expirationDate:     varchar("expiration_date", { length: 30 }),
  licensedFeatures:   text("licensed_features"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  /**
   * ADMIN-1 — licença VIGENTE do par (organização, módulo): vale `"{organizationId}:{businessDomainCode}"` na única linha
   * vigente e NULL nas demais (o MySQL admite múltiplos NULL sob UNIQUE — mesmo padrão de `institutional_invitations.activeKey`).
   * Linhas legadas ficam NULL: a migration não escolhe qual licença histórica prevalece. Ver `server/domain/licenseResolution.ts`.
   */
  currentKey:         varchar("current_key", { length: 80 }),
  /** ADMIN-1 — situação comercial: `active` | `suspended`. NULL em linha legada (derivada de `active`). */
  commercialStatus:   varchar("commercial_status", { length: 24 }),
  /** ADMIN-1 — CAS otimista das mutações governadas. */
  rowVersion:         int("row_version").notNull().default(0),
  reactivatedAt:      datetime("reactivated_at", { mode: "string", fsp: 3 }),
  updatedAt:          datetime("updated_at", { mode: "string", fsp: 3 }),
  updatedByUserId:    int("updated_by_user_id"),
}, (table) => [
  unique("licensed_modules_current_key").on(table.currentKey),
]);

/**
 * ADMIN-1 — histórico APPEND-ONLY das mutações governadas de licença (nunca atualizado nem apagado).
 * `idempotency_key` UNIQUE torna o replay de uma mesma mutação inócuo.
 */
export const licensedModuleEventsTable = mysqlTable("licensed_module_events", {
  id:                 int("id").autoincrement().primaryKey(),
  licensedModuleId:   varchar("licensed_module_id", { length: 20 }).notNull(),
  organizationId:     int("organization_id").notNull(),
  businessDomainCode: varchar("business_domain_code", { length: 50 }).notNull(),
  action:             varchar("action", { length: 24 }).notNull(),
  beforeJson:         text("before_json"),
  afterJson:          text("after_json").notNull(),
  reason:             varchar("reason", { length: 500 }),
  actorUserId:        int("actor_user_id").notNull(),
  idempotencyKey:     varchar("idempotency_key", { length: 64 }),
  /** SHA-256 do pedido canônico: mesma chave com pedido DIFERENTE ⇒ IDEMPOTENCY_KEY_REUSED (nunca replay silencioso). */
  requestHash:        varchar("request_hash", { length: 64 }).notNull().default(""),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("licensed_module_events_idempotency_key").on(table.idempotencyKey),
  index("idx_lme_org_domain").on(table.organizationId, table.businessDomainCode, table.id),
]);

/**
 * ADMIN-1 — capacidades de plataforma (Control Center). Uma linha por concessão; `active_key` =
 * `"{userId}:{capability}"` enquanto vigente e NULL após revogação (no máximo uma concessão vigente por par).
 * A capacidade só tem efeito para quem é administrador de plataforma (`users.role = 'admin'`).
 */
export const platformCapabilityGrantsTable = mysqlTable("platform_capability_grants", {
  id:               int("id").autoincrement().primaryKey(),
  userId:           int("user_id").notNull(),
  capability:       varchar("capability", { length: 40 }).notNull(),
  activeKey:        varchar("active_key", { length: 80 }),
  grantSource:      varchar("grant_source", { length: 24 }).notNull(),
  grantedByUserId:  int("granted_by_user_id"),
  grantedAt:        datetime("granted_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  revokedByUserId:  int("revoked_by_user_id"),
  revokedAt:        datetime("revoked_at", { mode: "string", fsp: 3 }),
  reason:           varchar("reason", { length: 500 }),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
}, (table) => [
  unique("platform_capability_grants_active_key").on(table.activeKey),
  index("idx_pcg_user").on(table.userId),
]);

/**
 * ADMIN-1 — cliente comercial institucional (back-office do fornecedor). Segregado dos dados dos tenants:
 * a organização é referenciada como CLIENTE (`organization_id`, 1:1 e anulável enquanto prospect), nunca como dona do dado.
 */
export const commercialClientsTable = mysqlTable("commercial_clients", {
  id:                     int("id").autoincrement().primaryKey(),
  organizationId:         int("organization_id"),
  legalName:              varchar("legal_name", { length: 255 }).notNull(),
  /** CNPJ normalizado (14 dígitos) ou NULL. */
  cnpj:                   varchar("cnpj", { length: 14 }),
  esfera:                 varchar("esfera", { length: 16 }).notNull().default("municipal"),
  uf:                     varchar("uf", { length: 2 }),
  municipio:              varchar("municipio", { length: 100 }),
  commercialStatus:       varchar("commercial_status", { length: 24 }).notNull().default("prospect"),
  contactName:            varchar("contact_name", { length: 255 }),
  contactRole:            varchar("contact_role", { length: 150 }),
  contactEmail:           varchar("contact_email", { length: 320 }),
  contactPhone:           varchar("contact_phone", { length: 30 }),
  notes:                  text("notes"),
  creationIdempotencyKey: varchar("creation_idempotency_key", { length: 64 }),
  rowVersion:             int("row_version").notNull().default(0),
  createdByUserId:        int("created_by_user_id").notNull(),
  updatedByUserId:        int("updated_by_user_id"),
  correlationId:          varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:              datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:              datetime("updated_at", { mode: "string", fsp: 3 }),
}, (table) => [
  unique("commercial_clients_organization_id").on(table.organizationId),
  unique("commercial_clients_cnpj").on(table.cnpj),
  unique("commercial_clients_creation_idempotency_key").on(table.creationIdempotencyKey),
  index("idx_commercial_clients_status").on(table.commercialStatus),
]);

/**
 * ADMIN-2 — relacionamento comercial (CRM) do FORNECEDOR com o cliente: registro APPEND-ONLY de interações (contato,
 * reunião, visita, e-mail, nota) com próximo passo opcional. Datas de calendário AAAA-MM-DD (sem fuso). Nunca editado nem
 * apagado pela aplicação; correção = nova interação.
 */
export const commercialClientInteractionsTable = mysqlTable("commercial_client_interactions", {
  id:              int("id").autoincrement().primaryKey(),
  clientId:        int("client_id").notNull(),
  kind:            varchar("kind", { length: 24 }).notNull(),
  occurredOn:      varchar("occurred_on", { length: 10 }).notNull(),
  summary:         text("summary").notNull(),
  nextStep:        varchar("next_step", { length: 500 }),
  nextStepOn:      varchar("next_step_on", { length: 10 }),
  createdByUserId: int("created_by_user_id").notNull(),
  idempotencyKey:  varchar("idempotency_key", { length: 64 }).notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("commercial_client_interactions_idempotency_key").on(table.idempotencyKey),
  index("idx_cci_client").on(table.clientId, table.occurredOn),
  index("idx_cci_next_step").on(table.nextStepOn),
]);

/**
 * ADMIN-2 — proposta comercial do fornecedor ao cliente, com VALOR EXPLÍCITO em centavos inteiros (BIGINT, sem float).
 * Numeração sequencial por cliente (UNIQUE). Ciclo: draft → sent → accepted | rejected | withdrawn (draft → withdrawn);
 * edição só em rascunho; "expirada" é calculada (enviada com `valid_until` passado), nunca gravada.
 */
export const commercialProposalsTable = mysqlTable("commercial_proposals", {
  id:              int("id").autoincrement().primaryKey(),
  clientId:        int("client_id").notNull(),
  sequenceNo:      int("sequence_no").notNull(),
  title:           varchar("title", { length: 255 }).notNull(),
  scope:           text("scope"),
  modulesJson:     text("modules_json"),
  amountCents:     bigint("amount_cents", { mode: "number" }).notNull(),
  billingPeriod:   varchar("billing_period", { length: 16 }).notNull(),
  termMonths:      int("term_months"),
  validUntil:      varchar("valid_until", { length: 10 }),
  status:          varchar("status", { length: 16 }).notNull().default("draft"),
  statusReason:    varchar("status_reason", { length: 500 }),
  sentAt:          datetime("sent_at", { mode: "string", fsp: 3 }),
  decidedAt:       datetime("decided_at", { mode: "string", fsp: 3 }),
  rowVersion:      int("row_version").notNull().default(0),
  createdByUserId: int("created_by_user_id").notNull(),
  updatedByUserId: int("updated_by_user_id"),
  idempotencyKey:  varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:     varchar("request_hash", { length: 64 }).notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  // ADMIN-UX-03 (0327) — condições comerciais DESTA proposta (JSON; pré-preenchidas pelos padrões do fornecedor na criação,
  // editáveis só em rascunho; NULL = proposta anterior às condições estruturadas — nunca preenchida retroativamente).
  conditionsJson:  text("conditions_json"),
  // ADMIN-UX-03 (0327) — identidade do fornecedor CONGELADA no envio (draft → sent) + impressão digital (SHA-256). NULL =
  // proposta não enviada depois do cadastro empresarial: o PDF diz isso e nunca aplica os dados atuais retroativamente.
  issuerSnapshotJson:   text("issuer_snapshot_json"),
  issuerSnapshotSha256: varchar("issuer_snapshot_sha256", { length: 64 }),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }),
}, (table) => [
  unique("commercial_proposals_client_sequence").on(table.clientId, table.sequenceNo),
  unique("commercial_proposals_idempotency_key").on(table.idempotencyKey),
  index("idx_cp_status").on(table.status),
]);

/**
 * ADMIN-UX-03 (0327) — identidade empresarial do FORNECEDOR (linha ÚNICA, id = 1): a empresa dona do LiciGov Pro, não o
 * cliente comercial nem a organização institucional. Edição com CAS (`row_version`) e auditoria na mesma transação.
 * Logotipo: objeto no storage com chave emitida pelo servidor + SHA-256; objetos anteriores nunca são apagados (propostas
 * enviadas referenciam o logotipo congelado no snapshot).
 */
export const platformCompanyProfileTable = mysqlTable("platform_company_profile", {
  id:                   int("id").primaryKey(),
  legalName:            varchar("legal_name", { length: 200 }).notNull(),
  tradeName:            varchar("trade_name", { length: 200 }),
  cnpj:                 varchar("cnpj", { length: 14 }).notNull(),
  legalRepName:         varchar("legal_rep_name", { length: 160 }),
  legalRepRole:         varchar("legal_rep_role", { length: 120 }),
  cep:                  varchar("cep", { length: 8 }),
  street:               varchar("street", { length: 200 }),
  streetNumber:         varchar("street_number", { length: 20 }),
  complement:           varchar("complement", { length: 120 }),
  district:             varchar("district", { length: 120 }),
  city:                 varchar("city", { length: 120 }),
  uf:                   varchar("uf", { length: 2 }),
  commercialEmail:      varchar("commercial_email", { length: 254 }),
  phone:                varchar("phone", { length: 11 }),
  website:              varchar("website", { length: 254 }),
  defaultConditionsJson: text("default_conditions_json"),
  logoFileKey:          varchar("logo_file_key", { length: 255 }),
  logoSha256:           varchar("logo_sha256", { length: 64 }),
  logoMimeType:         varchar("logo_mime_type", { length: 32 }),
  logoSize:             int("logo_size"),
  logoUpdatedAt:        datetime("logo_updated_at", { mode: "string", fsp: 3 }),
  rowVersion:           int("row_version").notNull().default(0),
  updatedByUserId:      int("updated_by_user_id"),
  correlationId:        varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:            datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:            datetime("updated_at", { mode: "string", fsp: 3 }),
});
export type PlatformCompanyProfileRow = typeof platformCompanyProfileTable.$inferSelect;

/**
 * ADMIN-2 — contrato COMERCIAL do fornecedor com o cliente (licenciamento do LiciGov Pro). Distinto de `contracts`
 * (contratos institucionais do tenant). Valores em centavos inteiros (BIGINT). No máximo um contrato por proposta.
 * Ciclo: draft → active (exige assinatura, início e o contrato assinado anexado) → terminated (justificado).
 */
export const commercialContractsTable = mysqlTable("commercial_contracts", {
  id:              int("id").autoincrement().primaryKey(),
  clientId:        int("client_id").notNull(),
  proposalId:      int("proposal_id"),
  contractNumber:  varchar("contract_number", { length: 64 }).notNull(),
  object:          text("object").notNull(),
  signedOn:        varchar("signed_on", { length: 10 }),
  startsOn:        varchar("starts_on", { length: 10 }),
  endsOn:          varchar("ends_on", { length: 10 }),
  totalCents:      bigint("total_cents", { mode: "number" }).notNull(),
  monthlyCents:    bigint("monthly_cents", { mode: "number" }),
  status:          varchar("status", { length: 16 }).notNull().default("draft"),
  statusReason:    varchar("status_reason", { length: 500 }),
  /** ADMIN-6 — data (calendário de São Paulo) do encerramento; limita as competências faturáveis depois dele. */
  terminatedOn:    varchar("terminated_on", { length: 10 }),
  rowVersion:      int("row_version").notNull().default(0),
  createdByUserId: int("created_by_user_id").notNull(),
  updatedByUserId: int("updated_by_user_id"),
  idempotencyKey:  varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:     varchar("request_hash", { length: 64 }).notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }),
}, (table) => [
  unique("commercial_contracts_client_number").on(table.clientId, table.contractNumber),
  unique("commercial_contracts_proposal_id").on(table.proposalId),
  unique("commercial_contracts_idempotency_key").on(table.idempotencyKey),
  index("idx_cct_status").on(table.status),
]);

/**
 * ADMIN-2 — arquivos GOVERNADOS do back-office comercial (contrato assinado; no ADMIN-3, empenho/nota/comprovante):
 * chave emitida pelo SERVIDOR (nunca pelo cliente), tipo confirmado por assinatura de bytes, SHA-256 do conteúdo,
 * download só por URL assinada de curta duração. Arquivamento LÓGICO (nunca exclusão física pela aplicação).
 */
export const commercialFilesTable = mysqlTable("commercial_files", {
  id:               int("id").autoincrement().primaryKey(),
  entityType:       varchar("entity_type", { length: 32 }).notNull(),
  entityId:         int("entity_id").notNull(),
  clientId:         int("client_id").notNull(),
  fileKey:          varchar("file_key", { length: 255 }).notNull(),
  fileName:         varchar("file_name", { length: 255 }).notNull(),
  mimeType:         varchar("mime_type", { length: 100 }).notNull(),
  fileSize:         int("file_size").notNull(),
  fileSha256:       varchar("file_sha256", { length: 64 }).notNull(),
  uploadedByUserId: int("uploaded_by_user_id").notNull(),
  idempotencyKey:   varchar("idempotency_key", { length: 64 }).notNull(),
  archivedAt:       datetime("archived_at", { mode: "string", fsp: 3 }),
  archivedByUserId: int("archived_by_user_id"),
  archiveReason:    varchar("archive_reason", { length: 500 }),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("commercial_files_file_key").on(table.fileKey),
  unique("commercial_files_idempotency_key").on(table.idempotencyKey),
  index("idx_cf_entity").on(table.entityType, table.entityId),
  index("idx_cf_client").on(table.clientId),
]);

/**
 * ADMIN-3 — EMPENHOS recebidos dos clientes (financeiro do FORNECEDOR, nunca do órgão). Vinculado a um contrato comercial.
 * O valor vive no LIVRO append-only `commercial_commitment_movements` (original, reforços, anulações); o saldo é calculado.
 * Os empenhos legados registrados em `proposal_requests` (ADMIN-0.1) NÃO são migrados nem reinterpretados.
 */
export const commercialCommitmentsTable = mysqlTable("commercial_commitments", {
  id:               int("id").autoincrement().primaryKey(),
  clientId:         int("client_id").notNull(),
  contractId:       int("contract_id").notNull(),
  commitmentNumber: varchar("commitment_number", { length: 64 }).notNull(),
  issuedOn:         varchar("issued_on", { length: 10 }).notNull(),
  originalCents:    bigint("original_cents", { mode: "number" }).notNull(),
  notes:            varchar("notes", { length: 500 }),
  rowVersion:       int("row_version").notNull().default(0),
  createdByUserId:  int("created_by_user_id").notNull(),
  idempotencyKey:   varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:      varchar("request_hash", { length: 64 }).notNull(),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("commercial_commitments_contract_number").on(table.contractId, table.commitmentNumber),
  unique("commercial_commitments_idempotency_key").on(table.idempotencyKey),
  index("idx_ccm_client").on(table.clientId),
]);

/** ADMIN-3 — livro APPEND-ONLY do empenho (original, reforço, anulação). Valor sempre positivo; o tipo dá o sinal. */
export const commercialCommitmentMovementsTable = mysqlTable("commercial_commitment_movements", {
  id:              int("id").autoincrement().primaryKey(),
  commitmentId:    int("commitment_id").notNull(),
  clientId:        int("client_id").notNull(),
  kind:            varchar("kind", { length: 16 }).notNull(),
  amountCents:     bigint("amount_cents", { mode: "number" }).notNull(),
  occurredOn:      varchar("occurred_on", { length: 10 }).notNull(),
  reason:          varchar("reason", { length: 500 }),
  createdByUserId: int("created_by_user_id").notNull(),
  idempotencyKey:  varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:     varchar("request_hash", { length: 64 }).notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("commercial_commitment_movements_idempotency_key").on(table.idempotencyKey),
  index("idx_ccmm_commitment").on(table.commitmentId),
]);

/**
 * ADMIN-3 — faturamento por COMPETÊNCIA: registro da nota fiscal emitida FORA do sistema (o LiciGov não emite nota nem
 * calcula tributo). Bruto, retenções informadas e líquido calculado pelo servidor, em centavos. Uma nota ATIVA por
 * contrato+competência (`active_competence_key` UNIQUE, NULL quando cancelada). Faturamento consome saldo do empenho.
 */
export const commercialInvoicesTable = mysqlTable("commercial_invoices", {
  id:                    int("id").autoincrement().primaryKey(),
  clientId:              int("client_id").notNull(),
  contractId:            int("contract_id").notNull(),
  commitmentId:          int("commitment_id").notNull(),
  competence:            varchar("competence", { length: 7 }).notNull(),
  invoiceNumber:         varchar("invoice_number", { length: 64 }).notNull(),
  issuedOn:              varchar("issued_on", { length: 10 }).notNull(),
  dueOn:                 varchar("due_on", { length: 10 }),
  grossCents:            bigint("gross_cents", { mode: "number" }).notNull(),
  issCents:              bigint("iss_cents", { mode: "number" }).notNull().default(0),
  irrfCents:             bigint("irrf_cents", { mode: "number" }).notNull().default(0),
  inssCents:             bigint("inss_cents", { mode: "number" }).notNull().default(0),
  csrfCents:             bigint("csrf_cents", { mode: "number" }).notNull().default(0),
  otherWithholdingCents: bigint("other_withholding_cents", { mode: "number" }).notNull().default(0),
  netCents:              bigint("net_cents", { mode: "number" }).notNull(),
  status:                varchar("status", { length: 16 }).notNull().default("issued"),
  statusReason:          varchar("status_reason", { length: 500 }),
  activeCompetenceKey:   varchar("active_competence_key", { length: 32 }),
  /** Número da NF enquanto a nota está ATIVA (NULL quando cancelada): UNIQUE ⇒ número único entre notas ativas. */
  activeInvoiceNumberKey: varchar("active_invoice_number_key", { length: 64 }),
  rowVersion:            int("row_version").notNull().default(0),
  createdByUserId:       int("created_by_user_id").notNull(),
  updatedByUserId:       int("updated_by_user_id"),
  idempotencyKey:        varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:           varchar("request_hash", { length: 64 }).notNull(),
  correlationId:         varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:             datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:             datetime("updated_at", { mode: "string", fsp: 3 }),
}, (table) => [
  unique("commercial_invoices_active_number").on(table.activeInvoiceNumberKey),
  index("idx_cinv_number").on(table.invoiceNumber),
  unique("commercial_invoices_active_competence_key").on(table.activeCompetenceKey),
  unique("commercial_invoices_idempotency_key").on(table.idempotencyKey),
  index("idx_cinv_contract").on(table.contractId, table.competence),
  index("idx_cinv_commitment").on(table.commitmentId),
  index("idx_cinv_client").on(table.clientId),
]);

/** ADMIN-3 — recebimentos de uma nota (crédito informado pelo operador; sem integração bancária). Estorno lógico. */
export const commercialReceiptsTable = mysqlTable("commercial_receipts", {
  id:              int("id").autoincrement().primaryKey(),
  invoiceId:       int("invoice_id").notNull(),
  clientId:        int("client_id").notNull(),
  receivedOn:      varchar("received_on", { length: 10 }).notNull(),
  amountCents:     bigint("amount_cents", { mode: "number" }).notNull(),
  reference:       varchar("reference", { length: 100 }),
  status:          varchar("status", { length: 16 }).notNull().default("confirmed"),
  statusReason:    varchar("status_reason", { length: 500 }),
  createdByUserId: int("created_by_user_id").notNull(),
  updatedByUserId: int("updated_by_user_id"),
  idempotencyKey:  varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:     varchar("request_hash", { length: 64 }).notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }),
}, (table) => [
  unique("commercial_receipts_idempotency_key").on(table.idempotencyKey),
  index("idx_crc_invoice").on(table.invoiceId),
  index("idx_crc_client").on(table.clientId),
]);

export const moduleDependenciesTable = mysqlTable("module_dependencies", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  dependentCode: varchar("dependent_code", { length: 50 }).notNull().default(""),
  kind:          varchar("kind", { length: 20 }).notNull().default("domain"),
  dependsOn:     varchar("depends_on", { length: 50 }).notNull().default(""),
  required:      tinyint("required").notNull().default(1),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const moduleFeatureFlagsTable = mysqlTable("module_feature_flags", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  businessDomainCode: varchar("business_domain_code", { length: 50 }),
  featureKey:         varchar("feature_key", { length: 100 }).notNull().default(""),
  enabled:            tinyint("enabled").notNull().default(0),
  rolloutStrategy:    varchar("rollout_strategy", { length: 20 }).notNull().default("off"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const organizationFeaturesTable = mysqlTable("organization_features", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  featureKey:     varchar("feature_key", { length: 100 }).notNull().default(""),
  enabled:        tinyint("enabled").notNull().default(0),
  source:         varchar("source", { length: 50 }).notNull().default("license"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const kernelServicesTable = mysqlTable("kernel_services", {
  id:        varchar("id", { length: 20 }).notNull().primaryKey(),
  serviceId: varchar("service_id", { length: 60 }).notNull().default(""),
  name:      varchar("name", { length: 255 }).notNull().default(""),
  category:  varchar("category", { length: 30 }).notNull().default("platform"),
  active:    tinyint("active").notNull().default(1),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const domainNavigationTable = mysqlTable("domain_navigation", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  businessDomainCode: varchar("business_domain_code", { length: 50 }).notNull().default(""),
  visible:            tinyint("visible").notNull().default(1),
  sortOrder:          int("sort_order").notNull().default(0),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── Sprint 5.1 — Business Domain: Processo Licitatório ───────────────────────

export const procurementProcessesTable = mysqlTable("procurement_processes", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  processNumber:   varchar("process_number", { length: 64 }).notNull().default(""),
  object:          text("object"),
  modality:        varchar("modality", { length: 50 }).notNull().default(""),
  currentStage:    varchar("current_stage", { length: 30 }).notNull().default("NEW_PROCESS"),
  status:          varchar("status", { length: 30 }).notNull().default("rascunho"),
  startOption:     varchar("start_option", { length: 30 }).notNull().default("criar_dfd"),
  responsibleUser: int("responsible_user").notNull().default(0),
  participants:    text("participants"),
  activeCopilots:  text("active_copilots"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  /**
   * Pilot Reset B2/B3 (0313) — identidade de GERAÇÃO desacoplada do número administrativo.
   * `lineage_id` (opaco) agrupa as gerações do mesmo processo; NULL = processo de geração única ainda não
   * materializado (todas as linhas anteriores à 0313). `lifecycle_state`: active | superseded | discarded | cancelled
   * | archived. Só a geração `active` é resolvida pelos caminhos de trabalho (getProcess/listProcesses); as demais são
   * históricas e imutáveis. As colunas GERADAS garantem no banco: uma única geração ativa por linhagem e um único
   * processo ATIVO por número (comparação binária) no órgão.
   */
  lineageId:          varchar("lineage_id", { length: 24 }),
  generationNo:       int("generation_no").notNull().default(1),
  lifecycleState:     varchar("lifecycle_state", { length: 20 }).notNull().default("active"),
  lifecycleRevision:  int("lifecycle_revision").notNull().default(0),
  supersedesProcessId: varchar("supersedes_process_id", { length: 20 }),
  activeLineageKey:   varchar("active_lineage_key", { length: 24 }).generatedAlwaysAs(sql`if((\`lifecycle_state\` = 'active'),\`lineage_id\`,NULL)`, { mode: "stored" }),
  activeNumberKey:    varchar("active_number_key", { length: 64 }).generatedAlwaysAs(sql`if((\`lifecycle_state\` = 'active'),nullif(\`process_number\`,''),NULL)`, { mode: "stored" }),
}, (table) => [
  unique("uq_pp_active_lineage").on(table.organizationId, table.activeLineageKey),
  unique("uq_pp_active_number").on(table.organizationId, table.activeNumberKey),
  index("idx_pp_lineage").on(table.organizationId, table.lineageId),
]);

/**
 * Pilot Reset B2/B3 (0313) — ledger APPEND-ONLY do lifecycle do Processo Licitatório (correção de número, descarte,
 * reset por nova geração, cancelamento, arquivamento). Nunca UPDATE/DELETE pela aplicação.
 */
export const procurementProcessLifecycleEventsTable = mysqlTable("procurement_process_lifecycle_events", {
  id:                varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  lineageId:         varchar("lineage_id", { length: 24 }).notNull(),
  processId:         varchar("process_id", { length: 20 }).notNull(),
  action:            varchar("action", { length: 32 }).notNull(),
  eventType:         varchar("event_type", { length: 32 }).notNull(),
  fromState:         varchar("from_state", { length: 20 }).notNull(),
  toState:           varchar("to_state", { length: 20 }).notNull(),
  beforeJson:        text("before_json"),
  afterJson:         text("after_json"),
  reason:            text("reason").notNull(),
  actorUserId:       int("actor_user_id").notNull(),
  eligibilityDigest: varchar("eligibility_digest", { length: 64 }).notNull(),
  revisionBefore:    int("revision_before").notNull(),
  revisionAfter:     int("revision_after").notNull(),
  idempotencyKey:    varchar("idempotency_key", { length: 128 }).notNull(),
  requestHash:       varchar("request_hash", { length: 64 }).notNull(),
  resultJson:        text("result_json"),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_pple_org_idem_event").on(table.organizationId, table.idempotencyKey, table.eventType),
  index("idx_pple_lineage").on(table.organizationId, table.lineageId),
]);

export const processStagesTable = mysqlTable("process_stages", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId:     varchar("process_id", { length: 20 }).notNull(),
  stage:         varchar("stage", { length: 30 }).notNull().default("NEW_PROCESS"),
  state:         varchar("state", { length: 30 }).notNull().default(""),
  enteredAt:     varchar("entered_at", { length: 30 }).notNull().default(""),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const priceResearchTable = mysqlTable("price_research", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId:     varchar("process_id", { length: 20 }).notNull(),
  source:        varchar("source", { length: 20 }).notNull().default("manual"),
  itemCount:     int("item_count").notNull().default(0),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const priceResearchItemsTable = mysqlTable("price_research_items", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  researchId:    varchar("research_id", { length: 20 }).notNull(),
  processId:     varchar("process_id", { length: 20 }).notNull(),
  /**
   * M8 (0319) — proveniência ESTRUTURADA da cotação: `ficticia` | `declarada` | `verificada`; NULL = legado/desconhecido
   * (sem backfill). Fonte da verdade da elegibilidade institucional — ver server/domain/quoteProvenance.ts.
   * POSIÇÃO DELIBERADA (antes de supplier/value): o Drizzle emite o SET do ON DUPLICATE KEY UPDATE na ordem das colunas
   * deste objeto e o MySQL avalia as atribuições da esquerda para a direita — a regra de reimportação
   * (`provenanceOnReimportSql`) precisa ler supplier/value ANTIGOS. Fisicamente a coluna fica no fim da tabela (0319).
   */
  provenanceKind: varchar("provenance_kind", { length: 16 }),
  description:   text("description"),
  quantity:      decimal("quantity", { precision: 14, scale: 3 }).notNull().default("0"),
  unit:          varchar("unit", { length: 30 }).notNull().default("un"),
  supplier:      varchar("supplier", { length: 255 }).notNull().default(""),
  brand:         varchar("brand", { length: 255 }).notNull().default(""),
  model:         varchar("model", { length: 255 }).notNull().default(""),
  value:         decimal("value", { precision: 14, scale: 2 }).notNull().default("0"),
  observations:  text("observations"),
  source:        varchar("source", { length: 50 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const intelligentItemsTable = mysqlTable("intelligent_items", {
  id:               varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  processId:        varchar("process_id", { length: 20 }).notNull(),
  sourceResearchId: varchar("source_research_id", { length: 20 }).notNull().default(""),
  description:      text("description"),
  quantity:         decimal("quantity", { precision: 14, scale: 3 }).notNull().default("0"),
  unit:             varchar("unit", { length: 30 }).notNull().default("un"),
  averagePrice:     decimal("average_price", { precision: 14, scale: 2 }).notNull().default("0"),
  suppliers:        text("suppliers"),
  suggestedCatmat:  varchar("suggested_catmat", { length: 50 }),
  alternativeCatmat: text("alternative_catmat"),
  specifications:   text("specifications"),
  risks:            text("risks"),
  recommendations:  text("recommendations"),
  status:           varchar("status", { length: 20 }).notNull().default("pendente"),
  approvedBy:       int("approved_by"),
  // P0 piloto (0303) — estado do ENRIQUECIMENTO pós-commit (CATMAT sugerido/riscos/recomendações). A
  // materialização base é transacional e válida sozinha; o enriquecimento é degradável: pending|done|failed.
  // Default 'done' para as linhas preexistentes (foram enriquecidas inline pelo caminho legado).
  enrichmentStatus: varchar("enrichment_status", { length: 20 }).notNull().default("done"),
  // Hardening P0 (0304) — RECUPERAÇÃO DURÁVEL do enriquecimento: pending|processing|done|failed + tentativas.
  enrichmentAttempts:      int("enrichment_attempts").notNull().default(0),
  enrichmentLastAttemptAt: datetime("enrichment_last_attempt_at", { mode: "string", fsp: 3 }),
  enrichmentErrorCode:     varchar("enrichment_error_code", { length: 40 }),
  // Hardening P0 (0304) — CONVERGÊNCIA Pesquisa × Item: 'current' | 'source_changed' (cotação mudou num item
  // já decidido — decisão preservada, `pending_suppliers` guarda o conjunto novo para revisão) |
  // 'review_required' (identidade ambígua na reconciliação legado→v2 — nada fundido automaticamente).
  sourceState:       varchar("source_state", { length: 20 }).notNull().default("current"),
  sourceStateReason: varchar("source_state_reason", { length: 255 }),
  sourceChangedAt:   datetime("source_changed_at", { mode: "string", fsp: 3 }),
  pendingSuppliers:  text("pending_suppliers"),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:        datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * Hardening P0 (0304) — ALIASES DE IDENTIDADE do Item Inteligente (append-only). A identidade v2 (chave
 * lógica descrição|unidade|quantidade) difere da legada (só descrição). Em vez de migrar ids (e perder
 * lineage/decisões/catmat_decisions), a chave lógica v2 é APONTADA para o item legado canônico. Resolução
 * automática só sem ambiguidade; caso contrário, humana (`manual`). UNIQUE por (tenant, processo, chave).
 */
export const intelligentItemIdentityAliasesTable = mysqlTable("intelligent_item_identity_aliases", {
  id:             int("id").autoincrement().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId:      varchar("process_id", { length: 20 }).notNull(),
  logicalKeyHash: varchar("logical_key_hash", { length: 64 }).notNull(),
  logicalKey:     text("logical_key").notNull(),
  itemId:         varchar("item_id", { length: 20 }).notNull(),
  // auto_legacy | manual | new_item
  resolution:     varchar("resolution", { length: 20 }).notNull(),
  actorUserId:    int("actor_user_id"),
  reason:         varchar("reason", { length: 255 }),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_iitem_alias_key").on(table.organizationId, table.processId, table.logicalKeyHash),
  index("idx_iitem_alias_item").on(table.organizationId, table.itemId),
]);

export type IntelligentItemIdentityAliasRow = typeof intelligentItemIdentityAliasesTable.$inferSelect;

export const itemCatmatMatchesTable = mysqlTable("item_catmat_matches", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  itemId:             varchar("item_id", { length: 20 }).notNull(),
  catmatCode:         varchar("catmat_code", { length: 50 }).notNull().default(""),
  catmatDescription:  text("catmat_description"),
  score:              decimal("score", { precision: 5, scale: 4 }).notNull().default("0"),
  matchRank:          int("match_rank").notNull().default(0),
  decision:           varchar("decision", { length: 20 }).notNull().default("sugerido"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * PR C.2 — LEDGER IMUTÁVEL (append-only) de decisões humanas sobre sugestões
 * CATMAT/CATSER. Nunca é atualizado: a decisão vigente de um item é a última linha.
 * Registra ator, proveniência, score, justificativa, o limiar em vigor no momento,
 * correlationId e a chave de idempotência (tenant-aware). O código nunca é fabricado.
 */
export const catmatDecisionsTable = mysqlTable("catmat_decisions", {
  id:                int("id").autoincrement().primaryKey(),
  organizationId:    int("organizationId").notNull(),
  processId:         varchar("processId", { length: 20 }),
  itemId:            varchar("itemId", { length: 20 }).notNull(),
  // confirmado | rejeitado | substituido | sem_correspondencia_segura
  decision:          varchar("decision", { length: 30 }).notNull(),
  suggestionId:      varchar("suggestionId", { length: 20 }),
  catmatCode:        varchar("catmatCode", { length: 50 }),
  catmatDescription: text("catmatDescription"),
  source:            varchar("source", { length: 40 }),
  score:             decimal("score", { precision: 6, scale: 5 }),
  justification:     text("justification"),
  thresholdMinScore: decimal("thresholdMinScore", { precision: 6, scale: 5 }),
  thresholdConfigId: int("thresholdConfigId"),
  actorUserId:       int("actorUserId").notNull(),
  correlationId:     varchar("correlationId", { length: 36 }),
  idempotencyKey:    varchar("idempotencyKey", { length: 64 }),
  createdAt:         timestamp("createdAt").defaultNow().notNull(),
}, (table) => [
  unique("uq_catmat_decision_idem").on(table.organizationId, table.idempotencyKey),
  index("idx_catmat_decision_item").on(table.organizationId, table.itemId),
  index("idx_catmat_decision_process").on(table.organizationId, table.processId),
]);

export type CatmatDecisionRow = typeof catmatDecisionsTable.$inferSelect;
export type InsertCatmatDecision = typeof catmatDecisionsTable.$inferInsert;

/**
 * PR C.2B — Ledger IMUTÁVEL (append-only) de decisões institucionais de revisão/aprovação
 * documental, VERSION-AWARE. Cada decisão humana (enviar p/ revisão · aprovar · rejeitar ·
 * solicitar ajustes) fixa a VERSÃO do documento sob decisão (`documentId` = linha da versão no
 * modelo row-per-version, `documentVersion` = número da versão), o estado anterior/posterior, o
 * ator (revisor/aprovador), a justificativa (obrigatória em rejeição/devolução), correlationId e a
 * chave de idempotência (tenant-aware). NUNCA é atualizado: a decisão vigente é a última linha.
 * Aprova-se uma VERSÃO, não o documento abstratamente.
 */
export const documentReviewDecisionsTable = mysqlTable("document_review_decisions", {
  id:              int("id").autoincrement().primaryKey(),
  organizationId:  int("organizationId").notNull(),
  processId:       int("processId"),
  documentId:      int("documentId").notNull(),
  documentVersion: int("documentVersion").notNull(),
  // submit_for_review | approve | reject | request_changes
  action:          varchar("action", { length: 30 }).notNull(),
  fromState:       varchar("fromState", { length: 20 }).notNull(),
  toState:         varchar("toState", { length: 20 }).notNull(),
  actorUserId:     int("actorUserId").notNull(),
  authorUserId:    int("authorUserId"),
  justification:   text("justification"),
  correlationId:   varchar("correlationId", { length: 36 }),
  idempotencyKey:  varchar("idempotencyKey", { length: 64 }),
  createdAt:       timestamp("createdAt").defaultNow().notNull(),
}, (table) => [
  unique("uq_docreview_decision_idem").on(table.organizationId, table.idempotencyKey),
  index("idx_docreview_decision_doc").on(table.organizationId, table.documentId),
  index("idx_docreview_decision_process").on(table.organizationId, table.processId),
]);

export type DocumentReviewDecisionRow = typeof documentReviewDecisionsTable.$inferSelect;
export type InsertDocumentReviewDecision = typeof documentReviewDecisionsTable.$inferInsert;

/**
 * PR C.2 — CONFIGURAÇÃO INSTITUCIONAL VERSIONADA do limiar de confiança CATMAT/CATSER
 * (fail-closed). Tenant-aware, com ator, vigência, versão e lineage. NENHUM valor é
 * semeado: sem linha ativa, o domínio permanece fail-closed (`threshold_not_configured`).
 * O VALOR é decisão institucional humana (definido em runtime por papel autorizado),
 * nunca escolhido pelo código.
 */
export const catmatThresholdConfigTable = mysqlTable("catmat_threshold_config", {
  id:             int("id").autoincrement().primaryKey(),
  organizationId: int("organizationId").notNull(),
  minScore:       decimal("minScore", { precision: 6, scale: 5 }).notNull(),
  version:        int("version").notNull().default(1),
  active:         tinyint("active").notNull().default(1),
  reason:         varchar("reason", { length: 500 }),
  actorUserId:    int("actorUserId").notNull(),
  correlationId:  varchar("correlationId", { length: 36 }),
  effectiveFrom:  timestamp("effectiveFrom").defaultNow().notNull(),
  createdAt:      timestamp("createdAt").defaultNow().notNull(),
}, (table) => [
  unique("uq_catmat_threshold_active").on(table.organizationId, table.active, table.version),
  index("idx_catmat_threshold_org").on(table.organizationId, table.active),
]);

export type CatmatThresholdConfigRow = typeof catmatThresholdConfigTable.$inferSelect;
export type InsertCatmatThresholdConfig = typeof catmatThresholdConfigTable.$inferInsert;

export const itemRecommendationsTable = mysqlTable("item_recommendations", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  itemId:         varchar("item_id", { length: 20 }).notNull(),
  recType:        varchar("rec_type", { length: 30 }).notNull().default("catmat"),
  summary:        text("summary"),
  reasoning:      text("reasoning"),
  explainability: text("explainability"),
  provenance:     varchar("provenance", { length: 100 }).notNull().default("kernel"),
  confidence:     decimal("confidence", { precision: 5, scale: 4 }).notNull().default("0.5"),
  accepted:       tinyint("accepted"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const itemRisksTable = mysqlTable("item_risks", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  itemId:         varchar("item_id", { length: 20 }).notNull(),
  riskType:       varchar("risk_type", { length: 40 }).notNull().default("inconsistencia"),
  severity:       varchar("severity", { length: 20 }).notNull().default("medio"),
  description:    text("description"),
  explanation:    text("explanation"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const itemHistoryTable = mysqlTable("item_history", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId:      varchar("process_id", { length: 20 }).notNull(),
  itemId:         varchar("item_id", { length: 20 }).notNull().default(""),
  object:         text("object"),
  year:           int("year").notNull().default(0),
  winningSupplier: varchar("winning_supplier", { length: 255 }).notNull().default(""),
  homologatedPrice: decimal("homologated_price", { precision: 14, scale: 2 }).notNull().default("0"),
  catmatUsed:     varchar("catmat_used", { length: 50 }).notNull().default(""),
  outcome:        varchar("outcome", { length: 30 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const processTimelineTable = mysqlTable("process_timeline", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId:      varchar("process_id", { length: 20 }).notNull(),
  eventOrder:     int("event_order").notNull().default(0),
  eventType:      varchar("event_type", { length: 40 }).notNull().default("change"),
  actor:          varchar("actor", { length: 100 }).notNull().default("system"),
  summary:        text("summary"),
  refId:          varchar("ref_id", { length: 40 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const generatedDocumentsTable = mysqlTable("generated_documents", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  processId:         varchar("process_id", { length: 20 }).notNull(),
  kind:              varchar("kind", { length: 20 }).notNull().default("etp"),
  title:             varchar("title", { length: 500 }).notNull().default(""),
  // P0 piloto (0303) — LONGTEXT (antes TEXT, 64 KB): um DFD/ETP/TR IMPORTADO real pode exceder 64 KB.
  // Alargamento de tipo, sem perda de dados. official_documents.content já é LONGTEXT.
  content:           longtext("content"),
  status:            varchar("status", { length: 20 }).notNull().default("rascunho"),
  sources:           text("sources"),
  modality:          varchar("modality", { length: 40 }),
  form:              varchar("form", { length: 20 }),
  platform:          varchar("platform", { length: 40 }),
  legalJustification: text("legal_justification"),
  // PR-09 / R5 (0311) — parâmetros INSTITUCIONAIS complementares do Edital (critério de julgamento e regime
  // de execução), persistidos junto de modality/form/platform no rascunho canônico (tenant-scoped pela linha).
  // Texto livre bounded (o repositório não define lista fechada; espelha o legado edital_parameters
  // varchar(100)). Nullable SEM default: NULL = "requer revisão" (nunca um valor inferido/backfill).
  judgmentCriterion: varchar("judgment_criterion", { length: 100 }),
  executionRegime:   varchar("execution_regime", { length: 100 }),
  // C.4B.1 — autor do rascunho (quem gerou/originou o conteúdo). Aditivo/nullable: rascunhos
  // anteriores à migração ficam sem autor conhecido. Base para a segregação de deveres na
  // promoção (revisor/emissor ≠ autor) e para a auditoria da emissão oficial.
  authorUserId:      int("author_user_id"),
  // C.4B.3A — último HUMANO responsável por uma alteração MATERIAL do conteúdo atual (edição manual ou
  // regeneração por IA solicitada por humano). Base, junto do originador (`authorUserId`), da segregação
  // de deveres na emissão (emissor ≠ originador E emissor ≠ último ator substantivo). Nullable.
  lastSubstantiveActorUserId: int("last_substantive_actor_user_id"),
  lastSubstantiveAt:          datetime("last_substantive_at", { mode: "string", fsp: 3 }),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:         datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * C.4B.3A — Ledger IMUTÁVEL (append-only) das ALTERAÇÕES MATERIAIS do rascunho canônico
 * (`generated_documents`): edição manual humana, regeneração por IA solicitada por humano e edição
 * manual de DFD. Prova de proveniência: quem alterou, de qual conteúdo para qual conteúdo. Guarda o
 * CONTEÚDO ANTERIOR (`previous_content`) — o hash sozinho não permite reconstrução/diff forense; o
 * novo conteúdo é a working copy vigente e será o `previous_content` da próxima alteração. NÃO acopla à
 * tabela legada `documents` (IDs int) — chaves canônicas string. Idempotente por (organization_id,
 * idempotency_key). NUNCA atualizado após inserido. NÃO persiste chain-of-thought.
 */
export const generatedDocumentEditsTable = mysqlTable("generated_document_edits", {
  id:                  int("id").autoincrement().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  processId:           varchar("process_id", { length: 20 }).notNull(),
  generatedDocumentId: varchar("generated_document_id", { length: 20 }).notNull(),
  kind:                varchar("kind", { length: 20 }).notNull(),
  actorUserId:         int("actor_user_id").notNull(),
  previousContentHash: varchar("previous_content_hash", { length: 64 }).notNull().default(""),
  newContentHash:      varchar("new_content_hash", { length: 64 }).notNull(),
  previousContent:     longtext("previous_content"),
  operation:           varchar("operation", { length: 30 }).notNull(),
  reason:              text("reason"),
  correlationId:       varchar("correlation_id", { length: 64 }).notNull().default(""),
  idempotencyKey:      varchar("idempotency_key", { length: 64 }).notNull(),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_generated_document_edits_idem").on(table.organizationId, table.idempotencyKey),
  index("idx_generated_document_edits_scope").on(table.organizationId, table.processId, table.kind, table.createdAt),
]);

/**
 * Contexto Canônico da Contratação (0305) — ledger APPEND-ONLY de AFIRMAÇÕES de fato sobre um processo
 * (unidade demandante, responsável, planejamento, itens da contratação e plannedQuantity), cada uma com
 * PROVENIÊNCIA (fonte/versão/estado/ator/base). O contexto é RESOLVIDO a partir destas afirmações + projeções
 * do Processo/Organização/Itens (nada duplicado). Nunca atualizado/removido: histórico e replay. Idempotente
 * por (organization_id, dedup_key) — mesmo fato da mesma versão de fonte não duplica. Tenant-scoped.
 */
export const procurementContextFactsTable = mysqlTable("procurement_context_facts", {
  id:              int("id").autoincrement().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  processId:       varchar("process_id", { length: 20 }).notNull(),
  path:            varchar("path", { length: 120 }).notNull(),
  valueJson:       text("value_json"),
  valueHash:       varchar("value_hash", { length: 16 }).notNull(),
  sourceType:      varchar("source_type", { length: 30 }).notNull(),
  sourceId:        varchar("source_id", { length: 64 }).notNull(),
  sourceVersion:   varchar("source_version", { length: 64 }).notNull(),
  status:          varchar("status", { length: 20 }).notNull(),
  actorUserId:     int("actor_user_id"),
  basisValueHash:  varchar("basis_value_hash", { length: 16 }),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  dedupKey:        varchar("dedup_key", { length: 64 }).notNull(),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_procurement_context_facts_dedup").on(table.organizationId, table.dedupKey),
  index("idx_procurement_context_facts_scope").on(table.organizationId, table.processId, table.id),
]);

export type ProcurementContextFactRow = typeof procurementContextFactsTable.$inferSelect;

// ─── Itens da Contratação (0306) — Item Canônico, Lote, vínculos de fonte e ledger de eventos ─────────
// Item Canônico = entidade com id ESTÁVEL (identidade ≠ fingerprint ≠ lote). A quantidade PREVISTA NÃO
// tem coluna aqui: vive no ledger procurement_context_facts (items.<id>.plannedQuantity) — fonte única.
export const procurementLotsTable = mysqlTable("procurement_lots", {
  id: varchar("id", { length: 24 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId: varchar("process_id", { length: 20 }).notNull(),
  code: varchar("code", { length: 40 }).notNull(),
  codeKey: varchar("code_key", { length: 40 }).notNull(),
  name: varchar("name", { length: 200 }).notNull(),
  description: text("description"),
  ordinal: int("ordinal").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  revision: int("revision").notNull().default(1),
  createdBy: int("created_by").notNull(),
  updatedBy: int("updated_by").notNull(),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt: datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_procurement_lots_code").on(table.organizationId, table.processId, table.codeKey),
  index("idx_procurement_lots_scope").on(table.organizationId, table.processId, table.ordinal),
]);
export type ProcurementLotRow = typeof procurementLotsTable.$inferSelect;

export const procurementItemsTable = mysqlTable("procurement_items", {
  id: varchar("id", { length: 24 }).primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId: varchar("process_id", { length: 20 }).notNull(),
  description: text("description").notNull(),
  unit: varchar("unit", { length: 30 }).notNull(),
  lotId: varchar("lot_id", { length: 24 }),
  ordinal: int("ordinal").notNull(),
  status: varchar("status", { length: 20 }).notNull().default("active"),
  fingerprint: varchar("fingerprint", { length: 16 }).notNull(),
  origin: varchar("origin", { length: 20 }).notNull(),
  provenanceJson: text("provenance_json").notNull(),
  withdrawnReason: varchar("withdrawn_reason", { length: 500 }),
  revision: int("revision").notNull().default(1),
  createdBy: int("created_by").notNull(),
  updatedBy: int("updated_by").notNull(),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt: datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_procurement_items_scope").on(table.organizationId, table.processId, table.ordinal),
  index("idx_procurement_items_fingerprint").on(table.organizationId, table.processId, table.fingerprint),
]);
export type ProcurementItemRow = typeof procurementItemsTable.$inferSelect;

export const procurementItemSourceLinksTable = mysqlTable("procurement_item_source_links", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId: varchar("process_id", { length: 20 }).notNull(),
  itemId: varchar("item_id", { length: 24 }).notNull(),
  sourceType: varchar("source_type", { length: 30 }).notNull(),
  sourceId: varchar("source_id", { length: 64 }).notNull(),
  sourceItemKey: varchar("source_item_key", { length: 64 }).notNull(),
  sourceDigest: varchar("source_digest", { length: 32 }).notNull(),
  sourceQuantity: decimal("source_quantity", { precision: 14, scale: 3 }),
  sourceDescription: text("source_description").notNull(),
  sourceUnit: varchar("source_unit", { length: 30 }).notNull(),
  sourceLotCode: varchar("source_lot_code", { length: 40 }),
  createdBy: int("created_by").notNull(),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_pitem_links_source").on(table.organizationId, table.processId, table.sourceType, table.sourceId, table.sourceItemKey),
  index("idx_pitem_links_item").on(table.organizationId, table.processId, table.itemId),
]);
export type ProcurementItemSourceLinkRow = typeof procurementItemSourceLinksTable.$inferSelect;

export const procurementItemEventsTable = mysqlTable("procurement_item_events", {
  id: int("id").autoincrement().primaryKey(),
  organizationId: int("organization_id").notNull(),
  processId: varchar("process_id", { length: 20 }).notNull(),
  itemId: varchar("item_id", { length: 24 }),
  lotId: varchar("lot_id", { length: 24 }),
  eventType: varchar("event_type", { length: 50 }).notNull(),
  actorUserId: int("actor_user_id").notNull(),
  beforeHash: varchar("before_hash", { length: 16 }),
  afterHash: varchar("after_hash", { length: 16 }),
  source: varchar("source", { length: 40 }),
  reason: varchar("reason", { length: 500 }),
  detailsJson: text("details_json"),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt: datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_pitem_events_scope").on(table.organizationId, table.processId, table.id),
]);
export type ProcurementItemEventRow = typeof procurementItemEventsTable.$inferSelect;

export type GeneratedDocumentEditRow = typeof generatedDocumentEditsTable.$inferSelect;
export type InsertGeneratedDocumentEdit = typeof generatedDocumentEditsTable.$inferInsert;

// ─── Kernel — Institutional Request Engine ───────────────────────────────────

export const institutionalRequestsTable = mysqlTable("institutional_requests", {
  id:                  varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:      int("organization_id").notNull(),
  sourceDomain:        varchar("source_domain", { length: 50 }).notNull().default(""),
  destinationDomain:   varchar("destination_domain", { length: 50 }).notNull().default(""),
  requestType:         varchar("request_type", { length: 40 }).notNull().default("INFORMATION_REQUEST"),
  referenceProcessId:  varchar("reference_process_id", { length: 20 }).notNull().default(""),
  referenceDocumentId: varchar("reference_document_id", { length: 20 }).notNull().default(""),
  title:               varchar("title", { length: 500 }).notNull().default(""),
  description:         text("description"),
  priority:            varchar("priority", { length: 20 }).notNull().default("media"),
  status:              varchar("status", { length: 30 }).notNull().default("NEW"),
  requestedBy:         int("requested_by").notNull().default(0),
  assignedTo:          int("assigned_to"),
  correlationId:       varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:           datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:           datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const institutionalResponsesTable = mysqlTable("institutional_responses", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  requestId:         varchar("request_id", { length: 20 }).notNull(),
  responder:         int("responder").notNull().default(0),
  responseType:      varchar("response_type", { length: 30 }).notNull().default("informacao"),
  responseStatus:    varchar("response_status", { length: 30 }).notNull().default("concluido"),
  comments:          text("comments"),
  attachedDocuments: text("attached_documents"),
  signed:            tinyint("signed").notNull().default(0),
  signatureMethod:   varchar("signature_method", { length: 30 }),
  signedAt:          varchar("signed_at", { length: 30 }),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const requestAssignmentsTable = mysqlTable("request_assignments", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  requestId:     varchar("request_id", { length: 20 }).notNull(),
  userId:        int("user_id"),
  sector:        varchar("sector", { length: 100 }).notNull().default(""),
  queue:         varchar("queue", { length: 100 }).notNull().default("geral"),
  priority:      varchar("priority", { length: 20 }).notNull().default("media"),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const requestTimelinesTable = mysqlTable("request_timelines", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  requestId:     varchar("request_id", { length: 20 }).notNull(),
  eventOrder:    int("event_order").notNull().default(0),
  eventType:     varchar("event_type", { length: 40 }).notNull().default("created"),
  actor:         varchar("actor", { length: 100 }).notNull().default("system"),
  summary:       text("summary"),
  refId:         varchar("ref_id", { length: 40 }).notNull().default(""),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const requestNotificationsTable = mysqlTable("request_notifications", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  requestId:     varchar("request_id", { length: 20 }).notNull(),
  recipientUser: int("recipient_user").notNull().default(0),
  channel:       varchar("channel", { length: 20 }).notNull().default("sistema"),
  title:         varchar("title", { length: 500 }).notNull().default(""),
  message:       text("message"),
  status:        varchar("status", { length: 20 }).notNull().default("pendente"),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const documentReferencesTable = mysqlTable("document_references", {
  id:            varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  requestId:     varchar("request_id", { length: 20 }).notNull(),
  originDomain:  varchar("origin_domain", { length: 50 }).notNull().default(""),
  documentId:    varchar("document_id", { length: 20 }).notNull().default(""),
  version:       int("version").notNull().default(1),
  snapshot:      varchar("snapshot", { length: 64 }).notNull().default(""),
  title:         varchar("title", { length: 500 }).notNull().default(""),
  correlationId: varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:     datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── FASE 5 — Business Domain: Parecer Jurídico ──────────────────────────────
// Domínio workspace-cêntrico que consome solicitações do Institutional Request
// Engine e devolve o parecer à origem. Nomes namespaced para não colidir com o
// módulo legado `legal_opinions` (LLM standalone). Multi-tenant, replay-safe.

export const legalOpinionWorkspacesTable = mysqlTable("legal_opinion_workspaces", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  requestId:         varchar("request_id", { length: 20 }).notNull(),
  sourceDomain:      varchar("source_domain", { length: 50 }).notNull().default(""),
  referenceProcessId: varchar("reference_process_id", { length: 64 }).notNull().default(""),
  requestType:       varchar("request_type", { length: 50 }).notNull().default(""),
  currentStage:      varchar("current_stage", { length: 30 }).notNull().default("INBOX"),
  status:            varchar("status", { length: 30 }).notNull().default("na_caixa"),
  assignedLawyer:    int("assigned_lawyer"),
  responsibleSector: varchar("responsible_sector", { length: 120 }).notNull().default(""),
  priority:          varchar("priority", { length: 20 }).notNull().default("media"),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:         datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalOpinionDraftsTable = mysqlTable("legal_opinion_drafts", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  workspaceId:     varchar("workspace_id", { length: 20 }).notNull(),
  requestId:       varchar("request_id", { length: 20 }).notNull(),
  opinionType:     varchar("opinion_type", { length: 40 }).notNull().default("LEGAL_OPINION_INITIAL"),
  report:          text("report"),
  foundation:      text("foundation"),
  conclusion:      text("conclusion"),
  conclusionType:  varchar("conclusion_type", { length: 30 }),
  recommendations: text("recommendations"),
  reservations:    text("reservations"),
  attachments:     text("attachments"),
  status:          varchar("status", { length: 20 }).notNull().default("rascunho"),
  version:         int("version").notNull().default(1),
  signed:          int("signed").notNull().default(0),
  signatureMethod: varchar("signature_method", { length: 30 }),
  signedBy:        int("signed_by"),
  signedAt:        varchar("signed_at", { length: 40 }),
  author:          int("author").notNull().default(0),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalOpinionVersionsTable = mysqlTable("legal_opinion_versions", {
  id:             varchar("id", { length: 32 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  draftId:        varchar("draft_id", { length: 20 }).notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  version:        int("version").notNull().default(1),
  contentHash:    varchar("content_hash", { length: 64 }).notNull().default(""),
  snapshot:       text("snapshot"),
  author:         int("author").notNull().default(0),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalOpinionTemplatesTable = mysqlTable("legal_opinion_templates", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  name:           varchar("name", { length: 255 }).notNull().default(""),
  opinionType:    varchar("opinion_type", { length: 40 }).notNull().default("LEGAL_OPINION_INITIAL"),
  reportTemplate: text("report_template"),
  foundationTemplate: text("foundation_template"),
  conclusionTemplate: text("conclusion_template"),
  active:         int("active").notNull().default(1),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const legalOpinionHistoryTable = mysqlTable("legal_opinion_history", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  eventOrder:     int("event_order").notNull().default(0),
  eventType:      varchar("event_type", { length: 50 }).notNull().default(""),
  actor:          varchar("actor", { length: 60 }).notNull().default(""),
  summary:        text("summary"),
  refId:          varchar("ref_id", { length: 64 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const lawyerAssignmentsTable = mysqlTable("lawyer_assignments", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  requestId:      varchar("request_id", { length: 20 }).notNull(),
  lawyerId:       int("lawyer_id"),
  sector:         varchar("sector", { length: 120 }).notNull().default(""),
  priority:       varchar("priority", { length: 20 }).notNull().default("media"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  assignedAt:     datetime("assigned_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── FASE 5 — Business Domain: Contratação Direta ────────────────────────────
// Domínio workspace-cêntrico (Dispensa/Inexigibilidade) que reutiliza Price
// Research, Institutional Request Engine e Parecer Jurídico. Nomes namespaced
// para não colidir com o módulo legado `direct_contracts`. Multi-tenant.

export const directProcurementWorkspacesTable = mysqlTable("direct_procurement_workspaces", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  processNumber:   varchar("process_number", { length: 60 }).notNull().default(""),
  object:          text("object"),
  procurementType: varchar("procurement_type", { length: 30 }).notNull().default("dispensa"),
  procedureType:   varchar("procedure_type", { length: 20 }).notNull().default("indefinido"),
  legalBasis:      varchar("legal_basis", { length: 255 }).notNull().default(""),
  startOption:     varchar("start_option", { length: 30 }).notNull().default("criar_dfd"),
  currentStage:    varchar("current_stage", { length: 30 }).notNull().default("NEW"),
  status:          varchar("status", { length: 30 }).notNull().default("rascunho"),
  responsibleUser: int("responsible_user").notNull().default(0),
  participants:    text("participants"),
  activeCopilots:  text("active_copilots"),
  flags:           text("flags"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * PROMPT 15 (0321) — REGISTRO DE IDENTIDADE do sujeito de contratação. Processo Licitatório e Contratação Direta gravam
 * nas MESMAS tabelas compartilhadas (`price_research`, itens, Itens Inteligentes, contexto, documentos, ingestão…) chaveadas
 * por `process_id`, e o id não carrega o domínio. A PK GLOBAL em `subject_id` garante no banco que um id pertence a UM único
 * domínio/órgão: a criação registra na MESMA transação (`registration = created`); o legado é classificado por reconciliação
 * explícita (`demonstrated` com `evidence`, ou `ambiguous`/`conflicting` com `subject_kind`/`organization_id` NULL —
 * bloqueados, nunca presumidos). Nunca UPDATE/DELETE pela aplicação. Ver server/domain/contractingSubject.ts.
 */
export const contractingSubjectsTable = mysqlTable("contracting_subjects", {
  subjectId:      varchar("subject_id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id"),
  subjectKind:    varchar("subject_kind", { length: 16 }),
  registration:   varchar("registration", { length: 16 }).notNull(),
  evidence:       varchar("evidence", { length: 24 }),
  detail:         varchar("detail", { length: 255 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_contracting_subjects_org_kind").on(table.organizationId, table.subjectKind),
]);

export const directProcurementProceduresTable = mysqlTable("direct_procurement_procedures", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  procedureType:  varchar("procedure_type", { length: 20 }).notNull().default("eletronico"),
  platform:       varchar("platform", { length: 30 }),
  receiptMethod:  varchar("receipt_method", { length: 30 }),
  instructions:   text("instructions"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const proposalCollectionsTable = mysqlTable("proposal_collections", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  workspaceId:     varchar("workspace_id", { length: 20 }).notNull(),
  supplierName:    varchar("supplier_name", { length: 255 }).notNull().default(""),
  supplierDocument: varchar("supplier_document", { length: 40 }).notNull().default(""),
  proposalValue:   decimal("proposal_value", { precision: 15, scale: 2 }).notNull().default("0"),
  protocol:        varchar("protocol", { length: 120 }).notNull().default(""),
  receivedVia:     varchar("received_via", { length: 30 }).notNull().default("protocolo"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const proposalDocumentsTable = mysqlTable("proposal_documents", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  proposalId:        varchar("proposal_id", { length: 20 }).notNull(),
  workspaceId:       varchar("workspace_id", { length: 20 }).notNull(),
  kind:              varchar("kind", { length: 30 }).notNull().default("proposta_pdf"),
  title:             varchar("title", { length: 500 }).notNull().default(""),
  documentReference: varchar("document_reference", { length: 500 }).notNull().default(""),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const contractJustificationsTable = mysqlTable("contract_justifications", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  workspaceId:     varchar("workspace_id", { length: 20 }).notNull(),
  need:            text("need"),
  publicInterest:  text("public_interest"),
  motivation:      text("motivation"),
  legalFoundation: text("legal_foundation"),
  benefits:        text("benefits"),
  alternatives:    text("alternatives"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const priceJustificationsTable = mysqlTable("price_justifications", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  workspaceId:        varchar("workspace_id", { length: 20 }).notNull(),
  source:             varchar("source", { length: 20 }).notNull().default("pesquisa"),
  justification:      text("justification"),
  referenceValue:     decimal("reference_value", { precision: 15, scale: 2 }).notNull().default("0"),
  researchId:         varchar("research_id", { length: 20 }).notNull().default(""),
  documentReferences: text("document_references"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const requiredDocumentsTable = mysqlTable("required_documents", {
  id:                varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:    int("organization_id").notNull(),
  workspaceId:       varchar("workspace_id", { length: 20 }).notNull(),
  name:              varchar("name", { length: 500 }).notNull().default(""),
  required:          int("required").notNull().default(1),
  status:            varchar("status", { length: 20 }).notNull().default("pendente"),
  documentReference: varchar("document_reference", { length: 500 }).notNull().default(""),
  correlationId:     varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:         datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  // R7 / PR-16 (SEM-020, 0314) — evidência REAL do anexo (upload S3 pelo servidor) e de quem validou.
  contentHash:       varchar("content_hash", { length: 64 }).notNull().default(""),
  sizeBytes:         int("size_bytes").notNull().default(0),
  mimeType:          varchar("mime_type", { length: 120 }).notNull().default(""),
  attachedBy:        int("attached_by"),
  attachedAt:        datetime("attached_at", { mode: "string", fsp: 3 }),
  validatedBy:       int("validated_by"),
  validatedAt:       datetime("validated_at", { mode: "string", fsp: 3 }),
});

export const ratificationsTable = mysqlTable("ratifications", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  responsible:    int("responsible").notNull().default(0),
  decision:       varchar("decision", { length: 30 }).notNull().default("ratificado"),
  justification:  text("justification"),
  evidence:       text("evidence"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  ratifiedAt:     datetime("ratified_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * R4 / PR-07 (SEM-004) — ledger APPEND-ONLY de decisões institucionais (0312). Separa quem DECIDIU (autoridade
 * declarada no ato) de quem REGISTROU (usuário autenticado). Revisão monotônica por assunto (UNIQUE) + superação
 * explícita; idempotência por (órgão, chave). Nunca UPDATE/DELETE pela aplicação. Competência jurídica NÃO validada
 * (`authority_validation` = NOT_VALIDATED_POLICY_PENDING até a política da R4.2).
 */
export const institutionalDecisionsTable = mysqlTable("institutional_decisions", {
  id:                   varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:       int("organization_id").notNull(),
  subjectType:          varchar("subject_type", { length: 48 }).notNull(),
  subjectId:            varchar("subject_id", { length: 64 }).notNull(),
  decisionType:         varchar("decision_type", { length: 48 }).notNull(),
  outcome:              varchar("outcome", { length: 48 }).notNull(),
  revision:             int("revision").notNull(),
  supersedesDecisionId: varchar("supersedes_decision_id", { length: 24 }),
  decidedByName:        varchar("decided_by_name", { length: 255 }).notNull(),
  decidedByRole:        varchar("decided_by_role", { length: 255 }).notNull(),
  decidedByUserId:      int("decided_by_user_id"),
  decidedAt:            varchar("decided_at", { length: 10 }).notNull(),
  basisReference:       varchar("basis_reference", { length: 500 }).notNull(),
  reason:               text("reason").notNull(),
  evidence:             text("evidence"),
  recordedByUserId:     int("recorded_by_user_id").notNull(),
  authorityValidation:  varchar("authority_validation", { length: 40 }).notNull().default("NOT_VALIDATED_POLICY_PENDING"),
  correlationId:        varchar("correlation_id", { length: 64 }).notNull().default(""),
  idempotencyKey:       varchar("idempotency_key", { length: 128 }).notNull(),
  requestHash:          varchar("request_hash", { length: 64 }).notNull(),
  recordedAt:           datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_idc_subject_revision").on(table.organizationId, table.subjectType, table.subjectId, table.revision),
  unique("uq_idc_org_idempotency").on(table.organizationId, table.idempotencyKey),
]);

export const generatedPublicationsTable = mysqlTable("generated_publications", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  workspaceId:    varchar("workspace_id", { length: 20 }).notNull(),
  kind:           varchar("kind", { length: 30 }).notNull().default("aviso"),
  title:          varchar("title", { length: 500 }).notNull().default(""),
  content:        text("content"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── FASE 5 — Business Domain: Contratos e Instrumentos Contratuais ──────────
// Foco EXCLUSIVO: engenharia documental contratual (não ERP). Nomes namespaced
// para não colidir com o módulo legado `contracts`/`contract_documents`/
// `contract_apostilles`. Multi-tenant, replay-safe.

export const contractWorkspacesTable = mysqlTable("contract_workspaces", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  originType:     varchar("origin_type", { length: 30 }).notNull().default("externo"),
  originProcess:  varchar("origin_process", { length: 64 }).notNull().default(""),
  contractNumber: varchar("contract_number", { length: 80 }).notNull().default(""),
  contractor:     varchar("contractor", { length: 255 }).notNull().default(""),
  object:         text("object"),
  value:          decimal("value", { precision: 15, scale: 2 }).notNull().default("0"),
  term:           varchar("term", { length: 255 }).notNull().default(""),
  status:         varchar("status", { length: 30 }).notNull().default("minuta"),
  manager:        varchar("manager", { length: 255 }).notNull().default(""),
  inspector:      varchar("inspector", { length: 255 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  /** Usuário responsável pela criação (0286). NULL em workspaces anteriores à coluna. */
  createdBy:      int("created_by"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:      datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  /**
   * R3 / PR-06 (0310) — número oficial NORMALIZADO (só trim das pontas), coluna GERADA pelo banco (STORED, colação
   * binária utf8mb4_bin, NULL quando o número é vazio). Nunca gravada pela aplicação: acompanha `contract_number` em
   * QUALQUER escrita (criação, edição, upsert legado). Índice NÃO único: a unicidade "por órgão, qualquer origem" é a
   * decisão humana pendente CONTRACT_NUMBER_SCOPE (HD-15) — ver drizzle/policy-pending/. Hoje só alimenta a
   * observabilidade de colisão entre origens.
   */
  normalizedNumber: varchar("normalized_number", { length: 80 }).generatedAlwaysAs(sql`nullif(trim(\`contract_number\`),'')`, { mode: "stored" }),
}, (table) => [
  index("idx_ctw_org_normalized_number").on(table.organizationId, table.normalizedNumber),
]);

export const contractWsDocumentsTable = mysqlTable("contract_ws_documents", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  contractId:     varchar("contract_id", { length: 20 }).notNull(),
  kind:           varchar("kind", { length: 30 }).notNull().default("contrato"),
  title:          varchar("title", { length: 500 }).notNull().default(""),
  content:        text("content"),
  refId:          varchar("ref_id", { length: 64 }).notNull().default(""),
  metadata:       text("metadata"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const contractAddendaTable = mysqlTable("contract_addenda", {
  id:                   varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:       int("organization_id").notNull(),
  contractId:           varchar("contract_id", { length: 20 }).notNull(),
  addendumType:         varchar("addendum_type", { length: 20 }).notNull().default("prazo"),
  sequence:             int("sequence").notNull().default(1),
  justification:        text("justification"),
  newValue:             decimal("new_value", { precision: 15, scale: 2 }).notNull().default("0"),
  newTerm:              varchar("new_term", { length: 255 }).notNull().default(""),
  status:               varchar("status", { length: 30 }).notNull().default("solicitado"),
  requestOrigin:        varchar("request_origin", { length: 30 }).notNull().default("contract_workspace"),
  documentReference:    varchar("document_reference", { length: 500 }).notNull().default(""),
  legalOpinionRequestId: varchar("legal_opinion_request_id", { length: 20 }).notNull().default(""),
  correlationId:        varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:            datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:            datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const contractWsApostillesTable = mysqlTable("contract_ws_apostilles", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  contractId:     varchar("contract_id", { length: 20 }).notNull(),
  kind:           varchar("kind", { length: 20 }).notNull().default("reajuste"),
  sequence:       int("sequence").notNull().default(1),
  description:    text("description"),
  newValue:       decimal("new_value", { precision: 15, scale: 2 }).notNull().default("0"),
  newManager:     varchar("new_manager", { length: 255 }).notNull().default(""),
  newInspector:   varchar("new_inspector", { length: 255 }).notNull().default(""),
  documentReference: varchar("document_reference", { length: 500 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const contractOccurrencesTable = mysqlTable("contract_occurrences", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  contractId:     varchar("contract_id", { length: 20 }).notNull(),
  description:    text("description"),
  occurredOn:     varchar("occurred_on", { length: 40 }).notNull().default(""),
  attachments:    text("attachments"),
  notes:          text("notes"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const importedContractsTable = mysqlTable("imported_contracts", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  contractId:     varchar("contract_id", { length: 20 }).notNull().default(""),
  source:         varchar("source", { length: 10 }).notNull().default("pdf"),
  rawTextHash:    varchar("raw_text_hash", { length: 64 }).notNull().default(""),
  extracted:      text("extracted"),
  confidence:     decimal("confidence", { precision: 5, scale: 2 }).notNull().default("0"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const contractTemplatesTable = mysqlTable("contract_templates", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  name:           varchar("name", { length: 255 }).notNull().default(""),
  kind:           varchar("kind", { length: 30 }).notNull().default("contrato"),
  body:           text("body"),
  active:         int("active").notNull().default(1),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── FASE 5 — Business Domain 5: Centro de Operações do Departamento ─────────
// Consolida (por referência, sem duplicar) os Business Domains. Só possui dados
// próprios para o que NÃO existe nos domínios: registros legados/manuais, eventos
// de calendário, marcos externos, timeline operacional, publicações e config.

export const operationRecordsTable = mysqlTable("operation_records", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  recordType:      varchar("record_type", { length: 40 }).notNull().default("outro"),
  origin:          varchar("origin", { length: 10 }).notNull().default("externa"),
  number:          varchar("number", { length: 80 }).notNull().default(""),
  object:          text("object"),
  modality:        varchar("modality", { length: 60 }).notNull().default(""),
  currentStage:    varchar("current_stage", { length: 60 }).notNull().default(""),
  responsible:     int("responsible"),
  referenceType:   varchar("reference_type", { length: 40 }).notNull().default(""),
  referenceId:     varchar("reference_id", { length: 64 }).notNull().default(""),
  documentReferences: text("document_references"),
  notes:           text("notes"),
  eventDate:       varchar("event_date", { length: 10 }).notNull().default(""),
  eventEndDate:    varchar("event_end_date", { length: 10 }).notNull().default(""),
  eventTime:       varchar("event_time", { length: 5 }).notNull().default(""),
  // Ciclo de vida operacional (0309): 'active' | 'completed'. Concluir não apaga agenda nem eventos.
  lifecycleStatus: varchar("lifecycle_status", { length: 12 }).notNull().default("active"),
  completedAt:     datetime("completed_at", { mode: "string", fsp: 3 }),
  completedBy:     int("completed_by"),
  completionReason: text("completion_reason"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const operationalEventsTable = mysqlTable("operational_events", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  eventType:       varchar("event_type", { length: 40 }).notNull().default("manual"),
  title:           varchar("title", { length: 500 }).notNull().default(""),
  eventDate:       varchar("event_date", { length: 10 }).notNull().default(""),
  eventTime:       varchar("event_time", { length: 5 }).notNull().default(""),
  referenceType:   varchar("reference_type", { length: 40 }).notNull().default(""),
  referenceId:     varchar("reference_id", { length: 64 }).notNull().default(""),
  autoGenerated:   int("auto_generated").notNull().default(0),
  alertOffsetDays: int("alert_offset_days").notNull().default(0),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const operationalMilestonesTable = mysqlTable("operational_milestones", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  referenceType:   varchar("reference_type", { length: 40 }).notNull().default(""),
  referenceId:     varchar("reference_id", { length: 64 }).notNull().default(""),
  milestoneType:   varchar("milestone_type", { length: 30 }).notNull().default("outro"),
  date:            varchar("date", { length: 10 }).notNull().default(""),
  time:            varchar("time", { length: 5 }).notNull().default(""),
  result:          varchar("result", { length: 255 }).notNull().default(""),
  observation:     text("observation"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const operationalTimelineTable = mysqlTable("operational_timeline", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  eventOrder:      int("event_order").notNull().default(0),
  actor:           varchar("actor", { length: 60 }).notNull().default(""),
  action:          varchar("action", { length: 60 }).notNull().default(""),
  referenceType:   varchar("reference_type", { length: 40 }).notNull().default(""),
  referenceId:     varchar("reference_id", { length: 64 }).notNull().default(""),
  summary:         text("summary"),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const publicationRecordsTable = mysqlTable("publication_records", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  referenceType:   varchar("reference_type", { length: 40 }).notNull().default(""),
  referenceId:     varchar("reference_id", { length: 64 }).notNull().default(""),
  channel:         varchar("channel", { length: 30 }).notNull().default("pncp"),
  status:          varchar("status", { length: 20 }).notNull().default("nao_iniciado"),
  date:            varchar("date", { length: 10 }).notNull().default(""),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const operationalSettingsTable = mysqlTable("operational_settings", {
  id:                 varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  orgaoOficialName:   varchar("orgao_oficial_name", { length: 255 }).notNull().default("Órgão Oficial do Município"),
  jornalName:         varchar("jornal_name", { length: 255 }).notNull().default("Jornal de Grande Circulação"),
  portalName:         varchar("portal_name", { length: 255 }).notNull().default("Portal Eletrônico"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:          datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── RC-3 — Official Document Engine (componente permanente do Kernel) ────────
// Pipeline ÚNICO de documentos oficiais de todos os Business Domains. Cada linha
// de official_documents é uma VERSÃO (nunca sobrescreve); a timeline é append-only.
// Multi-tenant, replay-safe.

export const officialDocumentsTable = mysqlTable("official_documents", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  tenantId:       int("tenant_id").notNull(),
  businessDomain: varchar("business_domain", { length: 40 }).notNull().default(""),
  documentType:   varchar("document_type", { length: 40 }).notNull().default("outro"),
  origin:         varchar("origin", { length: 64 }).notNull().default(""),
  title:          varchar("title", { length: 500 }).notNull().default(""),
  version:        int("version").notNull().default(1),
  status:         varchar("status", { length: 20 }).notNull().default("gerado"),
  template:       varchar("template", { length: 120 }).notNull().default(""),
  content:        longtext("content"),
  metadata:       text("metadata"),
  author:         varchar("author", { length: 60 }).notNull().default(""),
  lineageId:      varchar("lineage_id", { length: 20 }).notNull().default(""),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  replayHash:     varchar("replay_hash", { length: 64 }).notNull().default(""),
  // RC-3.5 — referências de storage (nunca binários no banco): S3 key + integridade.
  storageKey:     varchar("storage_key", { length: 255 }).notNull().default(""),
  mimeType:       varchar("mime_type", { length: 120 }).notNull().default(""),
  size:           int("size_bytes").notNull().default(0),
  hash:           varchar("content_hash", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:      datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

export const officialDocumentTimelineTable = mysqlTable("official_document_timeline", {
  id:             varchar("id", { length: 20 }).notNull().primaryKey(),
  tenantId:       int("tenant_id").notNull(),
  lineageId:      varchar("lineage_id", { length: 20 }).notNull().default(""),
  documentId:     varchar("document_id", { length: 20 }).notNull().default(""),
  eventOrder:     int("event_order").notNull().default(0),
  eventType:      varchar("event_type", { length: 40 }).notNull().default(""),
  actor:          varchar("actor", { length: 60 }).notNull().default(""),
  summary:        text("summary"),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * R9 / SEM-043 — Ledger APPEND-ONLY dos ARTEFATOS renderizados (DOCX/PDF) de uma versão de `official_documents`.
 * Cada linha prova QUAIS bytes foram exportados (`artifact_hash` = sha256 do binário) a partir de QUAL conteúdo/replay
 * (`source_content_hash` = sha256 de `official_documents.content`, `source_replay_hash` = `replay_hash` da versão) e
 * QUEM exportou (`created_by` = `user:<id>`, ator humano). Substitui as colunas legadas `official_documents.storage_key/
 * mime_type/size_bytes/content_hash`, que eram SOBRESCRITAS a cada export (DOCX apagava o ponteiro/hash do PDF).
 * UNIQUE(tenant, documento, formato, hash): reexportar bytes idênticos é idempotente (no-op que devolve a linha);
 * bytes diferentes para o mesmo formato (ex.: rótulo de data da exportação) ANEXAM nova linha. DOCX e PDF nunca se
 * sobrescrevem. A aplicação nunca faz UPDATE/DELETE nesta tabela. Sem backfill: versões exportadas antes da 0315 não
 * têm linha (leitura tolera ausência). Tenant-scoped em toda consulta.
 */
export const officialDocumentArtifactsTable = mysqlTable("official_document_artifacts", {
  id:                 varchar("id", { length: 24 }).notNull().primaryKey(),
  tenantId:           int("tenant_id").notNull(),
  documentId:         varchar("document_id", { length: 20 }).notNull(),
  lineageId:          varchar("lineage_id", { length: 20 }).notNull().default(""),
  version:            int("version").notNull().default(1),
  format:             varchar("format", { length: 12 }).notNull(),
  artifactHash:       varchar("artifact_hash", { length: 64 }).notNull(),
  sizeBytes:          int("size_bytes").notNull().default(0),
  mimeType:           varchar("mime_type", { length: 120 }).notNull().default(""),
  storageKey:         varchar("storage_key", { length: 255 }).notNull().default(""),
  sourceContentHash:  varchar("source_content_hash", { length: 64 }).notNull().default(""),
  sourceReplayHash:   varchar("source_replay_hash", { length: 64 }).notNull().default(""),
  identityFingerprint: varchar("identity_fingerprint", { length: 64 }).notNull().default(""),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdBy:          varchar("created_by", { length: 60 }).notNull(),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_oda_doc_format_hash").on(table.tenantId, table.documentId, table.format, table.artifactHash),
  index("idx_oda_doc_format_created").on(table.tenantId, table.documentId, table.format, table.createdAt),
  index("idx_oda_lineage").on(table.tenantId, table.lineageId, table.version),
]);

/**
 * C.4B.1 — Ledger IMUTÁVEL (append-only) das EMISSÕES OFICIAIS governadas do Processo Licitatório.
 * Prova institucional da decisão humana de promover um rascunho (`generated_documents`) a versão
 * oficial `emitido` em `official_documents`. NÃO reutiliza `document_review_decisions` (acoplado à
 * tabela legada `documents` / IDs int). Chaves canônicas string (processId/officialDocumentId/lineageId).
 * `authorUserId` = autor do rascunho; `actorUserId` = revisor/emissor (segregação de deveres). Idempotente
 * por (organizationId, idempotencyKey). Nunca atualizado após inserido.
 */
export const officialDocumentPromotionsTable = mysqlTable("official_document_promotions", {
  id:                 int("id").autoincrement().primaryKey(),
  organizationId:     int("organization_id").notNull(),
  processId:          varchar("process_id", { length: 20 }).notNull(),
  officialDocumentId: varchar("official_document_id", { length: 20 }).notNull(),
  lineageId:          varchar("lineage_id", { length: 20 }).notNull(),
  documentKind:       varchar("document_kind", { length: 20 }).notNull(),
  version:            int("version").notNull(),
  contentHash:        varchar("content_hash", { length: 64 }).notNull(),
  actorUserId:        int("actor_user_id").notNull(),
  authorUserId:       int("author_user_id"),
  previousStatus:     varchar("previous_status", { length: 20 }).notNull().default(""),
  nextStatus:         varchar("next_status", { length: 20 }).notNull().default("emitido"),
  reason:             text("reason"),
  correlationId:      varchar("correlation_id", { length: 64 }).notNull().default(""),
  idempotencyKey:     varchar("idempotency_key", { length: 64 }).notNull(),
  createdAt:          datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_official_promotion_idem").on(table.organizationId, table.idempotencyKey),
  index("idx_official_promotion_lineage").on(table.organizationId, table.lineageId),
  index("idx_official_promotion_process_kind").on(table.organizationId, table.processId, table.documentKind),
]);

export type OfficialDocumentPromotionRow = typeof officialDocumentPromotionsTable.$inferSelect;
export type InsertOfficialDocumentPromotion = typeof officialDocumentPromotionsTable.$inferInsert;

// ─── RC-4.2.1 — Cognitive Observability (persistente) ─────────────────────────
// Persistência da observabilidade cognitiva: recuperação posterior por correlationId,
// sem depender apenas de Map em memória. Multi-tenant, replay-safe.
export const cognitiveObservabilityTable = mysqlTable("cognitive_observability", {
  id:                   varchar("id", { length: 20 }).notNull().primaryKey(),
  tenantId:             int("tenant_id").notNull(),
  correlationId:        varchar("correlation_id", { length: 64 }).notNull().default(""),
  task:                 varchar("task", { length: 40 }).notNull().default(""),
  replayHash:           varchar("replay_hash", { length: 64 }).notNull().default(""),
  reasoningPlanId:      varchar("reasoning_plan_id", { length: 20 }).notNull().default(""),
  reasoningPlanHash:    varchar("reasoning_plan_hash", { length: 64 }).notNull().default(""),
  provider:             varchar("provider", { length: 40 }).notNull().default(""),
  latencyMs:            int("latency_ms").notNull().default(0),
  totalTokens:          int("total_tokens").notNull().default(0),
  structuredOutputValid: int("structured_output_valid").notNull().default(1),
  executionStatus:      varchar("execution_status", { length: 20 }).notNull().default("completed"),
  payload:              longtext("payload"),
  createdAt:            datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

// ─── V1 PRE-PILOT CLOSURE — Fase A1 — Cognitive Provenance (ledger IMUTÁVEL) ───
// Proveniência cognitiva canônica: quem iniciou, org (tenant boundary = organization_id),
// processo/contexto, task cognitiva, versões (task/prompt/orquestrador), provider/model REAIS
// (nullable — determinístico/legado NÃO fabrica), fingerprints (input/output/evidence), estado
// de grounding, estado degradado (status + motivo), classe de falha, linkage de replay
// (idempotency_key/is_replay/replay_of), linhagem de artefato (generated/official), estado de
// aprovação (human-in-the-loop) e classe de proveniência (provenanced vs legacy_unclassified).
// Snapshot IMUTÁVEL da execução ORIGINAL (edição humana posterior NÃO reescreve). Sem prompt cru,
// sem segredos, sem payload gigante. Multi-tenant por organization_id. Idempotente por id determinístico.
export const cognitiveProvenanceTable = mysqlTable("cognitive_provenance", {
  id:                   varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:       int("organization_id").notNull(),
  executionId:          varchar("execution_id", { length: 20 }).notNull().default(""),
  correlationId:        varchar("correlation_id", { length: 64 }).notNull().default(""),
  task:                 varchar("task", { length: 60 }).notNull().default(""),
  executionMode:        varchar("execution_mode", { length: 20 }).notNull().default("cognitive"),
  executionStatus:      varchar("execution_status", { length: 24 }).notNull().default("completed"),
  degradationReason:    varchar("degradation_reason", { length: 40 }),
  failureClass:         varchar("failure_class", { length: 40 }),
  groundingState:       varchar("grounding_state", { length: 24 }).notNull().default("not_applicable"),
  provenanceClass:      varchar("provenance_class", { length: 24 }).notNull().default("provenanced"),
  provider:             varchar("provider", { length: 40 }),
  model:                varchar("model", { length: 80 }),
  taskVersion:          varchar("task_version", { length: 20 }).notNull().default(""),
  promptContractVersion: varchar("prompt_contract_version", { length: 40 }).notNull().default(""),
  orchestratorVersion:  varchar("orchestrator_version", { length: 20 }).notNull().default(""),
  inputFingerprint:     varchar("input_fingerprint", { length: 64 }).notNull().default(""),
  outputFingerprint:    varchar("output_fingerprint", { length: 64 }),
  evidenceFingerprint:  varchar("evidence_fingerprint", { length: 64 }),
  replayHash:           varchar("replay_hash", { length: 64 }).notNull().default(""),
  idempotencyKey:       varchar("idempotency_key", { length: 255 }),
  isReplay:             int("is_replay").notNull().default(0),
  replayOfExecutionId:  varchar("replay_of_execution_id", { length: 20 }),
  approvalState:        varchar("approval_state", { length: 40 }).notNull().default("generated"),
  artifactKind:         varchar("artifact_kind", { length: 20 }),
  artifactId:           varchar("artifact_id", { length: 20 }),
  officialDocumentId:   varchar("official_document_id", { length: 20 }),
  officialLineageId:    varchar("official_lineage_id", { length: 20 }),
  businessDomain:       varchar("business_domain", { length: 50 }),
  processId:            varchar("process_id", { length: 20 }),
  workspaceId:          varchar("workspace_id", { length: 60 }),
  stage:                varchar("stage", { length: 60 }),
  actorUserId:          varchar("actor_user_id", { length: 60 }),
  failureMessage:       varchar("failure_message", { length: 300 }),
  createdAt:            datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_cognitive_provenance_exec").on(table.organizationId, table.executionId),
  index("idx_cognitive_provenance_corr").on(table.organizationId, table.correlationId),
  index("idx_cognitive_provenance_idem").on(table.organizationId, table.idempotencyKey),
  index("idx_cognitive_provenance_artifact").on(table.organizationId, table.artifactKind, table.artifactId),
  index("idx_cognitive_provenance_created").on(table.organizationId, table.createdAt),
]);

export type CognitiveProvenanceRow = typeof cognitiveProvenanceTable.$inferSelect;
export type InsertCognitiveProvenance = typeof cognitiveProvenanceTable.$inferInsert;

// ─── RC-5.1 (correção) — "Tirar Dúvidas" · Persistência institucional ─────────
// Fonte de verdade das consultas institucionais e das fontes/evidências utilizadas.
// Multi-tenant (organization_id), auditável, replay-safe. Substitui o histórico em memória.
export const institutionalConsultationsTable = mysqlTable("institutional_consultations", {
  id:                    varchar("id", { length: 20 }).notNull().primaryKey(), // = executionId
  organizationId:        int("organization_id").notNull(),
  userId:                int("user_id").notNull(),
  question:              text("question"),
  normalizedQuestion:    text("normalized_question"),
  answer:                longtext("answer"),
  status:                varchar("status", { length: 20 }).notNull().default("pending"),
  limitationReason:      varchar("limitation_reason", { length: 500 }).notNull().default(""),
  contextPackageVersion: varchar("context_package_version", { length: 40 }).notNull().default(""),
  contextReplayHash:     varchar("context_replay_hash", { length: 64 }).notNull().default(""),
  executionId:           varchar("execution_id", { length: 40 }).notNull().default(""),
  answerId:              varchar("answer_id", { length: 40 }).notNull().default(""),
  replayId:              varchar("replay_id", { length: 40 }),
  replayOfExecutionId:   varchar("replay_of_execution_id", { length: 40 }),
  correlationId:         varchar("correlation_id", { length: 64 }).notNull().default(""),
  businessDomain:        varchar("business_domain", { length: 60 }).notNull().default(""),
  taskType:              varchar("task_type", { length: 40 }).notNull().default(""),
  documentsCount:        int("documents_count").notNull().default(0),
  passagesCount:         int("passages_count").notNull().default(0),
  retrievalDurationMs:   int("retrieval_duration_ms").notNull().default(0),
  executionDurationMs:   int("execution_duration_ms").notNull().default(0),
  totalDurationMs:       int("total_duration_ms").notNull().default(0),
  contextSnapshot:       longtext("context_snapshot"),
  errorCode:             varchar("error_code", { length: 60 }).notNull().default(""),
  errorMessage:          varchar("error_message", { length: 1000 }).notNull().default(""),
  createdAt:             datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  startedAt:             datetime("started_at", { mode: "string", fsp: 3 }),
  completedAt:           datetime("completed_at", { mode: "string", fsp: 3 }),
  failedAt:              datetime("failed_at", { mode: "string", fsp: 3 }),
  updatedAt:             datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  // 0329 — conversa pessoal do Tira Dúvidas. NULL = consulta avulsa (comportamento anterior preservado).
  conversationId:        varchar("conversation_id", { length: 20 }),
  conversationTurn:      int("conversation_turn"),
}, (table) => [
  unique("uq_institutional_consultations_turn").on(table.conversationId, table.conversationTurn),
]);

/** 0329 — Conversa do Tira Dúvidas: PESSOAL (órgão + usuário). O conteúdo vive nas consultas (turnos). */
export const consultationConversationsTable = mysqlTable("consultation_conversations", {
  id:              varchar("id", { length: 20 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  userId:          int("user_id").notNull(),
  title:           varchar("title", { length: 200 }).notNull().default(""),
  turnCount:       int("turn_count").notNull().default(0),
  /** Processo vinculado pela pessoa, só para leitura de contexto (sem efeito sobre o processo). */
  processId:       varchar("process_id", { length: 20 }),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  lastMessageAt:   datetime("last_message_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_consultation_conversations_owner").on(table.organizationId, table.userId, table.lastMessageAt),
]);

/** 0329 — Anexo pontual da conversa: só o TEXTO extraído e o hash; o arquivo original não é guardado. */
export const consultationAttachmentsTable = mysqlTable("consultation_attachments", {
  id:              varchar("id", { length: 32 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  userId:          int("user_id").notNull(),
  conversationId:  varchar("conversation_id", { length: 20 }),
  fileName:        varchar("file_name", { length: 255 }).notNull(),
  mimeType:        varchar("mime_type", { length: 120 }).notNull(),
  sizeBytes:       int("size_bytes").notNull(),
  contentHash:     varchar("content_hash", { length: 64 }).notNull(),
  /** ready | partial | unreadable | removed */
  status:          varchar("status", { length: 20 }).notNull(),
  statusDetail:    varchar("status_detail", { length: 500 }).notNull().default(""),
  pagesTotal:      int("pages_total"),
  pagesWithText:   int("pages_with_text"),
  /** Blocos `{ page, text }` em ordem; NULL quando ilegível ou removido pela pessoa. */
  blocks:          json("blocks"),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_consultation_attachments_conversation").on(table.organizationId, table.userId, table.conversationId),
]);

export const institutionalConsultationSourcesTable = mysqlTable("institutional_consultation_sources", {
  id:              varchar("id", { length: 32 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  consultationId:  varchar("consultation_id", { length: 20 }).notNull(),
  documentId:      varchar("document_id", { length: 40 }).notNull().default(""),
  documentVersion: varchar("document_version", { length: 20 }).notNull().default(""),
  documentTitle:   varchar("document_title", { length: 500 }).notNull().default(""),
  documentType:    varchar("document_type", { length: 40 }).notNull().default(""),
  authority:       varchar("authority", { length: 160 }).notNull().default(""),
  jurisdiction:    varchar("jurisdiction", { length: 20 }).notNull().default(""),
  bindingLevel:    varchar("binding_level", { length: 40 }).notNull().default(""),
  citation:        varchar("citation", { length: 1000 }).notNull().default(""),
  passage:         text("passage"),
  lineage:         varchar("lineage", { length: 64 }).notNull().default(""),
  sourceOrder:     int("source_order").notNull().default(0),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});

/**
 * A3-RD1 — Domínio GOVERNADO de referência jurídica (Lei 14.133/2021), aditivo e
 * SEPARADO do legado `direct_contract_legal_articles`. Escopo GLOBAL/BR-FEDERAL
 * (governança de plataforma; NÃO pertence a tenant). Contrato: F-LEGAL1.1/F-LEGAL1.2.
 * Instalar ≠ ativar: o set nasce `draft` e só entra em `active` por aprovação humana.
 */
export const legalReferenceSets = mysqlTable("legal_reference_sets", {
  id: int("id").autoincrement().primaryKey(),
  law: varchar("law", { length: 50 }).notNull(),
  jurisdiction: varchar("jurisdiction", { length: 30 }).notNull(),
  scope: varchar("scope", { length: 20 }).notNull(),
  version: int("version").notNull(),
  status: mysqlEnum("status", ["draft", "active", "superseded"]).default("draft").notNull(),
  coverageManifest: json("coverage_manifest").notNull(),
  coverageManifestHash: varchar("coverage_manifest_hash", { length: 64 }).notNull(),
  contentHash: varchar("content_hash", { length: 64 }).notNull(), // referenceSetContentHash
  effectiveFrom: varchar("effective_from", { length: 10 }).notNull(), // ISO YYYY-MM-DD
  effectiveTo: varchar("effective_to", { length: 10 }), // null = aberto/vigente
  sourceAuthority: varchar("source_authority", { length: 120 }),
  sourceIdentifier: varchar("source_identifier", { length: 200 }),
  verificationMethod: varchar("verification_method", { length: 60 }),
  approvedByUserId: int("approved_by_user_id"),
  approvedAt: timestamp("approved_at"),
  approvalSource: varchar("approval_source", { length: 60 }),
  approvedReferenceHash: varchar("approved_reference_hash", { length: 64 }),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  unique("legal_reference_sets_law_jur_ver_unique").on(table.law, table.jurisdiction, table.version),
]);
export type LegalReferenceSet = typeof legalReferenceSets.$inferSelect;
export type InsertLegalReferenceSet = typeof legalReferenceSets.$inferInsert;

/** Norma ESTRUTURAL (imutável) dentro de um set; vigência deriva do set (sem lifecycle próprio). */
export const legalReferenceEntries = mysqlTable("legal_reference_entries", {
  id: int("id").autoincrement().primaryKey(),
  setId: int("set_id").notNull(),
  law: varchar("law", { length: 50 }).notNull(),
  article: varchar("article", { length: 20 }).notNull(),
  inciso: varchar("inciso", { length: 10 }),
  alinea: varchar("alinea", { length: 10 }),
  canonicalLocator: varchar("canonical_locator", { length: 120 }).notNull(),
  canonicalDisplay: varchar("canonical_display", { length: 40 }).notNull(),
  procurementType: mysqlEnum("procurement_type", ["dispensa", "inexigibilidade"]).notNull(),
  hypothesisSummary: varchar("hypothesis_summary", { length: 1000 }).notNull(),
  sourceAuthority: varchar("source_authority", { length: 120 }).notNull(),
  sourceIdentifier: varchar("source_identifier", { length: 200 }).notNull(),
  sourceUrl: varchar("source_url", { length: 500 }).notNull(),
  publicationDate: varchar("publication_date", { length: 10 }),
  contentHash: varchar("content_hash", { length: 64 }).notNull(), // structuralContentHash
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  unique("legal_reference_entries_set_locator_unique").on(table.setId, table.canonicalLocator),
]);
export type LegalReferenceEntry = typeof legalReferenceEntries.$inferSelect;
export type InsertLegalReferenceEntry = typeof legalReferenceEntries.$inferInsert;

/** VALOR temporal desacoplado da norma; pertence à versão imutável do set. */
export const legalValueOverrides = mysqlTable("legal_value_overrides", {
  id: int("id").autoincrement().primaryKey(),
  setId: int("set_id").notNull(),
  canonicalLocator: varchar("canonical_locator", { length: 120 }).notNull(),
  valueCents: int("value_cents").notNull(),
  effectiveFrom: varchar("effective_from", { length: 10 }).notNull(),
  effectiveTo: varchar("effective_to", { length: 10 }),
  sourceAuthority: varchar("source_authority", { length: 120 }).notNull(),
  sourceIdentifier: varchar("source_identifier", { length: 200 }).notNull(),
  sourceUrl: varchar("source_url", { length: 500 }).notNull(),
  publicationDate: varchar("publication_date", { length: 10 }),
  contentHash: varchar("content_hash", { length: 64 }).notNull(),
  createdAt: timestamp("created_at").defaultNow().notNull(),
}, (table) => [
  unique("legal_value_overrides_set_locator_from_unique").on(table.setId, table.canonicalLocator, table.effectiveFrom),
]);
export type LegalValueOverride = typeof legalValueOverrides.$inferSelect;
export type InsertLegalValueOverride = typeof legalValueOverrides.$inferInsert;

/** Auditoria APPEND-ONLY do lifecycle do set (instalação/aprovação/ativação). Autoridade persistida. */
export const legalReferenceSetEvents = mysqlTable("legal_reference_set_events", {
  id: int("id").autoincrement().primaryKey(),
  setId: int("set_id").notNull(),
  action: varchar("action", { length: 30 }).notNull(), // installed | approved | activated | superseded
  fromStatus: varchar("from_status", { length: 20 }),
  toStatus: varchar("to_status", { length: 20 }),
  actorUserId: int("actor_user_id"),
  actorRole: varchar("actor_role", { length: 40 }),
  correlationId: varchar("correlation_id", { length: 64 }),
  approvedReferenceHash: varchar("approved_reference_hash", { length: 64 }),
  details: json("details"),
  occurredAt: timestamp("occurred_at").defaultNow().notNull(),
});
export type LegalReferenceSetEvent = typeof legalReferenceSetEvents.$inferSelect;
export type InsertLegalReferenceSetEvent = typeof legalReferenceSetEvents.$inferInsert;

// ─── Institutional Document Templates — persistência (migration 0316, T2) ─────────────────────────────────────
// Bounded context ORGANIZATION-ONLY (V1): `organization_id NOT NULL` em TODAS as tabelas; NULL nunca significa global e
// não existe PLATFORM_GLOBAL. HD-26 (Option A, decidida pelo owner): relações ENTRE estas tabelas novas usam FK COMPOSTA
// DE TENANT — o pai expõe `UNIQUE (organization_id, id)` e o filho referencia `(organization_id, <pai>_id)` —, sempre
// `RESTRICT` (nunca CASCADE: lineage, replay, manifest e auditoria são preservados; remoção/depreciação é do domínio).
// Relações com tabelas EXISTENTES (`generated_documents`, `official_documents`, `institutional_decisions`) NÃO viram FK:
// são validadas fail-closed, por id + tenant, na MESMA transação da escrita (server/db/institutionalTemplates).
// Colação explícita utf8mb4_unicode_ci em todas (FK exige charset/colação idênticos entre pai e filho).

/** Identidade do modelo (imutável após criada). */
export const institutionalTemplateIdentitiesTable = mysqlTable("institutional_template_identities", {
  id:              varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:  int("organization_id").notNull(),
  documentKind:    varchar("document_kind", { length: 16 }).notNull(),
  slug:            varchar("slug", { length: 120 }).notNull(),
  /** 0317 — rótulo de APRESENTAÇÃO (metadado puro; '' = ausente ⇒ a UX usa o slug). Não é regra nem aplicabilidade. */
  displayName:     varchar("display_name", { length: 160 }).notNull().default(""),
  /** ISO-8601 informado pelo domínio (tempo é input explícito); `recorded_at` é só metadado operacional. */
  createdAtIso:    varchar("created_at_iso", { length: 40 }).notNull(),
  createdByUserId: int("created_by_user_id").notNull(),
  recordedAt:      datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_iti_org_id").on(table.organizationId, table.id),
  unique("uq_iti_org_kind_slug").on(table.organizationId, table.documentKind, table.slug),
]);

/** Revisão do modelo: append-only; conteúdo (AST/catálogo/hash) só muda em DRAFT; PUBLISHED é imutável. */
export const institutionalTemplateRevisionsTable = mysqlTable("institutional_template_revisions", {
  id:                    varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  identityId:            varchar("identity_id", { length: 24 }).notNull(),
  revision:              int("revision").notNull(),
  /** DRAFT → APPROVED → PUBLISHED → DEPRECATED (sem RETIRED/IN_REVIEW). */
  status:                varchar("status", { length: 16 }).notNull().default("DRAFT"),
  /** AST canônico (`tpl-ast/1`) em JSON canônico (texto, para preservar os bytes). */
  astJson:               longtext("ast_json").notNull(),
  variableCatalogVersion: varchar("variable_catalog_version", { length: 64 }).notNull(),
  semanticHash:          varchar("semantic_hash", { length: 64 }).notNull(),
  hashVersion:           varchar("hash_version", { length: 16 }).notNull(),
  sourceFormat:          varchar("source_format", { length: 24 }).notNull(),
  /** Referências a `institutional_decisions` (tabela existente: validadas na mesma transação, sem FK). */
  approvalDecisionId:    varchar("approval_decision_id", { length: 24 }),
  publishDecisionId:     varchar("publish_decision_id", { length: 24 }),
  recordedAt:            datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_itr_org_id").on(table.organizationId, table.id),
  // Chave-pai da FK de pin exato (binding/manifest): a revisão pertence à identidade informada.
  unique("uq_itr_org_identity_id").on(table.organizationId, table.identityId, table.id),
  unique("uq_itr_org_identity_rev").on(table.organizationId, table.identityId, table.revision),
  index("idx_itr_org_status").on(table.organizationId, table.status),
  foreignKey({ name: "fk_itr_identity", columns: [table.organizationId, table.identityId], foreignColumns: [institutionalTemplateIdentitiesTable.organizationId, institutionalTemplateIdentitiesTable.id] }).onDelete("restrict").onUpdate("restrict"),
]);

/** Binding determinístico: SEMPRE com o pin da revisão exata (sem pin ⇒ não há como armazenar). */
export const institutionalTemplateBindingsTable = mysqlTable("institutional_template_bindings", {
  id:               varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:   int("organization_id").notNull(),
  documentKind:     varchar("document_kind", { length: 16 }).notNull(),
  /** Escopo exato; '' = não especificado (o repositório recusa '' como valor de escopo, mapeamento bijetivo). */
  scopeModality:    varchar("scope_modality", { length: 64 }).notNull().default(""),
  /** 0317 — forma (slug) e plataforma (slug extensível): parte da chave de unicidade do binding ativo. */
  scopeForm:        varchar("scope_form", { length: 64 }).notNull().default(""),
  scopePlatform:    varchar("scope_platform", { length: 64 }).notNull().default(""),
  scopeRegime:      varchar("scope_regime", { length: 64 }).notNull().default(""),
  scopeCriterion:   varchar("scope_criterion", { length: 64 }).notNull().default(""),
  /** OPERATIONAL-CLOSURE-01 (0328) — natureza do objeto ('' = não especificada); entra na chave SÓ quando informada (chaves antigas intactas). */
  scopeNature:      varchar("scope_nature", { length: 64 }).notNull().default(""),
  identityId:       varchar("identity_id", { length: 24 }).notNull(),
  pinnedRevisionId: varchar("pinned_revision_id", { length: 24 }).notNull(),
  active:           tinyint("active").notNull().default(1),
  effectiveFromIso: varchar("effective_from_iso", { length: 40 }).notNull(),
  /** No máximo UM binding ATIVO por (organização, tipo, escopo): ambiguidade estrutural impossível. */
  activeScopeKey:   varchar("active_scope_key", { length: 420 }).generatedAlwaysAs(sql`if((\`active\` = 1),concat(concat_ws('|',\`document_kind\`,\`scope_modality\`,\`scope_form\`,\`scope_platform\`,\`scope_regime\`,\`scope_criterion\`),if((\`scope_nature\` = ''),'',concat('|n:',\`scope_nature\`))),NULL)`, { mode: "stored" }),
  recordedAt:       datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_itb_org_id").on(table.organizationId, table.id),
  unique("uq_itb_active_scope").on(table.organizationId, table.activeScopeKey),
  index("idx_itb_org_kind_active").on(table.organizationId, table.documentKind, table.active),
  // Índice do FILHO das duas FKs (identidade e pin exato): `(org, identity)` é prefixo de `(org, identity, revisão)`.
  index("idx_itb_org_identity_revision").on(table.organizationId, table.identityId, table.pinnedRevisionId),
  foreignKey({ name: "fk_itb_identity", columns: [table.organizationId, table.identityId], foreignColumns: [institutionalTemplateIdentitiesTable.organizationId, institutionalTemplateIdentitiesTable.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "fk_itb_revision", columns: [table.organizationId, table.identityId, table.pinnedRevisionId], foreignColumns: [institutionalTemplateRevisionsTable.organizationId, institutionalTemplateRevisionsTable.identityId, institutionalTemplateRevisionsTable.id] }).onDelete("restrict").onUpdate("restrict"),
]);

/** Ledger APPEND-ONLY dos eventos de ciclo de vida do modelo (revisão e binding). */
export const institutionalTemplateEventsTable = mysqlTable("institutional_template_events", {
  id:             varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId: int("organization_id").notNull(),
  identityId:     varchar("identity_id", { length: 24 }).notNull(),
  revisionId:     varchar("revision_id", { length: 24 }),
  bindingId:      varchar("binding_id", { length: 24 }),
  eventType:      varchar("event_type", { length: 32 }).notNull(),
  fromStatus:     varchar("from_status", { length: 16 }).notNull().default(""),
  toStatus:       varchar("to_status", { length: 16 }).notNull().default(""),
  decisionId:     varchar("decision_id", { length: 24 }),
  actorUserId:    int("actor_user_id").notNull(),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull().default(""),
  recordedAt:     datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_ite_org_id").on(table.organizationId, table.id),
  index("idx_ite_org_identity").on(table.organizationId, table.identityId),
  index("idx_ite_org_revision").on(table.organizationId, table.revisionId),
  index("idx_ite_org_binding").on(table.organizationId, table.bindingId),
  foreignKey({ name: "fk_ite_identity", columns: [table.organizationId, table.identityId], foreignColumns: [institutionalTemplateIdentitiesTable.organizationId, institutionalTemplateIdentitiesTable.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "fk_ite_revision", columns: [table.organizationId, table.revisionId], foreignColumns: [institutionalTemplateRevisionsTable.organizationId, institutionalTemplateRevisionsTable.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "fk_ite_binding", columns: [table.organizationId, table.bindingId], foreignColumns: [institutionalTemplateBindingsTable.organizationId, institutionalTemplateBindingsTable.id] }).onDelete("restrict").onUpdate("restrict"),
]);

/**
 * Composition Manifest (INSERT-ONLY). M1 (`GENERATION`) e M2 (`ISSUANCE`) são registros DISTINTOS; M2 deriva de M1 e
 * nunca o reescreve. `body_json` guarda, em JSON canônico, as partes sem relação estrutural (fontes, decisões
 * condicionais, narrativas de IA, anexos, edições humanas, revalidação canônica); as referências oficiais ficam em
 * `document_composition_references`. A leitura reconstrói o manifest e RECALCULA o hash (fail-closed).
 */
export const documentCompositionManifestsTable = mysqlTable("document_composition_manifests", {
  id:                    varchar("id", { length: 24 }).notNull().primaryKey(),
  organizationId:        int("organization_id").notNull(),
  stage:                 varchar("stage", { length: 16 }).notNull(),
  /** `generated_documents.id` (tabela existente: validada id + tenant na mesma transação). */
  generatedDocumentId:   varchar("generated_document_id", { length: 20 }).notNull(),
  /** Só no estágio ISSUANCE: `official_documents.id` da versão emitida (validado id + tenant na mesma transação). */
  officialDocumentId:    varchar("official_document_id", { length: 20 }),
  templateIdentityId:    varchar("template_identity_id", { length: 24 }).notNull(),
  templateRevisionId:    varchar("template_revision_id", { length: 24 }).notNull(),
  templateSemanticHash:  varchar("template_semantic_hash", { length: 64 }).notNull(),
  hashVersion:           varchar("hash_version", { length: 16 }).notNull(),
  catalogVersion:        varchar("catalog_version", { length: 64 }).notNull(),
  identityFingerprint:   varchar("identity_fingerprint", { length: 64 }).notNull(),
  composedOutputHash:    varchar("composed_output_hash", { length: 64 }).notNull(),
  documentContentHash:   varchar("document_content_hash", { length: 64 }),
  derivedFromManifestId: varchar("derived_from_manifest_id", { length: 24 }),
  manifestHash:          varchar("manifest_hash", { length: 64 }).notNull(),
  manifestCreatedAtIso:  varchar("manifest_created_at_iso", { length: 40 }).notNull(),
  bodyJson:              longtext("body_json").notNull(),
  correlationId:         varchar("correlation_id", { length: 64 }).notNull().default(""),
  /** Um manifest de emissão por versão oficial (INV-TPL-29). */
  officialIssueKey:      varchar("official_issue_key", { length: 20 }).generatedAlwaysAs(sql`if((\`stage\` = 'ISSUANCE'),\`official_document_id\`,NULL)`, { mode: "stored" }),
  recordedAt:            datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_dcm_org_id").on(table.organizationId, table.id),
  // Mesmo conteúdo semântico ⇒ MESMO manifest (replay converge); mesmo id com outro conteúdo ⇒ conflito.
  unique("uq_dcm_org_hash").on(table.organizationId, table.manifestHash),
  unique("uq_dcm_org_issue").on(table.organizationId, table.officialIssueKey),
  index("idx_dcm_org_generated").on(table.organizationId, table.generatedDocumentId),
  // Índices do FILHO das FKs: pin exato da revisão `(org, identidade, revisão)` e derivação M1 → M2.
  index("idx_dcm_org_revision").on(table.organizationId, table.templateIdentityId, table.templateRevisionId),
  index("idx_dcm_org_derived").on(table.organizationId, table.derivedFromManifestId),
  foreignKey({ name: "fk_dcm_revision", columns: [table.organizationId, table.templateIdentityId, table.templateRevisionId], foreignColumns: [institutionalTemplateRevisionsTable.organizationId, institutionalTemplateRevisionsTable.identityId, institutionalTemplateRevisionsTable.id] }).onDelete("restrict").onUpdate("restrict"),
  foreignKey({ name: "fk_dcm_derived", columns: [table.organizationId, table.derivedFromManifestId], foreignColumns: [table.organizationId, table.id] }).onDelete("restrict").onUpdate("restrict"),
]);

/** Referências oficiais pinadas do manifest (documento + linhagem + versão + hash do conteúdo). INSERT-only. */
export const documentCompositionReferencesTable = mysqlTable("document_composition_references", {
  organizationId: int("organization_id").notNull(),
  manifestId:     varchar("manifest_id", { length: 24 }).notNull(),
  refOrder:       int("ref_order").notNull(),
  role:           varchar("role", { length: 64 }).notNull(),
  /** `official_documents.id` (tabela existente: validada id + tenant + pin exato na mesma transação). */
  documentId:     varchar("document_id", { length: 20 }).notNull(),
  lineageId:      varchar("lineage_id", { length: 20 }).notNull(),
  version:        int("version").notNull(),
  contentHash:    varchar("content_hash", { length: 64 }).notNull(),
  title:          varchar("title", { length: 255 }).notNull(),
  recordedAt:     datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  primaryKey({ name: "pk_dcr", columns: [table.organizationId, table.manifestId, table.refOrder] }),
  index("idx_dcr_org_document").on(table.organizationId, table.documentId),
  foreignKey({ name: "fk_dcr_manifest", columns: [table.organizationId, table.manifestId], foreignColumns: [documentCompositionManifestsTable.organizationId, documentCompositionManifestsTable.id] }).onDelete("restrict").onUpdate("restrict"),
]);

export type InstitutionalTemplateIdentityRow = typeof institutionalTemplateIdentitiesTable.$inferSelect;
export type InstitutionalTemplateRevisionRow = typeof institutionalTemplateRevisionsTable.$inferSelect;
export type InstitutionalTemplateBindingRow = typeof institutionalTemplateBindingsTable.$inferSelect;
export type InstitutionalTemplateEventRow = typeof institutionalTemplateEventsTable.$inferSelect;
export type DocumentCompositionManifestRow = typeof documentCompositionManifestsTable.$inferSelect;
export type DocumentCompositionReferenceRow = typeof documentCompositionReferencesTable.$inferSelect;

/**
 * 0318 — Template Governance V2: MARCO DE TRANSIÇÃO do padrão de política jurídica de modelos (registro PLATFORM-LEVEL, imutável).
 * Criado e semeado UMA vez pela própria migration, no instante efetivo da primeira aplicação (= primeiro deploy da Governance V2). A aplicação só LÊ:
 * nunca UPDATE/DELETE (guarda estática em `institutional-templates-governance-v2-transition.test.ts`). Órgãos com modelos criados antes do marco são
 * LEGACY_COMPAT; deploys futuros NÃO o movem (INSERT IGNORE por chave). Sem organization_id: é fato da plataforma, não dado de tenant.
 */
export const templateGovernanceTransitionsTable = mysqlTable("template_governance_transitions", {
  markerKey:    varchar("marker_key", { length: 64 }).notNull().primaryKey(),
  /** ISO-8601 UTC (mesmo formato de `institutional_template_identities.created_at_iso`). */
  cutoverAtIso: varchar("cutover_at_iso", { length: 40 }).notNull(),
  recordedBy:   varchar("recorded_by", { length: 96 }).notNull(),
  note:         varchar("note", { length: 255 }).notNull().default(""),
  recordedAt:   datetime("recorded_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});
export type TemplateGovernanceTransitionRow = typeof templateGovernanceTransitionsTable.$inferSelect;

// ============================================================================
// ADMIN-4 — LiciGov Control Center: MFA da equipe da plataforma e medidor de uso de IA
// ============================================================================

/**
 * MFA (TOTP) de usuário da PLATAFORMA. Uma linha por usuário (UNIQUE). `pending` = cadastro iniciado e ainda não
 * confirmado com um código válido (não exige nada no login); `active` = login exige o segundo fator. O segredo fica
 * CIFRADO (AES-256-GCM, chave derivada do segredo de sessão; `key_version`), nunca em claro. `last_used_step` impede
 * reutilizar o mesmo código (anti-replay). `recovery_codes` guarda SÓ hashes SHA-256 e a data de uso de cada código.
 */
export const platformUserMfaTable = mysqlTable("platform_user_mfa", {
  id:               int("id").autoincrement().primaryKey(),
  userId:           int("user_id").notNull(),
  status:           varchar("status", { length: 16 }).notNull(),
  secretCiphertext: varchar("secret_ciphertext", { length: 255 }).notNull(),
  keyVersion:       int("key_version").notNull().default(1),
  lastUsedStep:     bigint("last_used_step", { mode: "number" }),
  recoveryCodes:    json("recovery_codes").notNull(),
  enabledAt:        datetime("enabled_at", { mode: "string", fsp: 3 }),
  rowVersion:       int("row_version").notNull().default(0),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:        datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("platform_user_mfa_user").on(table.userId),
]);
export type PlatformUserMfaRow = typeof platformUserMfaTable.$inferSelect;

/**
 * ADMIN-6 — tíquetes de segurança da equipe da plataforma, de USO ÚNICO e curta duração (nunca são sessão):
 *  - `mfa_login`: desafio da 2ª etapa do login (o JWT do desafio carrega um `jti`; aqui fica só o hash). Consumido
 *    atomicamente no sucesso; tentativas erradas contadas (limite por desafio e por conta, compartilhado entre instâncias).
 *  - `mfa_enrollment`: autorização para cadastrar/recadastrar o MFA quando a política obrigatória está ligada — emitida
 *    pelo Owner (ou pelo comando governado de recuperação), vinculada à conta, auditada e consumida no uso.
 * Só HASH do identificador/código é persistido. Nenhum segredo, código TOTP ou senha.
 */
export const platformSecurityTicketsTable = mysqlTable("platform_security_tickets", {
  id:              bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  ticketHash:      varchar("ticket_hash", { length: 64 }).notNull(),
  purpose:         varchar("purpose", { length: 24 }).notNull(),
  userId:          int("user_id").notNull(),
  tokenVersion:    int("token_version").notNull(),
  issuedByUserId:  int("issued_by_user_id"),
  reason:          varchar("reason", { length: 500 }),
  attempts:        int("attempts").notNull().default(0),
  expiresAt:       datetime("expires_at", { mode: "string", fsp: 3 }).notNull(),
  consumedAt:      datetime("consumed_at", { mode: "string", fsp: 3 }),
  revokedAt:       datetime("revoked_at", { mode: "string", fsp: 3 }),
  correlationId:   varchar("correlation_id", { length: 64 }),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("platform_security_tickets_hash").on(table.ticketHash),
  index("idx_pst_user_purpose_created").on(table.userId, table.purpose, table.createdAt),
]);
export type PlatformSecurityTicketRow = typeof platformSecurityTicketsTable.$inferSelect;

/**
 * Medidor de uso de IA (append-only). Uma linha por chamada ao provider feita pelos funis oficiais (AIExecutionEngine e
 * invokeLLM). Tokens = os REPORTADOS pelo provider (NULL quando não reportou — nunca estimados por caracteres). Custo
 * em micro-USD calculado NO REGISTRO com a tabela `price_version` (NULL = modelo sem preço na tabela). Sem prompt,
 * sem resposta, sem dado do documento.
 */
export const aiUsageLedgerTable = mysqlTable("ai_usage_ledger", {
  id:             bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  organizationId: int("organization_id"),
  userId:         int("user_id"),
  source:         varchar("source", { length: 24 }).notNull(),
  task:           varchar("task", { length: 60 }),
  provider:       varchar("provider", { length: 40 }),
  model:          varchar("model", { length: 80 }),
  usageReported:  tinyint("usage_reported").notNull().default(0),
  inputTokens:    int("input_tokens"),
  outputTokens:   int("output_tokens"),
  // ADMIN-UX-03 (0327) — dimensões faturáveis à parte, NULL = não reportado (linhas anteriores ficam NULL; sem backfill).
  // `output_tokens` continua sendo a saída FATURÁVEL (texto + raciocínio); `cached_input_tokens` ⊆ `input_tokens`.
  reasoningTokens:   int("reasoning_tokens"),
  cachedInputTokens: int("cached_input_tokens"),
  costMicroUsd:   bigint("cost_micro_usd", { mode: "number" }),
  priceVersion:   varchar("price_version", { length: 32 }),
  correlationId:  varchar("correlation_id", { length: 64 }),
  // EXP-V21 (0331) — uma linha por chamada, com módulo, tempo e desfecho. NULL = anterior à medição (sem preenchimento retroativo).
  executionKey:   varchar("execution_key", { length: 64 }),
  moduleCode:     varchar("module_code", { length: 32 }),
  processRef:     varchar("process_ref", { length: 64 }),
  latencyMs:      int("latency_ms"),
  outcome:        varchar("outcome", { length: 16 }),
  attempts:       int("attempts"),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  unique("uq_aul_execution_key").on(table.executionKey),
  index("idx_aul_created").on(table.createdAt),
  index("idx_aul_org_created").on(table.organizationId, table.createdAt),
]);
export type AiUsageLedgerRow = typeof aiUsageLedgerTable.$inferSelect;

// ─── EXP-V21 (B) — MCP Gateway: política do órgão, conexões por pessoa e trilha de acesso (0330) ──────────────────
/** Sem linha = conexão negada para o órgão. */
export const mcpOrgPoliciesTable = mysqlTable("mcp_org_policies", {
  organizationId:  int("organization_id").primaryKey(),
  enabled:         boolean("enabled").notNull().default(false),
  writeEnabled:    boolean("write_enabled").notNull().default(false),
  rowVersion:      int("row_version").notNull().default(0),
  updatedByUserId: int("updated_by_user_id").notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
});
export type McpOrgPolicyRow = typeof mcpOrgPoliciesTable.$inferSelect;

/** 0333 — habilitação por órgão E aplicativo. Sem linha = aplicativo controlado desligado no órgão. */
export const mcpOrgAppPoliciesTable = mysqlTable("mcp_org_app_policies", {
  organizationId:  int("organization_id").notNull(),
  clientId:        varchar("client_id", { length: 255 }).notNull(),
  enabled:         boolean("enabled").notNull().default(false),
  scopes:          json("scopes").notNull(),
  /** Sobe a cada mudança e a cada invalidação: as conexões guardam a versão em que nasceram. */
  rowVersion:      int("row_version").notNull().default(0),
  /** Versão de `mcp_org_policies` em que a decisão foi tomada. Diferente da atual, a habilitação não vale. */
  generalRowVersion: int("general_row_version").notNull().default(0),
  updatedByUserId: int("updated_by_user_id").notNull(),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:       datetime("updated_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [primaryKey({ columns: [table.organizationId, table.clientId] })]);
export type McpOrgAppPolicyRow = typeof mcpOrgAppPoliciesTable.$inferSelect;

export const mcpConnectionsTable = mysqlTable("mcp_connections", {
  id:              varchar("id", { length: 36 }).primaryKey(),
  organizationId:  int("organization_id").notNull(),
  userId:          int("user_id").notNull(),
  clientId:        varchar("client_id", { length: 255 }).notNull(),
  clientName:      varchar("client_name", { length: 120 }).notNull(),
  scopes:          json("scopes").notNull(),
  resource:        varchar("resource", { length: 255 }).notNull(),
  sessionAmr:      json("session_amr"),
  tokenVersion:    int("token_version").notNull(),
  /** pending | active | revoked */
  status:          varchar("status", { length: 16 }).notNull(),
  createdAt:       datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  expiresAt:       datetime("expires_at", { mode: "string", fsp: 3 }).notNull(),
  lastUsedAt:      datetime("last_used_at", { mode: "string", fsp: 3 }),
  revokedAt:       datetime("revoked_at", { mode: "string", fsp: 3 }),
  revokedByUserId: int("revoked_by_user_id"),
  revokedReason:   varchar("revoked_reason", { length: 64 }),
  correlationId:   varchar("correlation_id", { length: 64 }).notNull().default(""),
  /** 0333 — só para aplicativo controlado: resumo da habilitação e do vínculo no momento do consentimento. */
  grantKey:        char("grant_key", { length: 64 }),
}, (table) => [
  index("idx_mcp_connections_org").on(table.organizationId, table.status),
  index("idx_mcp_connections_user").on(table.userId, table.status),
]);
export type McpConnectionRow = typeof mcpConnectionsTable.$inferSelect;

/** Só o hash do código; uso único por conexão. */
export const mcpAuthorizationCodesTable = mysqlTable("mcp_authorization_codes", {
  codeHash:       char("code_hash", { length: 64 }).primaryKey(),
  connectionId:   varchar("connection_id", { length: 36 }).notNull(),
  organizationId: int("organization_id").notNull(),
  clientId:       varchar("client_id", { length: 255 }).notNull(),
  redirectUri:    varchar("redirect_uri", { length: 512 }).notNull(),
  codeChallenge:  varchar("code_challenge", { length: 128 }).notNull(),
  expiresAt:      datetime("expires_at", { mode: "string", fsp: 3 }).notNull(),
  consumedAt:     datetime("consumed_at", { mode: "string", fsp: 3 }),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [unique("uq_mcp_codes_connection").on(table.connectionId)]);

/** Só o hash do token. `kind`: access | refresh. */
export const mcpTokensTable = mysqlTable("mcp_tokens", {
  tokenHash:      char("token_hash", { length: 64 }).primaryKey(),
  connectionId:   varchar("connection_id", { length: 36 }).notNull(),
  organizationId: int("organization_id").notNull(),
  kind:           varchar("kind", { length: 8 }).notNull(),
  expiresAt:      datetime("expires_at", { mode: "string", fsp: 3 }).notNull(),
  consumedAt:     datetime("consumed_at", { mode: "string", fsp: 3 }),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_mcp_tokens_connection").on(table.connectionId, table.kind),
  index("idx_mcp_tokens_expires").on(table.expiresAt),
]);

/** Só inserção. Sem conteúdo: ferramenta, desfecho e referência do objeto. */
export const mcpAccessLogTable = mysqlTable("mcp_access_log", {
  id:             bigint("id", { mode: "number" }).autoincrement().primaryKey(),
  organizationId: int("organization_id").notNull(),
  userId:         int("user_id").notNull(),
  connectionId:   varchar("connection_id", { length: 36 }).notNull(),
  clientId:       varchar("client_id", { length: 255 }).notNull(),
  tool:           varchar("tool", { length: 64 }).notNull(),
  outcome:        varchar("outcome", { length: 16 }).notNull(),
  errorCode:      varchar("error_code", { length: 48 }),
  objectRef:      varchar("object_ref", { length: 128 }),
  correlationId:  varchar("correlation_id", { length: 64 }).notNull(),
  durationMs:     int("duration_ms").notNull(),
  createdAt:      datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
}, (table) => [
  index("idx_mcp_access_org").on(table.organizationId, table.createdAt),
  index("idx_mcp_access_connection").on(table.connectionId, table.createdAt),
]);

// ─── EXP-V21 (D) — Control Center: despesas do fornecedor e câmbio declarado (0331) ───────────────────────────────
/** Despesa do FORNECEDOR (não do órgão cliente). A fatura do provedor de IA é uma linha com `ai_provider`. */
export const platformExpensesTable = mysqlTable("platform_expenses", {
  id:               int("id").autoincrement().primaryKey(),
  vendor:           varchar("vendor", { length: 160 }).notNull(),
  description:      varchar("description", { length: 255 }).notNull(),
  category:         varchar("category", { length: 24 }).notNull(),
  behavior:         varchar("behavior", { length: 8 }).notNull(),
  recurrence:       varchar("recurrence", { length: 10 }).notNull(),
  allocation:       varchar("allocation", { length: 8 }).notNull(),
  clientId:         int("client_id"),
  aiProvider:       varchar("ai_provider", { length: 32 }),
  currency:         char("currency", { length: 3 }).notNull(),
  amountCents:      bigint("amount_cents", { mode: "number" }).notNull(),
  fxBrlPerUsdMicro: bigint("fx_brl_per_usd_micro", { mode: "number" }),
  fxSource:         varchar("fx_source", { length: 120 }),
  fxReferenceOn:    varchar("fx_reference_on", { length: 10 }),
  competence:       varchar("competence", { length: 7 }).notNull(),
  competenceEnd:    varchar("competence_end", { length: 7 }),
  source:           varchar("source", { length: 16 }).notNull().default("manual"),
  documentRef:      varchar("document_ref", { length: 100 }),
  status:           varchar("status", { length: 16 }).notNull().default("active"),
  statusReason:     varchar("status_reason", { length: 500 }),
  rowVersion:       int("row_version").notNull().default(0),
  createdByUserId:  int("created_by_user_id").notNull(),
  updatedByUserId:  int("updated_by_user_id"),
  idempotencyKey:   varchar("idempotency_key", { length: 64 }).notNull(),
  requestHash:      varchar("request_hash", { length: 64 }).notNull(),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:        datetime("updated_at", { mode: "string", fsp: 3 }),
}, (table) => [
  unique("uq_platform_expenses_idempotency").on(table.idempotencyKey),
  index("idx_platform_expenses_competence").on(table.competence, table.status),
  index("idx_platform_expenses_client").on(table.clientId),
]);
export type PlatformExpenseRow = typeof platformExpensesTable.$inferSelect;

/** Câmbio declarado por competência, com fonte e data. */
export const platformFxPremisesTable = mysqlTable("platform_fx_premises", {
  competence:       varchar("competence", { length: 7 }).primaryKey(),
  brlPerUsdMicro:   bigint("brl_per_usd_micro", { mode: "number" }).notNull(),
  source:           varchar("source", { length: 120 }).notNull(),
  referenceOn:      varchar("reference_on", { length: 10 }).notNull(),
  rowVersion:       int("row_version").notNull().default(0),
  updatedByUserId:  int("updated_by_user_id").notNull(),
  correlationId:    varchar("correlation_id", { length: 64 }).notNull().default(""),
  createdAt:        datetime("created_at", { mode: "string", fsp: 3 }).default(sql`CURRENT_TIMESTAMP(3)`).notNull(),
  updatedAt:        datetime("updated_at", { mode: "string", fsp: 3 }),
});
export type PlatformFxPremiseRow = typeof platformFxPremisesTable.$inferSelect;

// ─── Central de Julgamento Inteligente (tabelas próprias do módulo) ───────────
export * from "../server/db/bidJudgmentSchema";
