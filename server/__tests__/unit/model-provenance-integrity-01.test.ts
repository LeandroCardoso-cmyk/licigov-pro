/**
 * MODEL-PROVENANCE-INTEGRITY-01 — fidelidade da leitura da procedência (`scope.nature`) e capacidade do correlationId do registro de candidato.
 *  CA-MPI01  round-trip íntegro de `scope.nature` nas três naturezas contratuais (inclusive com os pacotes REAIS da allowlist);
 *  CA-MPI02  registros históricos (sem natureza / só dimensões de Edital) continuam lidos como antes;
 *  CA-MPI03  divergências reais de natureza continuam detectadas (valor diferente, ausente ou excedente);
 *  CA-MPI04  correlationId no limite do schema aceito; excedente recusado ANTES de qualquer porta/lock/escrita (serviço) e antes do banco (CLI).
 */
import { describe, expect, it } from "vitest";
import { evaluateCandidateProvenance, type ExpectedCandidateProvenance } from "../../domain/institutionalTemplates/governance/candidateProvenance";
import { decodeImportProvenance, encodeImportProvenance, IMPORT_PROVENANCE_DECISION_TYPE, IMPORT_PROVENANCE_OUTCOME, IMPORT_PROVENANCE_SUBJECT, type ImportProvenanceInput } from "../../domain/institutionalTemplates/governance/importProvenance";
import { readScope, SCOPE_DIMENSIONS, type ScopeView } from "../../domain/institutionalTemplates/governance/scopeDimensions";
import type { InstitutionalDecision } from "../../domain/institutionalDecision";
import { CANDIDATE_CORRELATION_PREFIX, CANDIDATE_RUN_ID_MAX_LENGTH, CORRELATION_ID_MAX_LENGTH, candidateCorrelationId } from "../../domain/institutionalTemplates/candidateExecution";
import { CANDIDATE_REGISTRATION_ALLOWLIST } from "../../domain/institutionalTemplates/candidateRegistrationAllowlist";
import { expectedCandidateProvenance, registerCandidateDraft } from "../../services/institutionalTemplates/candidateRegistrationService";
import { getModelPackageVersion } from "../../services/institutionalTemplates/modelPackages";
import { institutionalDecisionsTable, institutionalTemplateEventsTable } from "../../../drizzle/schema";
import { main } from "../../../scripts/register-model-candidate";
import type { TemplateWorkflowPorts } from "../../services/institutionalTemplates/ports";

const H = (c: string) => c.repeat(64);
const base: ImportProvenanceInput = {
  templateKey: "CT_CONTRATO_AQUISICAO_BENS", displayName: "Contrato — aquisição de bens", sourceLogicalVersion: "1.0.0-draft", sourceSha256: H("a"), sourceFormat: "NATIVE",
  scope: { nature: "bens" }, inventory: { sha256: H("b"), inputsTotal: 40, controlOnlyInputs: 1, conditionTypes: 3 },
};
function decisionOf(input: ImportProvenanceInput, opts: { evidence?: string[]; revisionSemanticHash?: string } = {}): InstitutionalDecision {
  return {
    id: "d1", organizationId: 3, subjectType: IMPORT_PROVENANCE_SUBJECT, subjectId: "tr1", decisionType: IMPORT_PROVENANCE_DECISION_TYPE, outcome: IMPORT_PROVENANCE_OUTCOME,
    revision: 1, supersedesDecisionId: null, decidedByName: "n", decidedByRole: "r", decidedByUserId: null, decidedAt: "2026-12-16", basisReference: "b", reason: "r",
    evidence: opts.evidence ?? encodeImportProvenance(input, { revisionSemanticHash: opts.revisionSemanticHash ?? H("c"), recordedAt: "2026-12-16T00:00:00.000Z" }),
    recordedByUserId: 1, authorityValidation: {} as never, correlationId: "c", idempotencyKey: "k", requestHash: H("d"),
  } as InstitutionalDecision;
}
const expectedFor = (input: ImportProvenanceInput): ExpectedCandidateProvenance => ({ revisionId: "tr1", revisionSemanticHash: H("c"), input });

