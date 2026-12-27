/**
 * EXP-V21 B1 — contrato de persistência do MCP Gateway (tabelas reservadas na migration 0331).
 *
 * As operações de uso único (código e token de renovação) são ATÔMICAS por contrato: entre duas chamadas concorrentes, só uma
 * recebe `true`. Todo método que lê dado de órgão recebe `organizationId` explícito.
 */
import type { McpScope } from "./scopes";

export interface McpOrgPolicy {
  readonly organizationId: number;
  readonly enabled: boolean;
  readonly writeEnabled: boolean;
  readonly rowVersion: number;
}

export type McpConnectionStatus = "pending" | "active" | "revoked";

export interface McpConnection {
  readonly id: string;
  readonly organizationId: number;
  readonly userId: number;
  readonly clientId: string;
  readonly clientName: string;
  readonly scopes: readonly McpScope[];
  readonly resource: string;
  readonly sessionAmr: "pwd" | "mfa" | null;
  readonly tokenVersion: number;
  readonly status: McpConnectionStatus;
  readonly createdAt: Date;
  readonly expiresAt: Date;
  readonly lastUsedAt: Date | null;
  readonly revokedAt: Date | null;
  readonly revokedReason: string | null;
}

export interface McpAuthorizationCode {
  readonly codeHash: string;
  readonly connectionId: string;
  readonly organizationId: number;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

export interface McpTokenRow {
  readonly tokenHash: string;
  readonly connectionId: string;
  readonly organizationId: number;
  readonly kind: "access" | "refresh";
  readonly expiresAt: Date;
  readonly consumedAt: Date | null;
}

/** `started`: gravado ANTES de uma ferramenta que altera dados; sem esse registro a operação não acontece. */
export type McpOutcome = "started" | "ok" | "denied" | "error";

export interface McpAccessLogEntry {
  readonly organizationId: number;
  readonly userId: number;
  readonly connectionId: string;
  readonly clientId: string;
  readonly tool: string;
  readonly outcome: McpOutcome;
  readonly errorCode: string | null;
  readonly objectRef: string | null;
  readonly correlationId: string;
  readonly durationMs: number;
}

export interface McpStoredLogEntry extends McpAccessLogEntry { readonly createdAt: Date }

export interface McpStore {
  getPolicy(organizationId: number): Promise<McpOrgPolicy | null>;
  /** CAS por `expectedRowVersion` (0 = ainda sem linha). `false` ⇒ outra pessoa alterou antes. */
  savePolicy(p: { organizationId: number; enabled: boolean; writeEnabled: boolean; expectedRowVersion: number; userId: number; correlationId: string }): Promise<boolean>;
  /** Conexão pendente e código nascem juntos (tudo ou nada). */
  createConnectionWithCode(connection: Omit<McpConnection, "status" | "lastUsedAt" | "revokedAt" | "revokedReason"> & { correlationId: string },
    code: Omit<McpAuthorizationCode, "consumedAt" | "connectionId" | "organizationId" | "clientId">): Promise<void>;
  getCode(codeHash: string): Promise<McpAuthorizationCode | null>;
  /** Consome o código, ativa a conexão e grava os tokens na MESMA transação. `false` ⇒ código já usado, vencido ou conexão revogada. */
  redeemCode(codeHash: string, now: Date, tokens: readonly Omit<McpTokenRow, "consumedAt">[]): Promise<boolean>;
  getToken(tokenHash: string): Promise<McpTokenRow | null>;
  /** Consome o token de renovação e grava os novos na MESMA transação. `false` ⇒ já consumido, vencido ou conexão inativa. */
  rotateRefresh(tokenHash: string, now: Date, tokens: readonly Omit<McpTokenRow, "consumedAt">[]): Promise<boolean>;
  getConnection(id: string): Promise<McpConnection | null>;
  listConnections(organizationId: number, userId?: number): Promise<McpConnection[]>;
  touchConnection(id: string, now: Date): Promise<void>;
  /** Idempotente. Restrita ao órgão (e ao titular quando `userId`). Devolve `false` se não encontrou conexão nesse escopo. */
  revokeConnection(p: { id: string; organizationId: number; userId?: number; revokedByUserId: number | null; reason: string; now: Date }): Promise<boolean>;
  appendLog(entry: McpAccessLogEntry): Promise<void>;
  listLog(organizationId: number, limit: number, userId?: number): Promise<McpStoredLogEntry[]>;
}
