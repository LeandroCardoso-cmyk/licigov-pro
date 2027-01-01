/**
 * LEGAL-READINESS-2027-01 — reconferência do conjunto GRAVADO: os hashes são recalculados a partir das linhas, e não só comparados entre si.
 * Sem isso, um valor alterado direto no banco passaria com o hash antigo na instalação repetida, na ativação e na leitura.
 */
import { sha256Hex } from "./contentHash";

interface StoredSet {
  readonly law: string; readonly jurisdiction: string; readonly scope: string; readonly version: number; readonly coverageManifest: unknown;
  readonly coverageManifestHash: string; readonly contentHash: string; readonly effectiveFrom: string; readonly effectiveTo: string | null;
}
interface StoredSource { readonly sourceAuthority: string; readonly sourceIdentifier: string; readonly sourceUrl: string; readonly publicationDate: string | null; readonly contentHash: string }
interface StoredEntry extends StoredSource {
  readonly law: string; readonly article: string; readonly inciso: string | null; readonly alinea: string | null; readonly canonicalLocator: string;
  readonly canonicalDisplay: string; readonly procurementType: string; readonly hypothesisSummary: string;
}
interface StoredOverride extends StoredSource { readonly canonicalLocator: string; readonly valueCents: number; readonly effectiveFrom: string; readonly effectiveTo: string | null }

/** Ordem canônica: dispositivo e, no mesmo dispositivo, início da vigência. A mesma do V1 e do V2. */
export const byLocatorAndStart = (a: { canonicalLocator: string; effectiveFrom?: string }, b: { canonicalLocator: string; effectiveFrom?: string }): number =>
  a.canonicalLocator !== b.canonicalLocator ? (a.canonicalLocator < b.canonicalLocator ? -1 : 1) : (a.effectiveFrom ?? "") < (b.effectiveFrom ?? "") ? -1 : 1;

const sourceOf = (r: StoredSource): Record<string, unknown> => ({ sourceAuthority: r.sourceAuthority, sourceIdentifier: r.sourceIdentifier, sourceUrl: r.sourceUrl, publicationDate: r.publicationDate });

/** Primeiro ponto em que o conteúdo gravado não corresponde ao hash, ou `null` se está íntegro. */
export function storedSetIntegrityIssue(set: StoredSet, entries: readonly StoredEntry[], overrides: readonly StoredOverride[]): string | null {
  const entryContents = [...entries].sort(byLocatorAndStart).map((e) => ({ row: e, content: {
    law: e.law, article: e.article, inciso: e.inciso, alinea: e.alinea, canonicalLocator: e.canonicalLocator, canonicalDisplay: e.canonicalDisplay,
    procurementType: e.procurementType, hypothesisSummary: e.hypothesisSummary, ...sourceOf(e), effectiveFrom: set.effectiveFrom, effectiveTo: set.effectiveTo,
  } }));
  const overrideContents = [...overrides].sort(byLocatorAndStart).map((o) => ({ row: o, content: {
    canonicalLocator: o.canonicalLocator, valueCents: o.valueCents, effectiveFrom: o.effectiveFrom, effectiveTo: o.effectiveTo, ...sourceOf(o),
  } }));
  const changed = [...entryContents, ...overrideContents].find((x) => sha256Hex(x.content) !== x.row.contentHash);
  if (changed) return `conteúdo de ${changed.row.canonicalLocator} não corresponde ao hash gravado`;
  if (sha256Hex(set.coverageManifest) !== set.coverageManifestHash) return "coverageManifest não corresponde ao hash gravado";
  const whole = sha256Hex({
    law: set.law, jurisdiction: set.jurisdiction, scope: set.scope, version: set.version, coverageManifest: set.coverageManifest,
    entries: entryContents.map((x) => x.content), overrides: overrideContents.map((x) => x.content),
  });
  return whole === set.contentHash ? null : "conteúdo do conjunto não corresponde ao hash gravado";
}
