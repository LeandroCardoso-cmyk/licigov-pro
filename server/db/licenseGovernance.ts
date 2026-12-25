/**
 * ADMIN-1 — Licenciamento GOVERNADO por organização: motor ÚNICO de escrita e de leitura de `licensed_modules`.
 *
 * Mutação (conceder, renovar/definir vigência, suspender, reativar), numa única transação:
 *  1. idempotência: `idempotency_key` já registrada ⇒ replay inócuo (MESMO pedido, conferido pelo `request_hash`) ou
 *     IDEMPOTENCY_KEY_REUSED (pedido diferente); a chave é relida DEPOIS da trava do órgão (replay concorrente);
 *  2. trava a ORGANIZAÇÃO (`SELECT … FOR UPDATE`) — serializa toda escrita de licença do órgão (sem duplicidade
 *     concorrente) — e as linhas do par;
 *  3. resolve a licença vigente (`licenseResolution`): par AMBÍGUO ⇒ BLOCKED_DATA_RECONCILIATION (nada é escolhido);
 *     linha legada ÚNICA é ADOTADA (recebe `current_key`), sem alterar as demais;
 *  4. CAS opcional (`expectedRowVersion`);
 *  5. grava `audit_logs` + evento APPEND-ONLY em `licensed_module_events` + a linha vigente. Qualquer falha ⇒
 *     rollback integral (auditoria atômica, fail-closed).
 */

import { createHash, randomBytes } from "crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { auditLogs, licensedModuleEventsTable, licensedModulesTable, organizations } from "../../drizzle/schema";
import { getDb } from "./connection";
import {
  assertActorAuthorityInTx, isDuplicateKeyError, requireControlCenterDb, type DbExecutor, type RequiredPlatformAuthority,
} from "./controlCenterShared";
import {
  calendarDateInSaoPaulo,
  computeModuleLicenseStatus,
  licenseCurrentKey,
  resolveLicenseRows,
  rowCommercialStatus,
  validateGovernedTransition,
  validateLicenseTerm,
  type GovernedLicenseAction,
  type LicenseRow,
  type ModuleLicenseStatus,
} from "../domain/licenseResolution";
import { ALL_BUSINESS_DOMAIN_CODES, type BusinessDomainCode } from "../domain/businessDomain";

export class LicenseGovernanceError extends Error {
  constructor(
    readonly code:
      | "ORG_NOT_FOUND"
      | "BLOCKED_DATA_RECONCILIATION"
      | "VERSION_CONFLICT"
      | "INVALID_TRANSITION"
      | "INVALID_TERM"
      | "IDEMPOTENCY_KEY_REUSED",
    message: string,
  ) {
    super(message);
    this.name = "LicenseGovernanceError";
  }
}

const LICENSE_SELECT = {
  id: licensedModulesTable.id,
  organizationId: licensedModulesTable.organizationId,
  businessDomainCode: licensedModulesTable.businessDomainCode,
  plan: licensedModulesTable.plan,
  active: licensedModulesTable.active,
  activationDate: licensedModulesTable.activationDate,
  expirationDate: licensedModulesTable.expirationDate,
  currentKey: licensedModulesTable.currentKey,
  commercialStatus: licensedModulesTable.commercialStatus,
  rowVersion: licensedModulesTable.rowVersion,
  reactivatedAt: licensedModulesTable.reactivatedAt,
  createdAt: licensedModulesTable.createdAt,
};

/** Leitura: sem banco, degrada para "não contratado" (padrão getDb() do módulo); escrita nunca degrada (fail-closed). */
export async function listLicenseRows(organizationId: number, ex?: DbExecutor): Promise<LicenseRow[]> {
  const db = ex ?? (await getDb());
  if (!db) return [];
  return db.select(LICENSE_SELECT).from(licensedModulesTable).where(eq(licensedModulesTable.organizationId, organizationId));
}

