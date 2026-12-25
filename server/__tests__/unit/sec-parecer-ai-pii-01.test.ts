/**
 * SEC-PARECER-AI-PII-01 — o apoio de IA do parecer não recebe CPF, e-mail nem telefone dos documentos referenciados.
 *
 * Percorre o caminho REAL (serviço → orquestrador → copiloto → AIExecutionEngine) e inspeciona o que chega ao provedor, trocado por um espião:
 * sem rede, sem IA real e sem banco. Todos os dados são fictícios. Prova a omissão das formas testadas; não prova anonimização.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  generate: vi.fn(), refs: vi.fn(), doc: vi.fn(), failMask: false,
}));

vi.mock("../../services/documentEngineService", () => ({ generateOfficialDocument: vi.fn() }));
vi.mock("../../_core/ai/providerAdapter", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  selectProvider: () => ({ provider: { name: "mock", modelId: "espiao", generate: h.generate }, selected: "mock", usedFallback: false }),
}));
vi.mock("../../db/institutionalRequests", async (original) => ({
  ...(await original<Record<string, unknown>>()), getRequest: vi.fn(async () => null), listDocumentReferences: h.refs,
}));
vi.mock("../../db/officialDocuments", async (original) => ({ ...(await original<Record<string, unknown>>()), getOfficialDocument: h.doc }));
vi.mock("../../db/legalOpinionWorkspace", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  getLegalOpinionWorkspace: vi.fn(async (id: string, organizationId: number) => ({ id, organizationId, requestId: "req-1", requestType: "LEGAL_OPINION_INITIAL", referenceProcessId: "" })),
}));
vi.mock("../../domain/dfdFieldProposalContract", async (original) => {
  const real = await original<typeof import("../../domain/dfdFieldProposalContract")>();
  return { ...real, maskPersonalData: (t: string) => { if (h.failMask) throw new Error("falha sintética da máscara"); return real.maskPersonalData(t); } };
});

import { loadWorkspaceReasoning } from "../../services/legalOpinionWorkspaceService";
import { OPINION_EXCERPT_MAX_CHARS, opinionSupportReference } from "../../domain/opinionSupportText";

const ORG = 990001;
const OTHER = 990002;
const ID = "a9123456789b0c1d2e3f";
const SNAP = "0123456789abcdef0123456789abcdef";
const ref = (over: Record<string, unknown> = {}) => ({ id: "r", originDomain: "contratos", documentId: ID, version: 2, snapshot: SNAP, title: "Minuta do contrato", ...over });
const doc = (content: string, version = 2) => ({ id: ID, version, content });

/** Tudo o que chegou ao provedor (sistema + usuário), em todas as tentativas. */
const payload = () => h.generate.mock.calls.map((c) => JSON.stringify(c[0])).join("\n");
const run = (organizationId = ORG) => loadWorkspaceReasoning({ workspaceId: "ws", organizationId, correlationId: "corr-pii", actorUserId: 77 });

const PII = [
  "111.222.333-44", "11122233344", "111 222 333 44", "111\\.222\\.333\\-44", "111.222.333‑44", "111.222.333 - 44", "111.222.333/44",
  "pessoa.ficticia@exemplo.test", "pessoa\\_ficticia@exemplo.test", "pessoa&#64;exemplo.test", "pes\u200Bsoa@exemplo.test",
  "(44) 99988-7766", "44 99988-7766", "(44) 3333-4444", "44999887766", "tel: 3333-4444", "+55 44 99988-7766", "(44)&nbsp;99988-7766",
];
const RAW = /111\D{0,4}222\D{0,4}333|exemplo\.test|ficticia|9\s?9988|3333\D?4444|99887766/;

beforeEach(() => {
  vi.clearAllMocks();
  h.failMask = false;
  h.generate.mockResolvedValue({ text: "Apoio sintético.", usage: undefined });
  h.refs.mockResolvedValue([ref()]);
  h.doc.mockResolvedValue(doc("Cláusula primeira: objeto sintético."));
});

