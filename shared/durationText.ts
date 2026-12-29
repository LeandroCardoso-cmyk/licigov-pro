/** MINUTA-REUSE-01 (C) — prazo escrito por extenso simples ("15 dias", "10 dias úteis", "1 (um) mês") → quantidade e unidade. Fora disso, `null`: a pessoa ajusta. */
export interface DurationParts { readonly amount: number; readonly unit: "day" | "businessDay" | "month" | "year" | "hour" }

const UNITS: ReadonlyArray<readonly [RegExp, DurationParts["unit"]]> = [
  [/^dias? [úu]te(?:is|l)$|^dia [úu]til$/iu, "businessDay"], [/^dias?(?: corridos?)?$/iu, "day"], [/^m[êe]s(?:es)?$/iu, "month"], [/^anos?$/iu, "year"], [/^horas?$/iu, "hour"],
];

export function parseDurationText(text: string): DurationParts | null {
  const m = /^(?:em |até |de )?(?:até )?(\d{1,4})(?:\s*\([^)\d]{1,60}\))?\s+(.+?)\.?$/iu.exec(text.replace(/\s+/g, " ").trim());
  if (!m) return null;
  const amount = Number(m[1]);
  const unit = UNITS.find(([re]) => re.test(m[2]))?.[1];
  return unit && amount > 0 ? { amount, unit } : null;
}