/** Estado comercial de TODOS os módulos do registry para o órgão (ausentes = não contratados). */
export async function getOrganizationLicenseStatuses(organizationId: number, now: Date = new Date()): Promise<ModuleLicenseStatus[]> {
  const rows = await listLicenseRows(organizationId);
  const today = calendarDateInSaoPaulo(now);
  const codes = new Set<string>([...ALL_BUSINESS_DOMAIN_CODES, ...rows.map((r) => r.businessDomainCode)]);
  return Array.from(codes).map((code) => computeModuleLicenseStatus(rows, organizationId, code, today));
}

export async function getModuleLicenseStatus(organizationId: number, code: string, now: Date = new Date()): Promise<ModuleLicenseStatus> {
  const db = await getDb();
  const rows = db ? await db.select(LICENSE_SELECT).from(licensedModulesTable)
    .where(and(eq(licensedModulesTable.organizationId, organizationId), eq(licensedModulesTable.businessDomainCode, code))) : [];
  return computeModuleLicenseStatus(rows, organizationId, code, calendarDateInSaoPaulo(now));
}

export interface GovernedLicenseMutation {
  organizationId: number;
  businessDomainCode: BusinessDomainCode;
  action: GovernedLicenseAction;
  plan?: string;
  validFrom?: string | null;
  validUntil?: string | null;
  reason?: string | null;
  expectedRowVersion?: number;
  idempotencyKey: string;
  actorUserId: number;
  correlationId: string;
  ipAddress?: string;
  /** ADMIN-6 — revalidada dentro da transação. */
  requiredAuthorities?: readonly RequiredPlatformAuthority[];
  now?: Date;
}

export interface GovernedLicenseResult {
  outcome: "applied" | "replayed";
  eventId: number;
  status: ModuleLicenseStatus;
}

function snapshot(row: LicenseRow | null) {
  if (!row) return null;
  return {
    licenseId: row.id, plan: row.plan, commercialStatus: rowCommercialStatus(row), active: row.active === 1 || row.active === true,
    validFrom: row.activationDate || null, validUntil: row.expirationDate, rowVersion: row.rowVersion,
    governed: row.currentKey !== null, reactivatedAt: row.reactivatedAt,
  };
}

async function findEventByIdempotencyKey(ex: DbExecutor, key: string) {
  const [ev] = await ex.select().from(licensedModuleEventsTable).where(eq(licensedModuleEventsTable.idempotencyKey, key)).limit(1);
  return ev ?? null;
}

/**
 * Pedido CANÔNICO da mutação (o que o operador pediu, não o resultado): mesma chave de idempotência com pedido
 * diferente — ex.: outra data de término depois de uma resposta perdida — é recusada, nunca tratada como replay.
 * `undefined` (campo não enviado) é distinto de `null` (campo limpo).
 */
export function governedLicenseRequestHash(m: Pick<GovernedLicenseMutation,
  "organizationId" | "businessDomainCode" | "action" | "plan" | "validFrom" | "validUntil" | "reason" | "expectedRowVersion">): string {
  const opt = (v: string | number | null | undefined) => (v === undefined ? { unset: true } : { value: v });
  const canonical = JSON.stringify([
    m.organizationId, m.businessDomainCode, m.action, opt(m.plan), opt(m.validFrom), opt(m.validUntil),
    opt(m.reason ?? null), opt(m.expectedRowVersion),
  ]);
  return createHash("sha256").update(canonical).digest("hex");
}

/** Sinal interno: a chave foi gravada por uma operação concorrente já confirmada (relida após a trava do órgão). */
class ConcurrentReplaySignal extends Error {}

async function replayResult(key: string, m: GovernedLicenseMutation): Promise<GovernedLicenseResult> {
  const db = await requireControlCenterDb();
  const ev = await findEventByIdempotencyKey(db, key);
  if (!ev) throw new LicenseGovernanceError("IDEMPOTENCY_KEY_REUSED", "Chave de idempotência em uso por outra operação.");
  if (ev.organizationId !== m.organizationId || ev.businessDomainCode !== m.businessDomainCode || ev.action !== m.action
    || ev.requestHash !== governedLicenseRequestHash(m)) {
    throw new LicenseGovernanceError(
      "IDEMPOTENCY_KEY_REUSED",
      "Esta chave de idempotência já foi usada por um pedido diferente. Recarregue a licença e repita a operação.",
    );
  }
  return { outcome: "replayed", eventId: ev.id, status: await getModuleLicenseStatus(m.organizationId, m.businessDomainCode, m.now) };
}

