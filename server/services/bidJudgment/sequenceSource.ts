/**
 * Fontes da ordem das fases: a decisão registrada na Configuração do certame (dona do dado, versionada) e o edital em vigor lido na
 * Central. Somente leitura e sempre pelo órgão recebido do contexto autenticado; nada é copiado para os registros da Central.
 */
import { getCurrentDecision } from "../../db/institutionalDecisions";
import { getGeneratedDocumentByKind, getProcess } from "../../db/procurement";
import { listContextFacts } from "../../db/procurementContext";
import { loadPages, pageStates, type DocumentRow, type Scope } from "../../db/bidJudgmentRepository";
import { persistedEditalParameters } from "../../domain/draftRegeneration";
import { editalScopeSelection } from "../../domain/editalScopeSelection";
import { readNoticePhases, resolveSequence, type CertameDecision, type PhaseSequence } from "../../domain/bidJudgment/phaseSequence";
import { isReadable } from "../../domain/bidJudgment/types";
import { getCertameConfigState } from "../institutionalTemplates/certameConfigService";
import { GOVERNED_SUBJECT_TYPE } from "../institutionalTemplates/governedFieldsStore";
import { getTemplateCompositionPorts, templateCompositionPortsConfigured } from "../institutionalTemplates/portsRegistry";
import { serviceLogger } from "../observabilityService";

const log = serviceLogger("JudgmentSequence");
const FIELD = "decisao.inversaoFases";

/** Só vale o que uma pessoa decidiu para este processo; falha ou registro que não dá para interpretar nunca vira "sem inversão". */
async function certameDecision(organizationId: number, processId: string): Promise<CertameDecision> {
  try {
    const record = await getCurrentDecision(null, organizationId, GOVERNED_SUBJECT_TYPE.PROCESS, processId); if (!record) return { status: "ausente" };
    const chosen = persistedEditalParameters(await getGeneratedDocumentByKind(processId, organizationId, "edital")) ?? editalScopeSelection(await listContextFacts(organizationId, processId)).scope;
    const deps = { ports: templateCompositionPortsConfigured() ? getTemplateCompositionPorts() : null, now: () => new Date().toISOString() };
    const config = await getCertameConfigState(deps, organizationId, processId, { modality: chosen?.modality ?? null, form: chosen?.form ?? null, platform: chosen?.platform ?? null });
    if (config.status !== "READY") return { status: "indisponivel" };
    const field = config.fields.find((f) => f.name === FIELD);
    return field?.status === "DECIDED" && typeof field.value === "boolean" ? { status: "registrada", inverted: field.value, revision: config.revision } : { status: "ausente" };
  } catch (e) {
    log.warn("judgment_sequence_config_unavailable", { organizationId, processId, reason: e instanceof Error ? e.name : "erro" }); return { status: "indisponivel" };
  }
}

/** `notices`: edital e retificações em vigor, na ordem de chegada; `acknowledged`: páginas sem leitura já conferidas por pessoa. */
export async function sequenceFor(scope: Scope, processId: string, notices: readonly DocumentRow[], acknowledged: ReadonlySet<string>): Promise<PhaseSequence> {
  const read = notices.filter((d) => d.status === "lido");
  const [decision, pages, states, process] = await Promise.all([certameDecision(scope.organizationId, processId), loadPages(scope, read), pageStates(scope, read.map((d) => d.id)), getProcess(processId, scope.organizationId)]);
  const whole = read.length === notices.length && states.every((s) => isReadable(s.state) || acknowledged.has(`${s.documentId}:${s.page}`));
  return resolveSequence({ decision, notice: readNoticePhases(pages), reading: !read.length ? "nenhum" : whole ? "completo" : "incompleto", modality: process?.modality ?? "" });
}
