/**
 * PROMPT 11 / INT-001 — Inteligência técnica dos Itens da contratação, INDEPENDENTE da Pesquisa de Preços.
 *
 * O núcleo de itens continua ÚNICO: o Item da contratação (`procurement_items`) é a identidade da demanda; o Item
 * Inteligente (`intelligent_items`) é a camada de análise/evidência sobre ele. Até aqui o Item Inteligente só nascia
 * de cotações — um item cadastrado à mão ficava sem análise técnica e sem CATMAT. Este módulo define:
 *
 *  1. a IDENTIDADE determinística do Item Inteligente derivado de um Item da contratação (tenant + processo + id do
 *     item) — mesmo item ⇒ mesmo Item Inteligente, sem duplicar em replays ou chamadas concorrentes. O id NÃO é o v2
 *     da chave lógica: o item derivado é tratado como "legado" pela materialização da Pesquisa, que o reconcilia pela
 *     MESMA descrição normalizada (único candidato, unidade compatível, quantidade não informada) — preços posteriores
 *     entram no MESMO item, sem duplicidade; 2+ candidatos continuam em revisão humana (fail-closed, regra existente);
 *  2. a ANÁLISE TÉCNICA determinística da especificação (sem IA, sem preço): completude, termos vagos, indícios de
 *     restrição à competitividade e requisitos proporcionais SUGERIDOS. Tudo é recomendação — nada vira fato do
 *     processo sem confirmação humana (a descrição só muda pelo caminho governado de edição do item).
 */
import { createHash } from "crypto";
import { normalizeDescription, canonicalUnit } from "./priceQuoteConsolidation";

/** Id (20 hex) do Item Inteligente derivado de um Item da contratação. Escopo: tenant + processo. */
export function intelligentItemIdForProcurementItem(organizationId: number, processId: string, procurementItemId: string): string {
  return createHash("sha256").update(`iitem:contract-item:v1:${organizationId}:${processId}:${procurementItemId}`).digest("hex").slice(0, 20);
}

/**
 * Item Inteligente DERIVADO ainda sem nenhuma evidência de preço (nasceu do Item da contratação; nenhuma cotação, nenhuma pesquisa).
 * Não conta como "item da pesquisa pendente" e não bloqueia a materialização da Pesquisa (auditoria P1/P2 do PROMPT 11).
 */
export function isEmptyDerivedIntelligentItem(row: { sourceResearchId?: string | null; suppliers?: string | readonly unknown[] | null }): boolean {
  const s = row.suppliers;
  const empty = s === null || s === undefined || (typeof s === "string" ? s.trim() === "" || s.trim() === "[]" : s.length === 0);
  return (row.sourceResearchId ?? "") === "" && empty;
}

export type SpecFindingKind = "missing_attribute" | "vague_term" | "possible_restriction" | "unit" | "too_short";
export type SpecFindingSeverity = "alta" | "media" | "baixa";

export interface SpecFinding {
  readonly kind: SpecFindingKind;
  readonly severity: SpecFindingSeverity;
  readonly message: string;
  /** O que o servidor pode fazer — sempre sugestão, nunca valor decidido. */
  readonly suggestion: string;
}

export type SpecCompleteness = "adequada" | "incompleta" | "insuficiente";

export interface ItemSpecificationAnalysis {
  /** Categoria reconhecida (heurística por palavras-chave) ou null. */
  readonly category: string | null;
  readonly completeness: SpecCompleteness;
  readonly findings: readonly SpecFinding[];
  /** Requisitos proporcionais SUGERIDOS (recomendação técnica a confirmar — nunca fato do processo). */
  readonly suggestedRequirements: readonly string[];
  /**
   * PROMPT 14 (Frente D) — atributos da categoria JÁ PRESENTES na descrição (informados pela Administração). Separados
   * dos sugeridos/pendentes (`findings` "missing_attribute") e dos potencialmente restritivos ("possible_restriction").
   */
  readonly presentAttributes?: readonly string[];
  /** Natureza da informação (categoria 4 da separação normativa): recomendação técnica. */
  readonly nature: "recomendacao_tecnica";
}