export async function applyGovernedLicenseMutation(m: GovernedLicenseMutation): Promise<GovernedLicenseResult> {
  const db = await requireControlCenterDb();
  const now = m.now ?? new Date();
  const today = calendarDateInSaoPaulo(now);
  const existing = await findEventByIdempotencyKey(db, m.idempotencyKey);
  if (existing) return replayResult(m.idempotencyKey, m);
  const requestHash = governedLicenseRequestHash(m);

  let eventId: number;
  try {
    eventId = await db.transaction(async (tx) => {
      const [org] = await tx.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, m.organizationId)).for("update");
      if (!org) throw new LicenseGovernanceError("ORG_NOT_FOUND", "Organização não encontrada.");
      // ADMIN-6 — autoridade do ator revalidada dentro da transação (rebaixamento/revogação concorrente ⇒ recusa).
      await assertActorAuthorityInTx(tx, m.actorUserId, m.requiredAuthorities);
      // Replay concorrente: a operação que segurava a trava do órgão pode ter gravado esta mesma chave (primeira
      // leitura consistente da transação ⇒ enxerga o que já foi confirmado antes da trava ser obtida).
      if (await findEventByIdempotencyKey(tx, m.idempotencyKey)) throw new ConcurrentReplaySignal();
      const rows = await tx.select(LICENSE_SELECT).from(licensedModulesTable)
        .where(and(eq(licensedModulesTable.organizationId, m.organizationId), eq(licensedModulesTable.businessDomainCode, m.businessDomainCode)))
        .for("update");
      const res = resolveLicenseRows(rows, m.organizationId, m.businessDomainCode);
      if (res.kind === "ambiguous") {
        throw new LicenseGovernanceError(
          "BLOCKED_DATA_RECONCILIATION",
          `Há ${res.rows.length} registros históricos de licença para este módulo e nenhum vigente. O sistema não escolhe qual prevalece: é necessária reconciliação humana dos dados antes de qualquer alteração.`,
        );
      }
      const target = res.kind === "none" ? null : res.row;
      if (m.expectedRowVersion !== undefined && (target?.rowVersion ?? 0) !== m.expectedRowVersion) {
        throw new LicenseGovernanceError("VERSION_CONFLICT", "A licença foi alterada por outra operação. Recarregue e tente novamente.");
      }
      const transitionError = validateGovernedTransition(m.action, target ? { commercialStatus: rowCommercialStatus(target) } : null);
      if (transitionError) throw new LicenseGovernanceError("INVALID_TRANSITION", transitionError);

      let validFrom = target?.activationDate ? target.activationDate.slice(0, 10) : today;
      let validUntil: string | null = target?.expirationDate ?? null;
      // Reativação sem término informado (vazio ou nulo) MANTÉM a vigência atual; nunca a torna indeterminada.
      if (m.action === "grant" || m.action === "renew" || (m.action === "reactivate" && m.validUntil != null && m.validUntil !== "")) {
        const term = validateLicenseTerm({
          validFrom: m.action === "reactivate" ? validFrom : m.validFrom ?? (target ? validFrom : null),
          validUntil: m.validUntil,
        }, today);
        if (!term.ok) throw new LicenseGovernanceError("INVALID_TERM", term.message);
        validFrom = term.validFrom;
        validUntil = term.validUntil;
      }
      const nextStatus = m.action === "suspend" ? "suspended" : m.action === "reactivate" ? "active" : target ? rowCommercialStatus(target) : "active";
      const plan = m.plan ?? target?.plan ?? "professional";
      const key = licenseCurrentKey(m.organizationId, m.businessDomainCode);
      const nextVersion = (target?.rowVersion ?? 0) + 1;
      const licenseId = target?.id ?? randomBytes(10).toString("hex");
      const after: LicenseRow = {
        id: licenseId, organizationId: m.organizationId, businessDomainCode: m.businessDomainCode, plan,
        active: nextStatus === "active" ? 1 : 0, activationDate: validFrom, expirationDate: validUntil, currentKey: key,
        commercialStatus: nextStatus, rowVersion: nextVersion,
        // "Reativada" sinaliza a retomada até a próxima renovação/suspensão (não é um rótulo permanente).
        reactivatedAt: m.action === "reactivate" ? now.toISOString() : m.action === "renew" || m.action === "suspend" ? null : target?.reactivatedAt ?? null,
        createdAt: target?.createdAt ?? now.toISOString(),
      };
      const auditEvent = target && res.kind === "legacy_single" ? `module_license_${m.action}_adopting_legacy` : `module_license_${m.action}`;

      await tx.insert(auditLogs).values({
        adminId: m.actorUserId,
        targetUserId: null,
        action: "other",
        ipAddress: m.ipAddress,
        details: JSON.stringify({
          event: auditEvent,
          organizationId: m.organizationId,
          businessDomainCode: m.businessDomainCode,
          before: snapshot(target),
          after: snapshot(after),
          reason: m.reason ?? null,
          idempotencyKey: m.idempotencyKey,
          correlationId: m.correlationId,
        }),
      });
      const [ev] = await tx.insert(licensedModuleEventsTable).values({
        licensedModuleId: licenseId,
        organizationId: m.organizationId,
        businessDomainCode: m.businessDomainCode,
        action: m.action,
        beforeJson: target ? JSON.stringify({ ...snapshot(target), adoptedFromLegacy: res.kind === "legacy_single" }) : null,
        afterJson: JSON.stringify(snapshot(after)),
        reason: m.reason ?? null,
        actorUserId: m.actorUserId,
        idempotencyKey: m.idempotencyKey,
        requestHash,
        correlationId: m.correlationId,
      }).$returningId();

      const values = {
        plan,
        active: nextStatus === "active" ? 1 : 0,
        activationDate: validFrom,
        expirationDate: validUntil,
        currentKey: key,
        commercialStatus: nextStatus,
        rowVersion: nextVersion,
        updatedAt: sql`CURRENT_TIMESTAMP(3)`,
        updatedByUserId: m.actorUserId,
        correlationId: m.correlationId.slice(0, 64),
        ...(m.action === "reactivate" ? { reactivatedAt: sql`CURRENT_TIMESTAMP(3)` } : {}),
        ...(m.action === "renew" || m.action === "suspend" ? { reactivatedAt: null } : {}),
      };
      if (target) {
        const upd = await tx.update(licensedModulesTable).set(values)
          .where(and(eq(licensedModulesTable.id, target.id), eq(licensedModulesTable.rowVersion, target.rowVersion)));
        const affected = Number((upd as unknown as Array<{ affectedRows?: number }>)[0]?.affectedRows ?? 0);
        if (affected !== 1) throw new LicenseGovernanceError("VERSION_CONFLICT", "A licença foi alterada por outra operação. Recarregue e tente novamente.");
      } else {
        await tx.insert(licensedModulesTable).values({
          id: licenseId, organizationId: m.organizationId, businessDomainCode: m.businessDomainCode,
          licensedFeatures: "[]", ...values,
        });
      }
      return ev.id;
    });
  } catch (err) {
    // Replay concorrente com a mesma chave (relida após a trava, ou UNIQUE idempotency_key) ⇒ operação já gravada.
    if (err instanceof ConcurrentReplaySignal || isDuplicateKeyError(err)) return replayResult(m.idempotencyKey, m);
    throw err;
  }
  return { outcome: "applied", eventId, status: await getModuleLicenseStatus(m.organizationId, m.businessDomainCode, now) };
}

