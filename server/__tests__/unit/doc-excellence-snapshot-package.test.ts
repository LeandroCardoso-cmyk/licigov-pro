/**
 * DOC-EXCELLENCE-01 — domínio puro do snapshot exato da minuta e do pacote documental (sem banco, sem renderização).
 * Evidência automatizada: MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED.
 */
import { describe, it, expect } from "vitest";
import { createHash } from "crypto";
import {
  completenessOf, consolidateReference, draftRevisionHashes, findCompositionOrigin, isReferenceParagraph, packageContentId,
  resolveDraftSnapshot, verifyPackageArtifacts, type DraftLedgerRowWithContent, type PackageDependency, type ResolvedReference,
} from "../../domain/draftSnapshotPackage";
import { preliminaryReferenceText } from "../../domain/institutionalTemplates/preliminaryReference";

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");
const V1 = "# Termo de Referência\n\nObjeto: aquisição sintética v1.";
const V2 = "# Termo de Referência\n\nObjeto: aquisição sintética v2.";
const V3 = "# Termo de Referência\n\nObjeto: aquisição sintética v3.";

/** Ledger fiel: criação ("" → V1), V1 → V2, V2 → V3, com conteúdo anterior integral. */
function ledger(): DraftLedgerRowWithContent[] {
  return [
    { previousContentHash: "", newContentHash: sha(V1), previousContent: null },
    { previousContentHash: sha(V1), newContentHash: sha(V2), previousContent: V1 },
    { previousContentHash: sha(V2), newContentHash: sha(V3), previousContent: V2 },
  ];
}

describe("snapshot exato da minuta", () => {
  it("cada revisão devolve o conteúdo EXATO conferido por hash; a atual é o conteúdo vigente", () => {
    for (const [revision, content] of [[1, V1], [2, V2], [3, V3]] as const) {
      const r = resolveDraftSnapshot({ currentContent: V3, entries: ledger(), governedOrigin: true, revision });
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.snapshot.content).toBe(content);
        expect(r.snapshot.contentHash).toBe(sha(content));
        expect(r.snapshot.currentRevision).toBe(3);
        expect(r.snapshot.isCurrent).toBe(revision === 3);
      }
    }
    expect(draftRevisionHashes(V3, ledger(), true)).toEqual([sha(V1), sha(V2), sha(V3)]);
  });

  it("pin com hash divergente ⇒ SNAPSHOT_PIN_MISMATCH (nunca troca pela última)", () => {
    const r = resolveDraftSnapshot({ currentContent: V3, entries: ledger(), governedOrigin: true, revision: 1, expectedContentHash: sha(V3) });
    expect(r).toMatchObject({ ok: false, code: "SNAPSHOT_PIN_MISMATCH" });
  });

  it("revisão inexistente, conteúdo não preservado e adulteração são recusados", () => {
    expect(resolveDraftSnapshot({ currentContent: V3, entries: ledger(), governedOrigin: true, revision: 4 })).toMatchObject({ ok: false, code: "SNAPSHOT_REVISION_NOT_FOUND" });
    expect(resolveDraftSnapshot({ currentContent: V3, entries: ledger(), governedOrigin: true, revision: 0 })).toMatchObject({ ok: false, code: "SNAPSHOT_REVISION_NOT_FOUND" });
    const lost = ledger(); lost[1] = { ...lost[1], previousContent: null };
    expect(resolveDraftSnapshot({ currentContent: V3, entries: lost, governedOrigin: true, revision: 1 })).toMatchObject({ ok: false, code: "SNAPSHOT_CONTENT_UNAVAILABLE" });
    const tampered = ledger(); tampered[1] = { ...tampered[1], previousContent: `${V1} adulterado` };
    expect(resolveDraftSnapshot({ currentContent: V3, entries: tampered, governedOrigin: true, revision: 1 })).toMatchObject({ ok: false, code: "SNAPSHOT_INTEGRITY_FAILURE" });
  });

  it("histórico legado (sem criação registrada, origem não governada) ou inconsistente ⇒ DRAFT_HISTORY_NOT_VERIFIABLE", () => {
    const legacy = ledger().slice(1);
    expect(resolveDraftSnapshot({ currentContent: V3, entries: legacy, governedOrigin: false, revision: 1 })).toMatchObject({ ok: false, code: "DRAFT_HISTORY_NOT_VERIFIABLE" });
    expect(draftRevisionHashes(V3, legacy, false)).toBeNull();
    expect(resolveDraftSnapshot({ currentContent: "outro conteúdo", entries: ledger(), governedOrigin: true, revision: 1 })).toMatchObject({ ok: false, code: "DRAFT_HISTORY_NOT_VERIFIABLE" });
  });
});

describe("origem de composição (M1)", () => {
  const hashes = [sha(V1), sha(V2), sha(V3)];
  const m = (id: string, out: string, stage = "GENERATION") => ({ id, stage, composedOutputHash: out });

  it("revisão alterada depois da composição aponta o M1 da revisão de origem", () => {
    const o = findCompositionOrigin(hashes, 3, [m("tplm1_a", sha(V1))]);
    expect(o).toMatchObject({ originRevision: 1, changedAfterComposition: true });
    expect(o?.manifest.id).toBe("tplm1_a");
  });

  it("composição exata da revisão ⇒ changedAfterComposition=false; replay convergente ⇒ o mais recente; M2 ignorado; legado ⇒ null", () => {
    expect(findCompositionOrigin(hashes, 2, [m("tplm1_a", sha(V2)), m("tplm1_b", sha(V2))])).toMatchObject({ originRevision: 2, changedAfterComposition: false, manifest: { id: "tplm1_b" } });
    expect(findCompositionOrigin(hashes, 3, [m("tplm2_x", sha(V3), "EMISSION")])).toBeNull();
    expect(findCompositionOrigin(hashes, 3, [])).toBeNull();
  });
});

