/** Rótulo de data/hora institucional pt-BR — puro (sem I/O). Usado pelos exportadores e pelo Document Engine. */
/**
 * Formata um instante UTC no padrão institucional brasileiro
 * ("26/07/2026 às 21:45"), convertendo APENAS na apresentação (timezone
 * America/Sao_Paulo). Não altera o armazenamento interno (UTC).
 */
export function formatBrazilianDateTime(date: Date): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    day: "2-digit", month: "2-digit", year: "numeric",
    hour: "2-digit", minute: "2-digit", hour12: false,
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("day")}/${get("month")}/${get("year")} às ${get("hour")}:${get("minute")}`;
}

const SP_DATE = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric", month: "2-digit", day: "2-digit" });

/**
 * Data civil (AAAA-MM-DD) no calendário de Brasília. Referência temporal de parâmetros NORMATIVOS (limites do art. 75 atualizados pelo
 * art. 182, vigência de atos): usar a data UTC antecipa o dia seguinte após as 21h e faria a virada de ano (31/12 → 01/01) aplicar o
 * limite do exercício seguinte três horas antes. Puro (sem I/O).
 */
export function brasiliaDateIso(now: Date = new Date()): string {
  if (Number.isNaN(now.getTime())) throw new Error("instante inválido");
  return SP_DATE.format(now);
}
