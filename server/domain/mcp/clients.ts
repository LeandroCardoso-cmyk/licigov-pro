/**
 * EXP-V21 B1 — catálogo FECHADO de aplicativos que podem se conectar ao MCP Gateway.
 *
 * Todos são clientes públicos (sem segredo): a proteção é PKCE S256 + endereço de retorno conferido. Não há registro dinâmico nem busca
 * de documento de metadados em endereço informado pelo solicitante (evita gravação anônima e requisição de servidor a endereço
 * arbitrário). Os identificadores em forma de URL são comparados com esta lista e NUNCA são acessados pela rede.
 *
 * Fonte: os dois documentos de metadados publicados pelo Claude (as próprias URLs abaixo), lidos em 27/12/2026, e
 * https://claude.com/docs/connectors/building/authentication. Mudança lá exige revisão deste catálogo.
 *
 * ChatGPT: identidade e retorno ESTÁVEIS de https://developers.openai.com/plugins/build/auth (consulta de 28/12/2026). Só valem porque
 * toda resposta de autorização leva `iss` igual ao emissor publicado (RFC 9207). Os endereços por conexão (`/connector/oauth/{id}` e
 * `/oauth/{id}/client.json`) NÃO são aceitos. Ver docs/architecture/MCP_CHATGPT_COMPATIBILITY.md.
 *
 * Estar no catálogo é ser RECONHECIDO, não autorizado. Aplicativo com `control` só funciona no órgão em que as duas decisões existem: a
 * liberação da plataforma (flag do próprio órgão, sem valor global) e a habilitação pela administração do órgão. Ver
 * docs/architecture/MCP_APP_TENANT_CONTROL.md.
 */
import { MCP_READ_SCOPES, type McpScope } from "./scopes";

export interface McpClientControl {
  /** Flag de `tenant_feature_flags`, lida SEM valor global, sem percentual e sem cache. */
  readonly tenantFlag: string;
  /** Teto do aplicativo em qualquer órgão: nenhuma configuração passa daqui. */
  readonly maxScopes: readonly McpScope[];
}

export interface McpClient {
  readonly clientId: string;
  readonly name: string;
  readonly redirectUris: readonly string[];
  /** Endereço de retorno na própria máquina: a porta é ignorada (RFC 8252 §7.3). */
  readonly allowLoopback: boolean;
  readonly loopbackPaths: readonly string[];
  /** `false` ⇒ recusado em qualquer órgão: consentimento, troca, renovação e uso, inclusive de conexão já existente. */
  readonly available: boolean;
  /** `null` ⇒ valem só a flag geral e a política do órgão (Claude e Claude Code). */
  readonly control: McpClientControl | null;
  readonly note: string;
}

export const MCP_CLIENTS: readonly McpClient[] = [
  {
    clientId: "https://claude.ai/oauth/mcp-oauth-client-metadata",
    name: "Claude",
    redirectUris: ["https://claude.ai/api/mcp/auth_callback"],
    allowLoopback: false, loopbackPaths: [], available: true, control: null,
    note: "Web, computador e celular: adicione o endereço do servidor como conector personalizado.",
  },
  {
    clientId: "https://claude.ai/oauth/claude-code-client-metadata",
    name: "Claude Code",
    redirectUris: [], allowLoopback: true, loopbackPaths: ["/callback"], available: true, control: null,
    note: "Uso no terminal: o retorno acontece no próprio computador.",
  },
  {
    clientId: "https://chatgpt.com/oauth/client.json",
    name: "ChatGPT",
    redirectUris: ["https://chatgpt.com/connector_platform_oauth_redirect"],
    allowLoopback: false, loopbackPaths: [], available: true,
    // Desligado em TODOS os órgãos até as duas decisões por órgão. Só consulta.
    control: { tenantFlag: "FF_MCP_APP_CHATGPT", maxScopes: MCP_READ_SCOPES },
    note: "Só consultas. Adicione o endereço do servidor como conector.",
  },
];

export function findMcpClient(clientId: string | null | undefined): McpClient | null {
  const found = MCP_CLIENTS.find((c) => c.clientId === clientId);
  return found && found.available ? found : null;
}

export const CONTROLLED_MCP_CLIENTS = MCP_CLIENTS.filter((c): c is McpClient & { control: McpClientControl } => c.control !== null);

const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost"]);

export function isLoopbackRedirect(uri: string): boolean {
  try { return LOOPBACK_HOSTS.has(new URL(uri).hostname); } catch { return false; }
}

/** Conferência exata; para retorno local, só a porta varia. Sem fragmento, usuário, senha ou parâmetros. */
export function isRedirectAllowed(client: McpClient, uri: string): boolean {
  if (client.redirectUris.includes(uri)) return true;
  if (!client.allowLoopback) return false;
  let url: URL;
  try { url = new URL(uri); } catch { return false; }
  return url.protocol === "http:" && LOOPBACK_HOSTS.has(url.hostname) && !url.username && !url.password
    && url.search === "" && url.hash === "" && !uri.includes("#") && !uri.includes("?") && client.loopbackPaths.includes(url.pathname);
}
