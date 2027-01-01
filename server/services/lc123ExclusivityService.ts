/**
 * DOC-MODELS §5 — liga a regra pura de exclusividade ME/EPP/MEI (LC 123, arts. 48/49; LC 238/2026) ao resolvedor normativo GOVERNADO.
 * Só consulta o art. 75 quando o regime da data é o da LC 238 (a partir de 01/01/2027). Nunca usa constante monetária; nunca bloqueia
 * por parâmetro ausente — devolve INDETERMINADA com o motivo. Resultado é apoio à decisão humana registrada no processo.
 */
import { assessLc123Exclusivity, itemEstimatedCents, lc123LegalDateFrom, lc123RegimeFor, LC123_REVIEW_POINTS, type LegalDateKind, type Lc123ExclusivityAssessment, type ResolvedArt75Limit } from "../domain/legalReference/lc123Exclusivity";
import { resolveNormativeLimit, type NormativeLimit } from "./legalFrameworkAssistant";

const toResolved = (l: NormativeLimit): ResolvedArt75Limit => l.status === "verificado"
  ? { status: "verificado", valueCents: l.valueCents, effectiveFrom: l.effectiveFrom, effectiveTo: l.effectiveTo, sourceIdentifier: l.sourceIdentifier, sourceUrl: l.sourceUrl }
  : l.status === "sem_limite"
    ? { status: "indisponivel", reasonCode: "LEGAL_VALUE_OVERRIDE_MISSING", reason: "o dispositivo não tem valor governado registrado" }
    : { status: "indisponivel", reasonCode: l.reasonCode, reason: l.reason };

export async function assessLc123ExclusivityForItem(
  input: { readonly itemValueCents: number | null; readonly legalDate: string; readonly legalDateKind: LegalDateKind },
  resolve: (locator: string, asOfDate: string) => Promise<NormativeLimit> = resolveNormativeLimit,
): Promise<Lc123ExclusivityAssessment> {
  const newRegime = lc123RegimeFor(input.legalDate) === "LC123_REDACAO_LC238_2026";
  const [i, ii] = newRegime
    ? await Promise.all([resolve("lei-14.133-2021/art-75/inc-I", input.legalDate), resolve("lei-14.133-2021/art-75/inc-II", input.legalDate)])
    : [null, null];
  return assessLc123Exclusivity({ ...input, art75I: i ? toResolved(i) : null, art75II: ii ? toResolved(ii) : null });
}

export interface ProcessItemForLc123 {
  readonly key: string; readonly ordinal: number; readonly description: string | null;
  readonly unitPriceCents: number | null; readonly quantity: number | null;
  /** Código do lote em que o item está agrupado (null/ausente = item isolado). */
  readonly lotCode?: string | null;
}

/** Avaliação de um LOTE pela soma dos itens: vale quando a disputa é por lote; qualquer item sem valor deixa o lote indeterminado. */
export interface ProcessLc123Lot {
  readonly code: string; readonly itemOrdinals: readonly number[]; readonly valueCents: number | null;
  readonly meEpp: Lc123ExclusivityAssessment["meEpp"]["applicability"]; readonly mei: Lc123ExclusivityAssessment["mei"]["applicability"];
  readonly reasons: readonly string[];
}

export interface ProcessLc123State {
  readonly status: "AVALIADO" | "SEM_DATA";
  readonly legalDate: string | null;
  readonly legalDateKind: LegalDateKind | null;
  readonly dateNote: string;
  readonly regime: Lc123ExclusivityAssessment["regime"] | null;
  readonly items: readonly {
    readonly key: string; readonly ordinal: number; readonly description: string | null; readonly itemValueCents: number | null;
    readonly meEpp: Lc123ExclusivityAssessment["meEpp"]["applicability"]; readonly mei: Lc123ExclusivityAssessment["mei"]["applicability"];
    readonly reasons: readonly string[];
  }[];
  readonly lots: readonly ProcessLc123Lot[];
  readonly reviewPoints: readonly string[];
  readonly parameters: { readonly meEpp: Lc123ExclusivityAssessment["meEpp"]["parameter"] | null; readonly mei: Lc123ExclusivityAssessment["mei"]["parameter"] };
  readonly art49Exceptions: Lc123ExclusivityAssessment["art49Exceptions"];
  readonly sources: Lc123ExclusivityAssessment["sources"];
  readonly humanReview: "REQUIRED";
}

