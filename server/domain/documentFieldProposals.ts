/**
 * LICIGOV-FAST-PROCUREMENT-01 — CONTRATO COMUM das propostas de campos por documento (DFD, ETP, TR). Puro, sem I/O.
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

export const DOCUMENT_PROPOSAL_KINDS = ["dfd", "etp", "tr"] as const;
export type DocumentProposalKind = (typeof DOCUMENT_PROPOSAL_KINDS)[number];

const human = (question: string, cue?: RegExp) => ({ mode: "human", question, ...(cue ? { cue } : {}) }) as const;

/** Campo fora da lista = decisão humana (nunca recebe valor; a tela mostra a pergunta com o rótulo do catálogo). */
export const ETP_PROPOSAL_POLICY: ProposalPolicy = {
  "etp.descricaoNecessidade": { mode: "writing", question: "Qual problema a contratação resolve, sob a perspectiva do interesse público?", instruction: "o problema a resolver sob a perspectiva do interesse público, sem indicar solução" },
  "etp.situacaoAtual": { mode: "writing", question: "Como a demanda é atendida hoje?", instruction: "a situação atual, só com o que as fontes descrevem" },
  "etp.publicoAtendido": { mode: "writing", question: "Que público ou unidades serão atendidos?", instruction: "o público ou as unidades atendidos" },
  "etp.requisitosContratacao": { mode: "writing", documentOnly: true, question: "Quais requisitos são indispensáveis à solução?", instruction: "os requisitos indispensáveis que o documento descreve, sem marca nem exigência nova" },
  "etp.resultadosPretendidos": { mode: "writing", question: "Que resultados a contratação deve produzir?", instruction: "os resultados pretendidos, sem metas numéricas novas" },
  "etp.memoriaCalculoQuantidades": { mode: "fact", question: "Como as quantidades foram calculadas?", instruction: "a memória de cálculo das quantidades, copiada do documento", cue: /consum|m[ée]dia|anterior|\bbase\b|calcul|estimad|hist[óo]ric|levantament|\bpor\s+(alun|escol|unidad|servidor|m[êe]s)/i, min: 15, max: 400 },
  "etp.documentosSuporteQuantidades": { mode: "fact", question: "Que documentos comprovam as quantidades?", instruction: "os documentos que dão suporte às quantidades, copiados do documento", cue: /document|planilha|relat[óo]rio|anexo|levantament|mapa|controle/i, min: 8, max: 1000 },
  "decisao.dfdContratacoesVinculadas": human("Há contratações correlatas ou interdependentes?", /contrat|ata\b/i),
  "decisao.etpParcelamento": human("O objeto será parcelado?", /parcel|lote|item/i),
  "decisao.etpConclusao": human("A contratação é viável?", /vi[áa]vel|conclus/i),
  "etp.descricaoSolucao": human("Qual solução foi escolhida, como um todo?", /solu[çc]/i),
  "etp.justificativaSolucaoEscolhida": human("Por que esta solução, técnica e economicamente?", /solu[çc]|alternativ/i),
  "etp.criteriosSustentabilidade": human("Que critérios de sustentabilidade se aplicam, ou por que nenhum se aplica?", /sustent|ambient/i),
  "etp.normasTecnicasAplicaveis": human("Que normas técnicas e legais se aplicam ao objeto?", /norma|nbr|abnt|resolu/i),
  "etp.cicloVidaObjeto": human("O que considerar do ciclo de vida do objeto?", /vida|durab|descart/i),
  "etp.equipePlanejamento": human("Quem integra a equipe de planejamento?", /equipe|planejamento/i),
  "etp.atoDesignacaoEquipe": human("Qual ato designou a equipe de planejamento?", /portaria|designa/i),
  "etp.fundamentosConclusao": human("Quais são os fundamentos da conclusão?", /conclus/i),
  "etp.interdependenciasEscala": human("Há interdependência com outras contratações ou ganho de escala?", /escala|contrat/i),
  "dfd.titularUnidadeNome": human("Quem é titular da unidade requisitante?", /secret[áa]ri|titular|diretor/i),
  "dfd.titularUnidadeCargo": human("Qual o cargo de quem é titular da unidade requisitante?", /secret[áa]ri|titular|diretor/i),
};

export const TR_PROPOSAL_POLICY: ProposalPolicy = {
  "tr.especificacaoTecnicaDetalhada": { mode: "fact", question: "Qual a especificação técnica do objeto?", instruction: "a especificação técnica, copiada do documento", min: 20, max: 400 },
  "tr.requisitosQualidadeDesempenho": { mode: "writing", documentOnly: true, question: "Que requisitos de qualidade e desempenho o objeto deve atender?", instruction: "os requisitos de qualidade e desempenho que o documento descreve, sem exigência nova" },
  "tr.garantiaProduto": { mode: "fact", question: "Que garantia, manutenção ou assistência técnica será exigida?", instruction: "a garantia ou assistência exigida, copiada do documento", cue: /garantia|assist[êe]ncia|manuten/i, min: 8, max: 400 },
  "tr.rotinasExecucaoServico": { mode: "fact", question: "Quais são as rotinas de execução do serviço?", instruction: "as rotinas de execução, copiadas do documento", cue: /rotina|execu|frequ[êe]ncia|hor[áa]rio/i, min: 15, max: 400 },
  "contratacao.criterioMedicao": human("Como a execução será medida?", /medi[çc]/i),
  "contratacao.documentosLiquidacao": human("Que documentos serão exigidos para a liquidação?", /nota\s+fiscal|liquida/i),
  "contratacao.obrigacoesEspecificasContratado": human("Que obrigações são próprias do contratado neste objeto?", /contratad|obriga/i),
  "contratacao.obrigacoesEspecificasContratante": human("Que obrigações são próprias do contratante neste objeto?", /contratante|obriga/i),
  "contratacao.rotinaFiscalizacao": human("Como será a rotina de fiscalização?", /fiscal/i),
  "julgamento.formaSelecaoFornecedor": human("Qual a forma de seleção do fornecedor?", /preg[ãa]o|concorr|sele[çc]/i),
  "julgamento.justificativaFormaSelecao": human("Por que essa forma de seleção?", /sele[çc]/i),
  "julgamento.justificativaCriterioJulgamento": human("Por que esse critério de julgamento?", /julgament|crit[ée]rio/i),
  "decisao.fundamentacaoEtp": human("O TR se apoia no ETP integral, em extrato ou não há ETP?", /etp|estudo/i),
  "tr.elaboradorNome": human("Quem elabora o TR?"),
  "tr.elaboradorCargo": human("Qual o cargo de quem elabora o TR?"),
};

export interface DocumentProposalProfile {
  readonly kind: DocumentProposalKind;
  readonly title: string;
  readonly policy: ProposalPolicy;
  readonly contractVersion: string;
  readonly promptVersion: string;
  /** Documento importado procurado, em ordem: o próprio; na falta dele, o da etapa anterior. */
  readonly importKinds: readonly DocumentProposalKind[];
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
    kind: "tr", title: "TR (Termo de Referência)", policy: TR_PROPOSAL_POLICY, contractVersion: "tr-campos-contrato/1", promptVersion: "tr-campos/1", importKinds: ["tr", "etp"],
    evidence: [
      { path: "etp.descricaoNecessidade", label: "Descrição da necessidade (ETP)" }, { path: "etp.descricaoSolucao", label: "Descrição da solução (ETP)" },
      { path: "etp.requisitosContratacao", label: "Requisitos da contratação (ETP)" },
    ],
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
