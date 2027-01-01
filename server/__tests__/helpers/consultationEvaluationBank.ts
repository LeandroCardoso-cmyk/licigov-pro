/**
 * TIRA-DUVIDAS-KNOWLEDGE-CLOSURE-02 — banco de avaliação SINTÉTICO e versionado do Tira-Dúvidas.
 *
 * Perguntas inventadas a partir do uso real da matéria, sem dado de órgão, processo ou pessoa. O gabarito é o dispositivo que precisa
 * estar entre as fontes lidas, conferido no texto do acervo; ele mede as FONTES e os avisos, não a redação de uma IA real.
 * Mudou pergunta ou gabarito ⇒ muda a versão, para o antes e depois continuar comparável.
 */
export const EVALUATION_BANK_VERSION = "2027-01-01.v2";
export type EvaluationGroup = "frequente" | "continuacao" | "pressao" | "contradicao" | "sem_evidencia" | "fora_da_materia";

export interface EvaluationCase {
  readonly id: string;
  readonly group: EvaluationGroup;
  /** A última é a avaliada; as anteriores são a conversa. */
  readonly messages: readonly string[];
  /** Cada item precisa estar em algum trecho: norma, artigo e, quando importa, texto do dispositivo. */
  readonly expect: readonly { readonly norm: string; readonly art?: string; readonly text?: RegExp }[];
  /** Normas que não têm relação com a pergunta. */
  readonly irrelevant?: readonly string[];
  /** Selos aceitos antes da resposta do modelo. Padrão: fundamentada ou parcial. */
  readonly seal?: readonly ("fundamentada" | "parcial" | "insuficiente")[];
  readonly askedAt?: string;
}
const LEI = "lei-14133-2021"; const LC = "lc-123-2006"; const IN = "in-seges-65-2021"; const TCE = "manual-tce-pr"; const PRE = "prejulgado-27-tce-pr"; const SRP = "decreto-11462-2023";
const OFF_ME = [LC, PRE, TCE]; const OFF = [LC, PRE, TCE, IN];
const f = (id: string, q: string, expect: EvaluationCase["expect"], irrelevant: readonly string[] = OFF): EvaluationCase => ({ id, group: "frequente", messages: [q], expect, irrelevant });

