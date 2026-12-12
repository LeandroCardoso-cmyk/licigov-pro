/**
 * DOC-MODELS §5 — liga a regra pura de exclusividade ME/EPP/MEI (LC 123, arts. 48/49; LC 238/2026) ao resolvedor normativo GOVERNADO.
 * Só consulta o art. 75 quando o regime da data é o da LC 238 (a partir de 01/01/2027). Nunca usa constante monetária; nunca bloqueia
 * por parâmetro ausente — devolve INDETERMINADA com o motivo. Resultado é apoio à decisão humana registrada no processo.
 */
import { assessLc123Exclusivity, lc123RegimeFor, type LegalDateKind, type Lc123ExclusivityAssessment, type ResolvedArt75Limit } from "../domain/legalReference/lc123Exclusivity";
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
