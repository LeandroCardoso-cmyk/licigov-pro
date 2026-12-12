/**
 * DOC-MODELS (pós-#389) — art. 75, I/II com MySQL real: conjunto governado V1 ATIVO em banco descartável, somatório do exercício
 * (§ 1º) escopado ao órgão, natureza registrada, registro legado misto e vigência anual. Órgãos sintéticos; nada de staging.
 */
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import mysql from "mysql2/promise";
import { installGovernedLegalReferenceV1, approveAndActivateReferenceSet } from "../../db/legalReference";
import { computeManifestHashes, LEGAL_REFERENCE_V1_META } from "../../domain/legalReference/manifestV1";
import { assessArt75, checkLegacyDispensaValue } from "../../services/legalFrameworkAssistant";
import { useGlobalFixtureLock } from "../helpers/globalFixtureLock";

const DB = process.env.DATABASE_URL;
const ORG_A = 997731;
const ORG_B = 997732; // outro órgão: suas dispensas nunca entram no somatório de A
const ORG_C = 997733; // unidade gestora e exercício financeiro (guardas do § 1º)
const UG = "UG sintética";

async function cleanReference(conn: mysql.Connection) {
  await conn.execute("DELETE FROM legal_reference_set_events");
  await conn.execute("DELETE FROM legal_value_overrides");
  await conn.execute("DELETE FROM legal_reference_entries");
  await conn.execute("DELETE FROM legal_reference_sets");
}

useGlobalFixtureLock("legal_reference");

