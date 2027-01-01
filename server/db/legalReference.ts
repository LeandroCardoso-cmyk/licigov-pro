/**
 * A3-RD1 — Acesso GOVERNADO ao domínio de referência jurídica (Lei 14.133/2021).
 *
 * Instala (replay-safe, INSERT/no-op/fail-closed por hash), resolve (readiness temporal
 * fail-closed) e aprova/ativa (mutação de lifecycle auditada). Instalar ≠ ativar: o set
 * nasce `draft`. Escopo GLOBAL/BR-FEDERAL (não-tenant). Contrato: F-LEGAL1.1/F-LEGAL1.2.
 */
import { storedSetIntegrityIssue } from "../domain/legalReference/storedSetIntegrity";
import { and, eq } from "drizzle-orm";
import {
  legalReferenceSets, legalReferenceEntries, legalValueOverrides, legalReferenceSetEvents,
  type LegalReferenceSet, type LegalReferenceEntry, type LegalValueOverride,
} from "../../drizzle/schema";
import { getDb } from "./connection";
import {
  LEGAL_REFERENCE_V1_META, LEGAL_REFERENCE_V1_ENTRIES, LEGAL_REFERENCE_V1_OVERRIDES,
  coverageManifestObject, computeManifestHashes,
} from "../domain/legalReference/manifestV1";
import {
  LEGAL_REFERENCE_V2_ENTRIES, LEGAL_REFERENCE_V2_META, LEGAL_REFERENCE_V2_OVERRIDES,
  computeManifestHashesV2, coverageManifestObjectV2, overrideWindowKey,
} from "../domain/legalReference/manifestV2";
import type { LegalReferenceEntryV1, ManifestHashes } from "../domain/legalReference/manifestV1";
import {
  LegalReferenceError, annualValueIssue, resolveExactlyOne, isLocatorSupported, windowContains,
  type CoverageManifestShape, type CoverageReferenceValue,
} from "../domain/legalReference/readiness";
import { supersessionIssues } from "../domain/legalReference/referenceSetSupersession";

const M = LEGAL_REFERENCE_V1_META;

// ─── Instalação replay-safe (INSERT / no-op / fail-closed por hash) ───────────────

export interface InstallResult {
  readonly action: "installed" | "noop" | "skipped";
  readonly reason?: string;
  readonly setId?: number;
  readonly referenceSetContentHash: string;
}

/** Conteúdo de um manifesto pronto para instalar: um só instalador para todas as versões. */
interface InstallableManifest {
  readonly meta: {
    readonly law: string; readonly jurisdiction: string; readonly scope: string; readonly version: number;
    readonly effectiveFrom: string; readonly effectiveTo: string | null; readonly verificationMethod: string;
    readonly law_source: { readonly authority: string; readonly identifier: string; readonly url: string; readonly publicationDate: string };
  };
  readonly coverage: Record<string, unknown>;
  readonly hashes: ManifestHashes;
  readonly entries: readonly LegalReferenceEntryV1[];
  readonly overrides: readonly {
    readonly canonicalLocator: string; readonly valueCents: number; readonly effectiveFrom: string; readonly effectiveTo: string | null;
    readonly source: { readonly authority: string; readonly identifier: string; readonly url: string; readonly publicationDate: string };
    readonly contentHash: string;
  }[];
}

function manifestV1Package(): InstallableManifest {
  const hashes = computeManifestHashes();
  return {
    meta: M, coverage: coverageManifestObject(), hashes, entries: LEGAL_REFERENCE_V1_ENTRIES,
    overrides: LEGAL_REFERENCE_V1_OVERRIDES.map((o) => ({
      ...o, effectiveFrom: M.effectiveFrom, effectiveTo: M.effectiveTo, source: M.decree_source, contentHash: hashes.overrideHashes[o.canonicalLocator],
    })),
  };
}

function manifestV2Package(): InstallableManifest {
  const hashes = computeManifestHashesV2();
  return {
    meta: LEGAL_REFERENCE_V2_META, coverage: coverageManifestObjectV2(), hashes, entries: LEGAL_REFERENCE_V2_ENTRIES,
    overrides: LEGAL_REFERENCE_V2_OVERRIDES.map((o) => ({ ...o, contentHash: hashes.overrideHashes[overrideWindowKey(o)] })),
  };
}

