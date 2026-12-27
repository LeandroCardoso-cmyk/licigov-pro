/**
 * Adapter REAL do `CanonicalReferencePort`: lê o domínio institucional (DOMAIN = TRUTH) por serviços/repositórios
 * existentes, tenant-scoped, FORA de transação. Nada é inferido nem completado: fonte ausente ⇒ omitida (o composer falha
 * por `MISSING_REQUIRED` se o catálogo a exigir); fonte sem backing/inconsistente ⇒ `TemplateSourceUnavailableError`.
 *  catálogo v1 (`tpl-ast/1`): PROCESS · IDENTITY · DFD/ETP/TR · PARAMS — comportamento histórico INALTERADO.
 *  catálogo v2 (`tpl-ast/2`): cada fonte por `canonicalSources.ts` (ITEMS, BUDGET, CERTAME_CONFIG, POLICY, NORMATIVE, LIFECYCLE…).
 *  DFD/ETP/TR (documentos) = pin OFICIAL: de GERAÇÃO é exato e escolhido por pessoa; de REVALIDAÇÃO lê a autoridade atual.
 */
import { createHash } from "crypto";
import { brasiliaDateIso } from "../../../domain/brazilianDateTime";
import { getGeneratedDocumentByKind } from "../../../db/procurement";
import { businessDomainForLineageRead, getContractingSubjectView } from "../../../db/contractingSubject";
import { getLatestEmittedByOrigin, getOfficialDocument } from "../../../db/officialDocuments";
import { listContextFacts } from "../../../db/procurementContext";
import { trParamsLedgerDigest } from "../../../domain/trStructuredParams";
import { snapshotInstitutionalIdentity } from "../../institutionalIdentityService";
import { pinPreliminaryDocuments } from "../preliminaryReferenceService";
import { isCatalogV2 } from "../../../domain/institutionalTemplates/astVersions";
import type { DocRefKind2 } from "../../../domain/institutionalTemplates/ast2";
import type { CanonicalSourceSnapshot, OfficialDocumentPin } from "../../../domain/institutionalTemplates/composer";
import type { VariableSource2 } from "../../../domain/institutionalTemplates/variableCatalog2";
import { TemplateSourceUnavailableError, type CanonicalReferencePort, type RequestedOfficialPin } from "../ports";
import { resolveSourcesV2 } from "./canonicalSources";

/**
 * Frente C — domínio da LINHAGEM oficial do sujeito (Licitação ou Contratação Direta), lido pela regra única do sujeito de
 * contratação (`businessDomainForLineageRead`: estrito no próprio órgão; nunca lê outro tenant). Antes era fixo na Licitação.
 */
const domainOf = (organizationId: number, subjectId: string) => businessDomainForLineageRead(organizationId, subjectId);
const OFFICIAL_TYPE: Partial<Record<DocRefKind2, "dfd" | "etp" | "tr" | "pesquisa_precos" | "projeto_basico">> = {
  DFD: "dfd", ETP: "etp", TR: "tr", PESQUISA: "pesquisa_precos", PROJETO_BASICO: "projeto_basico",
};
const sha256 = (s: string): string => createHash("sha256").update(s).digest("hex");
/** Hash do conteúdo de um documento oficial, exatamente como o pin o verifica (fonte única para listar e validar pins). */
export const officialContentHash = (content: string | null | undefined): string => sha256(content ?? "");
/** Data de referência normativa (NORMATIVE.asOfDate): calendário de Brasília, nunca UTC. */
const today = (): string => brasiliaDateIso();

function pinOf(organizationId: number, doc: { id: string; lineageId: string; version: number; content: string | null; title: string }): OfficialDocumentPin {
  return { organizationId, documentId: doc.id, lineageId: doc.lineageId, version: doc.version, contentHash: sha256(doc.content ?? ""), title: doc.title };
}

