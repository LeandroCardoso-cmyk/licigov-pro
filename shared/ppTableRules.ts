/**
 * PP-STRUCTURED-CAPTURE-01 — regras puras dos quadros da Pesquisa de Preços (art. 23, § 1º, da Lei nº 14.133/2021).
 * Compartilhadas pela tela (validação antes de gravar) e pelo backend (`validateGovernedSection`, modo escrita): o servidor nunca
 * confia só no navegador. Funções puras, sem I/O. A regra descreve a ESTRUTURA do quadro; nenhuma linha é preenchida por aqui.
 */

export const PP_QUADRO_FONTES = "pesquisaPrecos.quadroFontes";
export const PP_QUADRO_PARAMETROS = "pesquisaPrecos.quadroParametros";

/** Os cinco parâmetros do art. 23, § 1º — estrutura legal do quadro (a escolha Sim/Não de cada um é decisão de quem pesquisa). */
export const ART23_PARAMETROS: ReadonlyArray<{ readonly inciso: string; readonly parametro: string }> = [
  { inciso: "I", parametro: "Painel para consulta de preços ou banco de preços em saúde disponíveis no PNCP (mediana do item)" },
  { inciso: "II", parametro: "Contratações similares feitas pela Administração Pública, em execução ou concluídas no período de 1 ano anterior à data da pesquisa" },
  { inciso: "III", parametro: "Pesquisa publicada em mídia especializada, tabela de referência formalmente aprovada pelo Poder Executivo federal ou sítios eletrônicos especializados ou de domínio amplo (com data e hora de acesso)" },
  { inciso: "IV", parametro: "Pesquisa direta com no mínimo 3 fornecedores, mediante solicitação formal de cotação (art. 23, § 2º)" },
  { inciso: "V", parametro: "Pesquisa na base nacional de notas fiscais eletrônicas, na forma de regulamento" },
];

const INCISOS = ART23_PARAMETROS.map((p) => p.inciso);
const blank = (v: unknown): boolean => v === undefined || v === null || (typeof v === "string" && v.trim() === "");
const normInciso = (v: unknown): string => String(v ?? "").trim().toUpperCase().replace(/^INCISO\s+/, "").replace(/[.\s]+$/, "");

export type TableRow = Readonly<Record<string, unknown>>;

/** Problemas (texto simples, para a pessoa) de um quadro já NORMALIZADO pelo tipo. Vazio ⇒ coerente. Variável sem regra ⇒ vazio. */
export function ppTableProblems(variableName: string, rows: readonly TableRow[]): string[] {
  if (variableName === PP_QUADRO_PARAMETROS) return parametrosProblems(rows);
  if (variableName === PP_QUADRO_FONTES) return fontesProblems(rows);
  return [];
}

export function hasPpTableRule(variableName: string): boolean {
  return variableName === PP_QUADRO_PARAMETROS || variableName === PP_QUADRO_FONTES;
}

function parametrosProblems(rows: readonly TableRow[]): string[] {
  const out: string[] = [];
  if (rows.length !== INCISOS.length) out.push(`O quadro deve ter exatamente ${INCISOS.length} linhas, uma para cada inciso do art. 23, § 1º (I a V); há ${rows.length}.`);
  const seen = new Map<string, number>();
  rows.forEach((r, i) => {
    const inc = normInciso(r.inciso);
    if (!INCISOS.includes(inc)) out.push(`Linha ${i + 1}: inciso "${String(r.inciso ?? "")}" inválido (use I, II, III, IV ou V).`);
    else seen.set(inc, (seen.get(inc) ?? 0) + 1);
    if (r.utilizado === false && blank(r.motivoNaoUso)) out.push(`Inciso ${inc || i + 1}: informe o motivo do não uso.`);
  });
  for (const inc of INCISOS) {
    const n = seen.get(inc) ?? 0;
    if (n === 0 && rows.length === INCISOS.length) out.push(`Falta o inciso ${inc}.`);
    if (n > 1) out.push(`O inciso ${inc} aparece mais de uma vez.`);
  }
  if (rows.length > 0 && !rows.some((r) => r.utilizado === true)) out.push('Ao menos um parâmetro deve estar marcado como "Sim" (utilizado).');
  return out;
}

function fontesProblems(rows: readonly TableRow[]): string[] {
  const out: string[] = [];
  const numeros = new Map<string, number>();
  rows.forEach((r, i) => {
    const n = String(r.numero ?? "").trim();
    if (n) numeros.set(n, (numeros.get(n) ?? 0) + 1);
    if (!blank(r.inciso) && !INCISOS.includes(normInciso(r.inciso))) out.push(`Fonte ${n || i + 1}: inciso "${String(r.inciso)}" inválido (use I, II, III, IV ou V).`);
    if (typeof r.precoUnitario === "number" && r.precoUnitario < 0) out.push(`Fonte ${n || i + 1}: o preço unitário não pode ser negativo.`);
  });
  for (const [n, c] of numeros) if (c > 1) out.push(`O número de fonte "${n}" aparece mais de uma vez.`);
  return out;
}

/** Grava o inciso na forma canônica ("I" a "V"), independentemente de como foi digitado ("inciso iv", "IV."). Demais colunas intactas. */
export function canonicalizeIncisos<T extends Record<string, unknown>>(variableName: string, rows: readonly T[]): T[] {
  if (variableName !== PP_QUADRO_PARAMETROS && variableName !== PP_QUADRO_FONTES) return [...rows];
  return rows.map((r) => (blank(r.inciso) ? r : { ...r, inciso: INCISOS.includes(normInciso(r.inciso)) ? normInciso(r.inciso) : r.inciso }));
}