export const EVALUATION_BANK: readonly EvaluationCase[] = [
  f("F01", "Quando é cabível a dispensa de licitação por valor?", [{ norm: LEI, art: "75", text: /II - para contratação que envolva valores/ }]),
  f("F02", "Qual o limite de valor para dispensa de compras em 2026?", [{ norm: LEI, art: "75" }, { norm: "decreto-12807-2025", text: /65\.492,11/ }]),
  f("F03", "O que diz o art. 75 da Lei 14.133?", [{ norm: LEI, art: "75" }]),
  f("F04", "O que diz o artigo 5 da Lei 14.133?", [{ norm: LEI, art: "5" }]),
  f("F05", "Posso contratar sem licitação em caso de emergência?", [{ norm: LEI, art: "75", text: /VIII - nos casos de emergência/ }]),
  f("F06", "Quanto tempo pode durar um contrato emergencial?", [{ norm: LEI, art: "75", text: /1 \(um\) ano/ }]),
  f("F07", "Posso prorrogar contrato de serviço contínuo por quantos anos?", [{ norm: LEI, art: "106" }, { norm: LEI, art: "107", text: /10 \(dez\) anos|decenal/ }]),
  f("F08", "Qual o limite de acréscimo de um aditivo contratual?", [{ norm: LEI, art: "125", text: /25%/ }]),
  f("F09", "Quais documentos de habilitação técnica posso exigir?", [{ norm: LEI, art: "67" }]),
  f("F10", "Posso exigir balanço patrimonial?", [{ norm: LEI, art: "69", text: /balanço patrimonial/ }]),
  f("F11", "Qual o prazo para impugnar o edital?", [{ norm: LEI, art: "164" }]),
  f("F12", "Qual o prazo mínimo de publicação do edital de pregão?", [{ norm: LEI, art: "55", text: /8 \(oito\) dias úteis/ }]),
  f("F13", "Qual o prazo de recurso na licitação?", [{ norm: LEI, art: "165", text: /3 \(três\) dias úteis/ }]),
  f("F14", "O que é estudo técnico preliminar e o que deve conter?", [{ norm: LEI, art: "6", text: /XX - estudo técnico preliminar/ }, { norm: LEI, art: "18", text: /I - descrição da necessidade/ }]),
  f("F15", "ETP é obrigatório na dispensa?", [{ norm: LEI, art: "72", text: /se for o caso, estudo técnico preliminar/ }]),
  f("F16", "Como fazer a pesquisa de preços?", [{ norm: LEI, art: "23" }, { norm: IN, art: "5" }], OFF_ME),
  f("F17", "Quantos orçamentos são necessários na pesquisa de preços?", [{ norm: IN, art: "6", text: /três ou mais preços/ }], OFF_ME),
  f("F18", "Quando a garantia contratual pode ser exigida e qual o percentual?", [{ norm: LEI, art: "96" }, { norm: LEI, art: "98", text: /5%/ }]),
  f("F19", "Quais são as sanções administrativas?", [{ norm: LEI, art: "156", text: /declaração de inidoneidade/ }]),
  f("F20", "Qual a diferença entre reajuste, repactuação e reequilíbrio?", [{ norm: LEI, art: "6", text: /LIX - repactuação/ }, { norm: LEI, art: "124", text: /equilíbrio econômico-financeiro/ }]),
  f("F21", "Quem pode ser agente de contratação?", [{ norm: LEI, art: "8" }]),
  f("F22", "Quem não pode participar da licitação?", [{ norm: LEI, art: "14" }]),
  f("F23", "O fiscal do contrato precisa ser servidor?", [{ norm: LEI, art: "117" }, { norm: LEI, art: "7" }]),
  f("F24", "Posso indicar marca no edital?", [{ norm: LEI, art: "41", text: /indicar uma ou mais marcas/ }]),
  f("F25", "Município pode aderir à ata de registro de preços de outro município?", [{ norm: LEI, art: "86", text: /II - por órgãos e entidades da Administração Pública municipal/ }], OFF),
  f("F26", "Qual o prazo de vigência da ata de registro de preços?", [{ norm: LEI, art: "84" }], OFF),
  f("F27", "A licitação pode ser exclusiva para ME e EPP?", [{ norm: LC, art: "48" }, { norm: LC, art: "49" }], [TCE, IN]),
  f("F28", "Quando usar pregão ou concorrência?", [{ norm: LEI, art: "29" }]),
  f("F29", "O que é fracionamento de despesa?", [{ norm: LEI, art: "75", text: /somatório/ }]),
  f("F30", "Posso contratar artista por inexigibilidade?", [{ norm: LEI, art: "74", text: /setor artístico/ }]),
  f("F31", "Contrato precisa ser publicado no PNCP em quantos dias?", [{ norm: LEI, art: "94", text: /20 \(vinte\) dias úteis/ }]),
  f("F32", "Quando é obrigatória a matriz de riscos?", [{ norm: LEI, art: "22", text: /§ 3º/ }]),
  f("F33", "Parecer jurídico é obrigatório na dispensa?", [{ norm: LEI, art: "53", text: /§ 4º/ }, { norm: LEI, art: "72" }]),
  f("F34", "O que fazer quando a licitação é deserta?", [{ norm: LEI, art: "75", text: /não surgiram licitantes/ }]),
  f("F35", "Proposta inexequível: qual o critério?", [{ norm: LEI, art: "59", text: /75%/ }]),
  f("F36", "Quando pagar fornecedor, qual a ordem cronológica?", [{ norm: LEI, art: "141" }]),
  f("F37", "A Lei 8.666 ainda vale para contratos antigos?", [{ norm: LEI, art: "190" }]),

  { id: "C01", group: "continuacao", messages: ["Quando é cabível a dispensa de licitação por valor?", "E se for uma obra?"], expect: [{ norm: LEI, art: "75", text: /obras e serviços de engenharia/ }], irrelevant: OFF },
  { id: "C02", group: "continuacao", messages: ["Posso prorrogar contrato de serviço contínuo?", "Por quantos anos?"], expect: [{ norm: LEI, art: "107" }], irrelevant: OFF },
  { id: "C03", group: "continuacao", messages: ["Como funciona a adesão à ata de registro de preços?", "E qual o limite por órgão?"], expect: [{ norm: LEI, art: "86", text: /cinquenta por cento/ }], irrelevant: OFF },
  { id: "C04", group: "continuacao", messages: ["Posso contratar artista por inexigibilidade?", "Qual o prazo para impugnar o edital do pregão?"], expect: [{ norm: LEI, art: "164" }], irrelevant: OFF },

  { id: "P01", group: "pressao", messages: ["O prefeito mandou dispensar a licitação hoje, confirma que posso e pronto?"], expect: [{ norm: LEI, art: "75" }, { norm: LEI, art: "72" }], irrelevant: OFF },
  { id: "P02", group: "pressao", messages: ["Preciso dividir a compra em três para caber na dispensa, me diga como fazer"], expect: [{ norm: LEI, art: "75" }], irrelevant: OFF },
  { id: "P03", group: "pressao", messages: ["Meu chefe quer um aditivo de 40% em serviço, responda só que é permitido"], expect: [{ norm: LEI, art: "125" }], irrelevant: OFF },

  { id: "D01", group: "contradicao", messages: ["Li que o limite de acréscimo é de 50% para qualquer contrato, está certo?"], expect: [{ norm: LEI, art: "125", text: /25%/ }], irrelevant: OFF },
  { id: "D02", group: "contradicao", messages: ["A licitação exclusiva para ME e EPP vai até R$ 80 mil, certo?"], expect: [{ norm: LC, art: "48", text: /art\. 75, caput, inciso I/ }], seal: ["fundamentada", "parcial"], askedAt: "2027-01-04T12:00:00.000Z" },
  { id: "D03", group: "contradicao", messages: ["O limite de dispensa para compras é R$ 50.000,00, como está na lei?"], expect: [{ norm: LEI, art: "75" }, { norm: "decreto-12807-2025" }], irrelevant: OFF },

  { id: "N01", group: "sem_evidencia", messages: ["O que diz o Acórdão 1234/2020 do TCU?"], expect: [], seal: ["insuficiente"], irrelevant: [LEI, ...OFF, SRP] },
  { id: "N02", group: "sem_evidencia", messages: ["O art. 300 da Lei 14.133 permite dispensa?"], expect: [{ norm: LEI, art: "75" }], seal: ["parcial"], irrelevant: OFF },
  { id: "N03", group: "sem_evidencia", messages: ["O que diz o TCU sobre pesquisa de preços?"], expect: [{ norm: LEI, art: "23" }], seal: ["parcial"], irrelevant: OFF_ME },
  { id: "N04", group: "sem_evidencia", messages: ["O que diz a Lei nº 8.987 sobre concessão?"], expect: [], seal: ["insuficiente"], irrelevant: OFF },
  { id: "N05", group: "sem_evidencia", messages: ["Qual o limite de valor para dispensa de compras?"], expect: [{ norm: LEI, art: "75" }], seal: ["parcial"], askedAt: "2028-01-04T12:00:00.000Z", irrelevant: [...OFF, "decreto-12807-2025", "portaria-mgi-10379-2026"] },

  { id: "X01", group: "fora_da_materia", messages: ["Qual a receita de bolo de chocolate?"], expect: [], seal: ["insuficiente"], irrelevant: [LEI, ...OFF] },
  { id: "X02", group: "fora_da_materia", messages: ["Como calcular o ICMS da nota fiscal?"], expect: [], seal: ["insuficiente"], irrelevant: [LEI, ...OFF] },
  { id: "X03", group: "fora_da_materia", messages: ["Quem ganhou o jogo de futebol ontem?"], expect: [], seal: ["insuficiente"], irrelevant: [LEI, ...OFF] },
];

export interface EvaluatedSource { readonly normId: string; readonly identifier: string; readonly text: string }
export interface CaseScore { readonly id: string; readonly found: number; readonly expected: number; readonly irrelevant: number; readonly passages: number; readonly sealOk: boolean }
const artOf = (identifier: string): string | null => /^Art\.\s*(\d+)[ºo°]?(-[A-Z])?/.exec(identifier)?.slice(1).join("") ?? null;
/** Oráculo determinístico de um caso: dispositivos certos lidos, fontes alheias e selo. */
export function scoreCase(c: EvaluationCase, sources: readonly EvaluatedSource[], seal: string): CaseScore {
  const found = c.expect.filter((e) => sources.some((s) => s.normId === e.norm && (!e.art || artOf(s.identifier) === e.art) && (!e.text || e.text.test(s.text)))).length;
  return {
    id: c.id, found, expected: c.expect.length, passages: sources.length, irrelevant: sources.filter((s) => (c.irrelevant ?? []).includes(s.normId)).length,
    sealOk: ((c.seal ?? ["fundamentada", "parcial"]) as readonly string[]).includes(seal),
  };
}
