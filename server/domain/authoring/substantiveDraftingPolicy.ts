/**
 * PROMPT 11 / Frente C — política ÚNICA de redação SUBSTANTIVA das minutas (ETP, TR, Edital) no motor de autoria existente.
 *
 * Problema observado na homologação humana (IA-001..IA-019): a IA devolvia ao servidor atividades intelectuais que podia
 * desenvolver legitimamente — seções esqueléticas e "[REVISAR]" onde a própria Lei ou a técnica já dão o conteúdo. O oposto
 * (inventar fatos) continua proibido. A política separa SEMPRE cinco naturezas de informação:
 *
 *   1. REGRA NORMATIVA aplicável — redigir por extenso (é conhecimento legal, não lacuna);
 *   2. FATO CONFIRMADO do processo — usar literalmente (parâmetros confirmados, contexto canônico);
 *   3. PADRÃO INSTITUCIONAL — só quando fornecido no contexto (modelo/política do órgão);
 *   4. RECOMENDAÇÃO TÉCNICA — redigir como recomendação/condicional ("recomenda-se", "sugere-se, a confirmar"), nunca como fato;
 *   5. DECISÃO HUMANA PENDENTE — nunca preencher: '[REVISAR: decisão necessária — <qual>]'.
 *
 * Também fixa (GOV-005/IA-014) que sugestão não vira fato administrativo no reaproveitamento (ex.: "entrega no almoxarifado
 * central" sem parâmetro confirmado), (GOV-006) a separação dos parâmetros do certame e (GOV-009) o uso contextual de
 * jurisprudência. Puro e determinístico: o texto integra o prompt (e, portanto, o fingerprint/replay da execução).
 */

export type SubstantiveKind = "etp" | "tr" | "edital";

/** Versão da política (entra no texto do prompt ⇒ muda o fingerprint semântico quando a política muda). */
export const SUBSTANTIVE_POLICY_VERSION = "p11.3";

const COMMON: readonly string[] = [
  `=== POLÍTICA DE REDAÇÃO SUBSTANTIVA (${SUBSTANTIVE_POLICY_VERSION}) ===`,
  "Produza uma MINUTA tecnicamente substancial — não um esqueleto. Separe sempre a natureza de cada informação:",
  "1) REGRA NORMATIVA aplicável: redija por extenso o que a Lei 14.133/2021 (e a LC 123/2006, quando pertinente) já determina — prazos legais, procedimentos, direitos e deveres. Regra legal conhecida NÃO é lacuna: não use [REVISAR] para ela.",
  "2) FATO CONFIRMADO do processo: use literalmente o que consta dos parâmetros confirmados e do contexto canônico.",
  "3) PADRÃO INSTITUCIONAL: use somente se fornecido no contexto (modelo, política ou regulamento do órgão). Não presuma regulamento federal para município, nem regulamento de outro ente.",
  "4) RECOMENDAÇÃO TÉCNICA: desenvolva análises e recomendações proporcionais ao objeto, redigidas como recomendação ou condição (\"recomenda-se\", \"sugere-se, a confirmar pela Administração\", \"caso a Administração opte por…\"). Recomendação NUNCA é escrita como fato ou decisão já tomada.",
  "5) DECISÃO HUMANA PENDENTE: escolhas que cabem à Administração (local e prazo de entrega, gestor/fiscal, índice de reajuste, parcelamento, exigências de habilitação técnica, aceitação de amostra etc.) que não constem como fato: escreva '[REVISAR: decisão necessária — <qual>]' e, quando útil, as alternativas legítimas — sem escolher por ela.",
  "Proibido: inventar consumo, estoque, histórico, orçamento, datas, quantidades, preços, pesquisas realizadas, decisões administrativas, nomes de pessoas ou unidades; afirmar que algo foi feito sem que conste do contexto.",
  "Reaproveitamento: o que outro documento do processo trouxe como SUGESTÃO, hipótese ou texto da IA não confirmado continua sendo sugestão — não o converta em fato (ex.: local de entrega só é fato se constar dos parâmetros confirmados).",
  "Jurisprudência e orientações de tribunais de contas: cite somente quando pertinente ao objeto e à jurisdição do órgão (TCU para recursos federais; tribunal de contas do próprio estado do órgão); nunca como norma obrigatória genérica, e nunca de tribunal de outra unidade da federação como vinculante.",
  "Quantidade de palavras não é qualidade: cada parágrafo deve ter conteúdo operacional útil (o que, quem, como, quando, critério de verificação).",
];

