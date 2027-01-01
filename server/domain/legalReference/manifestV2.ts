/**
 * LEGAL-READINESS-2027-01 — Manifesto V2 (CANDIDATO) do conjunto de referência da Lei 14.133/2021: valores de 2026 e de 2027.
 *
 * FONTE ÚNICA dos limites monetários de 2027. Consumidores (contratação direta, LC 123, Tira-Dúvidas, testes) leem ou são conferidos a partir
 * daqui; nenhum repete a tabela. O V1 (`manifestV1.ts`) permanece intacto, byte a byte, com seus hashes: o V2 é um conjunto NOVO que contém
 * os valores de 2026 idênticos (valor e fonte), agora com vigência fechada, e acrescenta a janela de 2027.
 *
 * INSTALAR ≠ ATIVAR, e este conjunto NEM é instalado pelo predeploy: só pelo comando explícito `db:install:reference --version 2`, como
 * `draft`. Enquanto não houver aprovação e ativação por pessoa autorizada, nenhum valor daqui é usado pela aplicação como referência vigente.
 *
 * Vigências SEMIABERTAS `[from, to)`: 2026 termina em `to = 2027-01-01` (31/12/2026 ainda é 2026). O valor de 2027 fica aberto, mas a regra de
 * atualização anual (`annualValueIssue`) impede que seja lido como valor de 2028 sem o ato do exercício.
 *
 * Duas formas de guardar o valor, sem repetição:
 *  - art. 75, I e II (hipóteses de contratação direta): `entries` + `overrides`, como no V1;
 *  - demais dispositivos com valor: `referenceValues`, dentro do `coverageManifest` selado por hash. Não são hipóteses de dispensa (não entram no
 *    catálogo oferecido ao assistente) e o art. 6º, XXII não cabe em `legal_value_overrides.value_cents` (INT): nada de migration só para isso.
 */
import { sha256Hex } from "./contentHash";
import {
  LEGAL_REFERENCE_V1_ENTRIES, LEGAL_REFERENCE_V1_META, LEGAL_REFERENCE_V1_OVERRIDES,
  type LegalReferenceEntryV1, type ManifestHashes,
} from "./manifestV1";

export interface OfficialAct {
  readonly authority: string;
  readonly identifier: string;
  readonly url: string;
  readonly publicationDate: string;
}

export interface GovernedValueWindow {
  readonly canonicalLocator: string;
  readonly valueCents: number;
  readonly effectiveFrom: string;
  readonly effectiveTo: string | null;
  readonly source: OfficialAct;
}

/** Ato que atualizou os valores para 2026: o MESMO objeto de fonte do V1 (a guarda de histórico exige identidade). */
const DECREE_2026: OfficialAct = LEGAL_REFERENCE_V1_META.decree_source;
const PORTARIA_2027: OfficialAct = {
  authority: "Ministério da Gestão e da Inovação em Serviços Públicos",
  identifier: "Portaria MGI nº 10.379, de 30 de dezembro de 2026",
  url: "https://www.in.gov.br/en/web/dou/-/portaria-mgi-n-10.379-de-30-de-dezembro-de-2026-753657504",
  publicationDate: "2026-12-31",
};

export const LEGAL_REFERENCE_V2_META = {
  law: LEGAL_REFERENCE_V1_META.law,
  jurisdiction: LEGAL_REFERENCE_V1_META.jurisdiction,
  scope: LEGAL_REFERENCE_V1_META.scope,
  version: 2,
  effectiveFrom: LEGAL_REFERENCE_V1_META.effectiveFrom,
  effectiveTo: null as string | null,
  verificationMethod: "official-source-bytes-sha256",
  law_source: LEGAL_REFERENCE_V1_META.law_source,
} as const;

/**
 * Evidência da conferência: SHA-256 dos BYTES recebidos em `retrievedAt`. Não é o hash do conteúdo canônico (`contentHash`) nem da instalação.
 * Páginas do DOU e do Planalto têm partes dinâmicas: o hash prova o que foi lido, e uma nova leitura pode ter outro hash com o mesmo texto.
 */
export const LEGAL_REFERENCE_V2_SOURCE_EVIDENCE = [
  { identifier: PORTARIA_2027.identifier, url: PORTARIA_2027.url, retrievedAt: "2027-01-01", bytesSha256: "3bfd8620b7559f4cb51ee5c95fd29300c419e47ab1948c85de2985f62ffd262a" },
  { identifier: DECREE_2026.identifier, url: DECREE_2026.url, retrievedAt: "2027-01-01", bytesSha256: "95de115a27590377813ab16907472bd452b62dd36378f762f6221e2efe4d1b4e" },
  { identifier: LEGAL_REFERENCE_V2_META.law_source.identifier, url: LEGAL_REFERENCE_V2_META.law_source.url, retrievedAt: "2027-01-01", bytesSha256: "e9ad9abbb471be2e5b3ed8f9720509979a93a01bdf0987463aac12f52397b122" },
] as const;

