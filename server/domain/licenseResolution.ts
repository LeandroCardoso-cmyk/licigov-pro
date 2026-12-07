/**
 * ADMIN-1 — Resolução da licença VIGENTE e política comercial de licenciamento. Puro, sem I/O.
 *
 * FONTE ÚNICA DE VERDADE por par (organização, módulo):
 *  1. a linha com `current_key = "{org}:{módulo}"` (gravada só pelo serviço governado; UNIQUE no banco);
 *  2. na falta dela, a ÚNICA linha legada (`current_key` NULL) — interpretação inequívoca;
 *  3. mais de uma linha legada e nenhuma vigente ⇒ AMBÍGUO: o sistema NÃO escolhe qual prevalece
 *     (mutação recusada com BLOCKED_DATA_RECONCILIATION; leitura permissiva — ver `computeModuleLicenseStatus`).
 *
 * VIGÊNCIA: datas de calendário `AAAA-MM-DD`, término INCLUSIVO, avaliadas no fuso America/Sao_Paulo. Valor legado
 * com horário (ISO) usa os 10 primeiros caracteres; valor ilegível é sinalizado (`integrity: "invalid_date"`) e não
 * expira a licença (a empresa não penaliza o órgão por inconsistência do próprio registro).
 *
 * Dimensões independentes (Constituição — Back-office do Fornecedor): licença comercial ≠ RBAC institucional ≠
 * feature flag ≠ exigência legal. Esta política responde apenas "o órgão contratou este módulo?".
 */

export type LicenseCommercialStatus = "active" | "suspended";

export type LicenseState =
  | "active"
  | "expiring_soon"
  | "expired"
  | "suspended"
  | "not_contracted"
  | "reactivated"
  | "scheduled";

export type LicenseIntegrity = "ok" | "ambiguous" | "invalid_date";

export const LICENSE_EXPIRING_SOON_DAYS = 30;

export const LICENSE_STATE_LABELS: Readonly<Record<LicenseState, string>> = {
  active: "Ativa",
  expiring_soon: "Próxima do vencimento",
  expired: "Expirada",
  suspended: "Suspensa comercialmente",
  not_contracted: "Não contratada",
  reactivated: "Reativada",
  scheduled: "Agendada (início futuro)",
};

export interface LicenseRow {
  readonly id: string;
  readonly organizationId: number;
  readonly businessDomainCode: string;
  readonly plan: string;
  readonly active: number | boolean;
  readonly activationDate: string;
  readonly expirationDate: string | null;
  readonly currentKey: string | null;
  readonly commercialStatus: string | null;
  readonly rowVersion: number;
  readonly reactivatedAt: string | null;
  readonly createdAt: string;
}

export type LicenseResolution =
  | { readonly kind: "none" }
  | { readonly kind: "current"; readonly row: LicenseRow }
  | { readonly kind: "legacy_single"; readonly row: LicenseRow }
  | { readonly kind: "ambiguous"; readonly rows: readonly LicenseRow[] };

export function licenseCurrentKey(organizationId: number, businessDomainCode: string): string {
  return `${organizationId}:${businessDomainCode}`;
}

export function resolveLicenseRows(rows: readonly LicenseRow[], organizationId: number, businessDomainCode: string): LicenseResolution {
  const pair = rows.filter((r) => r.organizationId === organizationId && r.businessDomainCode === businessDomainCode);
  const key = licenseCurrentKey(organizationId, businessDomainCode);
  const current = pair.find((r) => r.currentKey === key);
  if (current) return { kind: "current", row: current };
  const legacy = pair.filter((r) => r.currentKey === null || r.currentKey === undefined);
  if (legacy.length === 0) return { kind: "none" };
  if (legacy.length === 1) return { kind: "legacy_single", row: legacy[0] };
  return { kind: "ambiguous", rows: legacy };
}

/** Data de calendário (AAAA-MM-DD) no fuso America/Sao_Paulo. */
export function calendarDateInSaoPaulo(now: Date): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(now);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Valida e canoniza uma data de calendário real (rejeita 30/02). */
export function parseCalendarDate(value: string | null | undefined): string | null {
  if (typeof value !== "string") return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(value.trim());
  if (!m) return null;
  const y = Number(m[1]); const mo = Number(m[2]); const d = Number(m[3]);
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d) return null;
  return `${m[1]}-${m[2]}-${m[3]}`;
}

