/**
 * ADMIN-3 — regras puras do financeiro do fornecedor (sem banco): saldo do empenho, competência na vigência, retenções e
 * líquido, situação da nota, chave da nota ativa, tipos de anexo financeiro e contratos estruturais (router com
 * `finance.manage`, migration 0324 aditiva, nenhum cálculo de tributo/emissão de nota/cobrança).
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  commitmentBalance,
  competenceIssue,
  competenceLastDay,
  invoiceActiveCompetenceKey,
  invoiceNetCents,
  invoicePaymentState,
  parseCompetence,
} from "../../domain/commercialFinance";
import { commercialFileCapability, COMMERCIAL_FILE_ENTITY_TYPE_CODES } from "../../domain/commercialRecords";

const read = (p: string) => readFileSync(path.join(process.cwd(), p), "utf8");
const NO_W = { issCents: 0, irrfCents: 0, inssCents: 0, csrfCents: 0, otherWithholdingCents: 0 };

describe("saldo do empenho", () => {
  it("original + reforços − anulações − faturado ativo", () => {
    const mv = [{ kind: "original", amountCents: 6_000_000 }, { kind: "reinforcement", amountCents: 1_000_000 }, { kind: "annulment", amountCents: 500_000 }];
    expect(commitmentBalance(mv, 2_000_000)).toEqual({ committedCents: 6_500_000, billedCents: 2_000_000, availableCents: 4_500_000 });
    expect(commitmentBalance([], 0)).toEqual({ committedCents: 0, billedCents: 0, availableCents: 0 });
  });
});

describe("competência", () => {
  it("formato AAAA-MM válido (2000–2099)", () => {
    expect(parseCompetence("2026-01")).toBe("2026-01");
    expect(parseCompetence(" 2026-12 ")).toBe("2026-12");
    for (const bad of ["2026-13", "2026-00", "26-01", "2026/01", "1999-12", "2100-01", "", null, undefined]) expect(parseCompetence(bad as string)).toBeNull();
  });

  it("último dia do mês (inclusive fevereiro bissexto)", () => {
    expect(competenceLastDay("2026-02")).toBe("2026-02-28");
    expect(competenceLastDay("2028-02")).toBe("2028-02-29");
    expect(competenceLastDay("2026-12")).toBe("2026-12-31");
  });

  it("dentro da vigência (sobreposição de mês) e não futura", () => {
    const c = { startsOn: "2026-01-15", endsOn: "2026-12-10" };
    const today = "2026-12-07";
    expect(competenceIssue("2026-01", c, today)).toBeNull(); // mês do início conta
    expect(competenceIssue("2026-12", c, today)).toBeNull(); // mês corrente e do término contam
    expect(competenceIssue("2025-12", c, today)).toBe("before_contract");
    expect(competenceIssue("2027-01", { startsOn: "2026-01-01", endsOn: "2026-12-31" }, "2027-02-01")).toBe("after_contract");
    expect(competenceIssue("2027-01", c, today)).toBe("future");
    expect(competenceIssue(null, c, today)).toBe("invalid");
    expect(competenceIssue("2026-06", { startsOn: null, endsOn: null }, today)).toBeNull();
  });

  it("chave da nota ativa por contrato+competência", () => {
    expect(invoiceActiveCompetenceKey(42, "2026-03")).toBe("42:2026-03");
  });
});

describe("retenções e líquido", () => {
  it("líquido = bruto − retenções informadas; soma acima do bruto é recusada; valor inválido é recusado", () => {
    expect(invoiceNetCents(1_000_000, { ...NO_W, issCents: 20_000, irrfCents: 15_000, inssCents: 110_000 })).toEqual({ ok: true, netCents: 855_000, withheldCents: 145_000 });
    expect(invoiceNetCents(1_000_000, NO_W)).toEqual({ ok: true, netCents: 1_000_000, withheldCents: 0 });
    expect(invoiceNetCents(1_000_000, { ...NO_W, issCents: 1_000_000 })).toEqual({ ok: true, netCents: 0, withheldCents: 1_000_000 });
    expect(invoiceNetCents(1_000, { ...NO_W, issCents: 600, csrfCents: 401 }).ok).toBe(false);
    expect(invoiceNetCents(1_000, { ...NO_W, irrfCents: -1 }).ok).toBe(false);
    expect(invoiceNetCents(1_000, { ...NO_W, inssCents: 1.5 }).ok).toBe(false);
  });
});

describe("situação da nota (calculada, nunca gravada)", () => {
  const inv = { status: "issued", netCents: 1_000, dueOn: "2026-06-30" };
  it("aberta, parcialmente recebida, vencida, recebida e cancelada", () => {
    expect(invoicePaymentState(inv, 0, "2026-06-30")).toBe("open"); // vence hoje ⇒ ainda não vencida
    expect(invoicePaymentState(inv, 400, "2026-06-01")).toBe("partially_paid");
    expect(invoicePaymentState(inv, 400, "2026-07-01")).toBe("overdue");
    expect(invoicePaymentState(inv, 1_000, "2026-07-01")).toBe("paid");
    expect(invoicePaymentState({ ...inv, dueOn: null }, 0, "2030-01-01")).toBe("open");
    expect(invoicePaymentState({ ...inv, status: "cancelled" }, 0, "2026-07-01")).toBe("cancelled");
  });
});

describe("anexos financeiros", () => {
  it("empenho, nota e comprovante exigem finance.manage; contrato continua commercial.manage", () => {
    expect(COMMERCIAL_FILE_ENTITY_TYPE_CODES).toEqual(expect.arrayContaining(["commercial_contract", "commercial_commitment", "commercial_invoice", "commercial_receipt"]));
    expect(commercialFileCapability("commercial_commitment")).toBe("finance.manage");
    expect(commercialFileCapability("commercial_invoice")).toBe("finance.manage");
    expect(commercialFileCapability("commercial_receipt")).toBe("finance.manage");
    expect(commercialFileCapability("commercial_contract")).toBe("commercial.manage");
    expect(commercialFileCapability("contracts")).toBeNull();
  });
});

describe("contratos estruturais", () => {
  it("router financeiro só com finance.manage e montado no Control Center", () => {
    const src = read("server/routers/controlCenterFinanceRouter.ts").replace(/\/\*[\s\S]*?\*\//g, "");
    expect(src).toContain('platformCapabilityProcedure("finance.manage")');
    expect(src).not.toMatch(/publicProcedure|protectedProcedure|tenantProcedure|adminProcedure\b/);
    expect(read("server/routers/controlCenterRouter.ts")).toMatch(/finance: controlCenterFinanceRouter/);
  });

  it("migration 0324 é aditiva (só CREATE TABLE/INDEX) e o journal a registra", () => {
    const sql = read("drizzle/0324_control_center_finance.sql").replace(/^--.*$/gm, "");
    expect(sql).not.toMatch(/\b(ALTER|DROP|UPDATE|DELETE|TRUNCATE|RENAME)\b/i);
    expect(sql.match(/CREATE TABLE/g)).toHaveLength(4);
    const journal = JSON.parse(read("drizzle/meta/_journal.json")).entries as Array<{ idx: number; tag: string }>;
    expect(journal.find((e) => e.idx === 324)?.tag).toBe("0324_control_center_finance");
  });

  it("o financeiro não emite nota, não calcula tributo, não integra banco e não cobra", () => {
    for (const f of ["server/domain/commercialFinance.ts", "server/db/commercialFinance.ts", "server/routers/controlCenterFinanceRouter.ts"]) {
      const code = read(f).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "");
      expect(code, f).not.toMatch(/fetch\(|axios|stripe|boleto|pix|nfse|aliquota|alíquota|sendEmail|email_outbox/i);
    }
  });
});