const HYPOTHESIS_V2: Readonly<Record<string, string>> = {
  "lei-14.133-2021/art-75/inc-I": "Dispensa em razão do valor: contratação que envolva valores INFERIORES ao limite vigente, no caso de obras e serviços de engenharia ou de serviços de manutenção de veículos automotores (valor em legal_value_override; aferição conforme art. 75, § 1º).",
  "lei-14.133-2021/art-75/inc-II": "Dispensa em razão do valor: contratação que envolva valores INFERIORES ao limite vigente, no caso de outros serviços e compras (valor em legal_value_override; aferição conforme art. 75, § 1º).",
};

/** As MESMAS sete hipóteses do V1; só a redação do art. 75, I e II deixa de dizer "até o limite" (a lei diz "valores inferiores a"). */
export const LEGAL_REFERENCE_V2_ENTRIES: readonly LegalReferenceEntryV1[] = LEGAL_REFERENCE_V1_ENTRIES.map((e) =>
  HYPOTHESIS_V2[e.canonicalLocator] ? { ...e, hypothesisSummary: HYPOTHESIS_V2[e.canonicalLocator] } : e);

const LEI = "lei-14.133-2021";
/** [dispositivo, rótulo, o que o valor define, centavos de 2026, centavos de 2027] — Decreto nº 12.807/2025 e Portaria MGI nº 10.379/2026, anexos. */
const ANNUAL_TABLE: readonly (readonly [string, string, string, number, number])[] = [
  [`${LEI}/art-6/inc-XXII`, "Art. 6º, XXII", "obras, serviços e fornecimentos de grande vulto: valor estimado superior a", 26196842104, 27526874115],
  [`${LEI}/art-37/par-2`, "Art. 37, § 2º", "serviços técnicos especializados do art. 6º, XVIII, a, d e h: julgamento por melhor técnica ou técnica e preço quando o valor estimado for superior a", 39295263, 41290311],
  [`${LEI}/art-70/inc-III`, "Art. 70, III", "contratações de produto para pesquisa e desenvolvimento: documentação de habilitação dispensável até", 39295263, 41290311],
  [`${LEI}/art-75/inc-I`, "Art. 75, I", "dispensa por valor em obras e serviços de engenharia ou manutenção de veículos automotores: valores inferiores a", 13098420, 13763436],
  [`${LEI}/art-75/inc-II`, "Art. 75, II", "dispensa por valor em outros serviços e compras: valores inferiores a", 6549211, 6881719],
  [`${LEI}/art-75/inc-IV/al-c`, "Art. 75, IV, c", "produtos para pesquisa e desenvolvimento, no caso de obras e serviços de engenharia: limitada a", 39295263, 41290311],
  [`${LEI}/art-75/par-7`, "Art. 75, § 7º", "manutenção de veículos automotores do órgão, incluído o fornecimento de peças: o somatório do § 1º não se aplica até", 1047874, 1101075],
  [`${LEI}/art-95/par-2`, "Art. 95, § 2º", "contrato verbal: nulo, salvo pequenas compras ou prestação de serviços de pronto pagamento de valor não superior a", 1309841, 1376343],
  [`${LEI}/art-184-A`, "Art. 184-A", "regime simplificado em convênios, contratos de repasse e instrumentos congêneres em que for parte a União, com valor global de até", 164643090, 173002135],
];

const windowsOf = ([canonicalLocator, , , v2026, v2027]: (typeof ANNUAL_TABLE)[number]): GovernedValueWindow[] => [
  { canonicalLocator, valueCents: v2026, effectiveFrom: "2026-01-01", effectiveTo: "2027-01-01", source: DECREE_2026 },
  { canonicalLocator, valueCents: v2027, effectiveFrom: "2027-01-01", effectiveTo: null, source: PORTARIA_2027 },
];

const ENTRY_LOCATORS = new Set(LEGAL_REFERENCE_V2_ENTRIES.map((e) => e.canonicalLocator));
const byWindow = (a: GovernedValueWindow, b: GovernedValueWindow): number =>
  `${a.canonicalLocator}|${a.effectiveFrom}` < `${b.canonicalLocator}|${b.effectiveFrom}` ? -1 : 1;

