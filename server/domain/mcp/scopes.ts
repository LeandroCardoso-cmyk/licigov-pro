/**
 * EXP-V21 B1 — escopos do MCP Gateway (lista fechada).
 *
 * Um escopo só REDUZ o que a pessoa já pode fazer no órgão: a autorização efetiva é a interseção de identidade, vínculo ativo,
 * papel no órgão, escopo concedido, política do órgão e flag. Nenhum escopo alcança ato oficial: não existe escopo para emitir,
 * aprovar, assinar, habilitar, julgar, ratificar ou publicar, nem para o LiciGov Control Center.
 */
import type { OrgRole } from "../../../drizzle/schema";
import { roleRankAtLeast } from "../institutionalAuthority";

export const MCP_SCOPES = [
  "processos:ler",
  "tarefas:ler",
  "contratos:ler",
  "tarefas:escrever",
  "processos:preparar",
  "contratos:preparar",
] as const;
export type McpScope = (typeof MCP_SCOPES)[number];

export interface McpScopeInfo {
  readonly label: string;
  readonly description: string;
  readonly write: boolean;
  readonly minimumRole: OrgRole;
}

export const MCP_SCOPE_INFO: Readonly<Record<McpScope, McpScopeInfo>> = {
  "processos:ler": {
    label: "Consultar processos, prazos e pendências",
    description: "Ver número, objeto, etapa e situação de licitações, contratações diretas e registros acompanhados, o calendário (com vencimentos de contratos), os totais do departamento e as pendências.",
    write: false, minimumRole: "viewer",
  },
  "tarefas:ler": {
    label: "Consultar tarefas", description: "Ver as tarefas do departamento e seus prazos.", write: false, minimumRole: "viewer",
  },
  "contratos:ler": {
    label: "Consultar detalhes de contratos",
    description: "Ver contratado, valor, vigência, aditivos e situação dos contratos, e a lista de contratações diretas.", write: false, minimumRole: "viewer",
  },
  "tarefas:escrever": {
    label: "Criar, atualizar e comentar tarefas", description: "As alterações ficam registradas em seu nome.", write: true, minimumRole: "operator",
  },
  "processos:preparar": {
    label: "Abrir processos e preparar rascunhos",
    description: "Cria processo e rascunho de DFD, ETP ou TR. Rascunho não é documento oficial e precisa ser revisado na plataforma.",
    write: true, minimumRole: "operator",
  },
  "contratos:preparar": {
    label: "Cadastrar minuta de contrato e registro legado",
    description: "Cria contrato em minuta e registros para acompanhamento. Não ativa, não assina e não publica.", write: true, minimumRole: "operator",
  },
};

export const MCP_READ_SCOPES: readonly McpScope[] = MCP_SCOPES.filter((s) => !MCP_SCOPE_INFO[s].write);

export function isMcpScope(value: unknown): value is McpScope {
  return typeof value === "string" && (MCP_SCOPES as readonly string[]).includes(value);
}

/** Lê o parâmetro `scope` (separado por espaço). Vazio ⇒ consulta. Escopo desconhecido é devolvido à parte (nunca concedido). */
export function parseScopeParameter(raw: string | null | undefined): { scopes: McpScope[]; unknown: string[] } {
  const parts = Array.from(new Set((raw ?? "").split(/\s+/).filter(Boolean)));
  if (parts.length === 0) return { scopes: [...MCP_READ_SCOPES], unknown: [] };
  return { scopes: MCP_SCOPES.filter((s) => parts.includes(s)), unknown: parts.filter((p) => !isMcpScope(p)) };
}

export function roleAllowsScope(role: OrgRole, scope: McpScope): boolean {
  return roleRankAtLeast(role, MCP_SCOPE_INFO[scope].minimumRole);
}

/** Interseção efetiva: escopos concedidos ∩ papel atual ∩ política de escrita do órgão. */
export function effectiveScopes(granted: readonly McpScope[], role: OrgRole, writeEnabled: boolean): McpScope[] {
  return granted.filter((s) => roleAllowsScope(role, s) && (writeEnabled || !MCP_SCOPE_INFO[s].write));
}
