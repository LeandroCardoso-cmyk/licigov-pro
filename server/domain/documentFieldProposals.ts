/**
 * LICIGOV-FAST-PROCUREMENT-01 — CONTRATO COMUM das propostas de campos por documento (DFD, ETP, Pesquisa de Preços, TR, Edital; políticas em `documentProposalPolicies/`). Puro, sem I/O.
 *
 * O interpretador é o do DFD (`interpretProposals`): fato só literal, redação só com evidência e sem número/ato novo, decisão nunca recebe valor.
 * Aqui fica o que muda por documento: quais campos admitem proposta, de onde vem a evidência e em que ordem o documento importado é procurado.
 *
 * `REGISTERED_TEXT_REUSE` é outra coisa e não usa IA: texto que uma pessoa JÁ registrou em documento anterior e que serve ao campo equivalente.
 * A tela o oferece por escolha explícita; o registro segue a rota governada comum (gestor, CAS do registro, idempotência, histórico).
 *
 * Outros documentos do Processo ou da Contratação Direta entram acrescentando um perfil e, se houver, pares de reaproveitamento.
 */
import { DFD_FIELD_PROPOSAL_CONTRACT_VERSION, DFD_PROPOSAL_POLICY, type ProposalPolicy } from "./dfdFieldProposalContract";
import { EDITAL_PROPOSAL_POLICY } from "./documentProposalPolicies/edital";
import { ETP_PROPOSAL_POLICY } from "./documentProposalPolicies/etp";
import { PESQUISA_PRECOS_PROPOSAL_POLICY } from "./documentProposalPolicies/pesquisaPrecos";
import { TR_PROPOSAL_POLICY } from "./documentProposalPolicies/tr";

export { EDITAL_PROPOSAL_POLICY, ETP_PROPOSAL_POLICY, PESQUISA_PRECOS_PROPOSAL_POLICY, TR_PROPOSAL_POLICY };

export const DOCUMENT_PROPOSAL_KINDS = ["dfd", "etp", "tr", "pesquisa_precos", "edital"] as const;
export type DocumentProposalKind = (typeof DOCUMENT_PROPOSAL_KINDS)[number];
/** Tipos de documento importado que servem de fonte. */
export type ProposalImportKind = "dfd" | "etp" | "tr";

export interface DocumentProposalProfile {
  readonly kind: DocumentProposalKind;
  readonly title: string;
  readonly policy: ProposalPolicy;
  readonly contractVersion: string;
  readonly promptVersion: string;
  /** Documento importado procurado, em ordem: o próprio; na falta dele, o da etapa anterior. */
  readonly importKinds: readonly ProposalImportKind[];
  /** Textos do registro do processo (seção PROCESS) que servem de evidência à redação. */
  readonly evidence: readonly { readonly path: string; readonly label: string }[];
}

const DFD_EVIDENCE = [
  { path: "dfd.justificativaNecessidade", label: "Justificativa da necessidade (DFD)" },
  { path: "dfd.interessePublico", label: "Interesse público (DFD)" },
  { path: "dfd.consequenciasNaoAtendimento", label: "Consequências do não atendimento (DFD)" },
] as const;

