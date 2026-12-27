/** Textos e contas de tela da Central de Julgamento. Puro: sem rede e sem React. */
import type { CheckResult, DocumentRole, DraftKind, PendingState, Proposal, Recommendation } from "../../../../server/domain/bidJudgment/types";
import type { EngineeringInput } from "../../../../server/domain/bidJudgment/engineering";
import type { StatusTone } from "@/components/ui/statusStyles";
import { previewReaisInputCents } from "@shared/moneyInput";

export const RESULT: Readonly<Record<CheckResult, { label: string; tone: StatusTone }>> = {
  conforme: { label: "Conforme", tone: "success" }, divergencia: { label: "Divergência", tone: "danger" }, nao_localizado: { label: "Não localizado", tone: "warning" },
  inconclusivo: { label: "Inconclusivo", tone: "warning" }, nao_aplicavel: { label: "Não aplicável", tone: "neutral" }, nao_analisado: { label: "Não analisado", tone: "neutral" },
};
export const ADVICE: Readonly<Record<Recommendation, string>> = {
  nenhuma: "Nenhuma providência sugerida", conferir: "Conferir no documento original", diligencia: "Avaliar diligência",
  regularizacao_me_epp: "Avaliar o prazo de regularização de ME/EPP (LC 123/2006, art. 43, § 1º)", apoio_tecnico: "Pedir apoio técnico",
};
export const PENDING: Readonly<Record<PendingState, { label: string; tone: StatusTone }>> = {
  aberta: { label: "Aberta", tone: "info" }, sanada: { label: "Sanada, a confirmar", tone: "success" }, parcialmente_sanada: { label: "Parcialmente sanada", tone: "warning" },
  nao_sanada: { label: "Não sanada", tone: "danger" }, inconclusiva: { label: "Inconclusiva", tone: "warning" },
};
export const CONDITION: Readonly<Record<"preexistente" | "posterior" | "a_conferir", string>> = { preexistente: "Condição anterior à sessão", posterior: "Condição posterior à sessão", a_conferir: "Data da condição a conferir" };
export const BLOCK: Readonly<Record<"A" | "B" | "C" | "D" | "P", string>> = { A: "Habilitação jurídica", B: "Regularidade fiscal, social e trabalhista", C: "Qualificação técnica", D: "Qualificação econômico-financeira", P: "Proposta" };
export const DRAFT: Readonly<Record<DraftKind, string>> = {
  diligencia: "Pedido de diligência", esclarecimento: "Pedido de esclarecimento", habilitacao: "Minuta de habilitação", inabilitacao: "Minuta de inabilitação",
  aceitacao: "Minuta de aceitação da proposta", desclassificacao: "Minuta de desclassificação",
};
export const ROLE: Readonly<Record<DocumentRole, string>> = {
  instrumento: "Edital ou aviso", retificacao: "Retificação do edital", termo_referencia: "Termo de referência", orcamento: "Orçamento de referência", cronograma_referencia: "Cronograma de referência",
  habilitacao: "Documentos de habilitação", reapresentacao: "Reapresentação", proposta: "Proposta inicial", proposta_ajustada: "Proposta ajustada", planilha: "Planilha de preços", cronograma: "Cronograma",
};
export const NOTICE_ROLES: readonly DocumentRole[] = ["instrumento", "retificacao", "termo_referencia", "orcamento", "cronograma_referencia"];
export const BIDDER_ROLES: readonly DocumentRole[] = ["habilitacao", "reapresentacao", "proposta", "proposta_ajustada", "planilha", "cronograma"];
export const PAGE_STATE: Readonly<Record<string, string>> = { texto_nativo: "Texto do próprio arquivo", ocr: "Texto lido da imagem (OCR)", ilegivel: "Ilegível", ocr_indisponivel: "Leitura de imagem indisponível", falha: "Falha de leitura" };
export const FAILURE: Readonly<Record<string, string>> = {
  HASH_DIVERGENTE: "O arquivo guardado não é o mesmo que foi enviado. Envie de novo.", PASSWORD_PROTECTED: "O PDF tem senha. Envie uma cópia sem senha.",
};
/** Mesmo separador das mensagens divididas em partes. */
export const PARTS = "\n\n---\n\n";

export const formatCnpj = (d: string): string => d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
export const formatDate = (iso: string | null): string => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
/** Caracteres como a plataforma conta: por ponto de código, quebra de linha vale um. */
export const lengthOf = (s: string): number => [...s.replace(/\r\n/g, "\n")].length;
export interface MessagePart { readonly text: string; readonly length: number; readonly limit: number | null; readonly exceeds: boolean }
export const messageParts = (short: string, limit: number | null): MessagePart[] =>
  short.split(PARTS).filter((t) => t.trim()).map((text) => ({ text, length: lengthOf(text), limit, exceeds: limit !== null && lengthOf(text) > limit }));

/** "1.234,5" ou "12.5" ⇒ decimal com ponto; vazio ou inválido ⇒ nulo. */
export function decimalOf(input: string): string | null {
  const t = input.trim().replace(/%$/, "").trim(); if (!t) return null;
  const n = t.includes(",") ? t.replace(/\./g, "").replace(",", ".") : t;
  return /^\d{1,15}(\.\d{1,8})?$/.test(n) ? n : null;
}
export const centsOf = (input: string): number | null => previewReaisInputCents(input, { allowZero: true, maxCents: 100_000_000_000_00 });
const cells = (line: string): string[] => line.replace(/^\s*\||\|\s*$/g, "").split(line.includes("\t") ? "\t" : line.includes("|") ? "|" : ";").map((c) => c.trim());
/** Cronograma colado: primeira coluna é a etapa, as demais são os valores de cada mês. */
export function readSchedule(text: string): { rows: { name: string; values: number[] }[]; ignored: number } {
  const rows: { name: string; values: number[] }[] = []; let ignored = 0;
  for (const line of text.split(/\r?\n/).filter((l) => l.trim())) {
    const [name, ...rest] = cells(line), values = rest.filter((c, i) => c || i < rest.length - 1).map((c) => (c === "" || c === "-" ? 0 : centsOf(c)));
    if (!name || !values.length || values.some((v) => v === null) || /^total/i.test(name)) ignored++; else rows.push({ name, values: values as number[] });
  }
  const width = Math.max(0, ...rows.map((r) => r.values.length)); // Mês que falta no fim da linha vale zero.
  return { rows: rows.map((r) => ({ ...r, values: [...r.values, ...Array<number>(width - r.values.length).fill(0)] })), ignored };
}
/** A planilha usa os mesmos itens já lidos; o preço unitário da proposta é o preço com BDI. */
export const budgetLines = (items: Proposal["items"]): EngineeringInput["lines"] =>
  items.map((i) => ({ code: (i.lot ? `${i.lot} ${i.number}` : i.number).slice(0, 30), description: i.description.slice(0, 600), unit: i.unit, quantity: i.quantity, costCents: null, priceCents: i.unitCents, totalCents: i.totalCents, isGroup: false }));
