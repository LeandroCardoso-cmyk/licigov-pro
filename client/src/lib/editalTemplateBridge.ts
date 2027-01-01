/**
 * Bridge Edital → Modelos Institucionais (UI) — lógica pura, sem React/rede. O SERVIDOR decide o motor
 * (`generateNotice` roteia); aqui só se exibe a resolução autoritativa e se bloqueia a ação quando é obrigatório.
 */
export type TemplateResolutionView =
  | { status: "FEATURE_OFF" }
  | { status: "NOT_BOUND"; reason: "NO_BINDING" | "UNMAPPED_SCOPE" | "PARAMETERS_INCOMPLETE"; detail?: string }
  | { status: "BOUND"; template: { bindingId: string; identityId: string; displayName: string; revisionId: string; revision: number; semanticHash: string; scope: Record<string, string | undefined> } }
  | { status: "CONFLICT"; bindingIds: readonly string[] }
  | { status: "INVALID"; codes: readonly string[] };

export interface TrCandidateView {
  documentId: string; title: string; version: number; contentHash: string; status: string; createdAt: string; current: boolean;
}

export const NOT_BOUND_MESSAGE =
  "Nenhum modelo institucional publicado está vinculado a este escopo. A geração seguirá o fluxo governado atual.";
/**
 * PROMPT 14 — Frente B: o fallback NÃO é silencioso. Sem modelo institucional ativo (FEATURE_OFF) ou sem vínculo/escopo
 * mapeado (NOT_BOUND), o servidor usa o gerador governado RESUMIDO (14 seções canônicas) — não o modelo institucional
 * completo (34+ seções e anexos). O servidor público precisa saber disso ANTES de gerar.
 */
export const LEGACY_GENERATOR_MESSAGE =
  "Esta minuta será gerada pelo modelo resumido do sistema (14 seções canônicas), não por um modelo institucional completo de Edital. Revise e complemente as cláusulas antes da emissão.";
export const MODEL_NOT_ENABLED_HINT =
  "Nenhum modelo institucional completo de Edital está habilitado para esta organização neste ambiente.";
export const PARAMETERS_INCOMPLETE_HINT =
  "Defina modalidade, forma e plataforma do Edital para que um modelo institucional compatível possa ser localizado.";
export const TR_OFICIAL_EXATO_NECESSARIO = "TR_OFICIAL_EXATO_NECESSARIO";
export const TR_REQUIRED_MESSAGE = "Para gerar com o modelo institucional é necessário um TR do processo: a minuta já basta para elaborar. Gere a minuta do TR deste processo antes.";
/** Há TR listado (oficial ou minuta), mas nenhum selecionado: a orientação é SELECIONAR (não emitir de novo). */
export const TR_SELECT_MESSAGE = "Selecione acima o TR que servirá de base para o Edital: o oficial emitido ou a minuta atual.";

const SCOPE_LABEL: Record<string, string> = {
  pregao: "Pregão", concorrencia: "Concorrência", leilao: "Leilão", concurso: "Concurso", "chamada-publica": "Chamada Pública",
  credenciamento: "Credenciamento", "registro-de-precos": "Registro de Preços", eletronica: "Eletrônica", presencial: "Presencial",
  bll: "BLL", "compras-gov": "Compras.gov.br", licitanet: "Licitanet", propria: "Portal próprio",
};

export const scopeLabel = (scope: Record<string, string | undefined>): string =>
  (["modality", "form", "platform"] as const).map((k) => scope[k]).filter((v): v is string => !!v).map((v) => SCOPE_LABEL[v] ?? v).join(" · ");

export const shortHash = (hash: string): string => hash.slice(0, 8);

/**
 * PROMPT 14.3 — minuta canônica vigente do TR (candidato PRELIMINAR): id + versão do histórico + hash calculados no servidor.
 * `revision: null` ⇒ a versão não pôde ser confirmada pelo histórico e a minuta não é selecionável.
 */
export interface TrDraftCandidateView {
  documentId: string; revision: number | null; contentHash: string; title: string; draftStatus: string; structuredParamsDigest: string | null;
  /** PROMPT 14.3.1 — estado do histórico de alterações (só `VERIFIED*` tem versão; os demais explicam a impossibilidade). */
  historyState?: string;
}
export type OfficialTrPin = { documentId: string; version: number; contentHash: string };
export type PreliminaryTrPin = { documentId: string; revision: number; contentHash: string; acknowledgeReturnedForAdjustments?: true };
/** Referência exata do TR escolhida por pessoa: o TR OFICIAL emitido OU a minuta exata do TR (preliminar). */
export type TrReferencePin = OfficialTrPin | PreliminaryTrPin;

