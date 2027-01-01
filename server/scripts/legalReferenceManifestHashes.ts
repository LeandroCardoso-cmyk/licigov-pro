/**
 * A3-RD1 — CLI de hashes dos manifestos de referência jurídica (V1 e V2).
 *
 * Lê a FONTE ÚNICA canônica (`server/domain/legalReference/manifestV1.ts`) e imprime os
 * hashes reprodutíveis (F-LEGAL1.1 §4.2). Substitui o antigo script .mjs que duplicava o
 * dataset — agora há UMA só representação machine-readable.
 *
 * Uso: `pnpm tsx server/scripts/legalReferenceManifestHashes.ts`
 * (execução repetida = saída idêntica → reprodutibilidade).
 */
import {
  LEGAL_REFERENCE_V1_ENTRIES,
  LEGAL_REFERENCE_V1_OVERRIDES,
  computeManifestHashes,
} from "../domain/legalReference/manifestV1";

import { computeManifestHashesV2, LEGAL_REFERENCE_V2_VALUES, manifestValueOn } from "../domain/legalReference/manifestV2";

const h = computeManifestHashes();
console.info("== V1 ==");
console.info("coverageManifestHash:", h.coverageManifestHash);
for (const e of [...LEGAL_REFERENCE_V1_ENTRIES].sort((a, b) => a.canonicalLocator.localeCompare(b.canonicalLocator))) {
  console.info(`entry ${e.canonicalDisplay.padEnd(11)} ${e.canonicalLocator} structuralContentHash: ${h.entryHashes[e.canonicalLocator]}`);
}
for (const o of LEGAL_REFERENCE_V1_OVERRIDES) {
  console.info(`override ${o.canonicalLocator} contentHash: ${h.overrideHashes[o.canonicalLocator]}`);
}
console.info("referenceSetContentHash:", h.referenceSetContentHash);

const h2 = computeManifestHashesV2();
console.info("== V2 (candidato; instalar e ativar exigem autorização) ==");
console.info("coverageManifestHash:", h2.coverageManifestHash);
for (const [k, v] of Object.entries(h2.entryHashes)) console.info(`entry ${k} structuralContentHash: ${v}`);
for (const [k, v] of Object.entries(h2.overrideHashes)) console.info(`override ${k} contentHash: ${v}`);
console.info("referenceSetContentHash:", h2.referenceSetContentHash);
for (const locator of [...new Set(LEGAL_REFERENCE_V2_VALUES.map((v) => v.canonicalLocator))]) {
  console.info(`valor ${locator}: 2026=${manifestValueOn(locator, "2026-12-31")?.valueCents} 2027=${manifestValueOn(locator, "2027-01-01")?.valueCents}`);
}
