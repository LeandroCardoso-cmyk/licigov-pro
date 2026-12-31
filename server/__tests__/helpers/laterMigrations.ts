/**
 * Artefatos das migrations 0329 em diante, para os smokes que comparam o banco ANTES e DEPOIS de atualizar até a versão mais nova.
 * Lista nominal e única: só o que está aqui fica fora da comparação; qualquer outra mudança continua reprovando. Cada migration tem
 * o seu próprio smoke.
 */
const TABLES = [
  "consultation_conversations", "consultation_attachments", // 0329
  "mcp_org_policies", "mcp_connections", "mcp_authorization_codes", "mcp_tokens", "mcp_access_log", // 0330
  "platform_expenses", "platform_fx_premises", // 0331
  "judgment_workspaces", "judgment_documents", "judgment_document_pages", "judgment_records", // 0332
  "mcp_org_app_policies", // 0333 (a coluna `grant_key` fica em mcp_connections, já listada acima)
];
/** 0331, anuláveis: linha antiga do medidor fica NULL. */
export const LATER_AI_USAGE_COLUMNS = ["execution_key", "module_code", "process_ref", "latency_ms", "outcome", "attempts"];
const COLUMNS: Record<string, string[]> = {
  institutional_consultations: ["conversation_id", "conversation_turn"], // 0329, anuláveis
  ai_usage_ledger: LATER_AI_USAGE_COLUMNS,
};
const INDEXES: Record<string, string[]> = {
  institutional_consultations: ["uq_institutional_consultations_turn"], // 0329
  ai_usage_ledger: ["uq_aul_execution_key"], // 0331
};

const list = (names: readonly string[]): string => names.map((n) => `'${n}'`).join(", ");
const except = (field: string, by: Record<string, string[]>): string =>
  ` AND TABLE_NAME NOT IN (${list(TABLES)})${Object.entries(by).map(([t, names]) => ` AND NOT (TABLE_NAME = '${t}' AND ${field} IN (${list(names)}))`).join("")}`;

/** Trechos de WHERE para INFORMATION_SCHEMA.COLUMNS e INFORMATION_SCHEMA.STATISTICS. */
export const EXCEPT_LATER_COLUMNS = except("COLUMN_NAME", COLUMNS);
export const EXCEPT_LATER_INDEXES = except("INDEX_NAME", INDEXES);
