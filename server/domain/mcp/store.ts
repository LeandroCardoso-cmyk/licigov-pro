/**
 * EXP-V21 B1 — contrato de persistência do MCP Gateway (tabelas reservadas na migration 0330).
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

/** Decisão do órgão sobre UM aplicativo controlado. Sem linha = desligado. */
export interface McpAppPolicy {
  readonly enabled: boolean;
  readonly scopes: readonly McpScope[];
  /** Sobe a cada mudança e a cada invalidação; entra na chave das conexões. */
  readonly rowVersion: number;
}

export interface McpAppPolicyChange {
  readonly organizationId: number;
  readonly clientId: string;
  readonly enabled: boolean;
  readonly scopes: readonly McpScope[];
  readonly expectedRowVersion: number;
  readonly actor: { readonly userId: number; readonly name: string | null; readonly email: string | null; readonly role: string };
  readonly correlationId: string;
  readonly now: Date;
}

/** `general_off`: a política geral do órgão está desligada, então nenhum aplicativo pode ser ligado. */
export type McpAppPolicyOutcome = "saved" | "unchanged" | "conflict" | "general_off";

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
  /** Só em aplicativo controlado: habilitação e vínculo vigentes no consentimento. Mudou um deles, a conexão não vale mais. */
  readonly grantKey: string | null;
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
  /**
   * CAS por `expectedRowVersion` (0 = ainda sem linha). `false` ⇒ outra pessoa alterou antes. Desligar também desliga os aplicativos
   * controlados e encerra as conexões deles, na mesma transação; religar não os traz de volta.
   */
  savePolicy(p: { organizationId: number; enabled: boolean; writeEnabled: boolean; expectedRowVersion: number; userId: number; actor?: { name: string | null; email: string | null; role: string }; correlationId: string }): Promise<boolean>;
  /** `enabled` só vem ligado se a política geral ainda for a da decisão: alteração feita por build anterior desliga o aplicativo. */
  getAppPolicy(organizationId: number, clientId: string): Promise<McpAppPolicy | null>;
  /** CAS. Mudança, fim das conexões anteriores do aplicativo no órgão e trilha: tudo ou nada. */
  saveAppPolicy(p: McpAppPolicyChange): Promise<McpAppPolicyOutcome>;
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