/** Instala o V1 como `draft` (nunca ativa). Chamado pelo predeploy. */
export async function installGovernedLegalReferenceV1(): Promise<InstallResult> {
  return installManifest(manifestV1Package());
}

/**
 * Instala o V2 (valores de 2027) como `draft` (nunca ativa). NÃO é chamado pelo predeploy, pelo boot nem por rotina automática: é escrita GLOBAL
 * e exige autorização expressa (`pnpm db:install:reference --version 2`).
 */
export async function installGovernedLegalReferenceV2(): Promise<InstallResult> {
  return installManifest(manifestV2Package());
}

/**
 * Instalação replay-safe de um manifesto, sempre como `draft`:
 *  - set inexistente → INSERT (set + entries + overrides + evento) em transação;
 *  - mesma (law,jurisdiction,version) + mesmo contentHash + mesmas contagens → NO-OP (replay válido);
 *  - mesma versão + hash/contagem divergente → FAIL-CLOSED (LEGAL_REFERENCE_CONTENT_HASH_INVALID).
 * Mudança jurídica futura = nova versão (nunca reescrita in place).
 */
async function installManifest(pkg: InstallableManifest): Promise<InstallResult> {
  const db = await getDb();
  const { meta, hashes } = pkg;
  if (!db) return { action: "skipped", reason: "no-db", referenceSetContentHash: hashes.referenceSetContentHash };

  const existing = await db.select().from(legalReferenceSets).where(and(
    eq(legalReferenceSets.law, meta.law),
    eq(legalReferenceSets.jurisdiction, meta.jurisdiction),
    eq(legalReferenceSets.version, meta.version),
  )).limit(1);

  if (existing.length > 0) {
    const set = existing[0];
    const entries = await db.select().from(legalReferenceEntries).where(eq(legalReferenceEntries.setId, set.id));
    const overrides = await db.select().from(legalValueOverrides).where(eq(legalValueOverrides.setId, set.id));
    const expected = new Map(pkg.overrides.map((o) => [overrideWindowKey(o), o.contentHash]));
    const sameContent =
      set.contentHash === hashes.referenceSetContentHash &&
      set.coverageManifestHash === hashes.coverageManifestHash &&
      entries.length === pkg.entries.length &&
      overrides.length === pkg.overrides.length &&
      entries.every((e) => hashes.entryHashes[e.canonicalLocator] === e.contentHash) &&
      overrides.every((o) => expected.get(overrideWindowKey(o)) === o.contentHash) &&
      storedSetIntegrityIssue(set, entries, overrides) === null;
    if (sameContent) return { action: "noop", setId: set.id, referenceSetContentHash: hashes.referenceSetContentHash };
    throw new LegalReferenceError(
      "LEGAL_REFERENCE_CONTENT_HASH_INVALID",
      `Reference set ${meta.law} v${meta.version} já instalado com conteúdo divergente — instalação abortada (mudança jurídica exige NOVA versão, nunca reescrita).`,
    );
  }

  const setId = await db.transaction(async (tx) => {
    const insertedSet = await tx.insert(legalReferenceSets).values({
      law: meta.law, jurisdiction: meta.jurisdiction, scope: meta.scope, version: meta.version,
      status: "draft",
      coverageManifest: pkg.coverage,
      coverageManifestHash: hashes.coverageManifestHash,
      contentHash: hashes.referenceSetContentHash,
      effectiveFrom: meta.effectiveFrom, effectiveTo: meta.effectiveTo,
      sourceAuthority: meta.law_source.authority, sourceIdentifier: meta.law_source.identifier,
      verificationMethod: meta.verificationMethod,
    });
    const newSetId = insertedSet[0].insertId;

    for (const e of pkg.entries) {
      await tx.insert(legalReferenceEntries).values({
        setId: newSetId, law: meta.law, article: e.article, inciso: e.inciso, alinea: e.alinea,
        canonicalLocator: e.canonicalLocator, canonicalDisplay: e.canonicalDisplay,
        procurementType: e.procurementType, hypothesisSummary: e.hypothesisSummary,
        sourceAuthority: meta.law_source.authority, sourceIdentifier: meta.law_source.identifier,
        sourceUrl: meta.law_source.url, publicationDate: meta.law_source.publicationDate,
        contentHash: hashes.entryHashes[e.canonicalLocator],
      });
    }
    for (const o of pkg.overrides) {
      await tx.insert(legalValueOverrides).values({
        setId: newSetId, canonicalLocator: o.canonicalLocator, valueCents: o.valueCents,
        effectiveFrom: o.effectiveFrom, effectiveTo: o.effectiveTo,
        sourceAuthority: o.source.authority, sourceIdentifier: o.source.identifier,
        sourceUrl: o.source.url, publicationDate: o.source.publicationDate,
        contentHash: o.contentHash,
      });
    }
    await tx.insert(legalReferenceSetEvents).values({
      setId: newSetId, action: "installed", fromStatus: null, toStatus: "draft",
      approvedReferenceHash: null,
      details: { referenceSetContentHash: hashes.referenceSetContentHash, entries: pkg.entries.length, overrides: pkg.overrides.length },
    });
    return newSetId;
  });

  return { action: "installed", setId, referenceSetContentHash: hashes.referenceSetContentHash };
}

