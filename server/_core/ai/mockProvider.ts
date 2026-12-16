/**
 * RC-3.5 — Mock AI Provider (determinístico).
 *
 * Implementação do contrato AIProvider sem chamadas externas. Usado em testes e
 * como último recurso do Provider Adapter quando nenhum provider real está
 * configurado. Saída determinística (replay-safe) via sha256.
 */

import { createHash } from "crypto";
import type { AIGenerateOptions, AIGenerateResult, AIProvider } from "./types";

function sha256(x: string): string {
  return createHash("sha256").update(x, "utf8").digest("hex");
}

export class MockAIProvider implements AIProvider {
  readonly name = "mock";

  async generateText(prompt: string): Promise<string> {
    return `mock:${sha256(prompt).slice(0, 24)}`;
  }

  async generate(options: AIGenerateOptions): Promise<AIGenerateResult> {
    const joined = options.messages.map((m) => `${m.role}:${m.content}`).join("\n");
    const inputTokens = Math.ceil(joined.length / 4);
    // Structured output determinístico: quando um responseSchema com o formato de AUTORIA
    // (properties.sections.items.properties.key.enum) é solicitado, o mock preenche TODAS as keys
    // canônicas com prosa determinística — assim o caminho de cognição real (provider mock, sem chave)
    // exercita o structured authoring sem depender de rede.
    const structured = tryBuildStructuredFromSchema(options.responseSchema?.schema, joined);
    const text = structured ?? `mock:${sha256(joined).slice(0, 24)}`;
    return {
      text,
      finishReason: "stop",
      usage: { inputTokens, outputTokens: 8, totalTokens: inputTokens + 8 },
    };
  }
}

/** Deriva, de forma determinística, um output estruturado de autoria a partir do responseSchema. */
function tryBuildStructuredFromSchema(schema: Record<string, unknown> | undefined, seed: string): string | null {
  if (!schema) return null;
  const props = (schema as { properties?: Record<string, unknown> }).properties;
  // Contrato documental de parágrafos (ex.: justificativa do DFD — M8-AI-DFD-001): parágrafos de prosa, sem metadados.
  if (props?.paragrafos && props?.lacunas && props?.avisos) {
    const tag = sha256(seed).slice(0, 12).replace(/\d/g, (d) => "ghijklmnop"[Number(d)]);
    return JSON.stringify({
      paragrafos: [
        `A presente demanda decorre da necessidade descrita no objeto do processo, conforme os fatos registrados pela unidade demandante (rascunho determinístico de teste ${tag}).`,
        "A contratação visa assegurar a continuidade e a qualidade dos serviços prestados, cabendo ao servidor revisar e complementar este texto antes da aprovação.",
      ],
      lacunas: [],
      avisos: ["Rascunho gerado pelo provider de teste (mock) — não representa redação real."],
    });
  }
  // Prompt 12 — contrato da SUGESTÃO de justificativa da Contratação Direta (campos do formulário + rationale +
  // pendingFacts). Texto NEUTRO e rotulado como mock: nenhum fato, número, valor ou referência é inventado.
  if (props?.need && props?.legalFoundation && props?.pendingFacts && props?.rationale) {
    const tag = sha256(seed).slice(0, 12).replace(/\d/g, (d) => "ghijklmnop"[Number(d)]);
    const field = (label: string) => `Texto de teste do provider mock para ${label} (${tag}); não representa redação real.`;
    return JSON.stringify({
      need: field("necessidade"), publicInterest: field("interesse público"), motivation: field("motivação"),
      legalFoundation: field("fundamento"), benefits: field("benefícios"), alternatives: field("alternativas"),
      rationale: "Rascunho gerado pelo provider de teste (mock) — não representa análise real.",
      pendingFacts: ["Provider de teste (mock): nenhuma análise real foi produzida."],
    });
  }
  // PROMPT 14 — contrato da proposta de descrição de item (`descricao` + `pendencias`). Texto NEUTRO e rotulado como
  // mock: repete a descrição atual (nenhuma característica inventada) e marca o atributo a definir.
  if (props?.descricao && props?.pendencias) {
    const m = /DESCRIÇÃO ATUAL DO ITEM:\s*([^\n]+)/.exec(seed);
    const base = (m?.[1] ?? "Item").trim().replace(/[.;,\s]+$/, "");
    return JSON.stringify({
      descricao: `${base}, [definir: característica essencial a confirmar pela área demandante].`,
      pendencias: ["Provider de teste (mock): nenhuma especificação real foi produzida."],
    });
  }
  // COGNITIVE-DOCUMENT-FIDELITY-01 — contrato da MINUTA contratual (`clauses` + `pendingFacts` + `rationale`). Texto
  // NEUTRO e rotulado como mock: reaproveita apenas fatos presentes no prompt (objeto, valor e prazo registrados) e marca
  // [REVISAR] o que não está registrado — nenhum fato é inventado.
  if (props?.clauses && props?.pendingFacts && props?.rationale) {
    const fact = (label: string) => new RegExp(`- ${label}:\\s*([^\\n]+)`).exec(seed)?.[1]?.trim() ?? "";
    const object = fact("Objeto");
    const valueLine = fact("Valor registrado");
    const value = /^R\$\s?[\d.,]+/.exec(valueLine)?.[0] ?? null;
    const term = fact("Prazo/vigência informado \\(texto\\)");
    const known = (v: string) => v && !/^NÃO REGISTRAD/.test(v);
    return JSON.stringify({
      clauses: [
        { title: "DO OBJETO", text: `O presente contrato tem por objeto ${known(object) ? object : "[REVISAR: objeto não registrado]"} (texto de teste do provider mock; não representa redação real).` },
        { title: "DO PREÇO E DAS CONDIÇÕES DE PAGAMENTO", text: value ? `O valor do contrato é de ${value}, conforme registrado, pago nas condições a definir [REVISAR: condições de pagamento e dotação orçamentária] (texto de teste do provider mock).` : "O valor do contrato será [REVISAR: valor não registrado] (texto de teste do provider mock)." },
        { title: "DO PRAZO E DA VIGÊNCIA", text: `O prazo do contrato é ${known(term) ? term : "[REVISAR: prazo não registrado]"}, contado na forma a definir [REVISAR: datas de início e término] (texto de teste do provider mock).` },
        { title: "DAS OBRIGAÇÕES DAS PARTES", text: "As partes cumprirão as obrigações definidas no instrumento convocatório e na proposta [REVISAR: obrigações específicas] (texto de teste do provider mock)." },
      ],
      pendingFacts: ["Provider de teste (mock): nenhuma redação real foi produzida."],
      rationale: "Rascunho gerado pelo provider de teste (mock) — não representa análise real.",
    });
  }
  const sections = props?.sections as { items?: { properties?: { key?: { enum?: unknown } } } } | undefined;
  const enumKeys = sections?.items?.properties?.key?.enum;
  if (!Array.isArray(enumKeys) || enumKeys.length === 0) return null;
  return JSON.stringify({
    sections: enumKeys.map((k) => ({
      key: String(k),
      contentMode: "provided",
      prose: `Conteúdo determinístico (mock) para a seção ${String(k)}: mock:${sha256(`${seed}:${String(k)}`).slice(0, 16)}.`,
      omissionJustification: "",
      legalReferences: [],
      limitations: [],
    })),
  });
}