export const DOCUMENT_PROPOSAL_PROFILES: Readonly<Record<DocumentProposalKind, DocumentProposalProfile>> = {
  dfd: { kind: "dfd", title: "DFD (Documento de Formalização da Demanda)", policy: DFD_PROPOSAL_POLICY, contractVersion: DFD_FIELD_PROPOSAL_CONTRACT_VERSION, promptVersion: "dfd-campos/1", importKinds: ["dfd"], evidence: [] },
  etp: { kind: "etp", title: "ETP (Estudo Técnico Preliminar)", policy: ETP_PROPOSAL_POLICY, contractVersion: "etp-campos-contrato/1", promptVersion: "etp-campos/1", importKinds: ["etp", "dfd"], evidence: DFD_EVIDENCE },
  tr: {
    kind: "tr", title: "TR (Termo de Referência)", policy: TR_PROPOSAL_POLICY, contractVersion: "tr-campos-contrato/1", promptVersion: "tr-campos/1", importKinds: ["tr", "etp", "dfd"],
    evidence: [
      { path: "etp.descricaoNecessidade", label: "Descrição da necessidade (ETP)" }, { path: "etp.descricaoSolucao", label: "Descrição da solução (ETP)" },
      { path: "etp.requisitosContratacao", label: "Requisitos da contratação (ETP)" },
    ],
  },
  pesquisa_precos: {
    kind: "pesquisa_precos", title: "Relatório de Pesquisa de Preços", policy: PESQUISA_PRECOS_PROPOSAL_POLICY, contractVersion: "pp-campos-contrato/1", promptVersion: "pp-campos/1",
    importKinds: ["dfd"], evidence: DFD_EVIDENCE,
  },
  edital: {
    kind: "edital", title: "Edital", policy: EDITAL_PROPOSAL_POLICY, contractVersion: "edital-campos-contrato/1", promptVersion: "edital-campos/1", importKinds: ["tr", "etp", "dfd"],
    evidence: [{ path: "etp.descricaoSolucao", label: "Descrição da solução (ETP)" }, { path: "etp.requisitosContratacao", label: "Requisitos da contratação (ETP)" }],
  },
};

/** Texto registrado por pessoa em documento anterior (seção PROCESS) → campo equivalente do documento seguinte. */
export const REGISTERED_TEXT_REUSE: Readonly<Record<string, { readonly path: string; readonly from: string; /** Mesmo conteúdo nos dois documentos: a diferença posterior é mostrada. Nos demais, detalhar é o esperado. */ readonly same?: true }>> = {
  "etp.descricaoNecessidade": { path: "dfd.justificativaNecessidade", from: "justificativa da necessidade, no DFD", same: true },
  "etp.memoriaCalculoQuantidades": { path: "dfd.baseEstimativaQuantidade", from: "base da estimativa de quantidade, no DFD", same: true },
  "tr.especificacaoTecnicaDetalhada": { path: "etp.requisitosContratacao", from: "requisitos da contratação, no ETP" },
  "tr.garantiaProduto": { path: "etp.manutencaoAssistencia", from: "manutenção e assistência técnica, no ETP" },
};

const sameText = (a: string, b: string): boolean => a.replace(/\s+/g, " ").trim() === b.replace(/\s+/g, " ").trim();

/** Campos cujo texto registrado difere HOJE do texto do documento anterior. A diferença pode ser intencional: só é mostrada. */
export function divergentRegisteredTexts(processSection: Readonly<Record<string, unknown>> | undefined): readonly string[] {
  return Object.keys(REGISTERED_TEXT_REUSE).filter((name) => REGISTERED_TEXT_REUSE[name].same).filter((name) => {
    const own = processSection && Object.hasOwn(processSection, name) ? processSection[name] : undefined;
    const source = registeredTextFor(name, processSection);
    return typeof own === "string" && own.trim() !== "" && source !== null && !sameText(own, source.value);
  });
}

/** Texto a oferecer para o campo, ou `null`. Texto vazio ou com pendência em aberto não é reaproveitado. */
export function registeredTextFor(name: string, processSection: Readonly<Record<string, unknown>> | undefined): { readonly value: string; readonly from: string } | null {
  const reuse = Object.hasOwn(REGISTERED_TEXT_REUSE, name) ? REGISTERED_TEXT_REUSE[name] : undefined;
  const raw = reuse && processSection && Object.hasOwn(processSection, reuse.path) ? processSection[reuse.path] : undefined;
  if (!reuse || typeof raw !== "string" || !raw.trim() || /\[(?:REVISAR|preencher)\b/i.test(raw)) return null;
  return { value: raw.trim(), from: reuse.from };
}
