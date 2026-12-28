/**
 * Versões do edital: um arquivo que chega depois é o edital inteiro republicado, uma retificação de alguns itens ou não dá
 * para dizer. Só compara a numeração e o texto das cláusulas. Na dúvida, quem responde é uma pessoa, uma vez.
 */
import { noticeNumbers, sameNumber } from "./noticeSuggestions";
import { readClauses } from "./requirementMatrix";
import { fold } from "./textTools";
import type { NoticeRelation, PageText } from "./types";

export type NoticeReading = "integral" | "parcial" | "ambigua";
/** Com menos cláusulas que isto, coincidência de numeração não prova republicação. */
const MIN_CLAUSES = 8;

export function readNoticeVersion(earlier: readonly PageText[], later: readonly PageText[]): NoticeReading {
  const index = (pages: readonly PageText[]) => { const m = new Map<string, { text: string; inScope: boolean }>(); for (const c of readClauses(pages)) if (/^\d+(\.\d+)+( |$)/.test(c.id) && !m.has(c.id)) m.set(c.id, { text: fold(c.text), inScope: c.inScope }); return m; };
  const a = index(earlier), b = index(later); if (!a.size) return b.size >= MIN_CLAUSES ? "ambigua" : "parcial";
  const shared = [...a.keys()].filter((id) => b.has(id)), equal = shared.filter((id) => a.get(id)!.text === b.get(id)!.text).length;
  const scoped = [...a].filter(([, c]) => c.inScope).map(([id]) => id), covered = shared.length / a.size, habilitation = scoped.length ? scoped.filter((id) => b.has(id)).length / scoped.length : 0;
  // Todos os itens do anterior precisam estar no novo; item a menos ou outro número de certame é pergunta, não substituição.
  const numbers = (pages: readonly PageText[]) => new Set(noticeNumbers(pages.filter((p) => p.page <= 3)).map((o) => `${fold(o.value).split(" ")[0]} ${sameNumber(o.value)}`)), x = numbers(earlier), y = numbers(later), other = x.size > 0 && y.size > 0 && ![...x].some((v) => y.has(v));
  // "16.7. (sem alteração)" ou "[...]" no lugar do texto: o arquivo aponta para o anterior, não o substitui.
  const hollow = [...a].some(([id, c]) => { const now = b.get(id)?.text; return now !== undefined && now !== c.text && (/sem alterac|inalterad|\[\s*(\.{2,}|…)\s*\]|\(\s*(\.{2,}|…)\s*\)|^\W*$|mantid[oa]|ja publicad/.test(now) || now.length < c.text.length * 0.4); });
  const objectOf = (m: typeof a) => new Set(([...m.values()].find((c) => /\bobjeto\b/.test(c.text) && c.text.length > 30)?.text.match(/[a-z]{5,}/g)) ?? []), p = objectOf(a), q = objectOf(b), sameObject = !p.size || !q.size || [...p].filter((w) => q.has(w)).length / Math.max(p.size, q.size) >= 0.6;
  if (covered === 1 && !other && !hollow && sameObject && equal / Math.max(1, shared.length) >= 0.6 && a.size >= MIN_CLAUSES) return "integral";
  // Poucos itens reescritos: complemento. Capítulo inteiro ou boa parte do edital: pode ser uma coisa ou outra.
  return covered <= 0.3 && habilitation <= 0.4 ? "parcial" : "ambigua";
}

interface NoticeDocument { readonly id: string; readonly role: string; readonly supersededById: string | null }
const isNotice = (d: NoticeDocument): boolean => d.role === "instrumento" || d.role === "retificacao";
/** Documento que a relação registrada tirou de vigor aparece como versão anterior; o arquivo e o histórico continuam guardados. */
export function withRelations<T extends NoticeDocument>(documents: readonly T[], relations: ReadonlyMap<string, NoticeRelation>): T[] {
  const by = new Map<string, string>(); for (const [id, r] of relations) if (r.relation === "substitui") for (const old of r.replaces) if (old !== id) by.set(old, id);
  return documents.map((d) => (!d.supersededById && isNotice(d) && by.has(d.id) ? { ...d, supersededById: by.get(d.id)! } : d));
}