describe.skipIf(!DB)("DOC-MODELS — art. 75, I/II (MySQL real)", () => {
  let conn: mysql.Connection;
  const stamp = Date.now();
  let legacyArticleId = 0;

  const insertDispensa = async (org: number, value: number, o: { locator?: string; legacyArticleId?: number; nature?: string; status?: string; year?: number; createdAt?: string; asOfDate?: string; managingUnit?: string }) => {
    const art75 = { ...(o.nature ? { objectNature: o.nature } : {}), ...(o.asOfDate ? { asOfDate: o.asOfDate } : {}), ...(o.managingUnit ? { managingUnit: o.managingUnit } : {}) };
    await conn.execute(
      `INSERT INTO direct_contracts (organizationId, number, year, type, legalArticleId, legalReferenceLocator, object, justification, value, status, metadata, createdBy, createdAt)
       VALUES (?, ?, ?, 'dispensa', ?, ?, 'Objeto sintético de teste', 'Justificativa sintética de teste', ?, ?, ?, 1, ?)`,
      [org, `T-${stamp}-${Math.random().toString(36).slice(2, 7)}`, o.year ?? 2026, o.legacyArticleId ?? null, o.locator ?? null, value, o.status ?? "draft",
        Object.keys(art75).length ? JSON.stringify({ art75 }) : null, o.createdAt ?? "2026-06-01 12:00:00"],
    );
  };

  beforeAll(async () => {
    conn = await mysql.createConnection(DB!);
    await cleanReference(conn);
    await installGovernedLegalReferenceV1();
    await approveAndActivateReferenceSet({
      version: LEGAL_REFERENCE_V1_META.version, expectedReferenceHash: computeManifestHashes().referenceSetContentHash,
      actorUserId: 1, approvalSource: "test-sintetico",
    });
    const [r] = await conn.execute<mysql.ResultSetHeader>(
      `INSERT INTO direct_contract_legal_articles (type, article, inciso, description, summary, valueLimit, isActive)
       VALUES ('dispensa', 'Art. 75, I', 'I', 'texto legado misto', 'Contratação de até R$ 50.000 (serviços e compras) ou R$ 100.000 (obras)', 10000000, 1)`);
    legacyArticleId = r.insertId;
    // Órgão A — exercício 2026
    await insertDispensa(ORG_A, 2000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA" });
    await insertDispensa(ORG_A, 2000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA" });
    await insertDispensa(ORG_A, 9000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA", status: "cancelled" }); // cancelada: fora
    await insertDispensa(ORG_A, 3000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA", year: 2025, createdAt: "2025-06-01 12:00:00" }); // outro exercício: fora
    await insertDispensa(ORG_A, 400000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "OUTRO_SERVICO" });
    await insertDispensa(ORG_A, 1500000, { legacyArticleId }); // legado misto, sem natureza ⇒ não classificado
    await insertDispensa(ORG_A, 50000000, { locator: "lei-14.133-2021/art-74/inc-I" }); // não é dispensa por valor
    // Órgão B — valores altos que NUNCA podem contaminar A
    await insertDispensa(ORG_B, 6000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA" });
    // Órgão C — duas unidades gestoras; numeração de 2025 com contratação em 2026 (exercício pela data, não pela numeração)
    await insertDispensa(ORG_C, 3000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA", managingUnit: "Fundo Municipal de Saúde" });
    await insertDispensa(ORG_C, 3000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA", managingUnit: "Administração direta" });
    await insertDispensa(ORG_C, 1000000, { locator: "lei-14.133-2021/art-75/inc-II", nature: "COMPRA", year: 2025, createdAt: "2025-12-31 23:30:00", asOfDate: "2026-01-02", managingUnit: "Fundo Municipal de Saúde" });
  }, 60_000);

  afterAll(async () => {
    if (!conn) return;
    await conn.execute("DELETE FROM direct_contracts WHERE organizationId IN (?, ?, ?)", [ORG_A, ORG_B, ORG_C]).catch(() => {});
    await conn.execute("DELETE FROM direct_contract_legal_articles WHERE id = ?", [legacyArticleId]).catch(() => {});
    await cleanReference(conn).catch(() => {});
    await conn.end();
  });

  it("compra de R$ 5 mil em A: própria + mesma natureza (R$ 40 mil) + não classificado (R$ 15 mil) = R$ 60 mil < R$ 65.492,11 ⇒ dentro; B, canceladas, outro exercício e art. 74 não entram", async () => {
    const a = await assessArt75("II", 500000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_A, managingUnit: UG });
    expect(a).toMatchObject({ status: "DENTRO_DO_LIMITE", limitCents: 6549211, aggregateCents: 6000000 });
    // mesmo cenário sem unidade gestora declarada: tenant ≠ unidade gestora ⇒ pendência (nunca positivo), sem bloquear
    expect(await assessArt75("II", 500000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_A })).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false });
  });

  it("compra de R$ 25 mil em A ⇒ somatório atinge o limite ⇒ pendência de possível fracionamento (não bloqueia)", async () => {
    const a = await assessArt75("II", 2500000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_A });
    expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", blocking: false, summation: "APLICADA" });
  });

  it("mesmo valor em B (sem dispensas de A) ⇒ só o próprio histórico de B conta", async () => {
    const b = await assessArt75("II", 500000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_B, managingUnit: UG });
    expect(b).toMatchObject({ status: "DENTRO_DO_LIMITE", aggregateCents: 6500000 });
  });

  it("registro legado 'Art. 75, I' (seed novo, só inciso I) + compra ⇒ incompatível (nunca o limite de obras, R$ 130.984,20)", async () => {
    const c = await checkLegacyDispensaValue({ article: "Art. 75, I", inciso: "I", summary: "Dispensa em razão do valor — obras" }, 10000000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_A });
    expect(c).toMatchObject({ status: "ART75_VALOR", assessment: { status: "INCISO_INCOMPATIVEL_COM_NATUREZA", blocking: true, applicableInciso: "II" } });
  });

  it("registro legado MISTO + compra ⇒ avaliado no inciso II pela natureza (bases instaladas continuam atendendo compras)", async () => {
    const mixed = { article: "Art. 75, I", inciso: "I", summary: "Contratação de até R$ 50.000 (serviços e compras) ou R$ 100.000 (obras)" };
    const ok = await checkLegacyDispensaValue(mixed, 100000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_B });
    expect(ok).toMatchObject({ status: "ART75_VALOR", assessment: { applicableInciso: "II", limitCents: 6549211 } });
    const over = await checkLegacyDispensaValue(mixed, 7000000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_B });
    expect(over).toMatchObject({ assessment: { status: "ACIMA_DO_LIMITE", blocking: true } });
    // sem natureza: teto do inciso I (o maior) — valor acima bloqueia, nunca enquadra positivamente
    const noNature = await checkLegacyDispensaValue(mixed, 14000000, "2026-12-12", { nature: null, organizationId: ORG_B });
    expect(noNature).toMatchObject({ assessment: { status: "ACIMA_DO_LIMITE", blocking: true } });
  });

  it("obra no inciso I: R$ 110 mil (+ R$ 15 mil do legado misto não classificado) ⇒ dentro; R$ 120 mil ⇒ pendência de somatório", async () => {
    const a = await assessArt75("I", 11000000, "2026-12-12", { nature: "OBRA_ENGENHARIA", organizationId: ORG_A, managingUnit: UG });
    expect(a).toMatchObject({ status: "DENTRO_DO_LIMITE", limitCents: 13098420, aggregateCents: 12500000 });
    const b = await assessArt75("I", 12000000, "2026-12-12", { nature: "OBRA_ENGENHARIA", organizationId: ORG_A });
    expect(b).toMatchObject({ status: "SOMATORIO_PENDENTE", blocking: false });
  });

  it("data em 2027 com o conjunto que só tem o valor de 2026 ⇒ LIMITE_NAO_VERIFICADO (sem reutilizar 2026)", async () => {
    const a = await assessArt75("II", 100000, "2027-01-15", { nature: "COMPRA", organizationId: ORG_A });
    expect(a).toMatchObject({ status: "LIMITE_NAO_VERIFICADO", blocking: false, positive: false });
  });

  it("§ 7º fora da cobertura do conjunto V1 ⇒ manutenção de veículos sem dispensa do somatório, com pendência", async () => {
    const a = await assessArt75("I", 500000, "2026-12-12", { nature: "MANUTENCAO_VEICULOS", organizationId: ORG_A });
    expect(a.summation).toBe("APLICADA");
    expect(a.pendencias.join(" ")).toMatch(/§ 7º, não verificado/);
  });

  it("§ 1º e UNIDADE GESTORA declarada (texto, sem cadastro autoritativo): nenhum registro do órgão é excluído por grafia/unidade; numeração de 2025 contratada em 2026 entra em 2026", async () => {
    // C: Fundo 30 mil + Administração direta 30 mil + numeração 2025/contratação 2026 10 mil = 70 mil — tudo entra, qualquer que seja a unidade declarada
    const fundo = await assessArt75("II", 200000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_C, managingUnit: "FUNDO MUNICIPAL DE SAÚDE" });
    expect(fundo).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false, aggregateCents: 7200000 });
    // sem unidade gestora: mesma soma, pendência
    expect(await assessArt75("II", 200000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_C })).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, aggregateCents: 7200000 });
    // o registro de numeração 2025 com avaliação em 2026 entra: sem ele seriam 62 mil (< limite) — logo a pendência prova a inclusão
    expect(await assessArt75("II", 200000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_C, managingUnit: "Administração direta" })).toMatchObject({ aggregateCents: 7200000 });
  });

  it("isolamento entre tenants com a MESMA grafia de unidade: o órgão B não soma os registros do órgão C", async () => {
    const b = await assessArt75("II", 100000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_B, managingUnit: "Fundo Municipal de Saúde" });
    expect(b).toMatchObject({ status: "DENTRO_DO_LIMITE", aggregateCents: 6100000 });
  });

  it("mesmo ramo em outra classe do inciso II (A: compra 40 mil + outro serviço 4 mil + não classificado 15 mil): R$ 7 mil ⇒ pendência", async () => {
    const a = await assessArt75("II", 700000, "2026-12-12", { nature: "COMPRA", organizationId: ORG_A, managingUnit: UG });
    expect(a).toMatchObject({ status: "SOMATORIO_PENDENTE", positive: false, blocking: false, aggregateCents: 6600000 });
    expect(a.pendencias.join(" ")).toMatch(/MESMO ramo de atividade em outra classe/);
  });
});
