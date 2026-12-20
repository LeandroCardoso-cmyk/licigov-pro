/**
 * CONTRACTUAL-READINESS-01 (Frente D) — adoção governada no Contract Workspace: estado de apresentação (puro) e renderização com a minuta
 * EXATA (hash), a versão vigente e o texto da ação. O servidor continua a autoridade (RBAC, pin, revalidação, idempotência).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import React, { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { adoptionState, type ComposedTermViewLike } from "./composedTermAdoption";

const st = vi.hoisted(() => ({ platformAdmin: false, view: undefined as unknown, role: "manager" as string | null, mutate: vi.fn() }));
vi.mock("../../lib/trpc", () => ({
  trpc: {
    useUtils: () => ({ contractWorkspace: { loadContract: { invalidate: () => {} }, listAddendumLegalOpinions: { invalidate: () => {} } } }),
    contractWorkspace: {
      addendumComposedTerm: { useQuery: () => ({ data: st.view, isLoading: false, error: null, refetch: () => {} }) },
      adoptComposedAddendumTerm: { useMutation: () => ({ mutate: st.mutate, isPending: false, data: undefined, error: null }) },
      contractComposedTerm: { useQuery: () => ({ data: st.view, isLoading: false, error: null, refetch: () => {} }) },
      adoptComposedContractTerm: { useMutation: () => ({ mutate: st.mutate, isPending: false, data: undefined, error: null }) },
      adoptComposedExtinctionTerm: { useMutation: () => ({ mutate: st.mutate, isPending: false, data: undefined, error: null }) },
      apostilleComposedTerm: { useQuery: () => ({ data: st.view, isLoading: false, error: null, refetch: () => {} }) },
      adoptComposedApostilleTerm: { useMutation: () => ({ mutate: st.mutate, isPending: false, data: undefined, error: null }) },
    },
  },
}));
vi.mock("@/_core/hooks/useOrgRole", () => ({ useOrgRole: () => ({ hasInstitutionalRole: (min: string) => !st.platformAdmin && (st.role === min || st.role === "owner" || (min === "operator" && st.role === "manager")), hasRole: (min: string) => st.role === "owner" || st.role === min || (min === "operator" && st.role === "manager") }) }));
(globalThis as { React?: typeof React }).React = React;
import ComposedTermAdoption from "./ComposedTermAdoption";

const HASH = "ab".repeat(32);
const base = (o: Partial<ComposedTermViewLike> = {}): ComposedTermViewLike & Record<string, unknown> => ({
  formalized: false,
  draft: { id: "gd1", contentHash: HASH, templateRevisionId: "tr1", title: "Termo aditivo (sintético)", generationManifestId: "m1", updatedAt: null } as never,
  review: { status: "PASSED", issues: [], unresolvedMarkers: 0 },
  currentTerm: { version: 1, adoptedFromCurrentDraft: false, composedFrom: null, id: "od1", status: "gerado" } as never,
  ...o,
});
const render = () => renderToStaticMarkup(createElement(ComposedTermAdoption, { contractId: "c1", addendumId: "a1", defaultOpen: true }));

describe("adoptionState — só a revalidação bloqueada impede; informativo não vira impedimento", () => {
  it("pronta com gestor; operador vê a minuta mas não adota", () => {
    expect(adoptionState(base(), true).kind).toBe("READY");
    expect(adoptionState(base(), false).kind).toBe("NOT_ALLOWED");
  });
  it("marcador pendente (recusado pela emissão STRICT) e revalidação bloqueada impedem a adoção e listam as pendências", () => {
    expect(adoptionState(base({ review: { status: "PASSED", issues: [], unresolvedMarkers: 0 } }), true).kind).toBe("READY");
    expect(adoptionState(base({ review: { status: "PASSED", issues: [], unresolvedMarkers: 1 } }), true).kind).toBe("BLOCKED");
    const s = adoptionState(base({ review: { status: "BLOCKED", issues: [{ code: "UNRESOLVED_MARKERS", message: "2 marcadores" }], unresolvedMarkers: 2 } }), true);
    expect(s.kind).toBe("BLOCKED");
    expect(s.kind === "BLOCKED" && s.issues[0]).toContain("UNRESOLVED_MARKERS");
  });
  it("sem minuta, já vigente e formalizado: nenhuma ação", () => {
    expect(adoptionState(base({ draft: null }), true).kind).toBe("NO_DRAFT");
    expect(adoptionState(base({ currentTerm: { version: 3, adoptedFromCurrentDraft: true } }), true).kind).toBe("ALREADY_CURRENT");
    expect(adoptionState(base({ formalized: true }), true).kind).toBe("FORMALIZED");
  });
});

describe("ComposedTermAdoption — referência exata, versão vigente e texto da ação", () => {
  beforeEach(() => { st.view = base(); st.role = "manager"; st.platformAdmin = false; });
  it("administrador da plataforma (owner projetado, sem vínculo real): sem botão de adoção", () => {
    st.role = "owner"; st.platformAdmin = true;
    expect(render()).not.toContain("como nova versão do termo</button>");
  });
  it("mostra hash e revisão da minuta, a versão vigente e o botão que diz exatamente o que faz", () => {
    const html = render();
    expect(html).toContain("Termo vigente: versão 1");
    expect(html).toContain(`hash ${HASH.slice(0, 12)}`);
    expect(html).toContain("revisão do modelo tr1");
    expect(html).toContain(`Adotar a minuta ${HASH.slice(0, 12)} como nova versão do termo`);
    expect(html).toContain("não aprova, não formaliza e não assina");
    expect(html).not.toMatch(/Confirmo|aprova(ç|c)ão/i);
  });
  it("operador: sem botão de adoção (o servidor também recusa)", () => {
    st.role = "operator";
    const html = render();
    expect(html).not.toContain("como nova versão do termo</button>");
    expect(html).toContain("registrada por gestor(a)");
  });
  it("revalidação bloqueada: pendências visíveis, sem botão", () => {
    st.view = base({ review: { status: "BLOCKED", issues: [{ code: "SOURCE_CHANGED", message: "fonte mudou" }], unresolvedMarkers: 0 } });
    const html = render();
    expect(html).toContain("SOURCE_CHANGED: fonte mudou");
    expect(html).not.toContain("Adotar a minuta");
  });
});
