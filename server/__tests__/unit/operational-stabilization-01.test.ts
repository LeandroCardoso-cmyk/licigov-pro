/**
 * OPERATIONAL-STABILIZATION-01 — regras puras.
 *  A) vínculo do parecer jurídico INTERNO com a versão EXATA da minuta do contrato (id + versão + hash do conteúdo, pelo snapshot da referência).
 *  B) data CIVIL de Brasília × instante UTC: casos de fronteira com relógio determinístico (a causa das falhas da CI entre 00h e 03h UTC).
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { brasiliaDateIso } from "../../domain/brazilianDateTime";
import {
  CONTRACT_OPINION_ORIGIN_DOMAIN, assessInternalOpinionBinding, contractTermSnapshotSource, officialContentHash, validateDeclaredLegalControl, validateSignature,
} from "../../domain/contractLifecycle";
import { documentReferenceSnapshot } from "../../domain/documentReference";
import { todaySaoPaulo } from "../helpers/addendumLegalControl";

const snap = (id: string, v: number, src?: string) => documentReferenceSnapshot(CONTRACT_OPINION_ORIGIN_DOMAIN, id, v, src);
const term = { id: "doc-v2", version: 2, contentHash: officialContentHash("MINUTA v2") };
const pinned = { documentId: term.id, version: term.version, snapshot: snap(term.id, term.version, contractTermSnapshotSource(term.contentHash)) };

describe("A — vínculo do parecer interno com a versão exata da minuta", () => {
  it("corresponde só com id + versão + hash do conteúdo da versão vigente", () => {
    expect(assessInternalOpinionBinding([pinned], term, snap)).toBe("corresponde");
    // hash em maiúsculas no pin é normalizado (mesma regra do pin da formalização)
    expect(assessInternalOpinionBinding([pinned], { ...term, contentHash: term.contentHash.toUpperCase() }, snap)).toBe("corresponde");
  });
  it("outra versão (ou outro documento) ⇒ obsoleto", () => {
    expect(assessInternalOpinionBinding([{ ...pinned, version: 1 }], term, snap)).toBe("outra_versao");
    expect(assessInternalOpinionBinding([{ ...pinned, documentId: "doc-v1" }], term, snap)).toBe("outra_versao");
  });
  it("sem o hash fixado pelo servidor, com conteúdo diferente ou com referências ambíguas ⇒ sem vínculo verificável", () => {
    expect(assessInternalOpinionBinding([], term, snap)).toBe("sem_vinculo");
    expect(assessInternalOpinionBinding([pinned, pinned], term, snap)).toBe("sem_vinculo");
    // documentos informados pelo cliente (sem snapshot do conteúdo) — padrão das solicitações anteriores a esta missão
    expect(assessInternalOpinionBinding([{ ...pinned, snapshot: snap(term.id, term.version) }], term, snap)).toBe("sem_vinculo");
    // mesmo id/versão, conteúdo divergente do examinado
    expect(assessInternalOpinionBinding([pinned], { ...term, contentHash: officialContentHash("MINUTA v2 alterada") }, snap)).toBe("sem_vinculo");
    // snapshot gravado por outro domínio de origem não serve ao contrato
    const otherDomain = { ...pinned, snapshot: documentReferenceSnapshot("contratacao_direta", term.id, term.version, contractTermSnapshotSource(term.contentHash)) };
    expect(assessInternalOpinionBinding([otherDomain], term, snap)).toBe("sem_vinculo");
  });
});

describe("B — data civil de Brasília × instante UTC (relógio determinístico)", () => {
  afterEach(() => { vi.useRealTimers(); });
  const at = (iso: string) => { vi.useFakeTimers({ toFake: ["Date"] }); vi.setSystemTime(new Date(iso)); };
  const signature = (signedOn: string) => ({
    signedOn, signedInstrumentReference: "Contrato sintético nº 1/2026",
    signatories: [{ name: "Autoridade Sintética", role: "Cargo sintético" }, { name: "Representante Sintético", role: "Sócio — sintético" }],
  });

  it.each([
    // [instante UTC, data civil de Brasília, data do instante UTC]
    ["2026-12-14T23:59:59.999Z", "2026-12-14", "2026-12-14"], // 20:59 em Brasília — mesma data
    ["2026-12-15T00:00:00.000Z", "2026-12-14", "2026-12-15"], // início da janela: UTC já é "amanhã"
    ["2026-12-15T01:30:00.000Z", "2026-12-14", "2026-12-15"], // instante da falha observada na CI
    ["2026-12-15T02:59:59.999Z", "2026-12-14", "2026-12-15"], // último milissegundo da janela
    ["2026-12-15T03:00:00.000Z", "2026-12-15", "2026-12-15"], // meia-noite em Brasília — datas voltam a coincidir
    ["2027-01-01T02:30:00.000Z", "2026-12-31", "2027-01-01"], // virada de ano: ainda 31/12 em Brasília
  ])("em %s: Brasília = %s; UTC = %s", (instant, brasilia, utc) => {
    at(instant);
    expect(brasiliaDateIso()).toBe(brasilia);
    expect(todaySaoPaulo()).toBe(brasilia); // helper dos testes = mecanismo do domínio
    expect(new Date().toISOString().slice(0, 10)).toBe(utc);
  });

  it("na janela, a assinatura de HOJE (Brasília) é aceita e a data do instante UTC é recusada como futura — a regra não foi afrouxada", () => {
    at("2026-12-15T01:30:00.000Z");
    const today = brasiliaDateIso();
    expect(validateSignature(signature(today), today).ok).toBe(true);
    const utcDate = new Date().toISOString().slice(0, 10);
    const r = validateSignature(signature(utcDate), today);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.issues.map((i) => i.message)).toContain("a data da assinatura não pode ser futura");
  });

  it("às 03:00:00Z a nova data civil passa a valer (dia seguinte aceito, dia posterior recusado)", () => {
    at("2026-12-15T03:00:00.000Z");
    const today = brasiliaDateIso();
    expect(validateSignature(signature("2026-12-15"), today).ok).toBe(true);
    expect(validateSignature(signature("2026-12-16"), today).ok).toBe(false);
  });

  it("controle jurídico declarado: data de hoje em Brasília aceita na janela; a do instante UTC é futura", () => {
    at("2026-12-15T02:59:59.999Z");
    const today = brasiliaDateIso();
    const lc = (actDate: string) => validateDeclaredLegalControl({ kind: "parecer", reference: "Parecer sintético nº 1/2026", authorName: "Autor sintético", authorRole: "Procurador(a) — sintético", actDate, conclusion: "favoravel" }, today);
    expect(lc("2026-12-14").ok).toBe(true);
    expect(lc("2026-12-15").ok).toBe(false);
  });
});
