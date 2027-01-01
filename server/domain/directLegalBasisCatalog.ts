/**
 * PROMPT 13 / Frente B — hipóteses de CONTRATAÇÃO DIRETA da Lei nº 14.133/2021 (arts. 74 e 75), estruturadas por tipo, artigo,
 * inciso e alínea, com descrição compreensível e os REQUISITOS de instrução específicos de cada hipótese (checklist contextual).
 *
 * Princípios:
 *  - selecionar um dispositivo é um ENQUADRAMENTO PRELIMINAR indicado pelo setor — nunca declaração de que os requisitos foram
 *    atendidos; a decisão sobre o enquadramento permanece humana (autoridade competente, com análise jurídica quando cabível);
 *  - limites de valor do art. 75 NÃO são fixados aqui: são resolvidos no conjunto de referência governado vigente
 *    (`canonicalLocator`, atualização anual por decreto — art. 182), nunca valores hardcoded;
 *  - compatibilidade: o fundamento continua persistido como texto (`legal_basis`), agora composto de forma canônica
 *    ("Art. 74, III, f") a partir da hipótese; textos livres antigos seguem válidos (hipótese não reconhecida ⇒ checklist base).
 */
export type DirectProcurementType = "dispensa" | "inexigibilidade";

export interface DirectLegalHypothesis {
  readonly id: string;
  readonly type: DirectProcurementType;
  readonly article: 74 | 75;
  readonly inciso: string;
  readonly alinea?: string;
  /** Texto canônico persistido em `legal_basis`. */
  readonly display: string;
  readonly title: string;
  readonly description: string;
  /** Localizador do conjunto de referência governado (limites de valor), quando a hipótese tem limite. */
  readonly canonicalLocator?: string;
  /** Requisitos de instrução ESPECÍFICOS da hipótese (somados ao checklist base do art. 72). */
  readonly requirements: readonly string[];
  /** Alertas de instrução (ex.: risco de fracionamento) — informativos, não bloqueiam. */
  readonly alerts?: readonly string[];
}

const NOTORIA = "Comprovação da notória especialização do profissional ou da empresa (art. 74, § 3º)";
// Nomes já usados nos checklists existentes são PRESERVADOS (sincronização aditiva nunca duplica itens de processos em andamento).
const INVIABILIDADE = "Comprovação de inviabilidade de competição";
const RAZAO = "Razão da escolha do contratado (art. 72, VI)";

const T_74_III = (alinea: string, title: string, extra: readonly string[] = []): DirectLegalHypothesis => ({
  id: `art74-III-${alinea}`, type: "inexigibilidade", article: 74, inciso: "III", alinea,
  display: `Art. 74, III, ${alinea}`, title: `Serviço técnico especializado — ${title}`,
  description: `Serviço técnico especializado de natureza predominantemente intelectual (${title.toLowerCase()}) com profissional ou empresa de notória especialização. Vedada a inexigibilidade para serviços de publicidade e divulgação.`,
  requirements: [
    "Caracterização do serviço técnico especializado de natureza predominantemente intelectual",
    NOTORIA,
    "Identificação dos profissionais responsáveis pela execução",
    INVIABILIDADE,
    RAZAO,
    ...extra,
  ],
});

/** LC 123, art. 49, IV: nas dispensas por valor a preferência é por ME/EPP. Orientação: a decisão e a justificativa são de quem conduz o processo. */
const ME_EPP_PREFERENCE = "Na dispensa por valor, a compra deve ser feita preferencialmente de microempresas e empresas de pequeno porte, aplicando-se o art. 48, I (LC nº 123/2006, art. 49, IV, que ainda remete à Lei nº 8.666/1993); registre a justificativa se a preferência não puder ser observada (art. 49, II e III).";

