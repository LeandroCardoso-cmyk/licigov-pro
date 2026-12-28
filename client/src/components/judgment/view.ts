/** Textos e contas de tela da Central de Julgamento. Puro: sem rede e sem React. */
import type { CheckResult, DocumentRole, DraftKind, PendingState, Recommendation } from "../../../../server/domain/bidJudgment/types";
import type { StatusTone } from "@/components/ui/statusStyles";
import { previewReaisInputCents } from "@shared/moneyInput";

export const RESULT: Readonly<Record<CheckResult, { label: string; tone: StatusTone }>> = {
  conforme: { label: "Conforme", tone: "success" }, divergencia: { label: "Divergência", tone: "danger" }, nao_localizado: { label: "Não localizado", tone: "warning" },
  inconclusivo: { label: "Inconclusivo", tone: "warning" }, nao_aplicavel: { label: "Não aplicável", tone: "neutral" }, nao_analisado: { label: "Não analisado", tone: "neutral" },
};
/** Enquanto ninguém confere, o "conforme" é só o que a leitura automática achou: a tela não pode parecer um atesto. */
export const resultLabel = (r: CheckResult, reviewed: boolean): string => (r === "conforme" && !reviewed ? "Conforme na leitura automática" : RESULT[r].label);
export const ADVICE: Readonly<Record<Recommendation, string>> = {
  nenhuma: "Nenhuma providência sugerida", conferir: "Conferir no documento original", diligencia: "Avaliar diligência",
  regularizacao_me_epp: "Avaliar o prazo de regularização de ME/EPP (LC 123/2006, art. 43, § 1º)", apoio_tecnico: "Pedir apoio técnico",
};
export const PENDING: Readonly<Record<PendingState, { label: string; tone: StatusTone }>> = {
  aberta: { label: "Aberta", tone: "info" }, sanada: { label: "Sanada, a confirmar", tone: "success" }, parcialmente_sanada: { label: "Parcialmente sanada", tone: "warning" },
  nao_sanada: { label: "Não sanada", tone: "danger" }, inconclusiva: { label: "Inconclusiva", tone: "warning" },
  encerrada: { label: "Encerrada, a exigência saiu ou não se aplica", tone: "neutral" },
};
/** Pendência que ainda pede providência; as demais ficam só como histórico. */
export const isOpenPending = (s: PendingState): boolean => s !== "sanada" && s !== "encerrada";
export const CONDITION: Readonly<Record<"preexistente" | "posterior" | "a_conferir", string>> = { preexistente: "Condição anterior à sessão", posterior: "Condição posterior à sessão", a_conferir: "Data da condição a conferir" };
export const BLOCK: Readonly<Record<"A" | "B" | "C" | "D" | "P", string>> = { A: "Habilitação jurídica", B: "Regularidade fiscal, social e trabalhista", C: "Qualificação técnica", D: "Qualificação econômico-financeira", P: "Proposta" };
export const DRAFT: Readonly<Record<DraftKind, string>> = {
  diligencia: "Pedido de diligência", esclarecimento: "Pedido de esclarecimento", habilitacao: "Minuta de habilitação", inabilitacao: "Minuta de inabilitação",
  aceitacao: "Minuta de aceitação da proposta", desclassificacao: "Minuta de desclassificação", suspensao: "Minuta de suspensão da sessão", convocacao: "Minuta de convocação",
};
export const ROLE: Readonly<Record<DocumentRole, string>> = {
  instrumento: "Edital ou aviso", retificacao: "Retificação do edital", termo_referencia: "Termo de referência", orcamento: "Orçamento de referência", cronograma_referencia: "Cronograma de referência",
  habilitacao: "Documentos de habilitação", reapresentacao: "Reapresentação", proposta: "Proposta inicial", proposta_ajustada: "Proposta ajustada", planilha: "Planilha de preços", cronograma: "Cronograma",
};
export const NOTICE_ROLES: readonly DocumentRole[] = ["instrumento", "retificacao", "termo_referencia", "orcamento", "cronograma_referencia"];
export const BIDDER_ROLES: readonly DocumentRole[] = ["habilitacao", "reapresentacao", "proposta", "proposta_ajustada", "planilha", "cronograma"];
export const PAGE_STATE: Readonly<Record<string, string>> = { texto_nativo: "Texto do próprio arquivo", ocr: "Texto lido da imagem (OCR)", ilegivel: "Ilegível ou só imagem", ocr_indisponivel: "Leitura de imagem indisponível", falha: "Falha de leitura" };
export const FAILURE: Readonly<Record<string, string>> = {
  HASH_DIVERGENTE: "O arquivo guardado não é o mesmo que foi enviado. Envie de novo.", PDF_PROTEGIDO: "O PDF tem senha. Envie uma cópia sem senha.", ARQUIVO_CORROMPIDO: "O arquivo está danificado. Envie outra cópia.",
  ARQUIVO_PESADO: "O arquivo Word é grande ou complexo demais para leitura segura. Envie em PDF ou em partes menores.", PAGINAS_DEMAIS: "O arquivo passa de 1.500 páginas. Envie em partes menores.",
  TEMPO_EXCEDIDO: "A leitura demorou demais neste arquivo. Tente de novo ou envie em partes menores.",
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
/** Arquivo mais próprio primeiro: pela ordem dos tipos, depois planilha antes de PDF, depois o mais recente. */
export function byFitness<T extends { readonly role: DocumentRole; readonly fileName: string; readonly createdAt: string }>(docs: readonly T[], roles: readonly DocumentRole[]): T[] {
  const sheet = (d: T) => (/\.(xlsx?|csv)$/i.test(d.fileName) ? 0 : 1);
  return docs.filter((d) => roles.includes(d.role)).sort((a, b) => roles.indexOf(a.role) - roles.indexOf(b.role) || sheet(a) - sheet(b) || b.createdAt.localeCompare(a.createdAt));
}
/** Valor que pode preencher o campo sozinho: um só achado, sem dúvida na leitura. */
export const sureValue = <T>(fact: { readonly sure: boolean; readonly options: readonly { readonly value: T }[] } | undefined): T | undefined => (fact?.sure ? fact.options[0]?.value : undefined);
export type PhaseOrderView = "convencional" | "invertida";
export const ORDER_LABEL: Readonly<Record<PhaseOrderView, string>> = { convencional: "Proposta e julgamento antes da habilitação", invertida: "Habilitação antes da proposta e do julgamento" };
/** Preparação e requisitos podem vir antes de qualquer fase; planilha e cronograma acompanham a proposta; o Modo Sessão serve a todas. */
export function tabsFor(order: PhaseOrderView): readonly (readonly [string, string])[] {
  const offer = [["proposta", "Proposta"], ["planilha", "Planilha e cronograma"]] as const, papers = [["habilitacao", "Habilitação"]] as const;
  return [["preparacao", "Preparação"], ["requisitos", "Requisitos"], ...(order === "invertida" ? [...papers, ...offer] : [...offer, ...papers]), ["sessao", "Modo Sessão"]];
}
/** Ordem pedida no endereço vale só para navegar; sem ela, vale a que o servidor indicou. */
export const orderOf = (asked: string | null, indicated: PhaseOrderView | undefined): PhaseOrderView => (asked === "convencional" || asked === "invertida" ? asked : indicated ?? "convencional");
/** Pontos que entram na mensagem: a regularidade fiscal ainda não exigível só entra quando a pessoa marca. */
export const pickCodes = (codes: readonly string[], early: ReadonlySet<string>, skipped: ReadonlySet<string>, added: ReadonlySet<string>): string[] => codes.filter((c) => (early.has(c) ? added.has(c) : !skipped.has(c)));
/** Limites de índice em texto curto, para mostrar e para editar um a um. */
export const INDEX: Readonly<Record<"LG" | "SG" | "LC" | "EG", string>> = { LG: "Liquidez geral", SG: "Solvência geral", LC: "Liquidez corrente", EG: "Endividamento geral" };
export const limitText = (l: { op: "min" | "max"; strict: boolean }): string => (l.op === "min" ? (l.strict ? "maior que" : "no mínimo") : l.strict ? "menor que" : "no máximo");
