/**
 * LICIGOV-FAST MINUTA ASSISTIDA 01 — IA SIMULADA das suítes: provider falso ligado ao Provider Adapter real (engine, política, orçamento e
 * proveniência continuam os do produto; nenhuma chamada externa). Responde só os campos pedidos, com as respostas sintéticas de `ASSISTED_ANSWERS`.
 */
import type { AIGenerateOptions, AIProvider } from "../../_core/ai/types";
import { DELIVERY_FORM, DELIVERY_PLACE, DELIVERY_TERM, MATERIAL, MEMORY, PERSON, PERSON_ROLE, QUANTITY, REASON, UNIT, type AssistedKind } from "./minutaAssistidaFixture";

export interface FakeAnswer { readonly valor: string; readonly evidencia: string }
const REASON_LINE = `A aquisição tem por finalidade ${REASON}.`;
const DELIVERY_LINE = `O fornecimento será em ${DELIVERY_FORM}, no prazo de ${DELIVERY_TERM}, no ${DELIVERY_PLACE}.`;
const unit: FakeAnswer = { valor: UNIT, evidencia: `Unidade solicitante: ${UNIT}` };
const quantity: FakeAnswer = { valor: QUANTITY, evidencia: `Solicitamos a aquisição de ${QUANTITY}.` };
const memory: FakeAnswer = { valor: MEMORY, evidencia: `A quantidade foi calculada pelo ${MEMORY}.` };
export const factAnswers = {
  unit, quantity, memory,
  deliveryForm: { valor: DELIVERY_FORM, evidencia: DELIVERY_LINE }, deliveryTerm: { valor: DELIVERY_TERM, evidencia: DELIVERY_LINE },
  deliveryPlace: { valor: DELIVERY_PLACE, evidencia: DELIVERY_LINE }, material: { valor: MATERIAL, evidencia: MATERIAL },
} as const;
export const writing = (valor: string, evidencia = REASON_LINE): FakeAnswer => ({ valor, evidencia });

/** Cada fatia acrescenta as respostas do seu documento. */
export const ASSISTED_ANSWERS: Record<AssistedKind, Record<string, FakeAnswer>> = {
  dfd: {
    "processo.secretariaRequisitante": unit, "dfd.quantidadePreliminar": quantity, "dfd.baseEstimativaQuantidade": memory,
    "dfd.responsavelNome": { valor: PERSON, evidencia: PERSON }, "dfd.responsavelCargo": { valor: PERSON_ROLE, evidencia: PERSON_ROLE },
    "dfd.justificativaNecessidade": writing("A unidade precisa repor o estoque de material de expediente para manter o expediente administrativo em funcionamento."),
    "dfd.interessePublico": writing("A contratação contribui para a continuidade do expediente administrativo e do atendimento prestado à população."),
    "dfd.consequenciasNaoAtendimento": writing("Sem a reposição do estoque, as rotinas administrativas tendem a ficar prejudicadas pela falta de material."),
  },
  etp: {}, pesquisa_precos: {
    "processo.secretariaRequisitante": unit, "processo.quadroItensContratacao": quantity,
    "pesquisaPrecos.analiseEscalaLocal": writing("A entrega única no almoxarifado tende a concentrar o frete e pode reduzir o custo do fornecimento.", DELIVERY_LINE),
  }, tr: {}, edital: {},
};

export function fakeAssistedAi() {
  const calls: AIGenerateOptions[] = [];
  const state: { readonly calls: AIGenerateOptions[]; override: string | null; fail: boolean; extra: Record<string, FakeAnswer> } = { calls, override: null, fail: false, extra: {} };
  const provider: AIProvider = {
    name: "gemini", /* Modelo com tarifa vigente: sem ela o orçamento recusa a chamada. */ modelId: "gemini-3.8-flash", generateText: async () => "",
    generate: async (o) => {
      calls.push(o);
      if (state.fail) throw new Error("falha simulada do provider");
      const schema = JSON.stringify(o.responseSchema ?? {});
      const kind = (Object.keys(ASSISTED_ANSWERS) as AssistedKind[]).find((k) => schema.includes(`${k}_campos`)) ?? "dfd";
      const known = { ...ASSISTED_ANSWERS[kind], ...state.extra };
      const text = state.override ?? JSON.stringify({ propostas: Object.entries(known).filter(([campo]) => schema.includes(`"${campo}"`)).map(([campo, a]) => ({ campo, ...a })) });
      return { text, finishReason: "stop", usage: { inputTokens: 400, outputTokens: 200, totalTokens: 600 } };
    },
  };
  return { state, provider, prompts: () => calls.map((c) => JSON.stringify(c.messages)).join("\n"), reset: () => { calls.length = 0; state.override = null; state.fail = false; state.extra = {}; } };
}
