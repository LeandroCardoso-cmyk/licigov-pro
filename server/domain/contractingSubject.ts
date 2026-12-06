/**
 * PROMPT 15 — SUJEITO DE CONTRATAÇÃO TIPADO (domínio puro, sem I/O).
 *
 * Processo Licitatório (`procurement_processes`) e Contratação Direta (`direct_procurement_workspaces`) compartilham as
 * capacidades fundamentais (itens, Itens Inteligentes, pesquisa de preços, ingestão, contexto canônico, DFD/ETP/TR) — todas
 * chaveadas por `(organization_id, process_id)`. O id NÃO carrega o domínio (ambos são sha256 truncado em 20 hex). Este
 * módulo define a referência TIPADA `{ kind, id }` e as regras que tornam a identidade inequívoca:
 *
 *  - O cliente DECLARA o tipo; o servidor VALIDA (tenant do contexto + tabela do tipo + registro de identidade). Uma
 *    referência de Licitação nunca resolve um workspace da Direta (e vice-versa), mesmo com ids iguais.
 *  - O registro `contracting_subjects` (PK global no id) garante, no banco, que um id pertence a UM domínio. Linhas legadas
 *    ainda não registradas só resolvem quando o id existe em exatamente um domínio do órgão (fail-closed na ambiguidade).
 *  - A reconciliação de legado CLASSIFICA, nunca presume: demonstrado (com evidência), ambíguo, órfão, conflitante ou não
 *    verificado. Nada é apagado nem atribuído por default.
 */
import { createHash } from "crypto";

export type ContractingSubjectKind = "licitacao" | "direta";
export const CONTRACTING_SUBJECT_KINDS: readonly ContractingSubjectKind[] = ["licitacao", "direta"] as const;

export interface ContractingSubjectRef {
  readonly kind: ContractingSubjectKind;
  readonly id: string;
}

/** Como a identidade foi estabelecida no registro. */
export type SubjectRegistration =
  /** Registrada na criação, na mesma transação do processo/workspace (caminho normal a partir da 0321). */
  | "created"
  /** Reconciliação: id presente em UM domínio do órgão, ausente no outro (com evidência registrada). */
  | "demonstrated"
  /** Reconciliação: o mesmo id existe nos DOIS domínios do órgão — bloqueado até reconciliação humana governada. */
  | "ambiguous"
  /** Reconciliação: o id existe em domínio de OUTRO órgão (ou em dois órgãos) — bloqueado. */
  | "conflicting";

/**
 * PROMPT 15.1 / Frente H — validação POSITIVA: só "created" e "demonstrated" ADMITEM resolução (com tipo e órgão preenchidos).
 * Qualquer outro valor (ambíguo, conflitante, desconhecido/futuro, digitado errado) é bloqueante — nunca por exclusão.
 */
export const ADMITTING_REGISTRATIONS: ReadonlySet<string> = new Set<SubjectRegistration>(["created", "demonstrated"]);
export function registrationAdmits(registration: string, kind: string | null, organizationId: number | null): boolean {
  return ADMITTING_REGISTRATIONS.has(registration) && isContractingSubjectKind(kind ?? "") && organizationId !== null;
}

/** Domínio de negócio (proveniência/linhagem) de um tipo de sujeito JÁ VALIDADO — sem presunção. */
export function businessDomainOfKind(kind: ContractingSubjectKind): "processo_licitatorio" | "contratacao_direta" {
  return kind === "direta" ? "contratacao_direta" : "processo_licitatorio";
}

/** Estado de resolução de um id quando ainda não há linha no registro (janela de compatibilidade de deploy). */
export type UnregisteredResolution = "unique" | "ambiguous" | "absent";

/** Evidência que sustenta uma classificação "demonstrated". */
export type SubjectEvidence =
  /** O id recalcula exatamente a partir da derivação determinística do domínio (plp:/plp-gen:/dpw:). */
  | "derived_identity"
  /** Presença em um único domínio do órgão, ausência verificada no outro (sem derivação recalculável — ex.: número corrigido). */
  | "unique_membership";

/** Visão comum do sujeito para o motor documental / contexto canônico (sem perder o tipo). */
export interface ContractingSubjectView {
  readonly kind: ContractingSubjectKind;
  readonly id: string;
  readonly organizationId: number;
  readonly processNumber: string;
  readonly object: string;
  /** Licitação: modalidade; Direta: "dispensa" | "inexigibilidade". */
  readonly modality: string;
  readonly responsibleUser: number;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly currentStage: string;
  readonly status: string;
  /** Só Direta. */
  readonly legalBasis: string | null;
  /** Só Direta: flags adaptativas persistidas (usesDFD etc.). */
  readonly directFlags: { readonly usesDFD: boolean } | null;
}