export const DIRECT_LEGAL_HYPOTHESES: readonly DirectLegalHypothesis[] = [
  {
    id: "art75-I", type: "dispensa", article: 75, inciso: "I", display: "Art. 75, I", canonicalLocator: "lei-14.133-2021/art-75/inc-I",
    title: "Dispensa por valor — obras e serviços de engenharia / manutenção de veículos",
    description: "Contratação de obras e serviços de engenharia ou de manutenção de veículos automotores abaixo do limite legal vigente (atualizado anualmente — art. 182).",
    requirements: ["Verificação de despesas da mesma natureza no exercício (vedação ao fracionamento — art. 75, § 1º)"],
    alerts: ["Some as despesas da mesma natureza no exercício financeiro e na unidade gestora antes de enquadrar por valor (art. 75, § 1º); o LiciGov Pro não acessa o sistema contábil — registre a evidência obtida dele.", ME_EPP_PREFERENCE],
  },
  {
    id: "art75-II", type: "dispensa", article: 75, inciso: "II", display: "Art. 75, II", canonicalLocator: "lei-14.133-2021/art-75/inc-II",
    title: "Dispensa por valor — outros serviços e compras",
    description: "Contratação de outros serviços e compras abaixo do limite legal vigente (atualizado anualmente — art. 182).",
    requirements: ["Verificação de despesas da mesma natureza no exercício (vedação ao fracionamento — art. 75, § 1º)"],
    alerts: ["Some as despesas da mesma natureza no exercício financeiro e na unidade gestora antes de enquadrar por valor (art. 75, § 1º); o LiciGov Pro não acessa o sistema contábil — registre a evidência obtida dele.", ME_EPP_PREFERENCE],
  },
  {
    id: "art75-III", type: "dispensa", article: 75, inciso: "III", display: "Art. 75, III",
    title: "Licitação deserta ou fracassada (há menos de 1 ano)",
    description: "Contratação que mantenha todas as condições definidas em edital de licitação realizada há menos de 1 ano, deserta ou fracassada.",
    requirements: ["Comprovação da licitação deserta ou fracassada há menos de 1 ano", "Manutenção das condições do edital anterior"],
  },
  {
    id: "art75-VIII", type: "dispensa", article: 75, inciso: "VIII", display: "Art. 75, VIII",
    title: "Emergência ou calamidade pública",
    description: "Contratação para atender situação emergencial ou de calamidade pública, restrita ao necessário e com prazo máximo de 1 ano, vedada a prorrogação e a recontratação da empresa.",
    requirements: ["Caracterização da situação emergencial ou calamitosa", "Demonstração de que a contratação se restringe ao necessário para o atendimento", "Prazo de execução compatível com o limite legal de 1 ano"],
  },
  {
    id: "art74-I", type: "inexigibilidade", article: 74, inciso: "I", display: "Art. 74, I",
    title: "Fornecedor exclusivo",
    description: "Aquisição de materiais, equipamentos ou gêneros, ou contratação de serviços, que só possam ser fornecidos por produtor, empresa ou representante comercial exclusivos.",
    requirements: ["Comprovação de exclusividade (atestado, contrato de exclusividade ou declaração do fabricante — art. 74, § 1º)", "Vedação de preferência por marca específica (art. 74, § 1º)", INVIABILIDADE, RAZAO],
  },
  {
    id: "art74-II", type: "inexigibilidade", article: 74, inciso: "II", display: "Art. 74, II",
    title: "Profissional do setor artístico",
    description: "Contratação de profissional do setor artístico, diretamente ou por empresário exclusivo, consagrado pela crítica especializada ou pela opinião pública.",
    requirements: ["Comprovação da consagração pela crítica especializada ou pela opinião pública", "Contrato de empresário exclusivo, quando houver intermediação (art. 74, § 2º)", RAZAO],
  },
  T_74_III("a", "Estudos técnicos, planejamentos e projetos"),
  T_74_III("b", "Pareceres, perícias e avaliações"),
  T_74_III("c", "Assessorias, consultorias técnicas e auditorias"),
  T_74_III("d", "Fiscalização, supervisão ou gerenciamento de obras ou serviços"),
  T_74_III("e", "Patrocínio ou defesa de causas judiciais ou administrativas"),
  T_74_III("f", "Treinamento e aperfeiçoamento de pessoal", [
    "Necessidade da capacitação, público-alvo e resultados esperados",
    "Conteúdo programático e características do curso",
  ]),
  T_74_III("g", "Restauração de obras de arte e bens de valor histórico"),
  T_74_III("h", "Controles de qualidade e tecnológico, análises, testes e ensaios"),
  {
    id: "art74-IV", type: "inexigibilidade", article: 74, inciso: "IV", display: "Art. 74, IV",
    title: "Credenciamento",
    description: "Objetos que devam ou possam ser contratados por meio de credenciamento.",
    requirements: ["Edital de chamamento público do credenciamento", "Critérios objetivos de credenciamento e de distribuição da demanda"],
  },
  {
    id: "art74-V", type: "inexigibilidade", article: 74, inciso: "V", display: "Art. 74, V",
    title: "Aquisição ou locação de imóvel",
    description: "Aquisição ou locação de imóvel cujas características de instalações e de localização tornem necessária sua escolha.",
    requirements: ["Avaliação prévia do bem, do estado de conservação e dos custos de adaptações (art. 74, § 5º, I)", "Certificação da inexistência de imóveis públicos vagos e disponíveis que atendam ao objeto (art. 74, § 5º, II)", "Justificativa da singularidade do imóvel e da vantagem para a Administração (art. 74, § 5º, III)"],
  },
];

export function hypothesesFor(type: DirectProcurementType): DirectLegalHypothesis[] {
  return DIRECT_LEGAL_HYPOTHESES.filter((h) => h.type === type);
}

