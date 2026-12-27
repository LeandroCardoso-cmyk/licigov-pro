/**
 * LICIGOV-FAST MINUTA PRIMEIRO — fatos já registrados para a minuta de DFD, ETP, Pesquisa de Preços, TR e Edital (dono: fatia da C2).
 * Contrato em `draftFacts.ts`: só leitura, restrita ao órgão e ao processo; o primeiro fato de cada campo prevalece e nada é gravado.
 *
 * Ordem no ETP e no TR: registro do processo; depois o texto escrito na própria minuta anterior. Campo com valor registrado nunca é substituído.
 * O Edital não recebe fatos daqui: os dados do TR já chegam por registro com linhagem (`editalContextReuse.ts`), que a emissão exige.
 */
import { getDraftByProcessKind } from "../../db/draftRevisions";
import { getCurrentDecision } from "../../db/institutionalDecisions";
import type { CanonicalField } from "../../domain/canonicalProcurementContext";
import { registeredTextFor, REGISTERED_TEXT_REUSE } from "../../domain/documentFieldProposals";
import { draftDocumentTexts, type DraftTextDocumentKind } from "../../domain/draftDocumentTexts";
import { describePriceSourceGaps } from "../../domain/priceResearchSources";
import { resolveProcurementContext } from "../canonicalContextService";
import type { DraftFact, DraftFactProvider, DraftFactQuery } from "./draftFacts";
import { readGovernedRecord } from "./governedFieldsStore";
import { loadPriceSources } from "./priceResearchSourcesService";

const PRIORITY: Readonly<Record<string, string>> = { baixa: "baixo", baixo: "baixo", "média": "médio", "médio": "médio", media: "médio", medio: "médio", alta: "alto", alto: "alto" };
const DOCUMENT_NAME: Readonly<Record<DraftTextDocumentKind, string>> = { dfd: "texto da minuta do DFD", etp: "texto da minuta do ETP" };
/** Documentos anteriores cujo texto serve a cada documento. */
const PREVIOUS: Readonly<Record<string, readonly DraftTextDocumentKind[]>> = { etp: ["dfd"], tr: ["etp", "dfd"] };

const processFact = (path: string, value: unknown, origin: string): DraftFact => ({ source: "PROCESS", path, value, origin });

/** Data completa (AAAA-MM-DD ou DD/MM/AAAA); "até março" e semelhantes ficam para a pessoa. */
function isoDate(value: string): string | null {
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value);
  return br ? `${br[3]}-${br[2]}-${br[1]}` : /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

/** DFD — o que a pessoa já informou sobre a demanda no processo. Fato em conflito não entra. */
async function demandFacts(q: DraftFactQuery): Promise<DraftFact[]> {
  const ctx = await resolveProcurementContext({ organizationId: q.organizationId, processId: q.subjectId });
  const text = (f: CanonicalField): string => (f.status === "conflict" || typeof f.value !== "string" ? "" : f.value.trim());
  const responsible = text(ctx.demand.responsibleParty);
  const priority = PRIORITY[text(ctx.planning.priority).toLowerCase()];
  const date = isoDate(text(ctx.planning.desiredDate));
  return [
    ...(responsible ? [processFact("dfd.responsavelNome", responsible, "dados da demanda — responsável")] : []),
    ...(priority ? [processFact("dfd.grauPrioridade", priority, "dados da demanda — prioridade")] : []),
    ...(date ? [processFact("dfd.dataPretendida", date, "dados da demanda — prazo pretendido")] : []),
  ];
}

/** ETP e TR — texto já escrito nos documentos anteriores, do registro para a minuta. */
async function previousTextFacts(q: DraftFactQuery): Promise<DraftFact[]> {
  const kinds = PREVIOUS[q.documentKind];
  const [record, ...drafts] = await Promise.all([
    readGovernedRecord(q.organizationId, "PROCESS", q.subjectId, q.catalog),
    ...kinds.map((kind) => getDraftByProcessKind(q.organizationId, q.subjectId, kind)),
  ]);
  const sections = record?.raw.sections as Record<string, Record<string, unknown>> | undefined;
  const registered = sections?.PROCESS ?? {};
  const facts = reusedFrom(registered, (from) => from);
  // Cada minuta completa só o que o registro não tem; assim, texto do ETP prevalece sobre o do DFD no TR.
  const known: Record<string, unknown> = { ...registered };
  kinds.forEach((kind, i) => {
    const draft = drafts[i];
    if (!draft) return;
    const written = Object.fromEntries(Object.entries(draftDocumentTexts(kind, draft.content)).filter(([path]) => !Object.hasOwn(known, path)));
    Object.assign(known, written);
    facts.push(...Object.entries(written).map(([path, value]) => processFact(path, value, DOCUMENT_NAME[kind])), ...reusedFrom(written, () => DOCUMENT_NAME[kind]));
  });
  if (q.documentKind !== "tr") return facts;
  // No TR estes trechos dependem de decisão registrada pela pessoa; sem ela não são escritos, e anunciá-los como "já na minuta" seria falso.
  const written: Readonly<Record<string, boolean>> = {
    "etp.descricaoNecessidade": registered["decisoes.fundamentacaoEtp"] === "sem_etp",
    "tr.garantiaProduto": sections?.TR?.["decisoes.garantiaProduto"] === true,
  };
  return facts.filter((f) => written[f.path] ?? true);
}

function reusedFrom(section: Readonly<Record<string, unknown>>, origin: (from: string) => string): DraftFact[] {
  return Object.keys(REGISTERED_TEXT_REUSE).flatMap((name) => {
    const text = registeredTextFor(name, section);
    return text ? [processFact(name, text.value, origin(text.from))] : [];
  });
}

/** Pesquisa de Preços — cotações cadastradas com origem comprovada. O preço só acompanha a linha quando a divulgação foi registrada como pública. */
async function quoteFacts(q: DraftFactQuery): Promise<DraftFact[]> {
  const [sources, disclosure] = await Promise.all([
    loadPriceSources(q.organizationId, q.subjectId), getCurrentDecision(null, q.organizationId, "procurement.budget_disclosure", q.subjectId),
  ]);
  if (!sources || sources.rows.length === 0) return [];
  const gaps = describePriceSourceGaps(sources);
  const rows = disclosure?.outcome === "publico" ? sources.rows : sources.rows.map((row) => Object.fromEntries(Object.entries(row).filter(([key]) => key !== "precoUnitario")));
  return [
    processFact("pesquisaPrecos.quadroFontes", rows, `cotações cadastradas no processo${gaps ? ` — ${gaps}` : ""}`),
    // Só chega à minuta quando a pessoa registrou que os preços são insuficientes (condição do próprio catálogo).
    ...(sources.fewerThanThree.length > 0 ? [processFact("pesquisaPrecos.itensMenosDeTresPrecos", sources.fewerThanThree, "contagem das cotações cadastradas com preço")] : []),
  ];
}

export const procurementDraftFacts: DraftFactProvider = async (q) => {
  if (q.documentKind === "dfd") return demandFacts(q);
  if (q.documentKind === "pesquisa_precos") return quoteFacts(q);
  return Object.hasOwn(PREVIOUS, q.documentKind) ? previousTextFacts(q) : [];
};