export async function listLicenseEvents(organizationId: number, code?: string, limit = 100) {
  const db = await requireControlCenterDb();
  const where = code
    ? and(eq(licensedModuleEventsTable.organizationId, organizationId), eq(licensedModuleEventsTable.businessDomainCode, code))
    : eq(licensedModuleEventsTable.organizationId, organizationId);
  return db.select().from(licensedModuleEventsTable).where(where)
    .orderBy(desc(licensedModuleEventsTable.id)).limit(Math.min(Math.max(limit, 1), 500));
}

export interface LicenseIntegrityReport {
  governedPairs: number;
  legacySinglePairs: number;
  ambiguousPairs: number;
  ambiguousSample: Array<{ organizationId: number; businessDomainCode: string; rows: number }>;
}

/** Relatório AGREGADO de integridade (sem conteúdo institucional): base para decidir a ativação do enforcement. */
export async function getLicenseIntegrityReport(): Promise<LicenseIntegrityReport> {
  const db = await requireControlCenterDb();
  const pairs = await db.select({
    organizationId: licensedModulesTable.organizationId,
    businessDomainCode: licensedModulesTable.businessDomainCode,
    total: sql<number>`COUNT(*)`,
    governed: sql<number>`SUM(CASE WHEN ${licensedModulesTable.currentKey} IS NOT NULL THEN 1 ELSE 0 END)`,
  }).from(licensedModulesTable).groupBy(licensedModulesTable.organizationId, licensedModulesTable.businessDomainCode);
  let governedPairs = 0; let legacySinglePairs = 0;
  const ambiguous: LicenseIntegrityReport["ambiguousSample"] = [];
  for (const p of pairs) {
    const total = Number(p.total); const governed = Number(p.governed);
    if (governed > 0) governedPairs++;
    else if (total === 1) legacySinglePairs++;
    else ambiguous.push({ organizationId: p.organizationId, businessDomainCode: p.businessDomainCode, rows: total });
  }
  return { governedPairs, legacySinglePairs, ambiguousPairs: ambiguous.length, ambiguousSample: ambiguous.slice(0, 50) };
}