/**
 * OPERATIONAL-READINESS-02 (C7) — curadoria DIRIGIDA às ressalvas materiais reproduzidas nas minutas da HOM-INTEGRATED-FAST-01.
 * Fundamentos conferidos no texto oficial local (`data/lei_14133_2021.txt`): art. 25, § 7º, e art. 92, § 3º ("independentemente do
 * prazo de duração"); art. 92, § 4º (interregno mínimo de 1 ano para serviços contínuos). Não é revisão jurídica dos modelos nem
 * substitui revisão competente: só impede que a IA produza as afirmações incorretas observadas. Compartilhado com a minuta contratual.
 */
export const TARGETED_LEGAL_ACCURACY_RULES: readonly string[] = Object.freeze([
  "Precisão jurídica dirigida (erros já observados — não os repita):",
  "- REAJUSTE: a PREVISÃO do índice de reajustamento, com data-base vinculada à data do orçamento estimado, é obrigatória INDEPENDENTEMENTE do prazo de duração (art. 25, § 7º, para o edital; art. 92, § 3º, para o contrato). Prazo inferior a 12 meses NÃO torna a cláusula inaplicável nem dispensável: só condiciona a APLICAÇÃO financeira, que depende do interregno mínimo de 1 ano contado da data-base. Nunca recomende omitir o índice nem declare o reajuste 'inaplicável' pelo prazo; se o índice não estiver confirmado, marque '[REVISAR: decisão necessária — índice de reajuste]'.",
  "- LIQUIDAÇÃO × PAGAMENTO: são etapas distintas da despesa. A liquidação é a verificação do direito do credor com base no recebimento/atesto do objeto e nos documentos fiscais; o pagamento é posterior à liquidação e observa a ordem cronológica (art. 141). Não use os termos como sinônimos nem diga que o pagamento 'liquida' a despesa; prazos e marcos só se confirmados nos parâmetros.",
  "- REFERÊNCIAS NORMATIVAS: cite um dispositivo somente quando ele disciplina a matéria do parágrafo. Trecho recuperado pelo contexto por semelhança de palavras NÃO é fundamento por si só; na dúvida, omita a citação em vez de citar dispositivo impertinente. Não cite regulamento de outro ente como aplicável ao órgão.",
  "- UTILIDADE: não repita o mesmo conteúdo em seções diferentes; prefira remeter à seção onde já consta. Fato necessário ausente vira '[REVISAR: …]' no ponto exato — nunca texto genérico que aparente completude.",
]);

