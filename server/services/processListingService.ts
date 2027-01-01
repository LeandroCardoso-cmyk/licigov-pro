/**
 * Listagem de Processos Licitatórios com busca, filtros e paginação no servidor. Somente leitura: reúne fontes existentes (processo,
 * unidade requisitante do contexto canônico, emissões oficiais e minutas) sem gravar nem reclassificar nada. Sempre restrita ao órgão.
 */
import { listDraftedDocumentKindsByProcess, listProcessListRows } from "../db/procurement";
import { listContextFactsByPath } from "../db/procurementContext";
import { listLatestOfficialEmissions } from "../db/officialDocumentPromotions";
import { queryProcessList, type ProcessListPage, type ProcessListQuery, type ProcessListRow } from "../domain/processListing";
import { requestingUnitState } from "./requestingUnitService";

export interface ProcessListEntry extends ProcessListRow {
  /** Minutas com conteúdo (rascunho de trabalho; não é versão oficial). */
  readonly draftedKinds: readonly string[];
  readonly official: Awaited<ReturnType<typeof listLatestOfficialEmissions>> extends Map<string, infer V> ? V | undefined : never;
}

export async function searchProcessList(organizationId: number, query: ProcessListQuery): Promise<Omit<ProcessListPage, "rows"> & { rows: ProcessListEntry[] }> {
  const [base, unitFacts] = await Promise.all([
    listProcessListRows(organizationId), listContextFactsByPath(organizationId, "demand.requestingUnit"),
  ]);
  const result = queryProcessList(base.map((p): ProcessListRow => ({ ...p, requestingUnit: requestingUnitState(unitFacts.get(p.id) ?? []).value })), query);
  const ids = result.rows.map((r) => r.id);
  const [drafted, official] = await Promise.all([
    listDraftedDocumentKindsByProcess(organizationId, ids), listLatestOfficialEmissions(organizationId, ids),
  ]);
  return { ...result, rows: result.rows.map((r) => ({ ...r, draftedKinds: drafted.get(r.id) ?? [], official: official.get(r.id) })) };
}