export function createCanonicalReferenceAdapter(): CanonicalReferencePort {
  return {
    structuredParamsDigest: async (organizationId, subjectId) => trParamsLedgerDigest(await listContextFacts(organizationId, subjectId)),
    async resolveSources(organizationId, subjectId, sources, catalog, official, opts) {
      if (isCatalogV2(catalog)) return resolveSourcesV2({ organizationId, processId: subjectId, catalog, asOfDate: today(), ...(official ? { official } : {}), ...(opts?.pinned ? { pinned: true } : {}), ...(opts?.preliminary ? { preliminary: opts.preliminary } : {}), ...(opts?.subjects ? { subjects: opts.subjects } : {}), ...(opts?.documentKind ? { documentKind: opts.documentKind } : {}), ...(opts?.allowAbsentItems ? { allowAbsentItems: true } : {}), ...(opts?.includeDraftFacts ? { includeDraftFacts: opts.includeDraftFacts } : {}) }, sources);
      const out: Partial<Record<VariableSource2, CanonicalSourceSnapshot>> = {};
      for (const source of sources) {
        switch (source) {
          case "PROCESS": {
            const p = await getContractingSubjectView(organizationId, subjectId); // PROMPT 15 — sujeito tipado
            if (p) out.PROCESS = { organizationId, data: { number: p.processNumber, object: p.object, modality: p.modality } };
            break;
          }
          case "IDENTITY": {
            const { snapshot } = await snapshotInstitutionalIdentity(organizationId);
            const { organizationId: _o, ...rest } = snapshot;
            out.IDENTITY = { organizationId, data: Object.fromEntries(Object.entries(rest).filter(([, v]) => v !== undefined)) };
            break;
          }
          case "DFD": case "ETP": case "TR": {
            const doc = await getLatestEmittedByOrigin(organizationId, await domainOf(organizationId, subjectId), subjectId, OFFICIAL_TYPE[source]!);
            if (doc) out[source] = { organizationId, data: { title: doc.title, version: doc.version, content: doc.content } };
            break;
          }
          case "PARAMS": {
            const edital = await getGeneratedDocumentByKind(subjectId, organizationId, "edital");
            if (edital) {
              out.PARAMS = { organizationId, data: Object.fromEntries(Object.entries({
                modality: edital.modality, form: edital.form, platform: edital.platform,
                judgmentCriterion: edital.judgmentCriterion, executionRegime: edital.executionRegime,
              }).filter(([, v]) => v !== null)) };
            }
            break;
          }
          // Catálogo v1 nunca teve backing para as demais fontes: falha fechada (use um catálogo tpl-catalog/2).
          default: throw new TemplateSourceUnavailableError(String(source), "UNSUPPORTED_IN_V1", "fonte sem backing no catálogo tpl-catalog/1");
        }
      }
      return out;
    },

    async resolveOfficialDocuments(organizationId, subjectId, kinds) {
      const out: Partial<Record<DocRefKind2, OfficialDocumentPin>> = {};
      for (const kind of kinds) {
        const type = OFFICIAL_TYPE[kind];
        if (!type) continue; // ANNEX etc.: sem backing ⇒ ausente (o composer recusa se for exigido)
        const doc = await getLatestEmittedByOrigin(organizationId, await domainOf(organizationId, subjectId), subjectId, type);
        if (doc) out[kind] = pinOf(organizationId, doc);
      }
      return out;
    },

    async pinOfficialDocuments(organizationId, subjectId, kinds, requested: Partial<Record<DocRefKind2, RequestedOfficialPin>>) {
      const out: Partial<Record<DocRefKind2, OfficialDocumentPin>> = {};
      for (const kind of kinds) {
        const type = OFFICIAL_TYPE[kind];
        if (!type) throw new TemplateSourceUnavailableError(`official:${kind}`, "UNSUPPORTED_KIND", "tipo de documento oficial sem backing de pin");
        const req = requested[kind];
        if (!req) throw new TemplateSourceUnavailableError(`official:${kind}`, "OFFICIAL_PIN_REQUIRED", "informe o documento oficial EXATO (id + versão + hash); o servidor não escolhe \"o último\"");
        // Tenant-scoped por construção: documento de outro tenant é indistinguível de inexistente.
        const doc = await getOfficialDocument(req.documentId, organizationId);
        if (!doc || doc.documentType !== type || doc.businessDomain !== await domainOf(organizationId, subjectId) || doc.origin !== subjectId || doc.status !== "emitido") {
          throw new TemplateSourceUnavailableError(`official:${kind}`, "OFFICIAL_PIN_NOT_FOUND", "documento oficial emitido não encontrado para este processo e tipo");
        }
        if (doc.version !== req.version || sha256(doc.content ?? "") !== req.contentHash) {
          throw new TemplateSourceUnavailableError(`official:${kind}`, "OFFICIAL_PIN_MISMATCH", "versão/hash informados não correspondem ao documento oficial persistido");
        }
        const latest = await getLatestEmittedByOrigin(organizationId, await domainOf(organizationId, subjectId), subjectId, type);
        if (!latest || latest.id !== doc.id) {
          throw new TemplateSourceUnavailableError(`official:${kind}`, "OFFICIAL_PIN_STALE", "existe versão oficial mais recente deste tipo; fixe a versão vigente");
        }
        out[kind] = pinOf(organizationId, doc);
      }
      return out;
    },

    // PROMPT 14.3 — minuta exata (rascunho canônico) validada no servidor; contrato disjunto do pin oficial acima.
    pinPreliminaryDocuments: (organizationId, subjectId, kinds, requested) => pinPreliminaryDocuments(organizationId, subjectId, kinds, requested),

    async identityFingerprint(organizationId) {
      return (await snapshotInstitutionalIdentity(organizationId)).fingerprint;
    },
  };
}