/** Reconhece a hipótese a partir do texto persistido (canônico ou livre: "art. 74, III, 'f'", "Art. 75 II"…). */
export function findHypothesis(type: string, legalBasis: string | null | undefined): DirectLegalHypothesis | null {
  const t = (legalBasis ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
  // Auditoria P13 (P1) — a alínea só é reconhecida após vírgula/ponto e vírgula ou a palavra "alínea" e quando NÃO é seguida
  // de letra, dígito ou "/": assim "III e § 3º" (conjunção) e "II c/c art. 182" não viram alínea e/c.
  const m = /art(?:igo)?\.?\s*(74|75)\s*[,;]?\s*(?:inc(?:iso)?\.?\s*)?([ivx]+)\b(?:(?:\s*[,;]\s*(?:al(?:inea)?\.?\s*)?|\s+al(?:inea)?\.?\s*)["'“”‘’]?([a-h])["'“”‘’]?(?![a-z0-9/]))?/.exec(t);
  if (!m) return null;
  const [, art, inc, ali] = m;
  const candidates = DIRECT_LEGAL_HYPOTHESES.filter((h) => String(h.article) === art && h.inciso.toLowerCase() === inc && (type ? h.type === type : true));
  if (candidates.length === 0) return null;
  return candidates.find((h) => (h.alinea ?? null) === (ali ?? null)) ?? (ali ? null : candidates.find((h) => !h.alinea) ?? null);
}

/** Checklist base do art. 72 por tipo (sem itens específicos de hipótese). */
export function art72BaseChecklist(type: DirectProcurementType): string[] {
  const common = [
    "Documento de Formalização da Demanda (DFD)",
    "Justificativa da Contratação",
    "Justificativa do Preço",
    "Comprovação de regularidade fiscal do contratado",
    "Comprovação de compatibilidade orçamentária (previsão de recursos — art. 72, IV)",
    "Autorização da autoridade competente",
  ];
  // Estimativa da despesa (art. 72, II): na dispensa, pela pesquisa de preços; na inexigibilidade, a compatibilidade do preço
  // é demonstrada na Justificativa do Preço (art. 23, § 4º), sem impor o procedimento de uma dispensa competitiva.
  return type === "inexigibilidade" ? [...common, RAZAO] : [...common, "Pesquisa de preços", "Proposta do fornecedor", RAZAO];
}

/**
 * Checklist CONTEXTUAL: base do art. 72 + requisitos específicos da hipótese (sem duplicar). Sem hipótese reconhecida ⇒ base do
 * tipo (compatível com fundamentos livres antigos).
 */
export function contextualChecklist(type: DirectProcurementType, legalBasis: string | null | undefined): string[] {
  const h = findHypothesis(type, legalBasis);
  const all = [...art72BaseChecklist(type), ...(h?.requirements ?? [])];
  return [...new Set(all)];
}

/** Item combinado do checklist LEGADO (antes do Prompt 13) — substituído pelos requisitos separados da hipótese. */
export const LEGACY_COMBINED_INEXIGIBILITY_ITEM = "Justificativa de exclusividade / notória especialização";

/** Requisitos que só existem por causa de UMA hipótese (não fazem parte da base do art. 72 de nenhum tipo). */
const BASE_NAMES = new Set([...art72BaseChecklist("dispensa"), ...art72BaseChecklist("inexigibilidade")]);
export const HYPOTHESIS_SPECIFIC_REQUIREMENTS: ReadonlySet<string> = new Set(
  DIRECT_LEGAL_HYPOTHESES.flatMap((h) => h.requirements).filter((r) => !BASE_NAMES.has(r)),
);

export interface ChecklistSyncPlan {
  readonly add: string[];
  /** Itens de hipótese ANTERIOR (ou o combinado legado) que deixam de ser exigidos — preservados, com evidência, como opcionais. */
  readonly makeOptional: string[];
  /** Itens opcionais que voltam a ser exigidos pela hipótese atual. */
  readonly makeRequired: string[];
}

/**
 * Auditoria P13 (P1) — sincronização do checklist com o fundamento: acrescenta o que falta, e o que a hipótese ANTERIOR
 * exigia e a atual não exige passa a OPCIONAL (nunca é apagado; anexo/validação preservados; deixa de bloquear a publicação).
 * Itens da base do art. 72 e itens criados pelo órgão (fora do catálogo) nunca são alterados.
 */
export function planChecklistSync(existing: ReadonlyArray<{ name: string; required: boolean }>, type: DirectProcurementType, legalBasis: string | null | undefined): ChecklistSyncPlan {
  const desired = new Set(contextualChecklist(type, legalBasis));
  const have = new Map(existing.map((d) => [d.name, d.required]));
  const recognized = findHypothesis(type, legalBasis) !== null;
  const add = [...desired].filter((n) => !have.has(n));
  const makeOptional = existing.filter((d) => d.required && (
    (HYPOTHESIS_SPECIFIC_REQUIREMENTS.has(d.name) && !desired.has(d.name))
    || (recognized && d.name === LEGACY_COMBINED_INEXIGIBILITY_ITEM)
  )).map((d) => d.name);
  const makeRequired = existing.filter((d) => !d.required && desired.has(d.name)).map((d) => d.name);
  return { add, makeOptional, makeRequired };
}
