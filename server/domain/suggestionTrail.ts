/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — sugestões da IA conferidas e registradas por pessoa, lidas do registro já gravado (ledger), para a linha do tempo do processo.
 * Só apresentação: nada é gravado nem reclassificado. Puro.
 */
export interface TimelineEntry { readonly id: string; readonly order: number; readonly eventType: string; readonly actor: string; readonly summary: string; readonly refId: string; readonly createdAt: string }
export interface SuggestionRecord { readonly id: string; readonly reason: string; readonly recordedByUserId: number; readonly createdAt: string }

const FIELDS = /; campos: ([^;]*?)(?:; (alterados antes do registro: [^;]*?))?(?:; sugestão técnica[^;]*?)?\.$/;

/** Nomes técnicos confirmados e quantos a pessoa ajustou antes de registrar. `null` ⇒ observação em outro formato: nada é presumido. */
export function confirmedFieldsOf(reason: string): { readonly names: readonly string[]; readonly edited: number } | null {
  const m = FIELDS.exec(reason.trim());
  if (!m) return null;
  const names = m[1].split(",").map((s) => s.trim()).filter(Boolean);
  return names.length ? { names, edited: m[2] ? m[2].split(":")[1].split(",").length : 0 } : null;
}

export function suggestionSummary(names: readonly string[], edited: number, labelOf: (name: string) => string): string {
  const labels = [...new Set(names.map(labelOf))];
  const shown = labels.length > 3 ? `${labels.slice(0, 3).join("; ")} e mais ${labels.length - 3}` : labels.join("; ");
  const what = names.length === 1 ? "1 sugestão da IA conferida e registrada" : `${names.length} sugestões da IA conferidas e registradas`;
  return `${what}: ${shown}${edited ? ` (${edited === 1 ? "1 ajustada" : `${edited} ajustadas`} antes do registro)` : ""}.`;
}

/** Encaixa as confirmações entre os eventos já ordenados, pela data de gravação; a ordem dos eventos gravados não muda. */
export function withSuggestionTrail<T extends TimelineEntry>(timeline: readonly T[], extra: readonly TimelineEntry[]): (T | TimelineEntry)[] {
  const sorted = [...extra].sort((a, b) => (a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : 0));
  const placed = sorted.map((e, i) => {
    const before = timeline.filter((t) => t.createdAt <= e.createdAt);
    const order = before.length ? Math.max(...before.map((t) => t.order)) : 0;
    return { ...e, order: order + (i + 1) / (sorted.length + 1) };
  });
  return [...timeline, ...placed].sort((a, b) => a.order - b.order);
}