interface AttributeRule {
  /** Nome do atributo para a mensagem. */
  readonly label: string;
  /** Presente quando algum padrão casa a descrição normalizada (sem acentos, minúscula). */
  readonly present: readonly RegExp[];
  /** Requisito sugerido quando ausente (sempre "a confirmar"). */
  readonly suggestion: string;
}

interface CategoryRule {
  readonly category: string;
  readonly match: RegExp;
  readonly attributes: readonly AttributeRule[];
  /** Unidades de fornecimento usuais (canônicas); unidade fora da lista gera alerta leve. */
  readonly usualUnits?: readonly string[];
  readonly extra?: readonly string[];
}

const DIM = /\d+(?:[.,]\d+)?\s*(?:x|por)\s*\d+(?:[.,]\d+)?\s*(?:mm|cm|m)?\b|\b\d+(?:[.,]\d+)?\s*(?:mm|cm|m)\b/;

/** Regras por categoria — atributos que tornam a descrição objetivamente julgável (art. 40, § 1º, e art. 41, Lei 14.133). */
const CATEGORY_RULES: readonly CategoryRule[] = [
  {
    category: "Serviço comum",
    match: /\bservicos?\b|\bprestacao\b|\bcapacitacao\b|\btreinamento\b|\bcurso\b|\bmanutencao\b|\bconsultoria\b|\bassessoria\b|\blocacao\b/,
    attributes: [
      { label: "escopo/atividades", present: [/\bcompreendendo\b|\bincluindo\b|\babrangendo\b|\batividades\b|\bescopo\b|\bconteudo programatico\b|\bmodulos?\b/], suggestion: "Descrever o escopo: atividades/entregas que compõem o serviço (e o conteúdo programático, em capacitação)." },
      { label: "local/forma de execução", present: [/\blocal\b|\bpresencial\b|\bremot|\bon-?line\b|\bnas dependencias\b|\bsede\b/], suggestion: "Informar o local e a forma de execução (presencial, remota, nas dependências do órgão)." },
      { label: "prazo/carga horária/periodicidade", present: [/\bhoras?\b|\bdias?\b|\bmeses\b|\bmensal\b|\bsemanal\b|\bprazo\b|\bvigencia\b|\bcarga horaria\b/], suggestion: "Informar prazo, carga horária ou periodicidade da execução." },
      { label: "critério de medição/aceite", present: [/\bmedicao\b|\baceite\b|\brelatorio\b|\bcertificado\b|\bnivel de servico\b|\bsla\b|\bresultado\b/], suggestion: "Informar como a execução será medida e aceita (ex.: relatório, certificado, nível de serviço)." },
    ],
    extra: ["Exigências de qualificação do executor devem ser proporcionais ao objeto (art. 67, Lei 14.133/2021) e registradas no TR, não na descrição do item."],
  },
  {
    category: "Papel para impressão",
    match: /\bpapel\b(?!\s+(?:higienico|toalha|kraft|contact|camurca|crepom|celofane|seda|cartao))/,
    attributes: [
      { label: "formato/dimensões", present: [/\ba[3-5]\b/, /\boficio\b|\bcarta\b/, DIM], suggestion: "Informar o formato (ex.: A4 — 210 x 297 mm)." },
      { label: "gramatura", present: [/\d+\s*g\s*\/?\s*m\s*(?:2|²)/, /\bgramatura\b/], suggestion: "Informar a gramatura (usual em escritório: 75 g/m²) — confirmar com a área demandante." },
      { label: "cor/alvura", present: [/\bbranc[oa]\b|\bcolorid[oa]\b|\balvura\b|\breciclad[oa]\b/], suggestion: "Informar a cor (ex.: branca) e, se relevante, a alvura mínima." },
      { label: "embalagem", present: [/\bresma\b|\bpacote\b|\b\d+\s*folhas\b|\bcaixa\b/], suggestion: "Informar a embalagem de fornecimento (ex.: resma com 500 folhas)." },
    ],
    usualUnits: ["RESMA", "PCT", "CX", "PACOTE"],
    extra: ["Exigir embalagem que proteja contra umidade.", "Admitir papel reciclado ou com certificação de origem florestal, se compatível com a necessidade (art. 11, IV, e art. 144 — critérios de sustentabilidade)."],
  },
  {
    category: "Caneta/marcador",
    match: /\bcaneta\b|\bmarcador\b|\bmarca-texto\b|\bpincel atomico\b/,
    attributes: [
      { label: "tipo/espessura da ponta", present: [/\bponta\b|\besfera\b|\bgel\b|\bfina\b|\bmedia\b|\bgrossa\b|\d+[.,]\d+\s*mm/], suggestion: "Informar o tipo e a espessura da ponta (ex.: esferográfica, ponta média 1,0 mm)." },
      { label: "cor da tinta", present: [/\bazul\b|\bpreta?\b|\bvermelh[oa]\b|\bverde\b|\bamarel[oa]\b|\bcor(?:es)?\b/], suggestion: "Informar a cor da tinta." },
      { label: "corpo/material", present: [/\bcorpo\b|\btransparente\b|\bsextavad[oa]\b|\bplastic[oa]\b|\bresina\b/], suggestion: "Informar características do corpo (ex.: plástico transparente, com tampa e respiro)." },
    ],
    usualUnits: ["UN", "CX"],
  },
  {
    category: "Lápis/borracha/apontador",
    match: /\blapis\b|\bborracha\b|\bapontador\b|\blapiseira\b/,
    attributes: [
      { label: "especificação técnica (graduação/composição)", present: [/\bhb\b|\b2b\b|\bn[ºo°]?\s*2\b|\bgrafite\b|\batoxic[oa]\b|\bvinil\b|\bdeposito\b|\d+[.,]\d+\s*mm/], suggestion: "Informar graduação/composição (ex.: grafite nº 2/HB; borracha atóxica)." },
    ],
    usualUnits: ["UN", "CX"],
  },
  {
    category: "Grampeador/grampos/clipes",
    match: /\bgrampeador\b|\bgrampo|\bclipe|\bclips\b|\bperfurador\b/,
    attributes: [
      { label: "capacidade/tamanho", present: [/\d+\s*folhas\b|\b\d+\s*\/\s*\d+\b|\bn[ºo°]?\s*\d+\b|\bnumero\s*\d+\b/], suggestion: "Informar a capacidade (nº de folhas) ou o tamanho/numeração (ex.: grampo 26/6; clipe nº 2/0)." },
      { label: "material/acabamento", present: [/\bmetal|\baco\b|\bgalvanizad|\bniquelad|\bplastic/], suggestion: "Informar o material e o acabamento (ex.: aço galvanizado)." },
    ],
  },
  {
    category: "Envelope/pasta/arquivo",
    match: /\benvelope\b|\bpasta\b|\barquivo morto\b|\bcaixa arquivo\b|\bfichario\b/,
    attributes: [
      { label: "dimensões", present: [DIM, /\boficio\b|\ba4\b|\bcarta\b/], suggestion: "Informar as dimensões (ex.: 240 x 340 mm) ou o formato compatível." },
      { label: "material/gramatura", present: [/\bkraft\b|\bpapel\b|\bpapelao\b|\bpolipropileno\b|\bplastic|\d+\s*g\s*\/?\s*m/], suggestion: "Informar o material e, se papel, a gramatura." },
    ],
  },
  {
    category: "Fita adesiva/cola",
    match: /\bfita\b|\bcola\b|\badesiv/,
    attributes: [
      { label: "dimensões/volume", present: [DIM, /\d+\s*(?:g|ml|gramas)\b/], suggestion: "Informar largura x comprimento (fita) ou peso/volume (cola)." },
      { label: "tipo", present: [/\btransparente\b|\bcrepe\b|\bdupla face\b|\bbranca\b|\bbastao\b|\bliquida\b|\bisolante\b/], suggestion: "Informar o tipo (ex.: transparente, crepe, dupla face; cola branca/bastão)." },
    ],
  },
  {
    category: "Suprimento de impressão",
    match: /\btoner\b|\bcartucho\b|\bcilindro\b|\bfita de impressora\b|\btinta para impressora\b/,
    attributes: [
      { label: "equipamento compatível", present: [/\bcompativel\b|\bpara (?:impressora|multifuncional)\b|\bmodelo\b/], suggestion: "Informar o(s) equipamento(s) em que será utilizado (modelo da impressora)." },
      { label: "rendimento", present: [/\brendimento\b|\b\d+[.\s]?\d*\s*(?:paginas|copias|folhas)\b/], suggestion: "Informar o rendimento mínimo (nº de páginas, norma ISO/IEC 19752 ou 19798)." },
    ],
    extra: ["Admitir produto compatível/remanufaturado com desempenho equivalente, salvo justificativa técnica (exigir apenas \"original\" restringe a competição)."],
  },
  {
    category: "Produto de limpeza/higiene",
    match: /\bdetergente\b|\bdesinfetante\b|\bsabao\b|\bsabonete\b|\balcool\b|\bagua sanitaria\b|\bpapel higienico\b|\bpapel toalha\b|\blimpador\b|\bcera\b|\blustra[- ]moveis\b|\bsaco (?:de|para) lixo\b|\bsacos? de lixo\b|\bhipoclorito\b|\bmultiuso\b/,
    attributes: [
      { label: "volume/peso/embalagem", present: [/\d+\s*(?:ml|l|litros?|g|kg|metros|m)\b|\bfardo\b|\bpacote\b|\bgalao\b/], suggestion: "Informar volume/peso por embalagem (ex.: frasco de 500 ml; fardo com 64 rolos de 30 m)." },
      { label: "composição/concentração/regularidade sanitária", present: [/\banvisa\b|\bnotificad|\bregistr|\bconcentra|\b\d+\s*%|\bfolha dupla\b|\bneutro\b/], suggestion: "Informar composição/concentração e exigir produto regularizado na ANVISA, quando aplicável." },
    ],
  },
  {
    category: "Utensílio de limpeza",
    match: /\bvassoura\b|\brodo\b|\bpano de chao\b|\bflanela\b|\besponja\b|\bbalde\b|\bluva\b|\bpa de lixo\b|\blixeira\b|\bescova\b/,
    attributes: [
      { label: "material", present: [/\bplastic|\bnylon\b|\bpolipropileno\b|\balgodao\b|\bborracha\b|\blatex\b|\bnitrilica\b|\bmadeira\b|\baco\b|\bfibra\b/], suggestion: "Informar o material (ex.: cerdas de nylon, cabo de madeira/plástico; luva de látex/nitrílica)." },
      { label: "dimensões/capacidade/tamanho", present: [DIM, /\d+\s*(?:l|litros?|ml)\b|\btamanho\s*(?:p|m|g|gg)\b|\b(?:p|m|g|gg)\b\s*$/], suggestion: "Informar dimensões, capacidade ou tamanho (ex.: balde de 10 L; luva tamanho M)." },
    ],
    usualUnits: ["UN", "PAR", "PCT", "CX"],
  },
  {
    category: "Gênero alimentício",
    match: /\bcafe\b|\bacucar\b|\barroz\b|\bfeijao\b|\bleite\b|\bbiscoito\b|\bagua mineral\b|\boleo de soja\b|\bfarinha\b/,
    attributes: [
      { label: "peso/volume por embalagem", present: [/\d+\s*(?:g|kg|ml|l|litros?)\b/], suggestion: "Informar peso/volume por embalagem (ex.: pacote de 500 g)." },
      { label: "tipo/classificação", present: [/\btipo\b|\bclasse\b|\btorrado\b|\bmoido\b|\bcristal\b|\brefinado\b|\bintegral\b|\bselo\b/], suggestion: "Informar tipo/classificação (ex.: café torrado e moído, com selo de pureza)." },
    ],
    extra: ["Exigir prazo de validade mínimo na entrega (ex.: 2/3 do prazo total) — recomendação a confirmar."],
  },
  // PROMPT 14 (Frente D) — granularidade por PRODUTO. A antiga categoria única "Equipamento de informática" pedia
  // processador/memória/armazenamento/tela para um MOUSE. Cada subcategoria agora traz só os atributos que tornam
  // AQUELE produto objetivamente julgável; os valores são sempre sugestões "a confirmar" (nunca fato da Administração).
  {
    category: "Computador/notebook",
    match: /\bcomputador\b|\bnotebook\b|\blaptop\b|\bdesktop\b|\bestacao de trabalho\b|\bcomputador portatil\b|\ball[- ]in[- ]one\b/,
    attributes: [
      { label: "processador (desempenho mínimo)", present: [/\bghz\b|\bnucleos\b|\bcores?\b|\bthreads?\b|\bprocessador\b[^,.;]*\d|\bpassmark\b|\bbenchmark\b/], suggestion: "Informar o desempenho mínimo do processador por índice de referência (ex.: pontuação mínima em benchmark público) — sem indicar fabricante." },
      { label: "memória RAM", present: [/\d+\s*gb\b[^,.;]*\b(?:ram|memoria|ddr\d?)\b|\b(?:ram|memoria)\b[^,.;]*\d+\s*gb\b/], suggestion: "Informar a memória RAM mínima (ex.: [definir: memória (usual 8 GB ou 16 GB)])." },
      { label: "armazenamento", present: [/\bssd\b|\bhd\b|\bnvme\b|\b\d+\s*(?:gb|tb)\b[^,.;]*\b(?:armazenamento|disco)\b|\barmazenamento\b[^,.;]*\d/], suggestion: "Informar tipo e capacidade mínima de armazenamento (ex.: SSD [definir: capacidade (usual 256 GB)])." },
      { label: "tela (notebook)", present: [/\bpolegadas\b|\d+(?:[.,]\d+)?\s*(?:"|pol)\b|\btela\b[^,.;]*\d|\bdesktop\b|\bcomputador\b(?![^,.;]*\bportatil\b)/], suggestion: "Informar tamanho e resolução mínimos da tela (ex.: [definir: tela (usual 14\" Full HD)])." },
      { label: "sistema operacional/licenciamento", present: [/\bsistema operacional\b|\bwindows\b|\blinux\b|\blicenca\b|\bsem sistema\b/], suggestion: "Informar se acompanha sistema operacional licenciado (e qual exigência funcional) ou se o fornecimento é sem SO." },
      { label: "garantia/assistência", present: [/\bgarantia\b|\bassistencia\b/], suggestion: "Informar prazo de garantia e condições de assistência técnica (on-site ou balcão)." },
    ],
    usualUnits: ["UN"],
    extra: ["Especificar por desempenho, não por marca/modelo; marca só como referência com \"ou equivalente\" e justificativa (art. 41, I)."],
  },
  {
    category: "Monitor de vídeo",
    match: /\bmonitor\b/,
    attributes: [
      { label: "tamanho da tela", present: [/\bpolegadas\b|\d+(?:[.,]\d+)?\s*(?:"|pol)\b/], suggestion: "Informar o tamanho da tela (ex.: [definir: tamanho (usual 23,8\" a 24\")])." },
      { label: "resolução", present: [/\bfull ?hd\b|\bfhd\b|\b\d{3,4}\s*x\s*\d{3,4}\b|\b4k\b|\bqhd\b|\bresolucao\b/], suggestion: "Informar a resolução mínima (ex.: Full HD 1920 x 1080)." },
      { label: "conexões de vídeo", present: [/\bhdmi\b|\bdisplayport\b|\bvga\b|\bdvi\b|\busb-?c\b/], suggestion: "Informar as entradas de vídeo compatíveis com os computadores do órgão (ex.: HDMI e/ou DisplayPort)." },
      { label: "garantia", present: [/\bgarantia\b/], suggestion: "Informar o prazo de garantia." },
    ],
    usualUnits: ["UN"],
  },
  {
    category: "Impressora/multifuncional",
    match: /\bimpressora\b|\bmultifuncional\b|\bscanner\b/,
    attributes: [
      { label: "tecnologia de impressão", present: [/\blaser\b|\bjato de tinta\b|\btanque\b|\bled\b|\bmonocromatic|\bcolorid/], suggestion: "Informar a tecnologia e se é monocromática ou colorida." },
      { label: "velocidade", present: [/\bppm\b|\bpaginas por minuto\b/], suggestion: "Informar a velocidade mínima (páginas por minuto)." },
      { label: "conectividade/funções", present: [/\busb\b|\brede\b|\bethernet\b|\bwi-?fi\b|\bduplex\b|\bdigitaliza/], suggestion: "Informar conectividade (USB/rede/Wi-Fi) e funções (duplex, digitalização)." },
    ],
    usualUnits: ["UN"],
  },
  {
    category: "Periférico (mouse/teclado)",
    match: /\bmouse\b|\bteclado\b|\bmousepad\b|\bwebcam\b|\bheadset\b|\bfone de ouvido\b/,
    attributes: [
      { label: "conexão", present: [/\busb\b|\bsem fio\b|\bwireless\b|\bbluetooth\b|\bps\/?2\b|\bcom fio\b/], suggestion: "Informar o tipo de conexão (ex.: USB com fio, ou sem fio)." },
      { label: "sensor/layout", present: [/\boptico\b|\blaser\b|\bdpi\b|\babnt2?\b|\blayout\b|\bteclas\b/], suggestion: "Informar o tipo de sensor e a resolução (mouse: óptico, [definir: resolução (usual 1000 dpi)]) ou o layout (teclado: ABNT2)." },
      { label: "ergonomia/compatibilidade", present: [/\bambidestr|\bergonom|\bcompativel\b|\bplug and play\b|\bbotoes\b|\bscroll\b/], suggestion: "Informar características de uso (ex.: ambidestro, botão de rolagem, plug and play)." },
    ],
    usualUnits: ["UN"],
  },
  {
    category: "Nobreak/estabilizador",
    match: /\bnobreak\b|\bno-break\b|\bestabilizador\b/,
    attributes: [
      { label: "potência", present: [/\bva\b|\bwatts?\b|\b\d+\s*w\b/], suggestion: "Informar a potência mínima (VA/W) compatível com os equipamentos atendidos." },
      { label: "tensão/tomadas", present: [/\bbivolt\b|\b(?:110|115|127|220)\s*v\b|\btomadas?\b/], suggestion: "Informar tensão de entrada/saída e número de tomadas (padrão NBR 14136)." },
    ],
    usualUnits: ["UN"],
  },
  {
    category: "Mobiliário",
    match: /\bcadeira\b|\bmesa\b|\barmario\b|\bestante\b|\bgaveteiro\b|\bpoltrona\b/,
    attributes: [
      { label: "dimensões", present: [DIM], suggestion: "Informar as dimensões (L x P x A)." },
      { label: "material/acabamento/norma", present: [/\bmdp\b|\bmdf\b|\baco\b|\bmadeira\b|\btecido\b|\bnbr\b|\bergonom/], suggestion: "Informar material/acabamento e, se aplicável, norma ABNT (ex.: NBR 13962 para cadeiras)." },
    ],
  },
];

const VAGUE_TERMS: ReadonlyArray<{ re: RegExp; term: string }> = [
  { re: /\bde (?:boa|otima|excelente) qualidade\b/, term: "de boa qualidade" },
  { re: /\bprimeira linha\b/, term: "primeira linha" },
  { re: /\bpadrao de mercado\b/, term: "padrão de mercado" },
  { re: /\bdiversos\b|\bvariados\b|\bdiversas\b/, term: "diversos/variados" },
  { re: /\betc\.?\b/, term: "etc." },
  { re: /\bsimilar\b(?!\s*ou)/, term: "similar (sem critério de equivalência)" },
];

const RESTRICTION_RULES: ReadonlyArray<{ re: RegExp; message: string; suggestion: string; severity: SpecFindingSeverity }> = [
  {
    re: /\bmarca\b(?![^.]*\b(?:ou equivalente|ou similar|de referencia|referencial)\b)/,
    message: "Indicação de marca sem a expressão \"ou equivalente\"/\"de referência\".",
    suggestion: "Indicar marca apenas como referência, com \"ou equivalente\", e justificar tecnicamente (art. 41, I, Lei 14.133/2021).",
    severity: "alta",
  },
  {
    re: /\bexclusiv[oa]s?\b|\bunico fabricante\b/,
    message: "Termo de exclusividade pode restringir a competição.",
    suggestion: "Remover a exclusividade ou fundamentar a inviabilidade de competição (art. 74) — decisão humana.",
    severity: "alta",
  },
  {
    re: /\boriginal(?:\s+do\s+fabricante)?\b/,
    message: "Exigência de produto \"original\" pode restringir a competição.",
    suggestion: "Admitir produto compatível com desempenho equivalente, salvo justificativa técnica registrada.",
    severity: "media",
  },
  {
    re: /\b[a-z]{1,4}[-\s]?\d{2,5}[a-z]{0,3}\b(?=.*\b(?:modelo|ref|referencia)\b)|\bmodelo\s+[a-z0-9-]{3,}\b/,
    message: "Possível indicação de modelo específico.",
    suggestion: "Descrever as características necessárias em vez do modelo; se mantido, como referência \"ou equivalente\".",
    severity: "media",
  },
];

const STOPWORDS = new Set(["de", "da", "do", "das", "dos", "e", "para", "com", "em", "a", "o", "as", "os", "tipo", "um", "uma"]);

/**
 * Análise técnica determinística da especificação de um item. Funciona SEM preço e SEM Pesquisa: a ausência de
 * cotações limita apenas a análise financeira. Não decide nada; o resultado é recomendação técnica.
 */
export function analyzeItemSpecification(p: { description: string; unit?: string | null }): ItemSpecificationAnalysis {
  const raw = (p.description ?? "").replace(/\s+/g, " ").trim();
  const norm = normalizeDescription(raw);
  const findings: SpecFinding[] = [];
  const suggested: string[] = [];
  const words = norm.split(/[\s,;:/()-]+/).filter((w) => w.length > 1 && !STOPWORDS.has(w));

  if (words.length < 3) {
    findings.push({
      kind: "too_short", severity: "alta",
      message: "Descrição muito sucinta para julgamento objetivo das propostas.",
      suggestion: "Acrescentar as características essenciais (material, dimensões, capacidade, embalagem) necessárias à necessidade.",
    });
  }

  const rule = CATEGORY_RULES.find((r) => r.match.test(norm)) ?? null;
  let missing = 0;
  const presentAttributes: string[] = [];
  if (rule) {
    for (const a of rule.attributes) {
      if (a.present.some((re) => re.test(norm))) { presentAttributes.push(a.label); continue; }
      missing++;
      findings.push({ kind: "missing_attribute", severity: "media", message: `Atributo não informado: ${a.label}.`, suggestion: a.suggestion });
      suggested.push(a.suggestion);
    }
    if (rule.usualUnits && p.unit) {
      const u = canonicalUnit(p.unit);
      if (!rule.usualUnits.includes(u)) {
        findings.push({
          kind: "unit", severity: "baixa",
          message: `Unidade de fornecimento "${p.unit}" pouco usual para ${rule.category.toLowerCase()}.`,
          suggestion: `Conferir a unidade (usuais: ${rule.usualUnits.join(", ")}) — a unidade deve corresponder à embalagem cotada.`,
        });
      }
    }
    for (const e of rule.extra ?? []) suggested.push(e);
  } else if (!/\d/.test(norm)) {
    findings.push({
      kind: "missing_attribute", severity: "media",
      message: "Nenhuma característica mensurável (dimensão, capacidade, volume, desempenho) informada.",
      suggestion: "Informar ao menos uma característica mensurável que permita aferir a conformidade no recebimento.",
    });
    suggested.push("Informar características mensuráveis e critérios de aceitação no recebimento.");
    missing++;
  }

  for (const v of VAGUE_TERMS) {
    if (v.re.test(norm)) {
      findings.push({
        kind: "vague_term", severity: "media",
        message: `Termo subjetivo: "${v.term}".`,
        suggestion: "Substituir por característica objetiva e verificável (art. 40, § 1º, I).",
      });
    }
  }
  for (const r of RESTRICTION_RULES) {
    if (r.re.test(norm)) findings.push({ kind: "possible_restriction", severity: r.severity, message: r.message, suggestion: r.suggestion });
  }

  const severe = findings.some((f) => f.severity === "alta");
  const completeness: SpecCompleteness = severe || missing >= 2 ? "insuficiente" : findings.length > 0 ? "incompleta" : "adequada";
  return { category: rule?.category ?? null, completeness, findings, suggestedRequirements: [...new Set(suggested)], presentAttributes, nature: "recomendacao_tecnica" };
}

/** Especificações sugeridas (lista textual persistida em `intelligent_items.specifications`) a partir da análise. */
export function specificationSuggestions(analysis: ItemSpecificationAnalysis): string[] {
  const base = analysis.suggestedRequirements.length > 0
    ? analysis.suggestedRequirements
    : ["A descrição apresenta as características essenciais; confirmar critérios de aceitação no recebimento."];
  return [...base, "Evitar excesso de especificação que restrinja a competitividade (art. 9º, I, a, Lei 14.133/2021)."];
}

/**
 * Guarda da proposta de descrição aprimorada (IA): números novos, marcas e termos de exclusividade NÃO podem entrar
 * como fato. Devolve os alertas para a tela de comparação (a pessoa decide).
 */
export function reviewImprovedDescription(original: string, proposed: string): string[] {
  const alerts: string[] = [];
  const nums = (s: string) => new Set((normalizeDescription(s).match(/\d+(?:[.,]\d+)?/g) ?? []).map((n) => n.replace(",", ".")));
  const before = nums(original);
  const novel = [...nums(proposed)].filter((n) => !before.has(n));
  if (novel.length > 0) alerts.push(`Valores numéricos que não estavam na descrição original: ${novel.join(", ")} — confirme cada um com a área demandante.`);
  const np = normalizeDescription(proposed);
  if (/\bmarca\b/.test(np) && !/\bmarca\b/.test(normalizeDescription(original))) alerts.push("A proposta menciona marca — indicação de marca exige justificativa (art. 41, I).");
  if (/\bexclusiv/.test(np)) alerts.push("A proposta contém termo de exclusividade — remova ou fundamente.");
  if (/\[(?:definir|informar|revisar)[^\]]*\]/i.test(proposed)) alerts.push("A proposta contém campos a definir — complete-os antes de aplicar ou aplique e complete depois.");
  return alerts;
}
