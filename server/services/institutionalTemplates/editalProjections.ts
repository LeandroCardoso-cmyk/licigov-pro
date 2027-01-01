/**
 * Projeções DETERMINÍSTICAS para o Edital institucional (ZERO_REENTRY): leem a autoridade existente e devolvem o valor + a origem
 * (lineage). Sem IA, sem parsing de texto jurídico livre. Fonte única: usada pela composição (`canonicalSources`) e pela
 * preparação (`editalPreparationService`) — o que a UI mostra como "reaproveitado" é exatamente o que o composer consome.
 * Ausência de dado estruturado ⇒ sem projeção (a variável continua pendência humana explicitamente identificada).
 */
import { createHash } from "crypto";
import { getOrganizationById } from "../../db/organizations";
import { getOfficialDocument } from "../../db/officialDocuments";
import { getContractingSubjectView } from "../../db/contractingSubject";
import { getDraftById } from "../../db/draftRevisions";
import type { PreliminaryDocumentPin } from "../../domain/institutionalTemplates/preliminaryReference";
import type { DocRefKind2 } from "../../domain/institutionalTemplates/ast2";
import { DEFINITION_DOCUMENT, definitionKindIn, type DefinitionDocumentKind } from "../../domain/institutionalTemplates/definitionDocument";
import type { OfficialDocumentPin } from "../../domain/institutionalTemplates/composer";
import { PROJECTION_BY_VARIABLE, type ProjectionKey, type ProjectionOrigin } from "../../domain/institutionalTemplates/canonicalProjectionPolicy";
import { UF_EXTENSO } from "../../domain/institutionalTemplates/editalPreparationModel";
import type { VariableCatalog2 } from "../../domain/institutionalTemplates";
import { resolveProcurementContext } from "../canonicalContextService";
import { TemplateSourceUnavailableError } from "./ports";

export interface ProjectedValue {
  readonly value: string;
  readonly origin: ProjectionOrigin;
  /** Referência explicável (ids/versões/hashes quando aplicável). */
  readonly ref: Readonly<Record<string, string | number>>;
}

/** Mesmo hash do pin oficial (sha256 do conteúdo): reimplementado aqui para não criar ciclo com o adapter canônico. */
const contentHashOf = (c: string | null | undefined): string => createHash("sha256").update(c ?? "").digest("hex");
const clean = (s: unknown): string | null => (typeof s === "string" && s.replace(/\s+/g, " ").trim() ? s.replace(/\s+/g, " ").trim() : null);

/**
 * O documento da projeção é SEMPRE o oficial EXATO do pin (id + versão + hash) — a MESMA autoridade que a composição referencia
 * (`pinOfficialDocuments`). Nunca "o último": relê aquele documento pelo id e confere tenant, origem, tipo, status, versão e hash.
 * Divergência ⇒ falha fechada (OFFICIAL_PIN_MISMATCH); pin ausente ⇒ sem projeção (pendência humana explícita / aguardando pin).
 */
async function exactDefinitionDocument(organizationId: number, processId: string, kind: DefinitionDocumentKind, pin: OfficialDocumentPin) {
  const doc = await getOfficialDocument(pin.documentId, organizationId);
  if (!doc || doc.documentType !== DEFINITION_DOCUMENT[kind].type || doc.origin !== processId || doc.status !== "emitido"
      || doc.version !== pin.version || contentHashOf(doc.content) !== pin.contentHash) {
    throw new TemplateSourceUnavailableError(`official:${kind}`, "OFFICIAL_PIN_MISMATCH", `o documento (${DEFINITION_DOCUMENT[kind].short}) projetado não corresponde ao pin exato informado`);
  }
  return doc;
}

/**
 * Projeções disponíveis para as variáveis DECLARADAS no catálogo (nome da variável → valor + origem).
 * `official` = documentos oficiais EXATOS já validados pelo pin (geração) ou a autoridade atual (revalidação); a projeção do TR
 * deriva desse mesmo documento.
 */