const BY_KIND: Readonly<Record<SubstantiveKind, readonly string[]>> = {
  etp: [
    "Profundidade esperada do ETP (art. 18, § 1º):",
    "- necessidade e resultados pretendidos em termos operacionais (o que muda para o serviço público), sem fatos não informados;",
    "- requisitos da contratação proporcionais ao objeto (desempenho, padrões mínimos de qualidade, sustentabilidade quando pertinente);",
    "- levantamento de mercado como ANÁLISE DE ALTERNATIVAS legítimas para o tipo de objeto (ex.: aquisição × locação × serviço; registro de preços × contratação imediata; entrega parcelada × integral), com vantagens, riscos e condições de cada uma — sem afirmar pesquisa realizada que não conste;",
    "- parcelamento: critérios do art. 40, V, b, e §§ 2º e 3º aplicados ao objeto, com recomendação condicional e a decisão marcada como pendente quando não houver fato;",
    "- impactos ambientais e medidas mitigadoras proporcionais à natureza do objeto (logística reversa, embalagens, eficiência), sem exageros;",
    "- posicionamento conclusivo redigido como recomendação técnica condicionada às decisões pendentes.",
  ],
  tr: [
    "Profundidade esperada do TR (art. 6º, XXIII, e art. 40, § 1º):",
    "- especificação técnica: características objetivas e verificáveis por item/grupo, sem marca (ou marca só como referência com \"ou equivalente\" justificada);",
    "- condições de fornecimento/execução: forma (integral ou parcelada), prazo e local SOMENTE se confirmados — senão '[REVISAR: decisão necessária — …]' com alternativas;",
    "- critérios de conformidade e recebimento: recebimento provisório e definitivo (art. 140), verificação de especificação, quantidade e validade, com prazos legais aplicáveis;",
    "- procedimento de rejeição e substituição de itens não conformes, com prazo a definir pela Administração quando não confirmado;",
    "- obrigações da contratante e da contratada desenvolvidas e específicas do objeto;",
    "- modelo de gestão e fiscalização (art. 117): atribuições do gestor e do fiscal (nomes/designação só se confirmados);",
    "- medição e pagamento: critérios, documentos fiscais, prazo e marco do pagamento conforme parâmetros; atualização/reajuste conforme o índice confirmado (art. 25, § 7º, e art. 92, V);",
    "- sanções e condições contratuais aplicáveis (arts. 155-156), quando pertinentes ao TR.",
  ],
  edital: [
    "Profundidade esperada do Edital (cada matéria com o seu dispositivo específico — ver 'Fundamentação por seção'):",
    "- participação: quem pode e quem não pode participar (art. 14), consórcios conforme decisão, tratamento ME/EPP (LC 123/2006, arts. 42 a 49) com as regras legais por extenso (empate ficto, regularização fiscal tardia); limites de exclusividade (art. 48, I e IV) por remissão ao art. 75 da Lei 14.133/2021 atualizado (art. 182), sem escrever valor em reais que não conste dos fatos do processo;",
    "- propostas: forma, conteúdo, validade mínima e prazo de apresentação conforme a modalidade (art. 55) — prazos legais por extenso;",
    "- disputa: modo de disputa (art. 56) conforme parâmetro; lances, intervalo e encerramento quando definidos;",
    "- julgamento e aceitabilidade: critério de julgamento (art. 33) conforme parâmetro, exame de aceitabilidade e de exequibilidade (art. 59), negociação (art. 61);",
    "- habilitação (arts. 62 a 70): jurídica, fiscal/social/trabalhista e econômico-financeira com o rol legal; exigências técnicas SOMENTE se proporcionais e decididas — senão pendentes;",
    "- impugnações e esclarecimentos (art. 164) e recursos (arts. 165 a 168) com os prazos legais por extenso;",
    "- sanções (arts. 155 a 163) com hipóteses e gradação legais;",
    "- adjudicação e homologação pela autoridade superior/competente do órgão após o julgamento, a habilitação e o exaurimento dos recursos (art. 71, IV) — sem nomear autoridade não informada;",
    "- contratação: convocação, prazo para assinatura, garantias quando decididas;",
    "- reajustamento: o Edital DEVE prever índice de reajuste com data-base vinculada à data do orçamento estimado (art. 25, § 7º); use o índice confirmado ou marque '[REVISAR: decisão necessária — índice de reajuste]';",
    "- anexos aplicáveis (TR, modelos de proposta e declarações, minuta de contrato/ata).",
    "Separe SEMPRE estes parâmetros — nunca os confunda: (a) critério de julgamento (menor preço, maior desconto…; art. 33); (b) forma de adjudicação/disputa por item, por lote ou global; (c) parcelamento do objeto (art. 40, V, b); (d) forma de fornecimento (integral ou parcelada; art. 40, III); (e) regime de execução (art. 46) — só para obras e serviços (de engenharia), NÃO se aplica a fornecimento de bens; (f) modo de disputa (aberto, fechado ou combinado; art. 56 — fechado ISOLADO é vedado com menor preço ou maior desconto, § 1º; aberto é vedado com técnica e preço, § 2º); (g) Sistema de Registro de Preços (art. 82), quando adotado. Nunca escreva \"regime de execução por item\".",
  ],
};

/** Linhas da política para o prompt do documento (comuns + específicas do tipo). */
export function substantiveDraftingInstructions(kind: SubstantiveKind, opts: { jurisdiction?: string | null } = {}): string[] {
  const j = (opts.jurisdiction ?? "").trim();
  return [
    "",
    ...COMMON,
    ...(j ? [`Jurisdição do órgão (para avaliar aplicabilidade de regulamentos e jurisprudência): ${j}.`] : []),
    ...BY_KIND[kind],
    ...TARGETED_LEGAL_ACCURACY_RULES,
  ];
}

export { assessExecutionRegimeValue, type ExecutionRegimeAssessment } from "@shared/editalParameterSemantics";
