/**
 * CONTRACTUAL-CLOSURE-01 (Frente B) — identidade individual de cada termo do contrato no motor documental compartilhado.
 * Cada aditivo e cada apostilamento é um sujeito próprio (rascunho, M1 e linhagem); a extinção e o contrato seguem pelo contrato.
 */
import { readFileSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";
import type { TemplateAST2 } from "../../domain/institutionalTemplates";
import { composeTemplate } from "../../domain/institutionalTemplates/composer";
import { validateManifest, type ManifestSubjectPins } from "../../domain/institutionalTemplates/manifest";
import { subjectKeyFor } from "../../services/institutionalTemplates/templateCompositionService";
import { BASE_SCENARIO, BLL_MODEL_DIR, BLL_ORG, bllComposeRequest } from "../helpers/institutionalTemplatesBllHarness";

const reason = (f: () => unknown): string => { try { f(); return "NO_ERROR"; } catch (e) { return (e as { reason?: string }).reason ?? "UNKNOWN"; } };

describe("subjectKeyFor — chave do sujeito por termo", () => {
  it("aditivo e apostilamento exigem o termo EXATO; a chave combina contrato + termo", () => {
    expect(subjectKeyFor("aditivo", { contractId: "c1", addendumId: "a1" })).toBe("contract:c1:addendum:a1");
    expect(subjectKeyFor("aditivo", { contractId: "c1", addendumId: "a2" })).toBe("contract:c1:addendum:a2");
    expect(subjectKeyFor("apostilamento", { contractId: "c1", apostilleId: "p1" })).toBe("contract:c1:apostille:p1");
    expect(reason(() => subjectKeyFor("aditivo", { contractId: "c1" }))).toBe("SUBJECT_PIN_REQUIRED");
    expect(reason(() => subjectKeyFor("apostilamento", { contractId: "c1" }))).toBe("SUBJECT_PIN_REQUIRED");
    expect(reason(() => subjectKeyFor("aditivo", { addendumId: "a1" }))).toBe("SUBJECT_PIN_REQUIRED");
  });
  it("contrato e extinção: chave anterior intacta; pin de termo em tipo que não o usa é recusado", () => {
    expect(subjectKeyFor("contrato", { contractId: "c1" })).toBe("contract:c1");
    expect(subjectKeyFor("rescisao", { contractId: "c1" })).toBe("contract:c1");
    expect(subjectKeyFor("parecer_inicial", { legalOpinionId: "o1" })).toBe("opinion:o1");
    expect(subjectKeyFor("dfd", undefined)).toBeUndefined();
    expect(reason(() => subjectKeyFor("contrato", { contractId: "c1", addendumId: "a1" }))).toBe("SUBJECT_PIN_NOT_APPLICABLE");
    expect(reason(() => subjectKeyFor("rescisao", { contractId: "c1", apostilleId: "p1" }))).toBe("SUBJECT_PIN_NOT_APPLICABLE");
    expect(reason(() => subjectKeyFor("aditivo", { contractId: "c1", addendumId: "a1", apostilleId: "p1" }))).toBe("SUBJECT_PIN_NOT_APPLICABLE");
    expect(reason(() => subjectKeyFor("dfd", { addendumId: "a1" }))).toBe("SUBJECT_PIN_NOT_APPLICABLE");
  });
});

describe("M1 — pins do termo", () => {
  const ast = JSON.parse(readFileSync(path.join(BLL_MODEL_DIR, "ast.json"), "utf8")) as TemplateAST2;
  const AI_SLOTS = ["justificativa-art49-lc123", "justificativa-vedacao-consorcio", "justificativa-vedacao-subcontratacao", "obrigacoes-especificas-contratado", "obrigacoes-especificas-contratante", "finalidades-tratamento-dados"];
  const TR = { organizationId: BLL_ORG, documentId: "gd_tr_001", revision: 1, contentHash: "d".repeat(64), title: "Termo de Referência", draftStatus: "rascunho" } as const;
  const NARR = AI_SLOTS.map((slotKey) => ({ organizationId: BLL_ORG, slotKey, executionId: `aiexec_${slotKey}`, text: `Texto proposto para ${slotKey}.` }));
  const manifestWith = (subjects?: ManifestSubjectPins) => {
    const r = composeTemplate({ ...bllComposeRequest(ast, BASE_SCENARIO, { aiNarratives: NARR, officialDocuments: {}, preliminaryDocuments: { TR } }), ...(subjects ? { subjects } : {}) });
    if (!r.ok) throw new Error(JSON.stringify(r.issues).slice(0, 400));
    return r.value.manifest;
  };
  // A validação roda na própria composição (o M1 só nasce válido) e de novo sobre o manifesto produzido.
  const valid = (subjects: ManifestSubjectPins): boolean => { try { return validateManifest(manifestWith(subjects)).ok; } catch { return false; } };
  it("base válida", () => { const r = validateManifest(manifestWith()); expect(r.ok ? [] : (r as { issues: unknown }).issues).toEqual([]); });
  it("sem termo o M1 é o anterior; com termo, válido só dentro do contrato e com um único termo", () => {
    expect(valid({ contractId: "c1", addendumId: "a1" })).toBe(true);
    expect(valid({ contractId: "c1", apostilleId: "p1" })).toBe(true);
    expect(valid({ addendumId: "a1" })).toBe(false);
    expect(valid({ contractId: "c1", addendumId: "a1", apostilleId: "p1" })).toBe(false);
    expect(valid({ contractId: "c1", addendumId: "" })).toBe(false);
    expect("subjects" in manifestWith()).toBe(false);
  });
});