describe("SEC-PARECER-AI-PII-01 — payload do Copiloto Jurídico", () => {
  it("omite cada forma de CPF, e-mail e telefone no trecho e no título, em vários documentos", async () => {
    h.refs.mockResolvedValue([ref(), ref({ title: "Contrato de pessoa.ficticia@exemplo.test CPF 111.222.333-44" }), ref({ title: "CPF_11122233344.pdf" })]);
    h.doc.mockResolvedValue(doc(`Contratada: ${PII.map((p) => `dado ${p} fim`).join("\n")}\nRepetido: ${PII[0]} e ${PII[0]}.`));
    await run();
    expect(h.generate).toHaveBeenCalled();
    const sent = payload();
    expect(sent).toContain("Contratada:");
    expect(sent).toContain("[cpf]");
    expect(sent).toContain("[contato]");
    expect(sent).not.toMatch(RAW);
  });

  it("cada forma isolada some do trecho", () => {
    for (const p of PII) {
      const out = opinionSupportReference(ref(), doc(`Texto ${p} segue.`)).excerpt ?? "";
      expect(out, p).toMatch(/^Texto .*\[(?:cpf|contato)\] segue\.$/);
      expect(out, p).not.toMatch(RAW);
    }
  });

  it("telefone colado a travessão, com rótulo em negrito, tabela ou HTML, e grafias quebradas também são omitidos (auditoria)", () => {
    for (const p of [
      "Telefone (44) 3333-4444–Moreira", "Celular (44) 99988-7766—WhatsApp", "Contato: (44) 99988-7766\\- Setor", "Fone–(44) 3333-4444", "(44) 3333-4444–(44) 3333-4444",
      "(44) 99988-7766-Setor", "(44) 3333-4444/(44) 99988-7766", "Fone/44 3333-4444", "99988-7766- fim", "4433334444/ fim", "(44) 99988-7766–99988-7766", "*Telefone:* 3333-4444", "Telefone comercial: 3333-4444", "Fone: 44 3333 4444", "Fone: 44.3333.4444", "( 44 ) 3333-4444", "(44) 3333&ndash;4444", "(44) 3333 4444&#45;fim", "**Telefone:** 44 3333-4444", "| Telefone | 44 3333-4444 |", "| Telefone | 3333-4444 |", "<strong>Telefone:</strong> 44 3333-4444",
      "Telefone/Fax: 44 3333-4444", "Telefone/Fax: 3333-4444", "(44) 3333 - 4444", "(44) 3333-4444 ou 3333-4444", "044 3333-4444", "+55 44 3333-4444", "44 3333–4444",
      "**111.222.333**-44", "111 222 333 - 44", "111222333/44", "111.222.333&#45;44", "111-222-333-44", "111.222.333-44–fim",
      "pessoa @ exemplo.test", "pessoa@\nexemplo.test", "**pessoa**@exemplo.test", "pessoa&#x40;exemplo.test", "joão.ficticia@exemplo.test", "<a href=\"mailto:pessoa@exemplo.test\">pessoa@exemplo.test</a>",
    ]) {
      for (const out of [opinionSupportReference(ref(), doc(`Texto ${p} segue.`)).excerpt ?? "", opinionSupportReference(ref({ title: p }), null).title ?? ""]) {
        expect(out, p).toMatch(/\[(?:cpf|contato)\]/);
        expect(out, p).not.toMatch(/\d{3}|pessoa|joã|exemplo/);
      }
    }
  });

  it("nada que a máscara do DFD já omite volta a passar por causa da normalização (bordas × formatos)", async () => {
    const { maskPersonalData } = await import("../../domain/dfdFieldProposalContract");
    const leak = (s: string) => /\d{4}[.\s–-]*\d{4}|\d{3}[.\s-]*\d{3}[.\s-]*\d{3}|exemplo/.test(s);
    const edges = ["", " ", "-", "–", "—", "‑", "\\-", "\\.", ".", ",", ":", "/", "|", "(", ")", "**", "_", "\n", "\u200b", "&nbsp;", "&#45;", "é", "<b>", "</b>", "nº 12–", "1/44–", "00–", "–12"];
    const ids = [...PII.filter((p) => !/[\\&\u200B‑]/.test(p)), "99988-7766", "999887766", "9 9988-7766", "(44)3333.4444", "(44) 3333 4444", "4433334444", "044 99988-7766"];
    for (const a of edges) for (const id of ids) for (const b of edges) {
      const text = `Texto ${a}${id}${b} fim`;
      if (!leak(maskPersonalData(text))) expect(leak(opinionSupportReference(ref(), doc(text)).excerpt ?? ""), text).toBe(false);
    }
  });

  it("números e textos legítimos do documento não são omitidos nem reescritos", () => {
    for (const t of [
      "CNPJ 12.345.678/0001-90", "R$ 1.234.567,89", "R$ 123.456.789 / 12 meses", "R$ 150.000.000 - 10 meses", "item 12 – 3000-4000 horas", "Fonte 11 - 3390-3000", "biênio 2025-2026", "Lote 12 2025-2026", "10 2500-3000 folhas", "CEP 87370-000", "Processo nº 97123-2027",
      "autos nº 0001234-56.2026.8.16.0001", "dotação 02.001.12.361.0002.2005-3.3.90.30", "art. 6º, XXIII – vigência", "prazo de 12 – 24 meses por <nome do servidor>", "Contrato nº 12/2026 — aditivo 3",
      "assinatura: ____________", "de 01/02/2026 a 31/01/2027", "chave 3526 1212 3456 7800 0190 5500 1000 0001 2310 0000 1234",
    ]) expect(opinionSupportReference(ref(), doc(t)).excerpt, t).toBe(t);
  });

  it("identificador atravessando o corte do trecho ou da janela lida nunca sai parcial", () => {
    for (const p of ["111.222.333-44", "pessoa.ficticia@exemplo.test", "(44) 99988-7766"]) {
      for (const limit of [OPINION_EXCERPT_MAX_CHARS, 2 * OPINION_EXCERPT_MAX_CHARS]) {
        for (let back = 1; back < p.length; back++) {
          const text = `${"x ".repeat(limit).slice(0, limit - back - 1)} ${p} ${"y ".repeat(4000)}`;
          const out = opinionSupportReference(ref(), doc(text)).excerpt ?? "";
          expect(out.length).toBeLessThanOrEqual(OPINION_EXCERPT_MAX_CHARS);
          expect(out).not.toMatch(/\d|pessoa|exemplo/);
        }
      }
    }
    // Muitos dados omitidos encolhem o texto: a cauda da janela também não pode vazar um identificador partido.
    const dense = `${"pessoa.ficticia.com.nome.longo@exemplo.test ".repeat(400)}`;
    expect(opinionSupportReference(ref(), doc(dense)).excerpt).not.toMatch(/pessoa|exemplo/);
  });

  it("conteúdo sem dado pessoal segue íntegro, com id, versão e snapshot; ator, órgão e correlação preservados", async () => {
    const text = "Contrato nº 12/2026, CNPJ 12.345.678/0001-90, valor R$ 1.234.567,89, vigência de 01/02/2026 a 31/01/2027, art. 92 da Lei 14.133/2021.";
    const original = doc(text);
    h.doc.mockResolvedValue(original);
    const out = await run();
    const sent = payload();
    expect(sent).toContain(text);
    expect(sent).toContain(`id ${ID}, versão 2, snapshot ${SNAP}`);
    expect(h.doc).toHaveBeenCalledWith(ID, ORG);
    expect(original.content).toBe(text);
    expect(out.reasoning.summary).toContain("Apoio sintético.");
    expect(out.analysis.copilotsCompleted).toBe(1);
  });

  it("no máximo cinco documentos e 6.000 caracteres por trecho", async () => {
    h.refs.mockResolvedValue(Array.from({ length: 7 }, (_, i) => ref({ title: `Peça ${i + 1}` })));
    h.doc.mockResolvedValue(doc("z".repeat(20_000)));
    await run();
    expect(h.doc).toHaveBeenCalledTimes(5);
    expect(payload()).not.toContain("Peça 6");
    expect(Math.max(...(payload().match(/z+/g) ?? [""]).map((m) => m.length))).toBe(OPINION_EXCERPT_MAX_CHARS);
  });

  it("id fora do formato técnico passa pela máscara; id técnico com dígitos em sequência é preservado", () => {
    expect(opinionSupportReference(ref({ documentId: "11122233344" }), null).documentId).toBe("[cpf]");
    expect(opinionSupportReference(ref(), null).documentId).toBe(ID);
  });
});

