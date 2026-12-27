/**
 * Rótulos operacionais dos campos dos modelos: o que o servidor público lê na tela. Puro; o catálogo publicado não muda. Usado pelos termos, pela
 * minuta do contrato e pelos dados já registrados (`registeredFacts`).
 */
import type { VariableDef2 } from "./variableCatalog2";

/** Texto operacional: sem notas de curadoria (colchetes, códigos internos em CAIXA_ALTA, observações sobre o "mestre"). */
export function operationalText(raw: string): string {
  let t = raw.split(" — ")[0].split(";")[0];
  t = t.replace(/\[[^\]]*\]?/g, " ")
    .replace(/\(([^()]*)\)/g, (m, inner: string) => (/[A-Z]{2,}_[A-Z_]+|mestre|nasce desativad|PENDÊNCIA|PENDENTE:|exibição conforme/i.test(inner) ? "" : m))
    .replace(/\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b/g, " ");
  if ((t.match(/\(/g) ?? []).length > (t.match(/\)/g) ?? []).length) t = t.slice(0, t.lastIndexOf("("));
  t = t.replace(/:\s*(?:[A-ZÀ-Ú]{3,}\s*){2,}$/u, "");   // ex.: ": PADRÃO ATIVO" (nota de curadoria, não pergunta)
  return t.replace(/\s{2,}/g, " ").replace(/\s+([,.:])/g, "$1").replace(/[\s,;:—-]+$/u, "").trim();
}

/** Rótulo operacional a partir do PRÓPRIO catálogo (o catálogo publicado não muda): sem notas técnicas de curadoria. */
export function operationalLabel(v: VariableDef2, described?: { readonly description?: string }): string {
  const raw = (v.description ?? "").trim();
  let label = operationalText(described?.description?.trim() ?? raw.split("[")[0]);
  if (!label && raw.startsWith("[")) {
    // "[Ato — preenchido por pessoa; finalidade do aditivo em uma frase; …; TA_X]" ⇒ "Finalidade do aditivo em uma frase"
    const parts = raw.replace(/^\[|\]$/g, "").split(";").map((x) => x.trim());
    label = operationalText((parts[0]?.startsWith("Ato") ? parts[1] : parts[0]) ?? "");
  }
  if (!label) label = v.name;
  return label.charAt(0).toUpperCase() + label.slice(1);
}
