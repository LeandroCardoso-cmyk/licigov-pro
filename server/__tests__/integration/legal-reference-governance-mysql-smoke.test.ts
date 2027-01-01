/**
 * A3-RD1 — smoke MySQL REAL do domínio governado de referência jurídica.
 * Só roda quando DATABASE_URL está definido (CI). Exercita installer replay-safe, readiness
 * fail-closed, resolução temporal e aprovação/ativação contra MySQL real.
 */
import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import mysql from "mysql2/promise";
import {
  installGovernedLegalReferenceV1, installGovernedLegalReferenceV2, resolveGovernedValue, getGovernedCatalog, getReferenceOverrides, resolveActiveReferenceSet, resolveGovernedReference,
  approveAndActivateReferenceSet, getReferenceEntries, getReferenceSetsByLaw,
} from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { computeManifestHashesV2 } from "../../domain/legalReference/manifestV2";
import { resolveNormativeLimit } from "../../services/legalFrameworkAssistant";
import { main as installReferenceData } from "../../../scripts/install-reference-data";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";

const DB = process.env.DATABASE_URL;
const M = LEGAL_REFERENCE_V1_META;

async function clean(conn: mysql.Connection) {
  await conn.execute("DELETE FROM legal_reference_set_events");
  await conn.execute("DELETE FROM legal_value_overrides");
  await conn.execute("DELETE FROM legal_reference_entries");
  await conn.execute("DELETE FROM legal_reference_sets");
}

