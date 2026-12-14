/**
 * CONTRACTUAL-READINESS-01 (complemento operacional) — ESTADO do registro dos dados de UM termo (aditivo OU apostilamento) no Contract
 * Workspace. Leitura pura, tenant/contrato-scoped, sem efeitos.
 *
 * Reutiliza o que já existe (nenhum catálogo, ledger ou motor paralelo):
 *  - modelo/catálogo: a MESMA resolução da composição (`resolveBoundTemplateForSubject`: vínculo vigente, natureza governada, revisão fixada);
 *  - descritor dos campos: `describeVariable` (o mesmo da preparação do Edital) + rótulo operacional tirado do próprio catálogo;
 *  - valores e CAS: registro governado do INSTRUMENTO (`INSTRUMENT`) e do CONTRATO (`CONTRACT`), lidos e revalidados por `readGovernedRecord`;
 *  - minuta e pendências: `composedDraftState` (mesma revalidação da emissão).
 * A escrita continua nas procedures existentes (`governed.recordInstrumentFields` / `governed.recordContractFields`) e a composição em
 * `compose.generate`. Valores antigos registrados no PROCESSO NÃO são copiados: só são apontados (sem valor), para a pessoa registrar aqui.
 */
import { TRPCError } from "@trpc/server";
import { ALWAYS_DERIVED } from "../domain/institutionalTemplates/certameAuthority";
import { isCanonicalProjection } from "../domain/institutionalTemplates/canonicalProjectionPolicy";
import { instrumentKindOfPath, type InstrumentKind } from "../domain/institutionalTemplates/governedSources";
import type { VariableDef2 } from "../domain/institutionalTemplates/variableCatalog2";
import { isCatalogV2 } from "../domain/institutionalTemplates/astVersions";
import { getContractAddendumById, getContractApostilleById, getContractWorkspace } from "../db/contractWorkspace";
import { composedDraftState, type AddendumComposedTermView } from "./contractComposedTermService";
import { CONTRACT_CANONICAL_PATHS } from "./institutionalTemplates/adapters/canonicalSources";
import { describeVariable } from "./institutionalTemplates/editalPreparationService";
import { readGovernedRecord, type GovernedRecord } from "./institutionalTemplates/governedFieldsStore";
import { instrumentSubject } from "./institutionalTemplates/governedSourceService";
import { getTemplateCompositionPorts } from "./institutionalTemplates/portsRegistry";
import { resolveBoundTemplateForSubject } from "./institutionalTemplates/templateCompositionService";

type Describe = ReturnType<typeof describeVariable>;
export type InstrumentFieldView = Describe & {
  readonly label: string;
  /** "exigido quando…" em linguagem operacional (condicional do catálogo). */
  readonly hint: string | null;
  readonly hasValue: boolean;
  readonly currentValue?: unknown;
  readonly class: "PROCESS_DECISION";
  readonly rule: "INSTRUMENT" | "CONTRACT_SUBJECT";
  readonly status: "DECIDED" | "PENDING" | "OPTIONAL";
  readonly editable: true;
  /** Decisão (Sim/Não) que liga cláusulas do termo — mostrada antes dos campos que dela dependem. */
  readonly clauseSwitch: boolean;
};
export interface InstrumentFieldsSection {
  /** `expectedRevision` (CAS) do registro governado; 0 = nenhum registro ainda. */
  readonly revision: number;
  readonly fields: readonly InstrumentFieldView[];
  readonly pendingRequired: number;
}
export interface InstrumentHeader {
  readonly kind: InstrumentKind; readonly id: string; readonly sequence: number; readonly status: string | null;
  readonly contractId: string; readonly contractNumber: string;
  /** Processo de origem do contrato (sujeito da composição do termo). */
  readonly processId: string;
}
export type InstrumentFieldsState =
  | { readonly status: "UNAVAILABLE"; readonly instrument: InstrumentHeader; readonly reason: string }
  | {
    readonly status: "READY";
    readonly instrument: InstrumentHeader;
    readonly documentKind: InstrumentKind;
    readonly catalogVersion: string;
    readonly templateRevisionId: string;
    /** Dados próprios DESTE termo (registro do instrumento) e dados do CONTRATO (valem para todos os termos; registro do contrato). */
    readonly sections: { readonly instrument: InstrumentFieldsSection; readonly contract: InstrumentFieldsSection };
    /** Valores conhecidos por NOME de variável (instrumento + contrato): base da avaliação ao vivo das condicionais. */
    readonly facts: Readonly<Record<string, unknown>>;
    /** Dados que o sistema já conhece (linha do contrato e do termo): somente leitura, nunca redigitados. */
    readonly canonical: readonly { readonly label: string; readonly value: string }[];
    /** Rótulos de campos deste tipo de termo que têm valor ANTIGO no registro do PROCESSO (não usado; sem valor exposto, nada copiado). */
    readonly legacyProcessFields: readonly string[];
    readonly draft: AddendumComposedTermView["draft"];
    readonly review: AddendumComposedTermView["review"];
    /** Parecer pinado na composição vigente da minuta (reutilizado na recomposição; nunca escolhido pelo servidor). */
    readonly draftLegalOpinionId: string | null;
  };

