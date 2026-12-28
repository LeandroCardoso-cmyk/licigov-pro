/**
 * Dado encontrado em arquivo já lido, sempre com a origem. Um só valor, vindo do texto do próprio arquivo, pode preencher o
 * campo; valores diferentes, texto de imagem ou forma duvidosa viram opção para a pessoa escolher. Ausente continua ausente.
 */
import { evidenceAt } from "./textTools";
import type { Evidence, PageText } from "./types";

export interface FactOption<T> { readonly value: T; readonly source: Evidence; /** Por que este valor pede conferência. */ readonly doubt: string }
export interface SourcedFact<T> { readonly options: readonly FactOption<T>[]; /** Pode preencher o campo sem escolha. */ readonly sure: boolean }

export const optionAt = <T>(value: T, page: PageText, index: number, length: number, doubt = ""): FactOption<T> =>
  ({ value, source: evidenceAt(page, index, length, 60), doubt: doubt || (page.state === "ocr" ? "Texto lido da imagem: confira o número no original." : "") });
/** Junta os achados iguais e guarda a primeira origem de cada valor; prefere a origem sem dúvida. */
export function factOf<T>(found: readonly FactOption<T>[], same: (v: T) => string = (v) => String(v)): SourcedFact<T> | undefined {
  const by = new Map<string, FactOption<T>>();
  for (const o of found) { const k = same(o.value), old = by.get(k); if (!old || (old.doubt && !o.doubt)) by.set(k, o); }
  const options = [...by.values()].slice(0, 6); return options.length ? { options, sure: options.length === 1 && !options[0].doubt } : undefined;
}