/** Resumo agregado das licenças da plataforma por estado (visão geral do Control Center). */
export async function getPlatformLicenseSummary(now: Date = new Date()): Promise<Record<string, number>> {
  const db = await requireControlCenterDb();
  const rows: LicenseRow[] = await db.select(LICENSE_SELECT).from(licensedModulesTable);
  const today = calendarDateInSaoPaulo(now);
  const pairs = new Map<string, { org: number; code: string }>();
  for (const r of rows) pairs.set(`${r.organizationId}:${r.businessDomainCode}`, { org: r.organizationId, code: r.businessDomainCode });
  const summary: Record<string, number> = {};
  for (const { org, code } of Array.from(pairs.values())) {
    const st = computeModuleLicenseStatus(rows, org, code, today);
    summary[st.state] = (summary[st.state] ?? 0) + 1;
    if (st.integrity !== "ok") summary[`integrity_${st.integrity}`] = (summary[`integrity_${st.integrity}`] ?? 0) + 1;
  }
  return summary;
}

/** ADMIN-4 — estado de cada par órgão × módulo (para alertas de vencimento do Control Center). Somente leitura. */
export async function listPlatformLicensePairs(now: Date = new Date()): Promise<Array<{ organizationId: number; code: string; state: string; validUntil: string | null; licenseId: string | null; plan: string | null }>> {
  const db = await requireControlCenterDb();
  const rows: LicenseRow[] = await db.select(LICENSE_SELECT).from(licensedModulesTable);
  const today = calendarDateInSaoPaulo(now);
  const pairs = new Map<string, { org: number; code: string }>();
  for (const r of rows) pairs.set(`${r.organizationId}:${r.businessDomainCode}`, { org: r.organizationId, code: r.businessDomainCode });
  return Array.from(pairs.values()).map(({ org, code }) => {
    const st = computeModuleLicenseStatus(rows, org, code, today);
    return { organizationId: org, code, state: st.state, validUntil: st.validUntil, licenseId: st.licenseId, plan: st.plan };
  });
}
