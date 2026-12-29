/** MCP-CHATGPT-COMPAT-01 — liga ou desliga o ChatGPT no catálogo SÓ na memória do teste. No produto ele nasce desligado. */
import { MCP_CLIENTS } from "../../domain/mcp/clients";

export const CHATGPT_CLIENT_ID = "https://chatgpt.com/oauth/client.json";

export function setChatgptAvailableForTest(available: boolean): void {
  const entry = MCP_CLIENTS.find((c) => c.clientId === CHATGPT_CLIENT_ID);
  if (!entry) throw new Error("ChatGPT ausente do catálogo");
  (entry as { available: boolean }).available = available;
}