/** Os nove dispositivos do anexo, com os dois exercícios (18 janelas). */
export const LEGAL_REFERENCE_V2_VALUES: readonly GovernedValueWindow[] = ANNUAL_TABLE.flatMap(windowsOf).sort(byWindow);
/** Subconjunto persistido em `legal_value_overrides`. */
export const LEGAL_REFERENCE_V2_OVERRIDES: readonly GovernedValueWindow[] = LEGAL_REFERENCE_V2_VALUES.filter((v) => ENTRY_LOCATORS.has(v.canonicalLocator));

/** Rótulo e significado de cada dispositivo com valor. */
export const LEGAL_REFERENCE_V2_LABELS: Readonly<Record<string, { readonly display: string; readonly meaning: string }>> =
  Object.freeze(Object.fromEntries(ANNUAL_TABLE.map(([locator, display, meaning]) => [locator, { display, meaning }])));

const windowObject = (v: GovernedValueWindow): Record<string, unknown> => ({
  canonicalLocator: v.canonicalLocator, valueCents: v.valueCents, effectiveFrom: v.effectiveFrom, effectiveTo: v.effectiveTo,
  sourceAuthority: v.source.authority, sourceIdentifier: v.source.identifier, sourceUrl: v.source.url, publicationDate: v.source.publicationDate,
});

const M = LEGAL_REFERENCE_V2_META;

function entryObject(e: LegalReferenceEntryV1): Record<string, unknown> {
  return {
    law: M.law, article: e.article, inciso: e.inciso, alinea: e.alinea, canonicalLocator: e.canonicalLocator, canonicalDisplay: e.canonicalDisplay,
    procurementType: e.procurementType, hypothesisSummary: e.hypothesisSummary,
    sourceAuthority: M.law_source.authority, sourceIdentifier: M.law_source.identifier, sourceUrl: M.law_source.url, publicationDate: M.law_source.publicationDate,
    effectiveFrom: M.effectiveFrom, effectiveTo: M.effectiveTo,
  };
}

export function coverageManifestObjectV2(): Record<string, unknown> {
  return {
    law: M.law, jurisdiction: M.jurisdiction,
    supportedLocators: [...ENTRY_LOCATORS].sort(),
    /** Dispositivos que têm valor e NÃO são hipóteses de contratação direta oferecidas pelo sistema. */
    referenceValues: LEGAL_REFERENCE_V2_VALUES.filter((v) => !ENTRY_LOCATORS.has(v.canonicalLocator))
      .map((v) => ({ ...windowObject(v), display: LEGAL_REFERENCE_V2_LABELS[v.canonicalLocator].display, meaning: LEGAL_REFERENCE_V2_LABELS[v.canonicalLocator].meaning })),
    sourceEvidence: LEGAL_REFERENCE_V2_SOURCE_EVIDENCE.map((s) => ({ ...s })),
    temporal: { effectiveFrom: M.effectiveFrom, effectiveTo: M.effectiveTo },
  };
}

/** Chave de hash de uma janela (o mesmo dispositivo aparece uma vez por exercício). */
export const overrideWindowKey = (o: { readonly canonicalLocator: string; readonly effectiveFrom: string }): string => `${o.canonicalLocator}@${o.effectiveFrom}`;

/** `overrideHashes` é indexado por `overrideWindowKey` (no V1, por dispositivo). */
export function computeManifestHashesV2(): ManifestHashes {
  const entries = [...LEGAL_REFERENCE_V2_ENTRIES].sort((a, b) => (a.canonicalLocator < b.canonicalLocator ? -1 : 1));
  return {
    coverageManifestHash: sha256Hex(coverageManifestObjectV2()),
    entryHashes: Object.fromEntries(entries.map((e) => [e.canonicalLocator, sha256Hex(entryObject(e))])),
    overrideHashes: Object.fromEntries(LEGAL_REFERENCE_V2_OVERRIDES.map((o) => [overrideWindowKey(o), sha256Hex(windowObject(o))])),
    referenceSetContentHash: sha256Hex({
      law: M.law, jurisdiction: M.jurisdiction, scope: M.scope, version: M.version, coverageManifest: coverageManifestObjectV2(),
      entries: entries.map(entryObject), overrides: LEGAL_REFERENCE_V2_OVERRIDES.map(windowObject),
    }),
  };
}

/** Valor do MANIFESTO para a data — para conferência de conteúdo derivado e testes. NÃO é a referência ativa do ambiente (ver `resolveGovernedValue`). */
export function manifestValueOn(canonicalLocator: string, asOfDate: string): GovernedValueWindow | null {
  return LEGAL_REFERENCE_V2_VALUES.find((v) => v.canonicalLocator === canonicalLocator && v.effectiveFrom <= asOfDate && (v.effectiveTo === null || asOfDate < v.effectiveTo)) ?? null;
}