/**
 * Seleção da minuta do TR no mesmo grupo de opções do TR oficial (o id nunca colide com um documento oficial). Carrega id + VERSÃO + HASH:
 * o rascunho canônico mantém o mesmo id entre versões, então a escolha humana fica presa à versão exibida — se a minuta mudar, a seleção
 * deixa de corresponder e nada é escolhido automaticamente (auditoria 14.3, P1).
 */
export const TR_DRAFT_SELECTION_PREFIX = "minuta:";
export const trDraftSelectionId = (c: Pick<TrDraftCandidateView, "documentId" | "revision" | "contentHash">): string =>
  `${TR_DRAFT_SELECTION_PREFIX}${c.documentId}:${c.revision ?? "?"}:${c.contentHash}`;
export const isPreliminaryTrPin = (p: TrReferencePin | null | undefined): p is PreliminaryTrPin => !!p && "revision" in p;

export const TR_DRAFT_STATUS_LABEL: Record<string, string> = {
  rascunho: "em elaboração", em_revisao: "em revisão", aprovado: "revisada", rejeitado: "devolvida para ajustes",
};
/** PROMPT 14.3.1 (Frente C) — minuta devolvida para ajustes: utilizável só como fonte PRELIMINAR, com ciência explícita. */
export const TR_RETURNED_DRAFT_WARNING =
  "Esta minuta do TR foi devolvida para ajustes. Ela pode servir apenas como fonte preliminar do Edital: não está revisada, aprovada nem emitida, as pendências dela continuam valendo e o Edital não poderá ser emitido com base nela.";
export const TR_RETURNED_DRAFT_ACK_LABEL = "Estou ciente de que esta minuta foi devolvida para ajustes e será usada apenas como fonte preliminar (não é aprovação do conteúdo).";
export const isReturnedTrDraft = (c: Pick<TrDraftCandidateView, "draftStatus"> | null | undefined): boolean => c?.draftStatus === "rejeitado";
/** Motivo exibido quando a versão da minuta não pode ser confirmada (sem inventar versão). */
export function trDraftUnverifiableReason(c: Pick<TrDraftCandidateView, "historyState">): string {
  return c.historyState === "LEGACY_PARTIAL"
    ? "minuta anterior ao histórico de alterações: a versão não pode ser demonstrada — use o TR oficial emitido"
    : "versão não confirmada pelo histórico — não selecionável";
}

export const TR_PRELIMINARY_NOTICE =
  "Minuta preliminar do TR: o Edital será composto como MINUTA (pode ser revisado e exportado em DOCX/PDF), mas não poderá ser emitido enquanto referenciar a minuta do TR. Depois de emitir o TR oficial, selecione-o e recomponha o Edital.";

/** Pin exato da minuta do TR: só quando a versão foi confirmada pelo servidor. */
export function trDraftPinOf(candidate: TrDraftCandidateView | undefined | null, acknowledgedReturned = false): PreliminaryTrPin | null {
  if (!candidate || candidate.revision === null) return null;
  // Minuta devolvida para ajustes: só com a ciência explícita DESTA versão (a tela prende a ciência à seleção exibida).
  if (isReturnedTrDraft(candidate) && !acknowledgedReturned) return null;
  return {
    documentId: candidate.documentId, revision: candidate.revision, contentHash: candidate.contentHash,
    ...(isReturnedTrDraft(candidate) ? { acknowledgeReturnedForAdjustments: true as const } : {}),
  };
}

/**
 * LICIGOV-FAST MINUTA PRIMEIRO — TR já selecionado quando a referência é inequívoca: o único TR oficial vigente ou, sem nenhum oficial, a minuta
 * atual com versão confirmada. Minuta devolvida para ajustes nunca entra sozinha (exige ciência); duas opções equivalentes ficam para a pessoa.
 */