export async function resolveEditalProjections(
  organizationId: number, processId: string, catalog: VariableCatalog2, official?: Partial<Record<DocRefKind2, OfficialDocumentPin>>,
  preliminary?: Partial<Record<DocRefKind2, PreliminaryDocumentPin>>,
): Promise<Map<string, ProjectedValue>> {
  const out = new Map<string, ProjectedValue>();
  const wanted = new Map<ProjectionKey, string>();
  for (const v of catalog.vars) { const p = PROJECTION_BY_VARIABLE[v.name]; if (p) wanted.set(p.key, v.name); }
  if (wanted.size === 0) return out;
  const put = (key: ProjectionKey, value: string | null, ref: ProjectedValue["ref"]) => {
    const name = wanted.get(key);
    if (name && value) out.set(name, { value, origin: PROJECTION_BY_VARIABLE[name].origin, ref });
  };

  if (wanted.has("PROCESS_OBJECT")) {
    // Frente C — sujeito de contratação tipado (Licitação OU Contratação Direta): o objeto vem do próprio sujeito, nunca de outro domínio.
    const p = await getContractingSubjectView(organizationId, processId).catch(() => null);
    put("PROCESS_OBJECT", clean(p?.object), { processId, processNumber: p?.processNumber ?? "" });
  }
  if (wanted.has("REQUESTING_UNIT")) {
    const ctx = await resolveProcurementContext({ organizationId, processId }).catch(() => null);
    const f = ctx?.demand.requestingUnit;
    // Conflito/desconhecido ⇒ sem projeção (a autoridade de origem precisa resolver); nunca escolhe entre afirmações divergentes.
    if (f && f.status !== "conflict" && f.status !== "unknown") {
      put("REQUESTING_UNIT", clean(f.value), { sourceType: f.source?.type ?? "", sourceId: f.source?.id ?? "", sourceVersion: f.source?.version ?? "", status: f.status });
    }
  }
  if (wanted.has("ORG_LOCATION") || wanted.has("ORG_UF_EXTENSO")) {
    const org = await getOrganizationById(organizationId).catch(() => null);
    put("ORG_LOCATION", clean(org?.municipio), { organizationId });
    const uf = clean(org?.uf)?.toUpperCase();
    put("ORG_UF_EXTENSO", uf ? UF_EXTENSO[uf] ?? null : null, { organizationId, uf: uf ?? "" });
  }
  // PORT-04 — o documento que define o objeto (TR ou Projeto Básico) é o que a composição referencia; com TR incondicional nada muda.
  const officialKind = definitionKindIn(official);
  const preliminaryKind = definitionKindIn(preliminary);
  if (wanted.has("TR_OBJECT") && officialKind) {
    const pin = official![officialKind]!;
    const doc = await exactDefinitionDocument(organizationId, processId, officialKind, pin);
    // Dado ESTRUTURADO do documento exato (metadata da versão oficial); texto livre nunca é interpretado.
    const name = wanted.get("TR_OBJECT")!;
    const value = clean(doc.metadata?.["object"]);
    if (value) out.set(name, { value, origin: officialKind === "TR" ? "TR oficial" : "Projeto Básico oficial", ref: { documentId: pin.documentId, version: pin.version, contentHash: pin.contentHash } });
  } else if (wanted.has("TR_OBJECT") && preliminaryKind) {
    // PROMPT 14.3 — minuta EXATA (ainda não emitida): o objeto é o do processo — a MESMA autoridade que a emissão carimba (`metadata.object`
    // da promoção). Origem explícita "(minuta preliminar)"; texto livre da minuta nunca é interpretado.
    const pin = preliminary![preliminaryKind]!;
    const draft = await getDraftById(organizationId, pin.documentId);
    if (!draft || draft.processId !== processId || draft.kind !== DEFINITION_DOCUMENT[preliminaryKind].type || contentHashOf(draft.content) !== pin.contentHash) {
      throw new TemplateSourceUnavailableError(`preliminary:${preliminaryKind}`, "PRELIMINARY_PIN_MISMATCH", `a minuta (${DEFINITION_DOCUMENT[preliminaryKind].short}) projetada não corresponde à referência exata informada`);
    }
    const p = await getContractingSubjectView(organizationId, processId).catch(() => null);
    const name = wanted.get("TR_OBJECT")!;
    const value = clean(p?.object);
    if (value) out.set(name, { value, origin: preliminaryKind === "TR" ? "TR (minuta preliminar)" : "Projeto Básico (minuta preliminar)", ref: { draftId: pin.documentId, revision: pin.revision, contentHash: pin.contentHash, referenceStatus: "PRELIMINARY" } });
  }
  return out;
}
