/**
 * LG-OVERNIGHT-C3-FAST-DOMAINS-01 — INÍCIO DO RELATÓRIO do parecer com o que a solicitação já registra. Puro, determinístico e sem IA.
 *
 * O relatório descreve o que foi submetido à análise; por isso só repete fatos da solicitação (assunto, origem, pedido e versões exatas dos
 * documentos). Nunca redige fundamentação, conclusão ou tipo de conclusão, nem afirma que alguém leu ou conferiu algo. Lacunas e divergências saem à
 * parte, como pontos a conferir pelo procurador, e não entram no texto.
 */
export interface StarterDocument {
  readonly title: string;
  readonly version: number;
  /** Conteúdo oficial desta versão localizado no próprio órgão. */
  readonly available: boolean;
  /** O vínculo gravado na solicitação foi recomputado e corresponde a esta versão. */
  readonly bindingVerified: boolean;
  /** Versão mais nova do mesmo documento, emitida depois do pedido. */
  readonly newerVersion: number | null;
}
export interface OpinionReportStarter {
  readonly text: string;
  readonly pointsToVerify: readonly string[];
}

const clean = (s: string | null | undefined): string => (s ?? "").trim();
const sentence = (s: string): string => (/[.!?…]$/.test(s) ? s : `${s}.`);

export function buildOpinionReportStarter(p: {
  readonly title: string; readonly description: string; readonly referenceLabel: string | null; readonly documents: readonly StarterDocument[];
}): OpinionReportStarter | null {
  // O assunto costuma vir como "Parecer — <assunto>": o texto já diz que se trata de parecer.
  const title = clean(p.title).replace(/^Parecer(?: jurídico)?\s*[—–:-]\s*/i, "");
  const description = clean(p.description);
  const label = clean(p.referenceLabel);
  if (!title && !description && p.documents.length === 0) return null;
  const lines: string[] = [`Trata-se de solicitação de parecer jurídico${title ? ` — ${title}` : ""}${label && !title.includes(label.replace(/^\D+/, "") || label) ? ` (${label})` : ""}.`];
  if (description && description !== title) lines.push(`Consta da solicitação: ${sentence(description)}`);
  if (p.documents.length > 0) {
    lines.push(`${p.documents.length === 1 ? "Foi submetido à análise o seguinte documento" : "Foram submetidos à análise os seguintes documentos"}, na versão indicada:\n${p.documents.map((d, i) => `${i + 1}. ${clean(d.title) || "Documento sem título"}, versão ${d.version}`).join(";\n")}.`);
  }
  const points: string[] = [];
  if (!label) points.push("A solicitação não identifica o processo ou contrato de origem.");
  if (!description) points.push("A solicitação não descreve o que deve ser analisado.");
  if (p.documents.length === 0) points.push("Nenhum documento foi vinculado à solicitação: a versão a examinar não está definida.");
  for (const d of p.documents) {
    const name = `${clean(d.title) || "Documento sem título"} (versão ${d.version})`;
    if (d.newerVersion !== null) points.push(`${name}: já existe a versão ${d.newerVersion}. O pedido se refere à versão ${d.version}.`);
    if (!d.available) points.push(`${name}: o conteúdo desta versão não está entre os documentos oficiais do órgão. Confira na origem.`);
    else if (!d.bindingVerified) points.push(`${name}: não foi possível confirmar que o conteúdo é o mesmo do momento do pedido.`);
  }
  return { text: lines.join("\n\n"), pointsToVerify: points };
}