/** Dias corridos de `from` até `to` (ambos AAAA-MM-DD). */
export function daysBetweenCalendarDates(from: string, to: string): number {
  const a = Date.parse(`${from}T00:00:00Z`);
  const b = Date.parse(`${to}T00:00:00Z`);
  return Math.round((b - a) / 86_400_000);
}

export function rowCommercialStatus(row: Pick<LicenseRow, "commercialStatus" | "active">): LicenseCommercialStatus {
  if (row.commercialStatus === "active" || row.commercialStatus === "suspended") return row.commercialStatus;
  return row.active === 1 || row.active === true ? "active" : "suspended";
}

export interface ModuleLicenseStatus {
  readonly businessDomainCode: string;
  readonly state: LicenseState;
  readonly integrity: LicenseIntegrity;
  /** `current` = registro governado; `legacy` = linha legada única ainda não adotada; `none`/`ambiguous` conforme o caso. */
  readonly source: "current" | "legacy" | "none" | "ambiguous";
  readonly licenseId: string | null;
  readonly plan: string | null;
  readonly commercialStatus: LicenseCommercialStatus | null;
  readonly validFrom: string | null;
  readonly validUntil: string | null;
  readonly daysRemaining: number | null;
  readonly rowVersion: number | null;
  readonly reactivatedAt: string | null;
  readonly candidateCount: number;
}

function evaluateRow(row: LicenseRow, today: string): { state: LicenseState; integrity: LicenseIntegrity; validUntil: string | null; daysRemaining: number | null } {
  const status = rowCommercialStatus(row);
  const rawUntil = row.expirationDate && row.expirationDate.trim() !== "" ? row.expirationDate : null;
  const validUntil = parseCalendarDate(rawUntil);
  const integrity: LicenseIntegrity = rawUntil !== null && validUntil === null ? "invalid_date" : "ok";
  const daysRemaining = validUntil ? daysBetweenCalendarDates(today, validUntil) : null;
  if (status === "suspended") return { state: "suspended", integrity, validUntil, daysRemaining };
  // Início futuro: contratada, mas ainda não vigente — não libera novas operações antes do início.
  const validFrom = parseCalendarDate(row.activationDate);
  if (validFrom !== null && validFrom > today) return { state: "scheduled", integrity, validUntil, daysRemaining };
  if (daysRemaining !== null && daysRemaining < 0) return { state: "expired", integrity, validUntil, daysRemaining };
  if (daysRemaining !== null && daysRemaining <= LICENSE_EXPIRING_SOON_DAYS) return { state: "expiring_soon", integrity, validUntil, daysRemaining };
  if (row.reactivatedAt) return { state: "reactivated", integrity, validUntil, daysRemaining };
  return { state: "active", integrity, validUntil, daysRemaining };
}

const PERMISSIVENESS: readonly LicenseState[] = ["active", "reactivated", "expiring_soon", "scheduled", "expired", "suspended", "not_contracted"];

function statusFromRow(code: string, row: LicenseRow, today: string, source: "current" | "legacy", candidateCount: number): ModuleLicenseStatus {
  const ev = evaluateRow(row, today);
  return {
    businessDomainCode: code,
    state: ev.state,
    integrity: ev.integrity,
    source,
    licenseId: row.id,
    plan: row.plan,
    commercialStatus: rowCommercialStatus(row),
    validFrom: parseCalendarDate(row.activationDate),
    validUntil: ev.validUntil,
    daysRemaining: ev.daysRemaining,
    rowVersion: row.rowVersion,
    reactivatedAt: row.reactivatedAt,
    candidateCount,
  };
}

/**
 * Estado comercial do módulo para o órgão. Em par AMBÍGUO, a leitura é PERMISSIVA (o estado mais favorável entre as
 * linhas legadas) e marcada `integrity: "ambiguous"`: a inconsistência histórica é da empresa, não do órgão, e é
 * exposta no relatório de integridade para reconciliação humana. Mutações em par ambíguo são recusadas.
 */
