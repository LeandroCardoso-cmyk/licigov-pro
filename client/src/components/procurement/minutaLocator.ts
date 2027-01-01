/** LICIGOV-FAST-DOC-JOURNEY-01 — leva a pessoa ao trecho da minuta: rola só a área da minuta e realça o trecho, sem alterar o texto exibido. */
const HIGHLIGHT = "minuta-trecho";

function rangeOf(root: HTMLElement, start: number, end: number): Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  let at = 0, opened = false;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const len = n.textContent?.length ?? 0;
    if (!opened && start < at + len) { range.setStart(n, start - at); opened = true; }
    if (opened && end <= at + len) { range.setEnd(n, end - at); return range; }
    at += len;
  }
  return null;
}

/** A área de leitura da minuta aberta (em edição não há trecho a localizar: o texto está no editor). */
export const minutaReading = (kind: string): HTMLElement | null => document.querySelector<HTMLElement>(`[data-minuta-body="${kind}"] [role="document"]`);

export function showMinutaRange(root: HTMLElement, span: { readonly start: number; readonly end: number }): boolean {
  const range = rangeOf(root, span.start, span.end);
  if (!range) return false;
  const rect = range.getBoundingClientRect();
  let box: HTMLElement | null = root.parentElement;
  while (box && !(box.scrollHeight > box.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
  if (box && box !== document.documentElement) {
    box.scrollTop += rect.top - box.getBoundingClientRect().top - box.clientHeight / 3;
    box.scrollIntoView({ block: "nearest" });
  }
  // Realce nativo (sem mexer no DOM do documento); navegador sem suporte usa a seleção de texto.
  const registry = (CSS as unknown as { highlights?: Map<string, unknown> }).highlights;
  const Highlight = (window as unknown as { Highlight?: new (...r: Range[]) => unknown }).Highlight;
  if (registry && Highlight) registry.set(HIGHLIGHT, new Highlight(range));
  else { const s = window.getSelection(); s?.removeAllRanges(); s?.addRange(range); }
  return true;
}