/**
 * Avaliação por ITEM do processo (apoio à decisão; nada é gravado nem decidido). Parâmetros resolvidos uma vez por data.
 */
export async function assessLc123ForProcessItems(
  input: { readonly schedule: { readonly dataDivulgacaoPrevista?: string | null; readonly dataSessao?: string | null }; readonly items: readonly ProcessItemForLc123[];
    /** Data de hoje em Brasília, informada pelo chamador. Só serve de ESTIMATIVA declarada enquanto o cronograma não tem data. */
    readonly provisionalDate?: string | null },
  resolve: (locator: string, asOfDate: string) => Promise<NormativeLimit> = resolveNormativeLimit,
): Promise<ProcessLc123State> {
  const legal = lc123LegalDateFrom(input.schedule) ?? (input.provisionalDate ? {
    date: input.provisionalDate, kind: "ESTIMATIVA_HOJE" as const,
    note: "Estimativa com a data de hoje: o cronograma ainda não tem data. O regime e os limites definitivos dependem da data de divulgação do edital.",
  } : null);
  if (!legal) {
    return {
      status: "SEM_DATA", legalDate: null, legalDateKind: null, regime: null,
      dateNote: "Registre a data de divulgação (ou da sessão) no cronograma do certame: o regime da LC 123 (redação da LC 147 ou da LC 238) depende dela.",
      items: [], lots: [], reviewPoints: [], parameters: { meEpp: null, mei: null }, art49Exceptions: [], sources: [], humanReview: "REQUIRED",
    };
  }
  const memo = new Map<string, Promise<NormativeLimit>>();
  const cached = (loc: string, d: string) => { const k = `${loc}@${d}`; if (!memo.has(k)) memo.set(k, resolve(loc, d)); return memo.get(k)!; };
  const assess = async (value: number | null) => {
    const a = await assessLc123ExclusivityForItem({ itemValueCents: value, legalDate: legal.date, legalDateKind: legal.kind }, cached);
    const reasons: string[] = [];
    if (a.itemValueIssue) reasons.push(a.itemValueIssue);
    if (a.meEpp.parameter.status === "NAO_VERIFICADO") reasons.push(`Art. 48, I: ${a.meEpp.parameter.reason}`);
    if (a.mei.parameter?.status === "NAO_VERIFICADO") reasons.push(`Art. 48, IV: ${a.mei.parameter.reason}`);
    if (a.mei.applicability === "FACULTATIVA") reasons.push("Art. 48, IV: exclusividade para MEI é FACULDADE da administração — decisão humana, nunca automática.");
    return { a, reasons };
  };
  const assessed = await Promise.all(input.items.map(async (it) => {
    const value = itemEstimatedCents(it.unitPriceCents, it.quantity);
    return { it, value, ...(await assess(value)) };
  }));
  const lots = await Promise.all([...new Set(input.items.flatMap((it) => (it.lotCode ? [it.lotCode] : [])))].map(async (code): Promise<ProcessLc123Lot> => {
    const members = assessed.filter(({ it }) => it.lotCode === code);
    const missing = members.filter((m) => m.value === null).map((m) => m.it.ordinal);
    const sum = missing.length ? null : members.reduce((acc, m) => acc + m.value!, 0);
    const { a, reasons } = await assess(sum);
    return {
      code, itemOrdinals: members.map((m) => m.it.ordinal), valueCents: sum, meEpp: a.meEpp.applicability, mei: a.mei.applicability,
      reasons: missing.length ? [`item(ns) ${missing.join(", ")} sem valor estimado: o valor do lote não pode ser somado`, ...reasons.filter((r) => r !== a.itemValueIssue)] : reasons,
    };
  }));
  const first = assessed[0]?.a ?? (await assessLc123ExclusivityForItem({ itemValueCents: null, legalDate: legal.date, legalDateKind: legal.kind }, cached));
  return {
    status: "AVALIADO", legalDate: legal.date, legalDateKind: legal.kind, dateNote: legal.note, regime: first.regime,
    items: assessed.map(({ it, value, a, reasons }) => ({ key: it.key, ordinal: it.ordinal, description: it.description, itemValueCents: value, meEpp: a.meEpp.applicability, mei: a.mei.applicability, reasons })),
    lots, reviewPoints: LC123_REVIEW_POINTS,
    parameters: { meEpp: first.meEpp.parameter, mei: first.mei.parameter },
    art49Exceptions: first.art49Exceptions, sources: first.sources, humanReview: "REQUIRED",
  };
}