export function computeModuleLicenseStatus(rows: readonly LicenseRow[], organizationId: number, code: string, today: string): ModuleLicenseStatus {
  const res = resolveLicenseRows(rows, organizationId, code);
  if (res.kind === "none") {
    return {
      businessDomainCode: code, state: "not_contracted", integrity: "ok", source: "none", licenseId: null, plan: null,
      commercialStatus: null, validFrom: null, validUntil: null, daysRemaining: null, rowVersion: null, reactivatedAt: null,
      candidateCount: 0,
    };
  }
  if (res.kind === "current") return statusFromRow(code, res.row, today, "current", 1);
  if (res.kind === "legacy_single") return statusFromRow(code, res.row, today, "legacy", 1);
  const evaluated = res.rows.map((r) => statusFromRow(code, r, today, "legacy", res.rows.length));
  evaluated.sort((a, b) => PERMISSIVENESS.indexOf(a.state) - PERMISSIVENESS.indexOf(b.state));
  return { ...evaluated[0], integrity: "ambiguous", source: "ambiguous", licenseId: null, rowVersion: null };
}

export function licenseStateAllowsNewOperations(state: LicenseState): boolean {
  return state === "active" || state === "expiring_soon" || state === "reactivated";
}

// ─── Política de aplicação (enforcement) ──────────────────────────────────────

/**
 * Classes de operação (mapeamento dos consumidores reais). SÓ `module_exclusive_new_operation` pode ser restringida
 * pela licença; consulta/exportação histórica, dependências compartilhadas, atos institucionais, operações
 * preparatórias e administração de plataforma NUNCA são bloqueadas por falta de licença.
 */
export type LicensedOperationKind =
  | "module_exclusive_new_operation"
  | "preparatory"
  | "history_read"
  | "history_export"
  | "shared_dependency"
  | "institutional_act"
  | "platform_admin";

export interface LicensedOperationDecision {
  readonly allowed: boolean;
  readonly reason: "not_restricted_operation" | "license_allows" | "license_restricts";
}

export function decideLicensedOperation(status: Pick<ModuleLicenseStatus, "state">, operation: LicensedOperationKind): LicensedOperationDecision {
  if (operation !== "module_exclusive_new_operation") return { allowed: true, reason: "not_restricted_operation" };
  return licenseStateAllowsNewOperations(status.state)
    ? { allowed: true, reason: "license_allows" }
    : { allowed: false, reason: "license_restricts" };
}

// ─── Mutações governadas (transições) ─────────────────────────────────────────

export type GovernedLicenseAction = "grant" | "renew" | "suspend" | "reactivate";

export const GOVERNED_LICENSE_ACTION_LABELS: Readonly<Record<GovernedLicenseAction, string>> = {
  grant: "Concessão",
  renew: "Definição de vigência / renovação",
  suspend: "Suspensão comercial",
  reactivate: "Reativação",
};

/** Valida a transição sobre o registro atual (null = não contratado). Retorna a mensagem de recusa ou null. */
export function validateGovernedTransition(action: GovernedLicenseAction, current: { commercialStatus: LicenseCommercialStatus } | null): string | null {
  if (action === "grant") return current ? "O módulo já possui licença: use Renovar, Suspender ou Reativar." : null;
  if (!current) return "O módulo não está contratado por este órgão: conceda a licença primeiro.";
  if (action === "suspend" && current.commercialStatus === "suspended") return "A licença já está suspensa comercialmente.";
  if (action === "reactivate" && current.commercialStatus !== "suspended") return "Só uma licença suspensa pode ser reativada.";
  return null;
}

/** Vigência informada pelo operador: início opcional (padrão hoje), término opcional (sem término = indeterminada). */
export function validateLicenseTerm(input: { validFrom?: string | null; validUntil?: string | null }, today: string): { ok: true; validFrom: string; validUntil: string | null } | { ok: false; message: string } {
  const validFrom = input.validFrom ? parseCalendarDate(input.validFrom) : today;
  if (!validFrom || (input.validFrom && input.validFrom.trim().length !== 10)) return { ok: false, message: "Data de início inválida (use AAAA-MM-DD)." };
  if (input.validUntil === null || input.validUntil === undefined || input.validUntil === "") return { ok: true, validFrom, validUntil: null };
  const validUntil = parseCalendarDate(input.validUntil);
  if (!validUntil || input.validUntil.trim().length !== 10) return { ok: false, message: "Data de término inválida (use AAAA-MM-DD)." };
  if (validUntil < validFrom) return { ok: false, message: "O término da vigência não pode ser anterior ao início." };
  if (validUntil < today) return { ok: false, message: "O término da vigência não pode estar no passado." };
  return { ok: true, validFrom, validUntil };
}