export function soleTrSelectionId(candidates: readonly TrCandidateView[], draft: TrDraftCandidateView | null): string | null {
  const current = candidates.filter((c) => c.current);
  if (current.length > 0) return current.length === 1 ? current[0].documentId : null;
  return candidates.length === 0 && draft && draft.revision !== null && !isReturnedTrDraft(draft) ? trDraftSelectionId(draft) : null;
}
export const TR_SOLE_SELECTION_NOTICE = "Já selecionado: o TR oficial vigente ou, sem ele, a minuta atual. Confira antes de gerar; você pode trocar quando houver outra opção.";

/** Campo do payload para o servidor: `officialPins` (TR oficial) OU `preliminaryPins` (minuta do TR) — nunca os dois. */
export function trPinsPayload(pin: TrReferencePin | null | undefined): { officialPins?: { TR: OfficialTrPin }; preliminaryPins?: { TR: PreliminaryTrPin } } {
  if (!pin) return {};
  return isPreliminaryTrPin(pin)
    ? { preliminaryPins: { TR: { documentId: pin.documentId, revision: pin.revision, contentHash: pin.contentHash, ...(pin.acknowledgeReturnedForAdjustments ? { acknowledgeReturnedForAdjustments: true as const } : {}) } } }
    : { officialPins: { TR: { documentId: pin.documentId, version: pin.version, contentHash: pin.contentHash } } };
}

/** A minuta do TR usada na composição ainda é EXATAMENTE a minuta vigente (mesmo id, versão e hash)? Senão nada é escolhido. */
export function composedTrDraftSelectionId(
  draft: TrDraftCandidateView | null | undefined, pin: PreliminaryTrPin | null | undefined,
): string | null {
  // Minuta devolvida para ajustes nunca é reescolhida automaticamente: exige nova seleção consciente (PROMPT 14.3.1, Frente C).
  if (!draft || !pin || draft.revision === null || isReturnedTrDraft(draft)) return null;
  return draft.documentId === pin.documentId && draft.revision === pin.revision && draft.contentHash === pin.contentHash ? trDraftSelectionId(draft) : null;
}

/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — base de "Atualizar minuta com fontes atuais": a MESMA minuta do TR já usada, na versão vigente que o alerta informa (o clique
 * é a escolha). Havendo TR oficial emitido, minuta de outro documento, versão não confirmada ou minuta devolvida, a pessoa escolhe na lista.
 */
export function trPinForUpdate(candidates: readonly TrCandidateView[], draft: TrDraftCandidateView | null, composed: PreliminaryTrPin | null): PreliminaryTrPin | null {
  if (!composed || !draft || candidates.length > 0 || draft.documentId !== composed.documentId) return null;
  return trDraftPinOf(draft);
}

/** Pin exato do TR enviado ao servidor: SÓ o candidato vigente, escolhido por pessoa; o hash vem do servidor. */
export function trPinOf(candidate: TrCandidateView | undefined | null) {
  return candidate && candidate.current ? { documentId: candidate.documentId, version: candidate.version, contentHash: candidate.contentHash } : null;
}

/** A geração pode prosseguir? CONFLICT/INVALID bloqueiam; BOUND exige o TR exato confirmado; demais estados seguem o fluxo atual. */
/**
 * M8 — candidato vigente que corresponde EXATAMENTE ao TR usado na composição (documento + versão + hash). Sem
 * correspondência (TR superado ou inexistente) ⇒ null: nenhuma versão é escolhida automaticamente.
 */
export function composedTrCandidateId(
  candidates: readonly TrCandidateView[], pin: { documentId: string; version: number; contentHash: string } | null,
): string | null {
  if (!pin) return null;
  const c = candidates.find((x) => x.current && x.documentId === pin.documentId && x.version === pin.version && x.contentHash === pin.contentHash);
  return c ? c.documentId : null;
}

export function bridgeAllowsGeneration(resolution: TemplateResolutionView | undefined, trPin: TrReferencePin | null, hasCurrentCandidate = false): { allowed: boolean; reason?: string } {
  if (!resolution) return { allowed: true };
  if (resolution.status === "CONFLICT") return { allowed: false, reason: "Mais de um vínculo vigente para este escopo: nenhum modelo é escolhido automaticamente." };
  if (resolution.status === "INVALID") return { allowed: false, reason: `Vínculo do modelo institucional inválido (${resolution.codes.join(", ")}).` };
  if (resolution.status === "BOUND" && !trPin) return { allowed: false, reason: hasCurrentCandidate ? TR_SELECT_MESSAGE : TR_REQUIRED_MESSAGE };
  return { allowed: true };
}
