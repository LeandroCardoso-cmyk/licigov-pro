/**
 * Listagem de Processos Licitatórios — busca, filtros, ordenação e paginação (puro, sem I/O).
 *
 * Recebe apenas as linhas do PRÓPRIO órgão (o repositório já filtra por organização e geração ativa), portanto nenhuma contagem ou
 * opção de filtro revela dados de outro órgão. Etapa registrada, situação e modalidade são os valores gravados, sem reinterpretação.
 */
export const PROCESS_SORTS = ["atualizacao", "numero", "objeto"] as const;
export type ProcessSort = (typeof PROCESS_SORTS)[number];
export type SortDirection = "asc" | "desc";

export interface ProcessListRow {
  readonly id: string;
  readonly processNumber: string;
  readonly object: string;
  readonly modality: string;
  readonly currentStage: string;
  readonly status: string;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly requestingUnit: string | null;
}

export interface ProcessListQuery {
  readonly search?: string;
  readonly year?: string | null;
  readonly modality?: string | null;
  readonly stage?: string | null;
  readonly status?: string | null;
  readonly sort?: ProcessSort;
  readonly direction?: SortDirection;
  readonly page?: number;
  readonly pageSize?: number;
}

export interface ProcessListFacets {
  readonly years: readonly string[];
  readonly modalities: readonly string[];
  readonly stages: readonly string[];
  readonly statuses: readonly string[];
}

export interface ProcessListPage<T extends ProcessListRow = ProcessListRow> {
  readonly rows: readonly T[];
  readonly total: number;
  /** Processos ativos do órgão, sem filtro. */
  readonly totalAll: number;
  readonly page: number;
  readonly pageCount: number;
  readonly facets: ProcessListFacets;
}

export function normalizeSearch(text: string): string {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/\s+/g, " ").trim();
}

const localYear = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Sao_Paulo", year: "numeric" });

/**
 * Exercício: o ano que consta no número do processo; sem ano no número, o de criação do registro (horário de Brasília). Quando dois
 * grupos parecem ano ("1987/2026"), vale o que coincide com a criação; senão, o último.
 */
export function exerciseOf(row: Pick<ProcessListRow, "processNumber" | "createdAt">): string {
  const created = localYear.format(new Date(row.createdAt));
  const inNumber: readonly string[] = row.processNumber.match(/(?<!\d)(?:19|20)\d{2}(?!\d)/g) ?? [];
  return inNumber.length === 0 || inNumber.includes(created) ? created : inNumber[inNumber.length - 1];
}

const distinct = (values: readonly string[]): string[] => [...new Set(values.filter(Boolean))].sort();

/** Ordem numérica natural ("2026/2" antes de "2026/10"), com o id como desempate estável entre páginas. */
const collator = new Intl.Collator("pt-BR", { numeric: true, sensitivity: "base" });

export function queryProcessList<T extends ProcessListRow>(rows: readonly T[], query: ProcessListQuery): ProcessListPage<T> {
  const terms = normalizeSearch(query.search ?? "").split(" ").filter(Boolean);
  const matched = rows.filter((r) => {
    if (query.year && exerciseOf(r) !== query.year) return false;
    if (query.modality && r.modality !== query.modality) return false;
    if (query.stage && r.currentStage !== query.stage) return false;
    if (query.status && r.status !== query.status) return false;
    if (terms.length === 0) return true;
    const haystack = normalizeSearch(`${r.processNumber} ${r.object} ${r.requestingUnit ?? ""}`);
    return terms.every((t) => haystack.includes(t));
  });
  const sort = query.sort ?? "atualizacao";
  const sign = (query.direction ?? (sort === "atualizacao" ? "desc" : "asc")) === "desc" ? -1 : 1;
  const compare = (a: T, b: T): number =>
    sort === "numero" ? collator.compare(a.processNumber, b.processNumber)
      : sort === "objeto" ? collator.compare(a.object, b.object)
        : a.updatedAt.localeCompare(b.updatedAt);
  const sorted = [...matched].sort((a, b) => sign * compare(a, b) || a.id.localeCompare(b.id));
  const pageSize = Math.max(1, query.pageSize ?? 20);
  const pageCount = Math.max(1, Math.ceil(sorted.length / pageSize));
  const page = Math.min(Math.max(1, query.page ?? 1), pageCount);
  return {
    rows: sorted.slice((page - 1) * pageSize, page * pageSize), total: sorted.length, totalAll: rows.length, page, pageCount,
    facets: {
      years: distinct(rows.map(exerciseOf)).reverse(), modalities: distinct(rows.map((r) => r.modality)),
      stages: distinct(rows.map((r) => r.currentStage)), statuses: distinct(rows.map((r) => r.status)),
    },
  };
}