export function isContractingSubjectKind(v: unknown): v is ContractingSubjectKind {
  return v === "licitacao" || v === "direta";
}

/** Domínio de negócio usado nos demais contratos (cognitive workspace, legal opinion, contract origin). */
export function subjectKindFromSourceDomain(domain: string): ContractingSubjectKind | null {
  if (domain === "processo_licitatorio" || domain === "licitacao") return "licitacao";
  if (domain === "contratacao_direta" || domain === "direta") return "direta";
  return null;
}

export const SUBJECT_LABEL: Record<ContractingSubjectKind, string> = {
  licitacao: "Processo Licitatório",
  direta: "Contratação Direta",
};

// ─── Derivações determinísticas existentes (reproduzidas para EVIDÊNCIA; não substituem os geradores) ───

const h20 = (s: string): string => createHash("sha256").update(s).digest("hex").slice(0, 20);

/** `server/domain/procurementProcess.ts` (criação). */
export function derivedLicitacaoId(organizationId: number, processNumber: string): string {
  return h20(`plp:${organizationId}:${processNumber}`);
}
/** `server/domain/directProcurementWorkspace.ts` (criação). */
export function derivedDiretaId(organizationId: number, processNumber: string): string {
  return h20(`dpw:${organizationId}:${processNumber}`);
}
/** `server/domain/processLifecycle.ts` (`generationProcessId`). */
export function derivedGenerationId(organizationId: number, lineageId: string, generationNo: number): string {
  return h20(`plp-gen:${organizationId}:${lineageId}:${generationNo}`);
}

// ─── Reconciliação de legado (classificação pura) ───

/** Ocorrência de um id numa das tabelas de domínio (qualquer órgão). */
export interface DomainOccurrence {
  readonly kind: ContractingSubjectKind;
  readonly organizationId: number;
  readonly processNumber: string;
  /** Só Licitação (gerações ≥ 2 / reset): linhagem e nº da geração. */
  readonly lineageId?: string | null;
  readonly generationNo?: number | null;
}

export interface SubjectClassification {
  readonly id: string;
  readonly registration: Exclude<SubjectRegistration, "created">;
  /** null ⇔ ambíguo/conflitante (nenhum domínio é presumido). */
  readonly kind: ContractingSubjectKind | null;
  /** Órgão dono; null ⇔ conflitante entre órgãos. */
  readonly organizationId: number | null;
  readonly evidence: SubjectEvidence | null;
  readonly detail: string;
}

function derivationMatches(id: string, o: DomainOccurrence): boolean {
  if (o.kind === "direta") return derivedDiretaId(o.organizationId, o.processNumber) === id;
  if (derivedLicitacaoId(o.organizationId, o.processNumber) === id) return true;
  return !!o.lineageId && typeof o.generationNo === "number" && derivedGenerationId(o.organizationId, o.lineageId, o.generationNo) === id;
}

/**
 * Classifica a identidade de UM id a partir de TODAS as suas ocorrências nas duas tabelas de domínio. Nunca presume:
 *  - 0 ocorrências: não é sujeito (o chamador trata referências filhas como ÓRFÃS — não há o que registrar);
 *  - ocorrências em órgãos distintos: CONFLITANTE (bloqueado);
 *  - nos dois domínios do mesmo órgão: AMBÍGUO (bloqueado; nenhum domínio presumido);
 *  - em um único domínio do órgão: DEMONSTRADO, com evidência `derived_identity` quando a derivação recalcula,
 *    senão `unique_membership` (ex.: número corrigido após a criação — o id é estável e o número não).
 */
export function classifySubjectIdentity(id: string, occurrences: readonly DomainOccurrence[]): SubjectClassification | null {
  if (occurrences.length === 0) return null;
  const orgs = new Set(occurrences.map((o) => o.organizationId));
  if (orgs.size > 1) {
    return { id, registration: "conflicting", kind: null, organizationId: null, evidence: null, detail: `id presente em ${orgs.size} órgãos` };
  }
  const organizationId = occurrences[0].organizationId;
  const kinds = new Set(occurrences.map((o) => o.kind));
  if (kinds.size > 1) {
    return { id, registration: "ambiguous", kind: null, organizationId, evidence: null, detail: "id presente nos dois domínios do órgão" };
  }
  const kind = occurrences[0].kind;
  const derived = occurrences.some((o) => derivationMatches(id, o));
  return {
    id, registration: "demonstrated", kind, organizationId,
    evidence: derived ? "derived_identity" : "unique_membership",
    detail: derived ? "derivação determinística recalculada" : "presença única no domínio; derivação não recalculável",
  };
}

