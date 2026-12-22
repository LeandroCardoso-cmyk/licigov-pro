/**
 * ADMIN-UX-03 — persistência da identidade empresarial do FORNECEDOR (`platform_company_profile`, linha única id = 1).
 *
 * Toda mutação: transação, trava (`FOR UPDATE`) da linha, CAS por `row_version` (o primeiro cadastro exige
 * `expectedRowVersion: null`; cadastro concorrente ⇒ chave duplicada ⇒ conflito), autoridade revalidada e auditoria na
 * MESMA transação (fail-closed). A auditoria registra QUAIS campos mudaram — nunca os valores (o representante legal é
 * pessoa física).
 */
import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { platformCompanyProfileTable, type PlatformCompanyProfileRow } from "../../drizzle/schema";
import {
  insertControlCenterAudit,
  isDuplicateKeyError,
  requireControlCenterDb,
  type ControlCenterActor,
  type DbExecutor,
} from "./controlCenterShared";
import { CommercialRecordError } from "./commercialRecords";
import {
  normalizeConditions,
  parseConditionsJson,
  SUPPLIER_CONDITION_KEYS,
  SUPPLIER_PROFILE_FIELD_KEYS,
  validateSupplierProfile,
  type CommercialConditions,
  type SupplierIssuerSnapshot,
  type SupplierProfileInput,
  type SupplierProfileValues,
} from "@shared/supplierCompanyProfile";

export const SUPPLIER_PROFILE_ID = 1;
const nowSql = sql`CURRENT_TIMESTAMP(3)`;
const VERSION_CONFLICT_MESSAGE = "Os dados da empresa foram alterados por outra operação. Recarregue e tente novamente.";

export function supplierProfileValues(r: PlatformCompanyProfileRow): SupplierProfileValues {
  return {
    legalName: r.legalName, tradeName: r.tradeName, cnpj: r.cnpj, legalRepName: r.legalRepName, legalRepRole: r.legalRepRole,
    cep: r.cep, street: r.street, streetNumber: r.streetNumber, complement: r.complement, district: r.district, city: r.city,
    uf: r.uf, commercialEmail: r.commercialEmail, phone: r.phone, website: r.website,
    defaultConditions: parseConditionsJson(r.defaultConditionsJson) ?? normalizeConditions(null),
  };
}

/** Visão para a tela (sem a chave do storage). */
export function supplierProfileView(r: PlatformCompanyProfileRow | null) {
  if (!r) return null;
  return {
    ...supplierProfileValues(r),
    logo: r.logoFileKey && r.logoSha256
      ? { sha256: r.logoSha256, mimeType: r.logoMimeType, size: r.logoSize, updatedAt: r.logoUpdatedAt }
      : null,
    rowVersion: r.rowVersion,
    updatedByUserId: r.updatedByUserId,
    updatedAt: r.updatedAt ?? r.createdAt,
  };
}

export async function getSupplierProfileRow(executor?: DbExecutor): Promise<PlatformCompanyProfileRow | null> {
  const db = executor ?? (await requireControlCenterDb());
  const [row] = await db.select().from(platformCompanyProfileTable).where(eq(platformCompanyProfileTable.id, SUPPLIER_PROFILE_ID)).limit(1);
  return row ?? null;
}

async function lockProfile(tx: DbExecutor, expectedRowVersion: number | null) {
  const [row] = await tx.select().from(platformCompanyProfileTable).where(eq(platformCompanyProfileTable.id, SUPPLIER_PROFILE_ID)).for("update");
  if ((row?.rowVersion ?? null) !== expectedRowVersion) throw new CommercialRecordError("VERSION_CONFLICT", VERSION_CONFLICT_MESSAGE);
  return row ?? null;
}

function changedFields(before: SupplierProfileValues | null, after: SupplierProfileValues): string[] {
  const out: string[] = [];
  for (const k of SUPPLIER_PROFILE_FIELD_KEYS) if ((before?.[k] ?? null) !== (after[k] ?? null)) out.push(k);
  for (const k of SUPPLIER_CONDITION_KEYS) {
    if ((before?.defaultConditions[k] ?? null) !== after.defaultConditions[k]) out.push(`defaultConditions.${k}`);
  }
  return out;
}