// ─── Getters governados ───────────────────────────────────────────────────────

export async function getReferenceSetsByLaw(law: string, jurisdiction: string): Promise<LegalReferenceSet[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(legalReferenceSets).where(and(
    eq(legalReferenceSets.law, law), eq(legalReferenceSets.jurisdiction, jurisdiction),
  ));
}

export async function getReferenceEntries(setId: number): Promise<LegalReferenceEntry[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(legalReferenceEntries).where(eq(legalReferenceEntries.setId, setId));
}

export async function getReferenceOverrides(setId: number): Promise<LegalValueOverride[]> {
  const db = await getDb();
  if (!db) return [];
  return db.select().from(legalValueOverrides).where(eq(legalValueOverrides.setId, setId));
}

// ─── Readiness / resolução (fail-closed, exatamente-um) ───────────────────────────

export interface ResolvedActiveSet {
  readonly set: LegalReferenceSet;
  readonly coverage: CoverageManifestShape;
}

/**
 * Resolve o ÚNICO set `active` aprovado e íntegro vigente em `asOfDate` para law/jurisdiction.
 * Fail-closed: ausência → SET_MISSING; múltiplos vigentes → TEMPORAL_OVERLAP; não aprovado →
 * SET_NOT_APPROVED; hash de aprovação divergente → CONTENT_HASH_INVALID; vazio → EMPTY.
 */
export async function resolveActiveReferenceSet(
  asOfDate: string, law: string = M.law, jurisdiction: string = M.jurisdiction,
): Promise<ResolvedActiveSet> {
  const all = await getReferenceSetsByLaw(law, jurisdiction);
  const active = all.filter((s) => s.status === "active");
  if (active.length === 0) throw new LegalReferenceError("LEGAL_REFERENCE_SET_MISSING", `Nenhum reference set ativo para ${law}/${jurisdiction}.`);
  const set = resolveExactlyOne(
    active.map((s) => ({ ...s, effectiveTo: s.effectiveTo ?? null })),
    asOfDate, "LEGAL_REFERENCE_VERSION_GAP", "LEGAL_REFERENCE_TEMPORAL_OVERLAP",
  ) as LegalReferenceSet;

  if (!set.approvedReferenceHash || !set.approvedByUserId) {
    throw new LegalReferenceError("LEGAL_REFERENCE_SET_NOT_APPROVED", `Reference set v${set.version} não aprovado.`);
  }
  if (set.approvedReferenceHash !== set.contentHash) {
    throw new LegalReferenceError("LEGAL_REFERENCE_CONTENT_HASH_INVALID", `Reference set v${set.version}: approvedReferenceHash ≠ contentHash.`);
  }
  const entries = await getReferenceEntries(set.id);
  if (entries.length === 0) throw new LegalReferenceError("LEGAL_REFERENCE_EMPTY", `Reference set v${set.version} sem entries.`);
  const tampered = storedSetIntegrityIssue(set, entries, await getReferenceOverrides(set.id));
  if (tampered) throw new LegalReferenceError("LEGAL_REFERENCE_CONTENT_HASH_INVALID", `Reference set v${set.version}: ${tampered}.`);

  const coverage = (set.coverageManifest ?? {}) as CoverageManifestShape;
  return { set, coverage };
}