describe("CA-MPI01 — round-trip de scope.nature", () => {
  it.each(["bens", "servicos", "obras-engenharia"])("natureza %s é gravada, lida e verificada CORRECT", (nature) => {
    const input = { ...base, scope: { nature } };
    const decoded = decodeImportProvenance(decisionOf(input));
    expect(decoded?.scope).toEqual({ nature });
    expect(evaluateCandidateProvenance(expectedFor(input), [decisionOf(input)], 3)).toMatchObject({ state: "CORRECT", diffs: [] });
  });

  it("gravador e leitor cobrem TODAS as dimensões de escopo (simetria estrutural)", () => {
    const scope = Object.fromEntries(SCOPE_DIMENSIONS.map((d) => [d, `v-${d}`])) as ScopeView;
    expect(decodeImportProvenance(decisionOf({ ...base, scope }))?.scope).toEqual(scope);
  });

  const contracts = CANDIDATE_REGISTRATION_ALLOWLIST.filter((p) => p.documentKind === "contrato");
  it("os três pacotes contratuais REAIS da allowlist declaram natureza", () => {
    expect(contracts.map((p) => readScope(getModelPackageVersion(p.modelKey, p.sourceLogicalVersion)!.declaredScope).nature).sort()).toEqual(["bens", "obras-engenharia", "servicos"]);
  });
  it.each(contracts.map((p) => [p.modelKey, p] as const))("%s: procedência gravada pelo formato do registro é verificada CORRECT", (_k, p) => {
    const pkg = getModelPackageVersion(p.modelKey, p.sourceLogicalVersion)!;
    const expected = expectedCandidateProvenance(pkg, "tr1", p.semanticHash);
    const d = decisionOf(expected.input, { revisionSemanticHash: p.semanticHash });
    expect(d.evidence).toContain(`scope.nature=${readScope(pkg.declaredScope).nature}`);
    expect(evaluateCandidateProvenance(expected, [d], 3)).toMatchObject({ state: "CORRECT", diffs: [] });
  });
});

describe("CA-MPI02 — registros históricos sem regressão", () => {
  it("Edital histórico (modalidade/forma/plataforma, sem natureza) lido igual e CORRECT", () => {
    const edital: ImportProvenanceInput = { ...base, templateKey: "EDITAL_PREGAO_ELETRONICO_BLL", scope: { modality: "pregao", form: "eletronica", platform: "bll" } };
    expect(decodeImportProvenance(decisionOf(edital))?.scope).toEqual({ modality: "pregao", form: "eletronica", platform: "bll" });
    expect(evaluateCandidateProvenance(expectedFor(edital), [decisionOf(edital)], 3).state).toBe("CORRECT");
  });
  it("modelo sem escopo continua com escopo vazio e CORRECT", () => {
    const dfd = { ...base, templateKey: "DFD_FORMALIZACAO_DEMANDA", scope: {} };
    expect(decodeImportProvenance(decisionOf(dfd))?.scope).toEqual({});
    expect(evaluateCandidateProvenance(expectedFor(dfd), [decisionOf(dfd)], 3).state).toBe("CORRECT");
  });
  it("evidência histórica com linha desconhecida segue ignorada (a allowlist do leitor não foi aberta além das dimensões)", () => {
    const lines = [...encodeImportProvenance(base, { revisionSemanticHash: H("c"), recordedAt: "2026-12-16T00:00:00.000Z" }), "scope.outra=x"];
    expect(decodeImportProvenance(decisionOf(base, { evidence: lines }))?.scope).toEqual({ nature: "bens" });
  });
});

describe("CA-MPI03 — divergências reais continuam detectadas", () => {
  it("natureza diferente ⇒ DIVERGENT em scope.nature", () => {
    const r = evaluateCandidateProvenance(expectedFor(base), [decisionOf({ ...base, scope: { nature: "servicos" } })], 3);
    expect(r.state).toBe("DIVERGENT");
    expect(r.diffs.map((d) => d.field)).toContain("scope.nature");
  });
  it("natureza ausente no registro mas esperada ⇒ DIVERGENT", () => {
    const r = evaluateCandidateProvenance(expectedFor(base), [decisionOf({ ...base, scope: {} })], 3);
    expect(r.state).toBe("DIVERGENT");
    expect(r.diffs.map((d) => d.field)).toContain("scope.nature");
  });
  it("natureza gravada sem ser esperada ⇒ DIVERGENT", () => {
    const r = evaluateCandidateProvenance(expectedFor({ ...base, scope: {} }), [decisionOf(base)], 3);
    expect(r.state).toBe("DIVERGENT");
    expect(r.diffs.map((d) => d.field)).toContain("scope.nature");
  });
  it("hash da fonte divergente segue DIVERGENT mesmo com natureza correta", () => {
    expect(evaluateCandidateProvenance(expectedFor(base), [decisionOf({ ...base, sourceSha256: H("e") })], 3).state).toBe("DIVERGENT");
  });
});

