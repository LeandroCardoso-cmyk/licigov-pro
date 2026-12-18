/**
 * DOC-MODELS — OPERATIONAL-CLOSURE-01 (Frente D): excelência VERSIONADA, sem pós-processador destrutivo.
 *  - Citação de documento oficial: o formato histórico ("título, versão N") permanece byte a byte; `refFormat: "version_hash"` é opt-in por
 *    catálogo (nova versão do pacote candidato) e evita o título duplicado quando o texto do modelo já nomeia o documento.
 *  - DFD: titular da unidade requisitante só aparece quando informado (sem assinatura duplicada/vazia); nunca obrigatório por presunção.
 */
import { describe, expect, it } from "vitest";
import { formatValue2 } from "../../domain/institutionalTemplates/valueTypes2";
import { validateVariableCatalog2, type VariableCatalog2, type VariableDef2 } from "../../domain/institutionalTemplates/variableCatalog2";
import { MODEL_PACKAGES } from "../../services/institutionalTemplates/modelPackages";

const ref = { documentId: "doc-1", title: "Estudo Técnico Preliminar", version: 3, contentHash: "a".repeat(12) + "b".repeat(52) };
const base: VariableDef2 = { name: "referencia.pesquisa", source: "PRICE_RESEARCH", path: "referencia", description: "Pesquisa", type: "document_ref", renderable: true, documentKind: "PESQUISA", required: false } as unknown as VariableDef2;

function catalogWith(def: Record<string, unknown>): VariableCatalog2 {
  return { format: "tpl-catalog/2", version: "1.0.0", vars: [def] } as unknown as VariableCatalog2;
}

/** Todos os nós da AST com o caminho de condicionais que os envolve. */
function varsUnderConditional(node: unknown, inCond = false, out: { name: string; inCond: boolean }[] = []): typeof out {
  if (Array.isArray(node)) node.forEach((x) => varsUnderConditional(x, inCond, out));
  else if (node && typeof node === "object") {
    const o = node as Record<string, unknown>;
    if (o.t === "var" && typeof o.name === "string") out.push({ name: o.name, inCond });
    const cond = inCond || o.t === "conditional";
    for (const [k, v] of Object.entries(o)) if (k !== "when") varsUnderConditional(v, cond, out);
  }
  return out;
}

describe("OPERATIONAL-CLOSURE-01 — citação versionada (refFormat)", () => {
  it("formato histórico preservado byte a byte quando refFormat está ausente", () => {
    expect(formatValue2(base, ref)).toBe("Estudo Técnico Preliminar, versão 3");
  });
  it("version_hash: versão + 12 primeiros caracteres do SHA-256, sem repetir o título", () => {
    const out = formatValue2({ ...base, refFormat: "version_hash" } as VariableDef2, ref);
    expect(out).toBe("versão 3 (SHA-256 aaaaaaaaaaaa)");
    expect(out).not.toContain("Estudo Técnico Preliminar");
  });
  it("validação do catálogo: refFormat só em document_ref e só com valor conhecido", () => {
    const ok = validateVariableCatalog2(catalogWith({ ...base, refFormat: "version_hash" }));
    expect(ok.ok).toBe(true);
    const bad = validateVariableCatalog2(catalogWith({ ...base, refFormat: "titulo_livre" }));
    expect(bad.ok).toBe(false);
    const wrongType = validateVariableCatalog2(catalogWith({ name: "x.texto", source: "PROCESS", path: "x", description: "x", type: "string", renderable: true, required: false, refFormat: "version_hash" }));
    expect(wrongType.ok).toBe(false);
  });
  it("pacotes candidatos que citam documento oficial optaram pelo formato versionado; o Edital vigente (não candidato) não mudou", () => {
    // MODEL-DISTRIBUTION-BATCH-01: DFD/PP/ETP/TR do lote 1 deixam de ser candidatos, mas mantêm o formato versionado; o Edital BLL 1.0.1 é o único legado.
    const isLegacyBll = (p: (typeof MODEL_PACKAGES)[number]) => p.modelKey === "EDITAL_PREGAO_ELETRONICO_BLL" && p.provenance.sourceLogicalVersion === "1.0.1-draft";
    const candidates = MODEL_PACKAGES.filter((p) => !isLegacyBll(p));
    const refs = candidates.flatMap((p) => (p.catalog.vars as readonly VariableDef2[]).filter((v) => v.type === "document_ref").map((v) => ({ slug: p.slug, v })));
    expect(refs.length).toBeGreaterThan(0);
    // Só onde o texto do modelo JÁ nomeia o documento citado ("o Estudo Técnico Preliminar …"); onde diz apenas "o documento" ou o tipo
    // varia (TR × Projeto Básico), o título permanece (auditoria OPERATIONAL-CLOSURE-01: citação nunca pode esconder o documento citado).
    const KEEP_TITLE = new Set(["etp:pesquisaPrecos.referencia", "tr-bens-servicos:pesquisaPrecos.referencia", "contratacao-direta:referencia.documentoDefinicaoObjeto"]);
    for (const { slug, v } of refs) expect(v.refFormat, `${slug}:${v.name}`).toBe(KEEP_TITLE.has(`${slug}:${v.name}`) ? undefined : "version_hash");
    for (const p of MODEL_PACKAGES.filter(isLegacyBll)) {
      for (const v of p.catalog.vars as readonly VariableDef2[]) expect(v.refFormat, `${p.slug}:${v.name}`).toBeUndefined();
    }
  });
});

describe("OPERATIONAL-CLOSURE-01 — DFD sem assinatura duplicada", () => {
  const dfd = MODEL_PACKAGES.find((p) => p.slug === "dfd")!;
  it("titular da unidade é opcional e só é renderizado sob condição de presença", () => {
    for (const name of ["dfd.titularUnidadeNome", "dfd.titularUnidadeCargo"]) {
      const def = (dfd.catalog.vars as readonly VariableDef2[]).find((v) => v.name === name)!;
      expect(def.required).toBe(false);
      const uses = varsUnderConditional(dfd.ast).filter((u) => u.name === name);
      expect(uses.length).toBeGreaterThan(0);
      expect(uses.every((u) => u.inCond)).toBe(true);
    }
  });
});