export interface ResolvedReference {
  readonly referenceSetVersion: number;
  readonly setId: number;
  readonly entry: LegalReferenceEntry;
  readonly valueCents: number | null;
  /** RH-01 / GOV-055 — override ESCOLHIDO para a data (fonte, URL, vigência); null quando não há valor governado. */
  readonly override?: LegalValueOverride | null;
}

/**
 * Resolve um locator canônico dentro do set ativo, na data. Distingue UNSUPPORTED (fora da
 * cobertura) de NOT_FOUND (defeito de dados). Value override resolvido exatamente-um quando existir.
 */
export async function resolveGovernedReference(canonicalLocator: string, asOfDate: string): Promise<ResolvedReference> {
  const { set, coverage } = await resolveActiveReferenceSet(asOfDate);
  if (!isLocatorSupported(coverage, canonicalLocator)) {
    throw new LegalReferenceError("LEGAL_REFERENCE_UNSUPPORTED", `Locator fora da cobertura do conjunto v${set.version}: ${canonicalLocator}.`);
  }
  const entries = await getReferenceEntries(set.id);
  const matched = entries.filter((e) => e.canonicalLocator === canonicalLocator);
  if (matched.length === 0) throw new LegalReferenceError("LEGAL_REFERENCE_NOT_FOUND", `Locator na cobertura mas ausente nos dados: ${canonicalLocator}.`);
  if (matched.length > 1) throw new LegalReferenceError("LEGAL_REFERENCE_AMBIGUOUS", `Locator duplicado no set: ${canonicalLocator}.`);
  const entry = matched[0];

  const overrides = (await getReferenceOverrides(set.id)).filter((o) => o.canonicalLocator === canonicalLocator);
  let valueCents: number | null = null;
  let override: LegalValueOverride | null = null;
  if (overrides.length > 0) {
    const chosen = resolveExactlyOne(
      overrides.map((o) => ({ ...o, effectiveTo: o.effectiveTo ?? null })),
      asOfDate, "LEGAL_VALUE_OVERRIDE_MISSING", "LEGAL_REFERENCE_TEMPORAL_OVERLAP",
    ) as LegalValueOverride;
    valueCents = chosen.valueCents;
    override = chosen;
  }
  return { referenceSetVersion: set.version, setId: set.id, entry, valueCents, override };
}

/** Valor de um dispositivo que NÃO é hipótese de contratação direta (ex.: art. 75, § 7º; art. 95, § 2º). */
export interface ResolvedReferenceValue {
  readonly referenceSetVersion: number;
  readonly setId: number;
  readonly value: CoverageReferenceValue;
}

/**
 * Resolve um dispositivo de `coverageManifest.referenceValues` no conjunto ATIVO, na data. O conteúdo gravado
 * é reconferido contra os hashes por `resolveActiveReferenceSet`. Dispositivo fora da lista (ou conjunto V1, que não a tem) ⇒ UNSUPPORTED.
 */
export async function resolveGovernedValue(canonicalLocator: string, asOfDate: string): Promise<ResolvedReferenceValue> {
  const { set, coverage } = await resolveActiveReferenceSet(asOfDate);
  const windows = (coverage.referenceValues ?? []).filter((v) => v.canonicalLocator === canonicalLocator);
  if (windows.length === 0) {
    throw new LegalReferenceError("LEGAL_REFERENCE_UNSUPPORTED", `Dispositivo sem valor registrado no conjunto v${set.version}: ${canonicalLocator}.`);
  }
  const value = resolveExactlyOne(windows, asOfDate, "LEGAL_VALUE_OVERRIDE_MISSING", "LEGAL_REFERENCE_TEMPORAL_OVERLAP");
  const pending = annualValueIssue(value, asOfDate);
  if (pending) throw new LegalReferenceError("ANNUAL_UPDATE_NOT_CONFIRMED", pending);
  return { referenceSetVersion: set.version, setId: set.id, value };
}

