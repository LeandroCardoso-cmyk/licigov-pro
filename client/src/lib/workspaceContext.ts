/**
 * ACCESS-UX-01 — ambiente ativo no navegador (Control Center × ambiente institucional de um órgão).
 *
 * Só ESTADO DE APRESENTAÇÃO e de roteamento: diz ao cliente qual organização enviar e se a conta de plataforma está
 * operando como servidor do órgão (`x-licigov-workspace: institutional`). O servidor revalida cada requisição com a
 * membership real; nada aqui concede acesso. Lógica pura (storage injetável) para ser testável sem DOM.
 *
 * - `licigov:workspaceMode` é estado de SESSÃO (some no logout/login, ver `sessionState.ts`).
 * - `licigov:lastWorkspace:u<id>` é a preferência do DISPOSITIVO por usuário (último ambiente aberto), usada só como
 *   sugestão no próximo login e sempre reconferida contra a lista de vínculos devolvida pelo servidor.
 */
import { SELECTED_ORGANIZATION_ID_STORAGE_KEY } from "@/const";
import { INSTITUTIONAL_WORKSPACE, WORKSPACE_HEADER } from "@shared/workspaceContext";

export const WORKSPACE_MODE_STORAGE_KEY = "licigov:workspaceMode";
const LAST_WORKSPACE_PREFIX = "licigov:lastWorkspace:u";

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type WorkspaceTarget =
  | { target: "institutional"; organizationId: number }
  | { target: "control_center" };

/** Ambiente ativo deduzido do storage: institucional (conta de plataforma como servidor), órgão selecionado ou nenhum. */
export type ActiveWorkspace =
  | { kind: "institutional"; organizationId: number }
  | { kind: "organization"; organizationId: number }
  | { kind: "none" };

function safeGet(storage: ReadStorage | null | undefined, key: string): string | null {
  try {
    return storage?.getItem(key) ?? null;
  } catch {
    return null;
  }
}

function parseOrgId(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  const n = Number(raw.trim());
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

export function readActiveWorkspace(storage: ReadStorage | null | undefined): ActiveWorkspace {
  const organizationId = parseOrgId(safeGet(storage, SELECTED_ORGANIZATION_ID_STORAGE_KEY));
  if (organizationId === null) return { kind: "none" };
  return safeGet(storage, WORKSPACE_MODE_STORAGE_KEY) === INSTITUTIONAL_WORKSPACE
    ? { kind: "institutional", organizationId }
    : { kind: "organization", organizationId };
}

/** Aplica o ambiente no storage da sessão. Control Center = nenhuma organização selecionada. */
export function applyWorkspace(storage: WriteStorage | null | undefined, ws: WorkspaceTarget): void {
  if (!storage) return;
  try {
    if (ws.target === "institutional") {
      storage.setItem(SELECTED_ORGANIZATION_ID_STORAGE_KEY, String(ws.organizationId));
      storage.setItem(WORKSPACE_MODE_STORAGE_KEY, INSTITUTIONAL_WORKSPACE);
    } else {
      storage.removeItem(SELECTED_ORGANIZATION_ID_STORAGE_KEY);
      storage.removeItem(WORKSPACE_MODE_STORAGE_KEY);
    }
  } catch {
    /* storage indisponível: o servidor continua sendo a autoridade */
  }
}

/** Acesso TÉCNICO (Control Center → Organizações → gerenciar): órgão selecionado SEM o modo institucional. */
export function applyTechnicalAccess(storage: WriteStorage | null | undefined, organizationId: number): void {
  if (!storage) return;
  try {
    storage.setItem(SELECTED_ORGANIZATION_ID_STORAGE_KEY, String(organizationId));
    storage.removeItem(WORKSPACE_MODE_STORAGE_KEY);
  } catch {
    /* idem */
  }
}

export function rememberLastWorkspace(storage: WriteStorage | null | undefined, userId: number, ws: WorkspaceTarget): void {
  if (!storage || !Number.isSafeInteger(userId) || userId <= 0) return;
  try {
    storage.setItem(
      `${LAST_WORKSPACE_PREFIX}${userId}`,
      ws.target === "institutional" ? `institutional:${ws.organizationId}` : "control_center",
    );
  } catch {
    /* preferência é opcional */
  }
}

export function readLastWorkspace(storage: ReadStorage | null | undefined, userId: number): WorkspaceTarget | null {
  const raw = safeGet(storage, `${LAST_WORKSPACE_PREFIX}${userId}`);
  if (raw === "control_center") return { target: "control_center" };
  const m = raw ? /^institutional:(\d+)$/.exec(raw) : null;
  const organizationId = m ? parseOrgId(m[1]) : null;
  return organizationId === null ? null : { target: "institutional", organizationId };
}

export interface MyWorkspaces {
  controlCenter: boolean;
  organizations: ReadonlyArray<{ id: number; nome: string; role: string; readOnly?: boolean }>;
}

/**
 * Ambiente inicial após o login (sem `returnTo`). A preferência só vale se o servidor ainda a autoriza (lista atual de
 * vínculos / conta de plataforma). Conta de plataforma sem preferência válida ⇒ Control Center (comportamento anterior).
 * Servidor de órgão com um único vínculo ⇒ resolvido pelo servidor (sem cabeçalho).
 */
export function initialWorkspace(
  ws: MyWorkspaces,
  last: WorkspaceTarget | null,
): WorkspaceTarget | null {
  if (last?.target === "institutional" && ws.organizations.some((o) => o.id === last.organizationId)) return last;
  if (ws.controlCenter) return { target: "control_center" };
  return null;
}

/** O órgão ativo ainda consta dos vínculos do usuário? (revogação ⇒ voltar à escolha de ambiente). */
export function activeWorkspaceStillAuthorized(active: ActiveWorkspace, ws: MyWorkspaces, isPlatformAccount: boolean): boolean {
  if (active.kind === "none") return true;
  // Acesso técnico da conta de plataforma não depende de vínculo (o servidor exige `tenant.support` e audita).
  if (active.kind === "organization" && isPlatformAccount) return true;
  return ws.organizations.some((o) => o.id === active.organizationId);
}

/**
 * O shell institucional precisa que o usuário escolha um ambiente antes de montar consultas de tenant?
 * - conta de plataforma sem órgão selecionado (nem institucional nem técnico);
 * - servidor com mais de um vínculo e nenhum selecionado.
 */
export function needsWorkspaceChoice(active: ActiveWorkspace, ws: MyWorkspaces, isPlatformAccount: boolean): boolean {
  if (active.kind !== "none") return false;
  return isPlatformAccount || ws.organizations.length > 1;
}

/** Cabeçalhos de tenant do lote tRPC (usado em main.tsx). Sem órgão selecionado, nenhum cabeçalho. */
export function workspaceRequestHeaders(storage: ReadStorage | null | undefined): Record<string, string> {
  const active = readActiveWorkspace(storage);
  if (active.kind === "none") return {};
  const headers: Record<string, string> = { "x-organization-id": String(active.organizationId) };
  if (active.kind === "institutional") headers[WORKSPACE_HEADER] = INSTITUTIONAL_WORKSPACE;
  return headers;
}