/** Texto operacional: sem notas de curadoria (colchetes, códigos internos em CAIXA_ALTA, observações sobre o "mestre"). */
export function operationalText(raw: string): string {
  let t = raw.split(" — ")[0].split(";")[0];
  t = t.replace(/\[[^\]]*\]?/g, " ")
    .replace(/\(([^()]*)\)/g, (m, inner: string) => (/[A-Z]{2,}_[A-Z_]+|mestre|nasce desativad|PENDÊNCIA/i.test(inner) ? "" : m))
    .replace(/\b[A-Z]{2,}(?:_[A-Z0-9]+)+\b/g, " ");
  if ((t.match(/\(/g) ?? []).length > (t.match(/\)/g) ?? []).length) t = t.slice(0, t.lastIndexOf("("));
  t = t.replace(/:\s*(?:[A-ZÀ-Ú]{3,}\s*){2,}$/u, "");   // ex.: ": PADRÃO ATIVO" (nota de curadoria, não pergunta)
  return t.replace(/\s{2,}/g, " ").replace(/\s+([,.:])/g, "$1").replace(/[\s,;:—-]+$/u, "").trim();
}

/** Rótulo operacional a partir do PRÓPRIO catálogo (o catálogo publicado não muda): sem notas técnicas de curadoria. */
export function operationalLabel(v: VariableDef2, described?: Describe): string {
  const raw = (v.description ?? "").trim();
  let label = operationalText(described?.description?.trim() ?? raw.split("[")[0]);
  if (!label && raw.startsWith("[")) {
    // "[Ato — preenchido por pessoa; finalidade do aditivo em uma frase; …; TA_X]" ⇒ "Finalidade do aditivo em uma frase"
    const parts = raw.replace(/^\[|\]$/g, "").split(";").map((x) => x.trim());
    label = operationalText((parts[0]?.startsWith("Ato") ? parts[1] : parts[0]) ?? "");
  }
  if (!label) label = v.name;
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/** "Exigido quando…" com os MESMOS rótulos operacionais (nunca a descrição técnica bruta do catálogo). */
export function operationalHint(v: VariableDef2, catalog: { vars: readonly VariableDef2[] }): string | null {
  if (!v.requiredWhen) return null;
  const labelOf = (name: string) => { const d = catalog.vars.find((x) => x.name === name); return d ? operationalLabel(d) : name; };
  const valueText = (x: unknown) => (x === true ? "Sim" : x === false ? "Não" : String(x));
  const c = v.requiredWhen as { op: string; var?: string; value?: unknown; values?: readonly unknown[]; of?: unknown };
  if (c.op === "eq" && c.var) return `${labelOf(c.var)}: ${valueText(c.value)}`;
  if (c.op === "in" && c.var && c.values) return `${labelOf(c.var)}: ${c.values.map(valueText).join(" ou ")}`;
  if (c.op === "present" && c.var) return `${labelOf(c.var)} informado(a)`;
  const vars = describeVariable(v).requiredWhenVariables;
  return vars.length ? `combinação de: ${vars.map(labelOf).join("; ")}` : null;
}

const sectionOf = (record: GovernedRecord | null, source: "PROCESS" | "CONTRACT"): Readonly<Record<string, unknown>> =>
  (record?.payload.sections[source] ?? {}) as Readonly<Record<string, unknown>>;
const isEmpty = (v: unknown): boolean => v === undefined || v === null || v === "" || (Array.isArray(v) && v.length === 0);

function fieldViews(defs: readonly VariableDef2[], values: Readonly<Record<string, unknown>>, catalog: { vars: readonly VariableDef2[] }, rule: InstrumentFieldView["rule"]): InstrumentFieldView[] {
  return defs.map((v) => {
    const d = describeVariable(v);
    const value = values[v.path];
    const hasValue = !isEmpty(value);
    return {
      ...d, label: operationalLabel(v, d), hint: operationalHint(v, catalog), hasValue, ...(hasValue ? { currentValue: value } : {}),
      class: "PROCESS_DECISION", rule, status: hasValue ? "DECIDED" : v.required ? "PENDING" : "OPTIONAL", editable: true,
      clauseSwitch: v.type === "boolean" && v.name.startsWith("decisao."),
    };
  });
}

export async function getInstrumentFieldsState(p: { organizationId: number; contractId: string; addendumId?: string; apostilleId?: string }): Promise<InstrumentFieldsState> {
  let subject: ReturnType<typeof instrumentSubject>;
  try { subject = instrumentSubject(p); } catch (e) { throw new TRPCError({ code: "BAD_REQUEST", message: e instanceof Error ? e.message : "instrumento inválido" }); }
  const ws = await getContractWorkspace(p.contractId, p.organizationId);
  if (!ws) throw new TRPCError({ code: "NOT_FOUND", message: "Contrato não encontrado." });
  const row = subject.kind === "aditivo"
    ? await getContractAddendumById(p.addendumId!, ws.id, p.organizationId)
    : await getContractApostilleById(p.apostilleId!, ws.id, p.organizationId);
  if (!row) throw new TRPCError({ code: "NOT_FOUND", message: subject.kind === "aditivo" ? "Aditivo não encontrado neste contrato." : "Apostilamento não encontrado neste contrato." });
  const instrument: InstrumentHeader = {
    kind: subject.kind, id: row.id, sequence: row.sequence, status: "status" in row ? String(row.status) : null, contractId: ws.id, contractNumber: ws.contractNumber ?? "", processId: ws.originProcess,
  };

  // Mesmo modelo que a composição usaria AGORA (nenhuma segunda regra): sem vínculo/natureza ⇒ a tela explica e não inventa campos.
  const ports = getTemplateCompositionPorts();
  let bound: Awaited<ReturnType<typeof resolveBoundTemplateForSubject>>;
  try {
    bound = await resolveBoundTemplateForSubject(ports, p.organizationId, ws.originProcess, subject.kind);
  } catch (e) {
    if (e instanceof TRPCError && e.code === "INTERNAL_SERVER_ERROR") throw e;
    return { status: "UNAVAILABLE", instrument, reason: e instanceof Error ? e.message : "modelo do termo indisponível" };
  }
  // Termos só existem como catálogo tpl-catalog/2 (fontes por sujeito); catálogo antigo ⇒ indisponível, nunca adaptado em silêncio.
  if (!isCatalogV2(bound.catalog)) return { status: "UNAVAILABLE", instrument, reason: `o modelo vinculado (${bound.catalog.version}) não declara campos por fonte (tpl-catalog/2)` };
  const catalog = bound.catalog;
  const [instrumentRecord, contractRecord, processRecord] = await Promise.all([
    readGovernedRecord(p.organizationId, "INSTRUMENT", subject.subjectId, catalog),
    readGovernedRecord(p.organizationId, "CONTRACT", ws.id, catalog),
    readGovernedRecord(p.organizationId, "PROCESS", ws.originProcess, catalog).catch(() => null),
  ]);
  const vars = catalog.vars as readonly VariableDef2[];
  const instrumentDefs = vars.filter((v) => v.source === "PROCESS" && instrumentKindOfPath(v.path) === subject.kind && v.type !== "document_ref");
  // Dados do CONTRATO que pessoa informa (contratado, garantia, histórico): nunca os da própria linha do contrato nem a sequência do termo.
  const contractOwned = new Set<string>([...CONTRACT_CANONICAL_PATHS, "instrumento.sequencia"]);
  const contractDefs = vars.filter((v) => v.source === "CONTRACT" && !contractOwned.has(v.path) && v.type !== "document_ref" && !isCanonicalProjection(v.name) && !ALWAYS_DERIVED(v.name));
  const iValues = sectionOf(instrumentRecord, "PROCESS");
  const cValues = sectionOf(contractRecord, "CONTRACT");
  const instrumentFields = fieldViews(instrumentDefs, iValues, catalog, "INSTRUMENT");
  const contractFields = fieldViews(contractDefs, cValues, catalog, "CONTRACT_SUBJECT");
  const facts: Record<string, unknown> = {};
  for (const v of [...instrumentDefs, ...contractDefs]) {
    const value = (v.source === "CONTRACT" ? cValues : iValues)[v.path];
    if (!isEmpty(value)) facts[v.name] = value;
  }
  const legacy = sectionOf(processRecord, "PROCESS");
  const legacyProcessFields = instrumentFields.filter((f) => !isEmpty(legacy[f.path])).map((f) => f.label);

  const money = (n: number) => n.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
  const canonical: Array<{ label: string; value: string }> = [
    { label: "Contrato", value: ws.contractNumber ?? "" },
    { label: "Contratado", value: ws.contractor ?? "" },
    { label: "Valor do contrato", value: Number(ws.value) > 0 ? money(Number(ws.value)) : "" },
    { label: subject.kind === "aditivo" ? "Termo aditivo nº" : "Apostilamento nº", value: String(row.sequence) },
  ];
  if ("addendumType" in row) {
    canonical.push({ label: "Tipo do aditivo", value: row.addendumType }, { label: "Justificativa registrada no aditivo", value: row.justification ?? "" });
    if (row.newValue > 0) canonical.push({ label: "Novo valor informado no aditivo", value: money(row.newValue) });
    if (row.newTerm) canonical.push({ label: "Nova vigência informada no aditivo", value: row.newTerm });
  } else {
    canonical.push({ label: "Tipo do apostilamento", value: row.kind }, { label: "Descrição registrada no apostilamento", value: row.description ?? "" });
    if (row.newValue > 0) canonical.push({ label: "Novo valor informado no apostilamento", value: money(row.newValue) });
  }

  const subjectKey = `contract:${ws.id}:${subject.kind === "aditivo" ? "addendum" : "apostille"}:${row.id}`;
  const { draft, review } = await composedDraftState(p.organizationId, ws.originProcess, subjectKey, subject.kind);
  const m1 = draft ? await ports.manifests.findGenerationManifestForDraft(p.organizationId, draft.id) : null;
  return {
    status: "READY", instrument, documentKind: subject.kind, catalogVersion: catalog.version, templateRevisionId: bound.revisionId,
    sections: {
      instrument: { revision: instrumentRecord?.revision ?? 0, fields: instrumentFields, pendingRequired: instrumentFields.filter((f) => f.status === "PENDING").length },
      contract: { revision: contractRecord?.revision ?? 0, fields: contractFields, pendingRequired: contractFields.filter((f) => f.status === "PENDING").length },
    },
    facts, canonical: canonical.filter((c) => c.value), legacyProcessFields, draft, review,
    draftLegalOpinionId: m1?.subjects?.legalOpinionId ?? null,
  };
}