describe("SEC-PARECER-AI-PII-01 — negativos: nunca o texto bruto", () => {
  const SECRET = "Texto reservado 111.222.333-44";

  it("documento de outro órgão, ausente, com falha de leitura ou de outra versão ⇒ limitação declarada, sem conteúdo", async () => {
    const cases: Array<[string, (id: string, org: number) => Promise<unknown>]> = [
      ["outro órgão", async (_id, org) => (org === OTHER ? doc(SECRET) : null)],
      ["falha", async () => { throw new Error(SECRET); }],
      ["outra versão", async () => doc(SECRET, 3)],
    ];
    for (const [name, impl] of cases) {
      h.generate.mockClear();
      h.doc.mockImplementation(impl);
      await run();
      expect(payload(), name).toContain("não disponível ao apoio");
      expect(payload(), name).not.toContain("Texto reservado");
    }
  });

  it("falha da máscara ⇒ trecho e título omitidos; o apoio continua e nada bruto é enviado", async () => {
    h.failMask = true;
    h.refs.mockResolvedValue([ref({ title: SECRET })]);
    h.doc.mockResolvedValue(doc(SECRET));
    await run();
    expect(payload()).toContain("não disponível ao apoio");
    expect(payload()).not.toMatch(/Texto reservado|111\.222/);
  });

  it("falha e nova tentativa do provedor repetem só o conteúdo mascarado, também nos logs", async () => {
    const logs: string[] = [];
    const spies = (["log", "info", "warn", "error"] as const).map((m) => vi.spyOn(console, m).mockImplementation((...a: unknown[]) => { logs.push(a.map((x) => typeof x === "string" ? x : JSON.stringify(x)).join(" ")); }));
    h.doc.mockResolvedValue(doc(`Contratada ${PII.join(" ; ")}`));
    h.generate.mockRejectedValue(new Error("falha sintética do provedor"));
    const out = await run();
    spies.forEach((s) => s.mockRestore());
    expect(h.generate).toHaveBeenCalled();
    expect(payload()).not.toMatch(RAW);
    expect(logs.join("\n")).not.toMatch(RAW);
    expect(out.analysis.copilotsFailed).toBe(1);
  });

  it("sem documento referenciado ⇒ a lacuna é declarada e nenhum documento é lido", async () => {
    h.refs.mockResolvedValue([]);
    await run();
    expect(h.doc).not.toHaveBeenCalled();
    expect(payload()).toContain("NÃO há documento referenciado");
  });
});