export async function saveSupplierProfile(input: SupplierProfileInput & ControlCenterActor & { expectedRowVersion: number | null }) {
  const v = validateSupplierProfile(input);
  if (!v.ok) {
    const first = Object.values(v.errors)[0];
    throw new CommercialRecordError("INVALID", first ?? "Dados da empresa inválidos.");
  }
  const value = v.value;
  const columns = {
    legalName: value.legalName, tradeName: value.tradeName, cnpj: value.cnpj, legalRepName: value.legalRepName,
    legalRepRole: value.legalRepRole, cep: value.cep, street: value.street, streetNumber: value.streetNumber,
    complement: value.complement, district: value.district, city: value.city, uf: value.uf,
    commercialEmail: value.commercialEmail, phone: value.phone, website: value.website,
    defaultConditionsJson: JSON.stringify(value.defaultConditions),
  };
  const db = await requireControlCenterDb();
  try {
    await db.transaction(async (tx) => {
      const before = await lockProfile(tx, input.expectedRowVersion);
      const fields = changedFields(before ? supplierProfileValues(before) : null, value);
      const nextVersion = before ? before.rowVersion + 1 : 0;
      await insertControlCenterAudit(tx, input, {
        event: before ? "supplier_company_profile_updated" : "supplier_company_profile_created",
        changedFields: fields, rowVersion: nextVersion,
      });
      if (!before) {
        await tx.insert(platformCompanyProfileTable).values({
          id: SUPPLIER_PROFILE_ID, ...columns, rowVersion: 0, updatedByUserId: input.actorUserId, correlationId: input.correlationId.slice(0, 64),
        });
      } else {
        await tx.update(platformCompanyProfileTable).set({
          ...columns, rowVersion: nextVersion, updatedByUserId: input.actorUserId, correlationId: input.correlationId.slice(0, 64), updatedAt: nowSql,
        }).where(eq(platformCompanyProfileTable.id, SUPPLIER_PROFILE_ID));
      }
    });
  } catch (err) {
    if (isDuplicateKeyError(err)) throw new CommercialRecordError("VERSION_CONFLICT", VERSION_CONFLICT_MESSAGE);
    throw err;
  }
  return supplierProfileView(await getSupplierProfileRow());
}

/** Troca/remove o logotipo (o objeto ANTERIOR permanece no storage: propostas enviadas podem referenciá-lo). */
export async function setSupplierLogoRecord(input: ControlCenterActor & {
  expectedRowVersion: number;
  logo: { fileKey: string; sha256: string; mimeType: string; size: number } | null;
}) {
  const db = await requireControlCenterDb();
  await db.transaction(async (tx) => {
    const before = await lockProfile(tx, input.expectedRowVersion);
    if (!before) throw new CommercialRecordError("INVALID", "Cadastre os dados da empresa antes de enviar o logotipo.");
    await insertControlCenterAudit(tx, input, {
      event: input.logo ? "supplier_company_logo_replaced" : "supplier_company_logo_removed",
      previousSha256: before.logoSha256 ?? null, sha256: input.logo?.sha256 ?? null, rowVersion: before.rowVersion + 1,
    });
    await tx.update(platformCompanyProfileTable).set({
      logoFileKey: input.logo?.fileKey ?? null, logoSha256: input.logo?.sha256 ?? null, logoMimeType: input.logo?.mimeType ?? null,
      logoSize: input.logo?.size ?? null, logoUpdatedAt: input.logo ? nowSql : null,
      rowVersion: before.rowVersion + 1, updatedByUserId: input.actorUserId, correlationId: input.correlationId.slice(0, 64), updatedAt: nowSql,
    }).where(eq(platformCompanyProfileTable.id, SUPPLIER_PROFILE_ID));
  });
  return supplierProfileView(await getSupplierProfileRow());
}

/** Referência interna do logotipo VIGENTE (chave do storage vem só do banco; nunca exposta ao cliente). */
export function supplierLogoRef(row: PlatformCompanyProfileRow | null | undefined): { fileKey: string; sha256: string; mimeType: string } | null {
  return row?.logoFileKey && row.logoSha256 && row.logoMimeType ? { fileKey: row.logoFileKey, sha256: row.logoSha256, mimeType: row.logoMimeType } : null;
}

/** Snapshot (dados + impressão digital) da identidade VIGENTE — usado no envio da proposta, dentro da transação. */
export function buildIssuerSnapshot(row: PlatformCompanyProfileRow | null, capturedAt: Date = new Date()): { json: string; sha256: string } {
  let profile: SupplierIssuerSnapshot["profile"] = null;
  if (row) {
    const { defaultConditions: _omit, ...identity } = supplierProfileValues(row);
    profile = identity;
  }
  const snapshot: SupplierIssuerSnapshot = {
    schema: 1,
    capturedAt: capturedAt.toISOString(),
    profileRowVersion: row?.rowVersion ?? null,
    profile,
    logo: supplierLogoRef(row),
  };
  const json = JSON.stringify(snapshot);
  return { json, sha256: createHash("sha256").update(json).digest("hex") };
}

/** Padrões vigentes do fornecedor (para pré-preencher proposta nova); null = empresa sem cadastro. */
export async function getDefaultConditions(executor?: DbExecutor): Promise<CommercialConditions | null> {
  const row = await getSupplierProfileRow(executor);
  return row ? (parseConditionsJson(row.defaultConditionsJson) ?? normalizeConditions(null)) : null;
}