// Muta/instala o reference set GLOBAL da Lei 14.133 (sem organization_id): serializa só entre os arquivos que fazem o mesmo.
useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("A3-RD1 — governed legal reference (MySQL real)", () => {
  let conn: mysql.Connection;
  beforeAll(async () => { conn = await mysql.createConnection(DB!); });
  afterAll(async () => { await clean(conn); await conn.end(); });
  beforeEach(async () => { await clean(conn); });

  it("install → set draft + 7 entries + 2 overrides + evento; NÃO ativa", async () => {
    const r = await installGovernedLegalReferenceV1();
    expect(r.action).toBe("installed");
    const sets = await getReferenceSetsByLaw(M.law, M.jurisdiction);
    expect(sets).toHaveLength(1);
    expect(sets[0].status).toBe("draft");
    expect(sets[0].contentHash).toBe(computeManifestHashes().referenceSetContentHash);
    expect(await getReferenceEntries(sets[0].id)).toHaveLength(7);
    const [ov] = await conn.execute<mysql.RowDataPacket[]>("SELECT COUNT(*) c FROM legal_value_overrides");
    expect((ov as mysql.RowDataPacket[])[0].c).toBe(2);
    const [ev] = await conn.execute<mysql.RowDataPacket[]>("SELECT action FROM legal_reference_set_events");
    expect((ev as mysql.RowDataPacket[])[0].action).toBe("installed");
  });

  it("replay com mesmo hash → no-op (idempotente)", async () => {
    await installGovernedLegalReferenceV1();
    const r2 = await installGovernedLegalReferenceV1();
    expect(r2.action).toBe("noop");
    expect(await getReferenceSetsByLaw(M.law, M.jurisdiction)).toHaveLength(1);
  });

  it("mesma versão com conteúdo divergente → FAIL-CLOSED (CONTENT_HASH_INVALID)", async () => {
    await installGovernedLegalReferenceV1();
    await conn.execute("UPDATE legal_reference_sets SET content_hash = 'tampered' WHERE version = ?", [M.version]);
    await expect(installGovernedLegalReferenceV1()).rejects.toMatchObject({ code: "LEGAL_REFERENCE_CONTENT_HASH_INVALID" });
  });

  it("readiness antes da ativação → SET_MISSING (draft não resolve)", async () => {
    await installGovernedLegalReferenceV1();
    await expect(resolveActiveReferenceSet("2026-06-01")).rejects.toMatchObject({ code: "LEGAL_REFERENCE_SET_MISSING" });
  });

  it("aprovação com hash divergente → FAIL-CLOSED; com hash correto → ativa e resolve", async () => {
    await installGovernedLegalReferenceV1();
    const hash = computeManifestHashes().referenceSetContentHash;
    await expect(approveAndActivateReferenceSet({
      version: M.version, expectedReferenceHash: "wrong", actorUserId: 1, approvalSource: "test",
    })).rejects.toMatchObject({ code: "LEGAL_REFERENCE_CONTENT_HASH_INVALID" });

    await approveAndActivateReferenceSet({ version: M.version, expectedReferenceHash: hash, actorUserId: 7, actorRole: "platform_admin", approvalSource: "test", correlationId: "c1" });
    const resolved = await resolveGovernedReference("lei-14.133-2021/art-75/inc-I", "2026-06-01");
    expect(resolved.entry.canonicalLocator).toBe("lei-14.133-2021/art-75/inc-I");
    expect(resolved.entry.procurementType).toBe("dispensa");
    expect(resolved.valueCents).toBe(13098420);
    expect(resolved.referenceSetVersion).toBe(M.version);
    const [ev] = await conn.execute<mysql.RowDataPacket[]>("SELECT action FROM legal_reference_set_events WHERE action='activated'");
    expect((ev as mysql.RowDataPacket[]).length).toBe(1);
  });

  it("após ativação: locator fora da cobertura → UNSUPPORTED; data anterior à vigência → VERSION_GAP", async () => {
    await installGovernedLegalReferenceV1();
    const hash = computeManifestHashes().referenceSetContentHash;
    await approveAndActivateReferenceSet({ version: M.version, expectedReferenceHash: hash, actorUserId: 7, approvalSource: "test" });
    await expect(resolveGovernedReference("lei-14.133-2021/art-75/inc-III", "2026-06-01")).rejects.toMatchObject({ code: "LEGAL_REFERENCE_UNSUPPORTED" });
    await expect(resolveGovernedReference("lei-14.133-2021/art-75/inc-I", "2025-06-01")).rejects.toMatchObject({ code: "LEGAL_REFERENCE_VERSION_GAP" });
  });

  // ── LEGAL-READINESS-2027-01 — candidato V2 (2026 + 2027) ──
  const I = "lei-14.133-2021/art-75/inc-I", II = "lei-14.133-2021/art-75/inc-II", PAR7 = "lei-14.133-2021/art-75/par-7";
  const activate = (version: number, expectedReferenceHash: string) => approveAndActivateReferenceSet({ version, expectedReferenceHash, actorUserId: 7, approvalSource: "test" });
  const statuses = async () => Object.fromEntries((await getReferenceSetsByLaw(M.law, M.jurisdiction)).map((s) => [s.version, s.status]));
  const activateBoth = async () => {
    await installGovernedLegalReferenceV1();
    await activate(1, computeManifestHashes().referenceSetContentHash);
    await installGovernedLegalReferenceV2();
    await activate(2, computeManifestHashesV2().referenceSetContentHash);
  };

  it("o instalador do predeploy (sem argumento) grava só o V1", async () => {
    await installReferenceData();
    expect(await statuses()).toEqual({ 1: "draft" });
  });

  it("V2 instalado é draft, idempotente, não muda o V1 ativo e seus valores não são usados", async () => {
    await installGovernedLegalReferenceV1();
    await activate(1, computeManifestHashes().referenceSetContentHash);
    const before = JSON.stringify((await getReferenceSetsByLaw(M.law, M.jurisdiction))[0]);
    expect((await installGovernedLegalReferenceV2()).action).toBe("installed");
    expect((await installGovernedLegalReferenceV2()).action).toBe("noop");
    const sets = await getReferenceSetsByLaw(M.law, M.jurisdiction);
    expect(JSON.stringify(sets.find((s) => s.version === 1))).toBe(before);
    const v2 = sets.find((s) => s.version === 2)!;
    expect(v2.status).toBe("draft");
    expect(await getReferenceOverrides(v2.id)).toHaveLength(4);
    // V1 ativo + V2 draft: 2026 segue válido; 2027 fica "não verificado", nunca o valor de 2026 nem o do candidato.
    expect(await resolveNormativeLimit(II, "2026-12-31")).toMatchObject({ status: "verificado", valueCents: 6_549_211 });
    expect((await resolveNormativeLimit(II, "2027-01-01")).status).toBe("indisponivel");
    await expect(resolveGovernedValue(PAR7, "2027-01-01")).rejects.toBeTruthy();
  });

  it("V2 ativado: 31/12/2026 devolve 2026, 01/01/2027 devolve 2027, 2028 não é presumido; V1 preservado como superado", async () => {
    await activateBoth();
    expect(await statuses()).toEqual({ 1: "superseded", 2: "active" });
    for (const [date, i, ii, p7] of [["2026-12-31", 13_098_420, 6_549_211, 1_047_874], ["2027-01-01", 13_763_436, 6_881_719, 1_101_075]] as const) {
      expect(await resolveNormativeLimit(I, date)).toMatchObject({ status: "verificado", valueCents: i });
      expect(await resolveNormativeLimit(II, date)).toMatchObject({ status: "verificado", valueCents: ii });
      expect(await resolveGovernedValue(PAR7, date)).toMatchObject({ value: { valueCents: p7 } });
    }
    // Não cabe em INT: prova de que a guarda no manifesto de cobertura funciona.
    expect(await resolveGovernedValue("lei-14.133-2021/art-6/inc-XXII", "2027-06-01")).toMatchObject({ value: { valueCents: 27_526_874_115 } });
    expect((await resolveNormativeLimit(I, "2028-01-01")).status).toBe("indisponivel");
    await expect(resolveGovernedValue(PAR7, "2028-01-01")).rejects.toBeTruthy();
    const items = (await getGovernedCatalog("2028-01-01")).items.filter((x) => x.canonicalLocator === I);
    expect(items[0]).toMatchObject({ valueCents: null, valueIssue: expect.stringMatching(/2028/) });
    const v1 = (await getReferenceSetsByLaw(M.law, M.jurisdiction)).find((s) => s.version === 1)!;
    expect(v1.contentHash).toBe(computeManifestHashes().referenceSetContentHash);
    expect((await getReferenceOverrides(v1.id)).map((o) => o.valueCents).sort((a, b) => a - b)).toEqual([6_549_211, 13_098_420]);
    // Voltar ao V1 apagaria 2027: recusado. A correção de um V2 com erro é uma versão NOVA, nunca a reativação do V1.
    await expect(activate(1, computeManifestHashes().referenceSetContentHash)).rejects.toMatchObject({ code: "LEGAL_REFERENCE_HISTORY_GAP" });
    expect(await statuses()).toEqual({ 1: "superseded", 2: "active" });
  });

  it("valor adulterado no manifesto de cobertura é recusado na leitura", async () => {
    await activateBoth();
    await conn.execute("UPDATE legal_reference_sets SET coverage_manifest = REPLACE(CAST(coverage_manifest AS CHAR), '1101075', '1101076') WHERE version = 2");
    await expect(resolveGovernedValue(PAR7, "2027-01-01")).rejects.toMatchObject({ code: "LEGAL_REFERENCE_CONTENT_HASH_INVALID" });
  });

  it("valor do art. 75 alterado direto no banco: reinstalação, ativação e leitura recusam", async () => {
    const tamper = (v: number, version: number) => conn.execute("UPDATE legal_value_overrides o JOIN legal_reference_sets s ON s.id = o.set_id SET o.value_cents = ? WHERE s.version = ? AND o.canonical_locator = ?", [v, version, I]);
    await installGovernedLegalReferenceV2();
    await tamper(99_999_999, 2);
    const invalid = { code: "LEGAL_REFERENCE_CONTENT_HASH_INVALID" };
    await expect(installGovernedLegalReferenceV2()).rejects.toMatchObject(invalid);
    await expect(activate(2, computeManifestHashesV2().referenceSetContentHash)).rejects.toMatchObject(invalid);
    expect(await statuses()).toEqual({ 2: "draft" });
    await installGovernedLegalReferenceV1();
    await activate(1, computeManifestHashes().referenceSetContentHash);
    await tamper(99_999_999, 1);
    expect(await resolveNormativeLimit(I, "2026-06-01")).toMatchObject({ status: "indisponivel", reasonCode: invalid.code });
  });
});