/** Classes de referências FILHAS (process_id em tabelas compartilhadas) — relatório de reconciliação, somente leitura. */
export type ChildReferenceClass =
  | "demonstrated_licitacao"
  | "demonstrated_direta"
  | "ambiguous"
  | "orphan"
  | "conflicting"
  | "unverified";

export function classifyChildReference(p: {
  readonly childOrganizationId: number;
  /** Linha do registro para o process_id (null = ainda não registrada). */
  readonly registry: { readonly kind: ContractingSubjectKind | null; readonly organizationId: number | null; readonly registration: SubjectRegistration } | null;
  /** O process_id existe em alguma tabela de domínio (qualquer órgão)? Só usado quando não há registro. */
  readonly existsInAnyDomain: boolean;
}): ChildReferenceClass {
  const r = p.registry;
  if (!r) return p.existsInAnyDomain ? "unverified" : "orphan";
  if (r.registration === "ambiguous") return "ambiguous";
  // PROMPT 15.1 — validação positiva: registro fora do contrato (valor desconhecido) nunca é "demonstrado".
  if (!registrationAdmits(r.registration, r.kind, r.organizationId)) return "conflicting";
  if (r.organizationId !== p.childOrganizationId) return "conflicting";
  return r.kind === "licitacao" ? "demonstrated_licitacao" : "demonstrated_direta";
}

// ─── Aplicabilidade dos documentos preparatórios na Contratação Direta (art. 72, I) ───

export type PreparatoryDocumentKind = "dfd" | "etp" | "tr";
export type PreparatoryApplicability =
  /** Exigido pela instrução do processo (art. 72, I: DFD). */
  | "obrigatorio"
  /** "Se for o caso" (art. 72, I): a decisão é HUMANA; o sistema só orienta. Já existe minuta ⇒ aplicável por decisão de elaborar. */
  | "aplicavel"
  /** Decisão humana registrada de não elaborar no sistema (ex.: processo iniciado "sem DFD" — o documento externo segue no checklist). */
  | "nao_aplicavel"
  /** "Se for o caso" sem decisão humana registrada. */
  | "pendente_decisao";

export interface PreparatoryDocumentGuidance {
  readonly kind: PreparatoryDocumentKind;
  readonly applicability: PreparatoryApplicability;
  readonly basis: string;
  /** Orientação NÃO vinculante: nunca bloqueia emissão/publicação por si só (os gates continuam no checklist e no parecer). */
  readonly binding: false;
}

/**
 * Orientação de aplicabilidade (determinística; nenhuma IA decide dispensa de documento). Art. 72, I, da Lei 14.133/2021:
 * o processo de contratação direta é instruído com o DFD e, "se for o caso", ETP, análise de riscos, TR, projeto básico ou
 * executivo. Logo: DFD obrigatório (a origem pode ser documento externo anexado — `usesDFD=false` significa não ELABORAR no
 * sistema, decisão humana registrada na criação); ETP/TR dependem de decisão humana — existir minuta é a própria decisão de
 * elaborá-la; sem minuta, permanecem pendentes de decisão (não vinculante).
 */
export function preparatoryDocumentGuidance(p: {
  readonly usesDFD: boolean;
  readonly existing: ReadonlySet<PreparatoryDocumentKind>;
}): PreparatoryDocumentGuidance[] {
  const conditional = (kind: PreparatoryDocumentKind, label: string): PreparatoryDocumentGuidance => ({
    kind,
    applicability: p.existing.has(kind) ? "aplicavel" : "pendente_decisao",
    basis: `Art. 72, I, da Lei 14.133/2021 — ${label} "se for o caso": decisão do órgão, não do sistema.`,
    binding: false,
  });
  return [
    {
      kind: "dfd",
      applicability: p.usesDFD || p.existing.has("dfd") ? "obrigatorio" : "nao_aplicavel",
      basis: p.usesDFD || p.existing.has("dfd")
        ? "Art. 72, I, da Lei 14.133/2021 — documento de formalização de demanda."
        : "Processo iniciado sem elaborar o DFD no sistema (decisão registrada na criação); o documento de origem segue no checklist.",
      binding: false,
    },
    conditional("etp", "estudo técnico preliminar"),
    conditional("tr", "termo de referência"),
  ];
}
