/**
 * MINUTA-REUSE-01 (C) — propostas cujo destino é um fato do processo: unidade requisitante e parâmetros do TR (forma, local e prazo de entrega).
 * Um registro alimenta todos os documentos pelos resolvedores que já existem.
 *
 * O cliente informa a chave da proposta e o valor que a pessoa deixou; execução, documento, revisão e trecho vêm do que o servidor gravou. O quadro de
 * itens não entra: os itens têm fluxo próprio. Só preenche o que está vazio: valor igual não grava de novo, valor diferente já registrado é
 * recusado. Tudo ou nada, com o processo travado e a fonte reconferida na mesma transação. Nenhuma chamada de IA.
 */
import { TRPCError } from "@trpc/server";
import { getDb } from "../../db/connection";
import { getProcess, lockActiveProcessTx, recordProcessEvent } from "../../db/procurement";
import { listContextFacts, type NewFactAssertion } from "../../db/procurementContext";
import type { TemplatesReader } from "../../db/institutionalTemplates";
import { resolveField } from "../../domain/canonicalProcurementContext";
import { isCatalogV2 } from "../../domain/institutionalTemplates/astVersions";
import { authorityEntryOf } from "../../domain/institutionalTemplates/editalAuthorityMatrix";
import { labelOfVariable } from "../../domain/institutionalTemplates/progressiveDraft";
import type { VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { encodeTrParamValue, trParamPath } from "../../domain/trStructuredParams";
import { parseDurationText } from "@shared/durationText";
import { recordContextAssertions } from "../canonicalContextService";
import { readGovernedRecord } from "../institutionalTemplates/governedFieldsStore";
import type { VariableCatalogPort } from "../institutionalTemplates/ports";
import { serviceLogger } from "../observabilityService";
import { recordRequestingUnitTx, requestingUnitState } from "../requestingUnitService";
import { loadVerifiedProposalSet, PROPOSAL_SOURCE_CHANGED } from "./dfdProposalAcceptance";
import { basisTextsChanged, proposalBasisChange } from "./proposalBasis";

const log = serviceLogger("ContextProposal");

const bad = (message: string) => new TRPCError({ code: "BAD_REQUEST", message });

/** Texto que a pessoa deixou → valor tipado do parâmetro. Prazo fora do formato simples volta para ela ajustar. */
export function trParamValueFromText(def: VariableDef2, text: string): unknown {
  if (def.type !== "duration") return text;
  const parsed = parseDurationText(text);
  if (!parsed) throw bad(`${labelOfVariable(def, def.name)}: informe quantidade e unidade, por exemplo 15 dias ou 10 dias úteis.`);
  return parsed;
}

export interface RecordContextProposalsInput {
  readonly organizationId: number; readonly processId: string; readonly actorUserId: number; readonly correlationId: string;
  readonly proposalKey: string; readonly catalogVersion: string;
  /** Variável → texto conferido pela pessoa. */
  readonly values: Readonly<Record<string, string>>;
}
export interface RecordContextProposalsResult { readonly recorded: readonly string[]; readonly unchanged: readonly string[] }

export async function recordContextProposals(catalogs: VariableCatalogPort, input: RecordContextProposalsInput): Promise<RecordContextProposalsResult> {
  if (!Number.isInteger(input.actorUserId) || input.actorUserId <= 0) throw new TRPCError({ code: "FORBIDDEN", message: "O registro exige pessoa identificada." });
  if (!(await getProcess(input.processId, input.organizationId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
  const set = await loadVerifiedProposalSet({ ...input, userId: input.actorUserId });
  const catalog = catalogs.byVersion(input.catalogVersion);
  if (!catalog || !isCatalogV2(catalog)) throw bad(`catálogo ${input.catalogVersion} indisponível`);
  const accepted = Object.entries(input.values).map(([name, text]) => {
    const proposal = set.proposals.find((x) => x.name === name);
    const def = catalog.vars.find((v) => v.name === name);
    const entry = authorityEntryOf(name)?.entry;
    if (!proposal || !def || (entry !== "REQUESTING_UNIT" && entry !== "TR_SECTION")) throw bad(`o campo ${name} não faz parte desta proposta ou tem registro em outra tela`);
    const value = text.replace(/\s+/g, " ").trim();
    if (!value || /\[REVISAR\b/i.test(value)) throw bad(`${labelOfVariable(def, name)}: informe o valor conferido, sem marcador de pendência.`);
    return { name, def, entry, value, label: labelOfVariable(def, name), edited: value !== proposal.value.replace(/\s+/g, " ").trim() };
  });
  if (accepted.length === 0) throw bad("nenhuma proposta selecionada");
  const db = await getDb();
  if (!db) throw new TRPCError({ code: "INTERNAL_SERVER_ERROR", message: "Banco de dados indisponível." });

  const scope = { organizationId: input.organizationId, processId: input.processId };
  const result = await db.transaction(async (tx) => {
    if (!(await lockActiveProcessTx(tx, input.organizationId, input.processId))) throw new TRPCError({ code: "NOT_FOUND", message: "Processo não encontrado nesta organização." });
    const facts = await listContextFacts(input.organizationId, input.processId, tx);
    const recorded: string[] = [], unchanged: string[] = [];
    const params: NewFactAssertion[] = [];
    const conflict = (label: string) => new TRPCError({ code: "CONFLICT", message: `${label}: já existe outro valor registrado no processo. Nada foi gravado; confira o valor atual.` });
    let unit: (typeof accepted)[number] | null = null;
    for (const a of accepted) {
      if (a.entry === "REQUESTING_UNIT") {
        const state = requestingUnitState(facts);
        if (state.value === a.value) { unchanged.push(a.name); continue; }
        if (state.value !== null || state.conflictingValues.length > 0) throw conflict(a.label);
        unit = a; recorded.push(a.name);
        continue;
      }
      const encoded = encodeTrParamValue(a.def, trParamValueFromText(a.def, a.value));
      if (!encoded.ok) throw bad(`${a.label}: ${encoded.reason}`);
      const path = trParamPath(a.name);
      const current = resolveField(path, facts);
      if (current.value === encoded.encoded) { unchanged.push(a.name); continue; }
      if (current.value !== null || current.status === "conflict") throw conflict(a.label);
      const previous = facts.filter((f) => f.path === path).reduce((m, f) => Math.max(m, f.id), 0);
      params.push({
        path, value: encoded.encoded, sourceType: "tr", sourceId: "tr-params", sourceVersion: `rev:${previous}${proposalMark(a.edited)}`,
        status: "confirmed", actorUserId: input.actorUserId, basisValueHash: current.valueHash,
      });
      recorded.push(a.name);
    }
    if (recorded.length === 0) return { recorded, unchanged };
    // A fonte só importa para o que ainda será gravado: repetir um registro já feito não falha porque o documento mudou depois.
    const basis = set.basis ?? null;
    const processSection = basis && Object.keys(basis.texts).length ? (await readGovernedRecord(input.organizationId, "PROCESS", input.processId, catalog))?.raw.sections?.PROCESS ?? {} : {};
    const change = basis && basisTextsChanged(basis, processSection) ? "um dado do processo usado na proposta mudou"
      : await proposalBasisChange(tx as unknown as TemplatesReader, { ...scope, basis, source: set.source ?? null });
    if (change) throw new TRPCError({ code: "CONFLICT", message: `${PROPOSAL_SOURCE_CHANGED}: ${change}; nada foi registrado` });
    if (params.length) {
      await recordContextAssertions({ ...scope, correlationId: input.correlationId, executor: tx, facts: params });
      await recordProcessEvent({
        ...scope, eventType: "decision", actor: String(input.actorUserId), refId: set.explanation.executionId, correlationId: input.correlationId,
        summary: `Parâmetros do TR registrados a partir de proposta conferida: ${accepted.filter((a) => a.entry === "TR_SECTION" && recorded.includes(a.name)).map((a) => `${a.label}: ${a.value}${a.edited ? " (ajustado)" : ""}`).join("; ")}.`,
      }, tx);
    }
    if (unit) await recordRequestingUnitTx(tx, { ...input, unit: unit.value, expectedRevision: requestingUnitState(facts).revision, proposalId: unit.edited ? null : set.assistedDraftId ?? null });
    return { recorded, unchanged };
  });
  function proposalMark(edited: boolean): string { return !edited && set.assistedDraftId ? `;prop:${set.assistedDraftId}` : ""; }
  log.info("context_proposals_recorded", {
    ...scope, actorUserId: input.actorUserId, correlationId: input.correlationId, executionId: set.explanation.executionId, stagingId: set.source?.stagingId ?? null,
    recorded: result.recorded, unchanged: result.unchanged, edited: accepted.filter((a) => a.edited).map((a) => a.name),
  });
  return result;
}