describe("consolidação de referência", () => {
  const TR = "# Termo de Referência\n\n## 1. Objeto\n\nTexto do objeto sintético.";
  const prelim: ResolvedReference = { role: "termo-referencia", order: 1, kindLabel: "Termo de Referência", referenceStatus: "PRELIMINARY", documentId: "d1", revision: 1, contentHash: sha(TR), draftStatus: "rascunho" };
  const prelimPara = `Documento de referência: Termo de Referência — ${preliminaryReferenceText({ revision: 1, draftStatus: "rascunho" })}`;
  const official: ResolvedReference = { role: "termo-referencia", order: 1, kindLabel: "Termo de Referência", referenceStatus: "OFFICIAL", documentId: "o1", revision: 2, contentHash: sha(TR) };
  const officialPara = "Documento de referência: Termo de Referência (Termo de Referência — versão oficial emitida no processo).";

  it("substitui SOMENTE o parágrafo exato da referência preliminar; o restante fica idêntico", () => {
    const principal = `# Edital\n\nPreâmbulo.\n\n${prelimPara}\n\nCláusula final.`;
    const r = consolidateReference(principal, prelim, TR);
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.content.startsWith("# Edital\n\nPreâmbulo.\n\n")).toBe(true);
      expect(r.content.endsWith("\n\nCláusula final.")).toBe(true);
      expect(r.content).toContain("Texto do objeto sintético.");
      expect(r.content).toContain("minuta preliminar, versão 1, ainda não emitida oficialmente");
      expect(r.content).toContain(sha(TR));
      expect(r.content).not.toContain(prelimPara);
    }
  });

  it("referência oficial é reconhecida; revisão diferente da fixada NÃO casa; ausência e ambiguidade são recusadas", () => {
    expect(isReferenceParagraph(officialPara, official)).toBe(true);
    expect(isReferenceParagraph(prelimPara, { ...prelim, revision: 2 })).toBe(false);
    expect(consolidateReference(`# Edital\n\n${officialPara}`, official, TR).ok).toBe(true);
    expect(consolidateReference("# Edital\n\nSem referência.", prelim, TR)).toMatchObject({ ok: false, code: "REFERENCE_PARAGRAPH_NOT_FOUND" });
    expect(consolidateReference(`${prelimPara}\n\n${prelimPara}`, prelim, TR)).toMatchObject({ ok: false, code: "REFERENCE_PARAGRAPH_AMBIGUOUS" });
    expect(consolidateReference(prelimPara, prelim, "")).toMatchObject({ ok: false, code: "REFERENCED_CONTENT_EMPTY" });
  });
});

describe("manifesto do pacote", () => {
  const dep = (over: Partial<PackageDependency> = {}): PackageDependency => ({
    role: "termo-referencia", order: 1, kindLabel: "Termo de Referência", referenceStatus: "PRELIMINARY", documentId: "d1", revision: 1, contentHash: sha(V1), availability: "INCLUDED", ...over,
  });
  const principal = { draftId: "e1", revision: 2, contentSha256: sha(V2) };

  it("completude: qualquer dependência não incluída ⇒ INCOMPLETE com pendência legível", () => {
    expect(completenessOf([dep()])).toEqual({ completeness: "COMPLETE", pending: [] });
    const r = completenessOf([dep(), dep({ role: "etp", kindLabel: "ETP", availability: "INTEGRITY_FAILURE", detail: "hash divergente" })]);
    expect(r.completeness).toBe("INCOMPLETE");
    expect(r.pending).toEqual(["ETP (minuta v1): INTEGRITY_FAILURE — hash divergente"]);
  });

  it("packageContentId é estável (ordem das dependências irrelevante) e muda com revisão, modo, tenant ou disponibilidade", () => {
    const a = dep(); const b = dep({ role: "etp", documentId: "d2" });
    const base = { mode: "ZIP" as const, organizationId: 7, principal, dependencies: [a, b] };
    const id = packageContentId(base);
    expect(id).toMatch(/^dpk_[0-9a-f]{40}$/);
    expect(packageContentId({ ...base, dependencies: [b, a] })).toBe(id);
    expect(packageContentId({ ...base, principal: { ...principal, revision: 1 } })).not.toBe(id);
    expect(packageContentId({ ...base, mode: "CONSOLIDATED" })).not.toBe(id);
    expect(packageContentId({ ...base, organizationId: 8 })).not.toBe(id);
    expect(packageContentId({ ...base, dependencies: [a, { ...b, availability: "INTEGRITY_FAILURE" }] })).not.toBe(id);
  });

  it("verifyPackageArtifacts detecta arquivo ausente, tamanho e hash divergentes", () => {
    const buf = Buffer.from("conteúdo sintético");
    const manifest = { artifacts: [{ path: "01_x.pdf", role: "PRINCIPAL", format: "pdf", sha256: sha(buf), bytes: buf.length, renderedFromContentSha256: sha(V2) }] } as unknown as Parameters<typeof verifyPackageArtifacts>[0];
    expect(verifyPackageArtifacts(manifest, new Map([["01_x.pdf", buf]]))).toEqual([]);
    expect(verifyPackageArtifacts(manifest, new Map())).toEqual(["01_x.pdf: ausente"]);
    const other = Buffer.from("conteúdo sintético!");
    expect(verifyPackageArtifacts(manifest, new Map([["01_x.pdf", other]]))).toEqual(["01_x.pdf: tamanho divergente", "01_x.pdf: sha256 divergente"]);
  });
});
