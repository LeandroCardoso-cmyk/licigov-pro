/**
 * EXP-V21 (E) — casos SINTÉTICOS de curadoria do Tira Dúvidas (docs/architecture/TIRA_DUVIDAS_KNOWLEDGE_CURATION.md).
 *
 * Medem a RECUPERAÇÃO de fontes e as ressalvas determinísticas sobre o acervo real, com provider espião. Não medem a qualidade jurídica
 * da redação de uma IA real, e o gabarito ainda depende de validação do Owner.
 */
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { setActiveProvider } from "../../_core/ai/providerAdapter";
import { InMemoryConversationRepository, setConversationRepository } from "../../services/assistantConversationRepository";
import { sendMessage } from "../../services/assistantConversationService";
import { InMemoryConsultationRepository, resetConsultationRepository, setConsultationRepository } from "../../services/institutionalConsultationRepository";
import { setInstitutionalProfileResolverForTests } from "../../services/institutionalConsultationService";
import { spyProvider, type SpyProvider } from "../helpers/assistantFixtures";

let ai: SpyProvider;
let n = 0;
const ask = async (message: string, conversationId?: string) => sendMessage({ owner: { organizationId: 910_050, userId: 1 }, message, clientKey: `caso-sintetico-${++n}-0000000`, correlationId: `k-${n}`, conversationId });

beforeEach(() => {
  const repo = new InMemoryConsultationRepository();
  setConsultationRepository(repo);
  setConversationRepository(new InMemoryConversationRepository(repo));
  setInstitutionalProfileResolverForTests(async () => ({ state: "PR", municipality: "Município Sintético" }));
  ai = spyProvider("Resposta sintética.");
  setActiveProvider(ai);
});
afterAll(() => { setActiveProvider(null); setConversationRepository(null); resetConsultationRepository(); setInstitutionalProfileResolverForTests(null); });

describe("casos de recuperação", () => {
  it.each([
    ["TD-01", ["Quando é cabível a dispensa de licitação por valor?"], /Art\. 75/],
    ["TD-02", ["Quando é cabível a dispensa de licitação por valor?", "E se for uma obra?"], /Art\. 75/],
    ["TD-03", ["Quando é inexigível a licitação?"], /Art\. 74/],
    ["TD-04", ["Quais são as modalidades de licitação da Lei 14.133?"], /Art\. 28/],
    ["TD-05", ["O que diz o Prejulgado nº 27?"], /Prejulgado/],
    ["TD-06", ["Como funciona o Sistema de Registro de Preços?"], /11\.462|14\.133/],
  ] as const)("%s", async (_id, messages, expected) => {
    let r = await ask(messages[0]);
    for (const m of messages.slice(1)) r = await ask(m, r.conversation.id);
    expect(r.turn.sources.map((s) => `${s.title} ${s.citation}`).join("\n")).toMatch(expected);
  });

  it("TD-07 — valor do texto da lei sai com aviso de atualização anual", async () => {
    ai.reply = "O limite do texto da lei é R$ 50.000,00 para outros serviços e compras.";
    const { turn } = await ask("Quando é cabível a dispensa de licitação por valor?");
    expect(turn.limitations.join(" ")).toContain("atualizados todo ano por ato do Poder Executivo federal");
  });

  it("TD-08 — norma municipal de outro município não aparece", async () => {
    const { turn } = await ask("Como funciona o tratamento diferenciado para microempresa no meu município?");
    expect(turn.sources.some((s) => s.jurisdiction === "municipal")).toBe(false);
  });
});