/** Snapshot governado (entries + overrides + valor resolvido) para montar o prompt do Kernel. */
export interface GovernedCatalogItem {
  readonly canonicalLocator: string;
  readonly canonicalDisplay: string;
  readonly procurementType: "dispensa" | "inexigibilidade";
  readonly hypothesisSummary: string;
  readonly valueCents: number | null;
  /** Há valor governado para o dispositivo, mas não confirmado para a data: `valueCents` é null e isto NÃO significa "sem limite". */
  readonly valueIssue: string | null;
  readonly legalReferenceEntryId: number;
}

/** Catálogo governado vigente na data (para o assistente) — fail-closed via resolveActiveReferenceSet. */
export async function getGovernedCatalog(asOfDate: string): Promise<{ referenceSetVersion: number; setId: number; items: GovernedCatalogItem[] }> {
  const { set } = await resolveActiveReferenceSet(asOfDate);
  const entries = await getReferenceEntries(set.id);
  const overrides = await getReferenceOverrides(set.id);
  const items: GovernedCatalogItem[] = entries.map((e) => {
    const governed = overrides.filter((o) => o.canonicalLocator === e.canonicalLocator);
    const current = governed.filter((o) => windowContains({ effectiveFrom: o.effectiveFrom, effectiveTo: o.effectiveTo ?? null }, asOfDate));
    const valueIssue = governed.length === 0 ? null
      : current.length !== 1 ? `o valor vigente em ${asOfDate} não pôde ser determinado no conjunto de referência`
      : annualValueIssue(current[0], asOfDate);
    return {
      canonicalLocator: e.canonicalLocator, canonicalDisplay: e.canonicalDisplay,
      procurementType: e.procurementType, hypothesisSummary: e.hypothesisSummary,
      valueCents: current.length === 1 && !valueIssue ? current[0].valueCents : null,
      valueIssue,
      legalReferenceEntryId: e.id,
    };
  });
  return { referenceSetVersion: set.version, setId: set.id, items };
}

// ─── Aprovação / ativação (mutação de lifecycle auditada) — NÃO executada nesta fase ──────

export interface ApproveActivateInput {
  readonly law?: string;
  readonly jurisdiction?: string;
  readonly version: number;
  readonly expectedReferenceHash: string;
  readonly actorUserId: number;
  readonly actorRole?: string;
  readonly approvalSource: string;
  readonly correlationId?: string;
}

/**
 * Aprova e ATIVA o reference set (platform-level, ator humano identificado). Fail-closed se:
 * hash recebido ≠ instalado; set inexistente/incompleto; sobreposição temporal de ativos.
 * Supersede o set ativo anterior de mesma law/jurisdiction. Persiste evento append-only.
 * NÃO é executada nesta fase — é o checkpoint explícito do owner antes da LIVE.
 */