describe("CA-MPI04 — capacidade do correlationId", () => {
  it("a capacidade declarada é a do schema (ledger de decisões e eventos de modelos)", () => {
    const capacity = (col: unknown): number | undefined => (col as { length?: number }).length;   // MySqlVarChar expõe `length` em runtime
    expect(capacity(institutionalDecisionsTable.correlationId)).toBe(CORRELATION_ID_MAX_LENGTH);
    expect(capacity(institutionalTemplateEventsTable.correlationId)).toBe(CORRELATION_ID_MAX_LENGTH);
    expect(CANDIDATE_RUN_ID_MAX_LENGTH).toBe(CORRELATION_ID_MAX_LENGTH - CANDIDATE_CORRELATION_PREFIX.length);
  });
  it("run-id no limite é aceito sem alteração; um caractere a mais é recusado; vazio é recusado", () => {
    const atLimit = "r".repeat(CANDIDATE_RUN_ID_MAX_LENGTH);
    expect(candidateCorrelationId(atLimit)).toBe(`cand-reg-${atLimit}`);
    expect(candidateCorrelationId(atLimit)).toHaveLength(CORRELATION_ID_MAX_LENGTH);
    expect(() => candidateCorrelationId(`${atLimit}x`)).toThrow(/RECUSADO: --run-id/);
    expect(() => candidateCorrelationId("")).toThrow(/vazio/);
  });
  it("o caso real da MODEL-REGISTRATION-FAST-01 (67 caracteres) é recusado", () => {
    expect(() => candidateCorrelationId("mrf01-1797471363-EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV")).toThrow(/correlationId de 67/);
  });

  it.each([
    ["FIRST_REGISTRATION", "CD_INSTRUCAO_CONTRATACAO_DIRETA", undefined],
    ["REVISION_ON_EXISTING_IDENTITY", "EDITAL_PREGAO_ELETRONICO_BLL", "ti123"],
  ] as const)("serviço (%s): recusa ANTES de tocar qualquer porta (nenhum lock, leitura ou escrita)", async (mode, modelKey, identityId) => {
    const touched: string[] = [];
    const ports = new Proxy({}, { get: (_t, k) => { touched.push(String(k)); throw new Error(`porta acessada: ${String(k)}`); } }) as unknown as TemplateWorkflowPorts;
    const pin = CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.modelKey === modelKey)!;
    expect(pin.mode).toBe(mode);
    await expect(registerCandidateDraft(ports, {
      organizationId: 3, runId: "x".repeat(CANDIDATE_RUN_ID_MAX_LENGTH + 1), modelKey: pin.modelKey, packageVersion: pin.sourceLogicalVersion, ...(identityId ? { identityId } : {}),
      expected: { semanticHash: pin.semanticHash, sourceSha256: pin.sourceSha256, ...(pin.baseline ? { baselineSemanticHash: pin.baseline.semanticHash } : {}) }, actorUserId: 6,
      decision: { decidedByName: "n", decidedByRole: "r", decidedAt: "2026-12-16", basisReference: "b", reason: "r" },
    } as Parameters<typeof registerCandidateDraft>[1])).rejects.toMatchObject({ code: "VALIDATION_FAILED" });
    expect(touched).toEqual([]);
  });

  it("CLI: --run-id excedente é recusado antes do banco (plano)", async () => {
    const pin = CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.modelKey === "CD_INSTRUCAO_CONTRATACAO_DIRETA")!;
    const saved = process.argv;
    process.argv = ["node", "register-model-candidate.ts", "--organization-id=3", `--model-key=${pin.modelKey}`, `--package-version=${pin.sourceLogicalVersion}`,
      `--expect-semantic-hash=${pin.semanticHash}`, `--expect-source-sha256=${pin.sourceSha256}`, `--run-id=${"y".repeat(CANDIDATE_RUN_ID_MAX_LENGTH + 1)}`];
    try { await expect(main()).rejects.toThrow(/RECUSADO: --run-id/); } finally { process.argv = saved; }
  });

  it("CLI: --run-id excedente é recusado antes do banco também no modo execute (antes das guardas de escrita e da credencial)", async () => {
    const pin = CANDIDATE_REGISTRATION_ALLOWLIST.find((p) => p.modelKey === "CD_INSTRUCAO_CONTRATACAO_DIRETA")!;
    const saved = process.argv;
    process.argv = ["node", "register-model-candidate.ts", "--mode=execute", "--organization-id=3", `--model-key=${pin.modelKey}`, `--package-version=${pin.sourceLogicalVersion}`,
      `--expect-semantic-hash=${pin.semanticHash}`, `--expect-source-sha256=${pin.sourceSha256}`, `--run-id=${"y".repeat(CANDIDATE_RUN_ID_MAX_LENGTH + 1)}`,
      `--confirm=REGISTER_CANDIDATE_DRAFT:3:new:${pin.slug}:${pin.semanticHash.slice(0, 12)}`, "--expect-database=x", "--allow-production", "--authority-file=/nao/existe.json"];
    try { await expect(main()).rejects.toThrow(/RECUSADO: --run-id/); } finally { process.argv = saved; }
  });
});
