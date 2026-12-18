/**
 * Dados obrigatórios do PROCESSO que ainda faltam para compor/emitir um documento e que têm entrada governada existente
 * (`institutionalTemplates.governed.recordProcessFields`). Função de LEITURA compartilhada pela Instrução da Contratação Direta e pela
 * jornada DFD/PP/ETP/TR da Licitação — uma só regra de "o que a tela pode pedir", nenhum motor ou caminho de escrita novo.
 * Nada é preenchido pelo servidor; documentos oficiais (document_ref) nunca entram (são escolhidos por pin).
 */
import { readGovernedRecord } from "./governedFieldsStore";
import { PROCESS_SCOPE_SOURCES, instrumentKindOfPath } from "../../domain/institutionalTemplates/governedSources";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import { canonicalProjectedPaths } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { ALWAYS_DERIVED } from "../../domain/institutionalTemplates/certameAuthority";
import { authorityEntryOf } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import type { VariableCatalog2, VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";

/** Tipos que a tela registra com um campo simples (texto, data, número, lista de opções do catálogo, sim/não); os demais seguem para os painéis próprios. */
const SIMPLE_TYPES: ReadonlySet<string> = new Set(["string", "text", "date", "integer", "number", "enum", "boolean"]);

export interface GovernedBlockingField { readonly name: string; readonly source: string; readonly path: string; readonly label: string; readonly type: string; readonly enumValues?: readonly string[] }
export interface GovernedCaptureView {
  readonly catalogVersion: string;
  /** `null` ⇒ registro ilegível: a tela não oferece gravação (nunca sobrescreve um registro que não conseguiu ler). */
  readonly processRecordRevision: number | null;
  readonly blockingFields: readonly GovernedBlockingField[];
  /** Valores JÁ registrados dos caminhos que a gravação da seção substitui: reenviados junto, nada é apagado. */
  readonly currentBySource: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
}

/** `pendingPaths` = caminhos `vars.<nome>` ausentes (MISSING_REQUIRED do preflight BLOQUEADO ou lacunas da minuta progressiva). */
export async function computeGovernedCapture(p: {
  readonly organizationId: number; readonly processId: string; readonly catalog: VariableCatalog2; readonly pendingPaths: readonly string[];
}): Promise<GovernedCaptureView> {
  const { catalog } = p;
  const byName = new Map<string, VariableDef2>(catalog.vars.map((v) => [v.name, v]));
  // Mesmo critério da gravação governada (governedSourceService.record): fora projeções canônicas, derivados e caminhos de instrumento.
  const replaced = (v: VariableDef2): boolean => !canonicalProjectedPaths(catalog.vars, v.source).has(v.path) && !ALWAYS_DERIVED(v.name)
    && !(v.source === "PROCESS" && instrumentKindOfPath(v.path) !== undefined);
  const writable = (v: VariableDef2): boolean => replaced(v)
    // Variável com ORIGEM PRÓPRIA na Authority Matrix (Itens, Pesquisa/orçamento, Perfil, Configuração do certame…): o dado é registrado
    // uma só vez na origem — a captura genérica nunca cria um segundo caminho de escrita para ele.
    && authorityEntryOf(v.name) === undefined;
  const blockingFields = p.pendingPaths.flatMap((path) => {
    const def = byName.get(path.replace(/^vars\./, ""));
    if (!def || def.type === "document_ref" || !(PROCESS_SCOPE_SOURCES as readonly string[]).includes(def.source) || !SIMPLE_TYPES.has(def.type) || !writable(def)) return [];
    return [{ name: def.name, source: def.source, path: def.path, label: labelOfVariable(def, def.name), type: def.type, ...(def.type === "enum" && def.enumValues ? { enumValues: def.enumValues } : {}) }];
  });
  const record = await readGovernedRecord(p.organizationId, "PROCESS", p.processId, catalog).catch(() => undefined);
  const currentBySource: Record<string, Record<string, unknown>> = {};
  for (const source of new Set(blockingFields.map((f) => f.source))) {
    // A gravação substitui a seção inteira: preserva TODO valor já registrado que ela substituiria (inclusive de origem própria).
    const declared = new Set(catalog.vars.filter((v) => v.source === source && replaced(v)).map((v) => v.path));
    const section = (record?.payload.sections as Record<string, Record<string, unknown>> | undefined)?.[source] ?? {};
    currentBySource[source] = Object.fromEntries(Object.entries(section).filter(([path]) => declared.has(path)));
  }
  return { catalogVersion: catalog.version, processRecordRevision: record === undefined ? null : record?.revision ?? 0, blockingFields, currentBySource };
}
