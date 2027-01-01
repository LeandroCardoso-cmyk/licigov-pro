/**
 * Modo TV — estado da leitura (puro). Regras:
 *  - recusa de autorização, sessão expirada ou troca de usuário/órgão LIMPA os dados e bloqueia até alguém agir;
 *  - falha de rede mantém a última leitura, sinalizada como desatualizada, com novas tentativas cada vez mais espaçadas;
 *  - sem confirmação do servidor por `EXPIRE_AFTER_MS`, os dados saem da tela (o acesso não pôde ser reconferido).
 */
import type { TvPanel } from "@shared/tvPanel";

export const REFRESH_MS = 60_000;
export const STALE_AFTER_MS = 3 * 60_000;
export const EXPIRE_AFTER_MS = 10 * 60_000;
const BACKOFF_BASE_MS = 15_000;
const BACKOFF_MAX_MS = 5 * 60_000;

export type TvBlock = "session" | "access" | "context" | "organization";

export interface TvState {
  readonly panel: TvPanel | null;
  /** Instante local da última resposta aceita. */
  readonly lastOkAt: number | null;
  /** Última vez em que o servidor confirmou o acesso (na pausa, a tela não muda, mas o acesso continua sendo conferido). */
  readonly checkedAt: number | null;
  readonly failures: number;
  readonly blocked: TvBlock | null;
  /** Leitura retirada da tela por falta de reconferência. */
  readonly expired: boolean;
  /** Usuário + órgão da primeira leitura: qualquer outro bloqueia. */
  readonly scope: string | null;
}

export type TvAction =
  | { type: "ok"; panel: TvPanel; at: number; frozen?: boolean }
  | { type: "error"; code: string | null }
  | { type: "tick"; at: number }
  | { type: "context" }
  | { type: "restart" };

export const INITIAL_TV_STATE: TvState = { panel: null, lastOkAt: null, checkedAt: null, failures: 0, blocked: null, expired: false, scope: null };

const BLOCK_BY_CODE: Readonly<Record<string, TvBlock>> = { UNAUTHORIZED: "session", FORBIDDEN: "access", BAD_REQUEST: "organization", NOT_FOUND: "access" };

const block = (reason: TvBlock): TvState => ({ ...INITIAL_TV_STATE, blocked: reason });

export function tvReducer(state: TvState, action: TvAction): TvState {
  if (action.type === "restart") return INITIAL_TV_STATE;
  if (state.blocked) return state;
  switch (action.type) {
    case "ok":
      if (state.scope !== null && state.scope !== action.panel.scope) return block("context");
      if (action.frozen && state.panel) return { ...state, checkedAt: action.at, failures: 0 };
      return { panel: action.panel, lastOkAt: action.at, checkedAt: action.at, failures: 0, blocked: null, expired: false, scope: action.panel.scope };
    case "error": {
      const reason = action.code ? BLOCK_BY_CODE[action.code] : undefined;
      return reason ? block(reason) : { ...state, failures: state.failures + 1 };
    }
    // Sessão ou órgão mudou em outra aba: some já; a leitura seguinte confirma (mesmo escopo) ou bloqueia.
    case "context": return { ...state, panel: null, lastOkAt: null, checkedAt: null };
    case "tick":
      return state.panel && state.checkedAt !== null && action.at - state.checkedAt >= EXPIRE_AFTER_MS
        ? { ...state, panel: null, expired: true } : state;
    default: return state;
  }
}

/** Intervalo até a próxima leitura: 60 s em regime normal; 15, 30, 60… até 300 s enquanto houver falha. */
export function nextDelay(failures: number): number {
  return failures === 0 ? REFRESH_MS : Math.min(BACKOFF_MAX_MS, BACKOFF_BASE_MS * 2 ** (failures - 1));
}

export function isStale(state: TvState, now: number): boolean {
  return state.panel !== null && state.lastOkAt !== null && (state.failures > 0 || now - state.lastOkAt >= STALE_AFTER_MS);
}

/** Código tRPC do erro; 401/403 sem corpo tRPC também contam como recusa. Falha de rede ⇒ null. */
export function errorCode(error: unknown): string | null {
  const data = (error as { data?: { code?: unknown; httpStatus?: unknown } } | null)?.data;
  if (typeof data?.code === "string") return data.code;
  const status = typeof data?.httpStatus === "number" ? data.httpStatus
    : (error as { meta?: { response?: { status?: number } } } | null)?.meta?.response?.status;
  return status === 401 ? "UNAUTHORIZED" : status === 403 ? "FORBIDDEN" : null;
}