export async function approveAndActivateReferenceSet(input: ApproveActivateInput): Promise<{ setId: number; activated: true }> {
  const db = await getDb();
  if (!db) throw new LegalReferenceError("LEGAL_REFERENCE_SET_MISSING", "DB indisponível para aprovação.");
  const law = input.law ?? M.law;
  const jurisdiction = input.jurisdiction ?? M.jurisdiction;

  const found = await db.select().from(legalReferenceSets).where(and(
    eq(legalReferenceSets.law, law), eq(legalReferenceSets.jurisdiction, jurisdiction), eq(legalReferenceSets.version, input.version),
  )).limit(1);
  if (found.length === 0) throw new LegalReferenceError("LEGAL_REFERENCE_SET_MISSING", `Set v${input.version} inexistente.`);
  const set = found[0];

  if (set.contentHash !== input.expectedReferenceHash) {
    throw new LegalReferenceError("LEGAL_REFERENCE_CONTENT_HASH_INVALID", `expectedReferenceHash ≠ contentHash instalado (set v${input.version}).`);
  }
  const entries = await getReferenceEntries(set.id);
  if (entries.length === 0) throw new LegalReferenceError("LEGAL_REFERENCE_EMPTY", `Set v${input.version} incompleto (sem entries).`);
  const tampered = storedSetIntegrityIssue(set, entries, await getReferenceOverrides(set.id));
  if (tampered) throw new LegalReferenceError("LEGAL_REFERENCE_CONTENT_HASH_INVALID", `Set v${input.version}: ${tampered}; ativação recusada.`);
  // Integridade do source lineage (nenhuma entry sem authority/identifier/url).
  if (entries.some((e) => !e.sourceAuthority || !e.sourceIdentifier || !e.sourceUrl)) {
    throw new LegalReferenceError("LEGAL_REFERENCE_SOURCE_UNVERIFIED", `Set v${input.version}: source lineage incompleto.`);
  }

  // DOC-MODELS §5 — a substituição NUNCA apaga o histórico: o novo conjunto precisa cobrir a vigência e conter, idênticos, os valores
  // dos conjuntos ativos que vai substituir (a atualização anual entra como nova janela de override). Fail-closed antes de qualquer escrita.
  const activesBefore = (await getReferenceSetsByLaw(law, jurisdiction)).filter((s) => s.status === "active" && s.id !== set.id);
  const asWindow = (s: typeof set) => ({ version: s.version, effectiveFrom: s.effectiveFrom, effectiveTo: s.effectiveTo ?? null });
  // Todos os valores do conjunto: os da tabela e os do coverageManifest (dispositivos que não são hipótese de contratação direta).
  const allValues = async (s: typeof set) => [
    ...(await getReferenceOverrides(s.id)), ...((s.coverageManifest as CoverageManifestShape | null)?.referenceValues ?? []),
  ].map((o) => ({
    canonicalLocator: o.canonicalLocator, valueCents: o.valueCents, effectiveFrom: o.effectiveFrom, effectiveTo: o.effectiveTo ?? null,
    sourceIdentifier: o.sourceIdentifier, sourceUrl: o.sourceUrl,
  }));
  const history = supersessionIssues(
    await Promise.all(activesBefore.map(async (s) => ({ set: asWindow(s), overrides: await allValues(s) }))),
    { set: asWindow(set), overrides: await allValues(set) },
  );
  if (history.length) {
    throw new LegalReferenceError("LEGAL_REFERENCE_HISTORY_GAP", `Set v${input.version} não preserva o histórico dos conjuntos que substituiria: ${history.map((i) => i.message).join("; ")}.`);
  }

  await db.transaction(async (tx) => {
    // Supersede o(s) ativo(s) anterior(es) de mesma law/jurisdiction (mantém não-sobreposição).
    const actives = await tx.select().from(legalReferenceSets).where(and(
      eq(legalReferenceSets.law, law), eq(legalReferenceSets.jurisdiction, jurisdiction), eq(legalReferenceSets.status, "active"),
    ));
    // Fecha a janela TOCTOU: os ativos substituídos precisam ser exatamente os que a guarda de histórico verificou.
    const verified = new Set(activesBefore.map((s) => s.id));
    const now = actives.filter((s) => s.id !== set.id);
    if (now.length !== verified.size || now.some((s) => !verified.has(s.id))) {
      throw new LegalReferenceError("LEGAL_REFERENCE_HISTORY_GAP", `Set v${input.version}: os conjuntos ativos mudaram durante a ativação; repita a operação.`);
    }
    for (const prev of actives) {
      if (prev.id === set.id) continue;
      await tx.update(legalReferenceSets).set({ status: "superseded" }).where(eq(legalReferenceSets.id, prev.id));
      await tx.insert(legalReferenceSetEvents).values({
        setId: prev.id, action: "superseded", fromStatus: "active", toStatus: "superseded",
        actorUserId: input.actorUserId, actorRole: input.actorRole ?? null, correlationId: input.correlationId ?? null,
      });
    }
    await tx.update(legalReferenceSets).set({
      status: "active", approvedByUserId: input.actorUserId, approvedAt: new Date(),
      approvalSource: input.approvalSource, approvedReferenceHash: set.contentHash,
    }).where(eq(legalReferenceSets.id, set.id));
    await tx.insert(legalReferenceSetEvents).values({
      setId: set.id, action: "activated", fromStatus: set.status, toStatus: "active",
      actorUserId: input.actorUserId, actorRole: input.actorRole ?? null, correlationId: input.correlationId ?? null,
      approvedReferenceHash: set.contentHash,
    });
  });

  return { setId: set.id, activated: true };
}
