/**
 * PROMPT 11.6 — Zip Slip em server/services/proposalZipGenerator.ts.
 *
 * Reprodução: o `archiver` só remove `../` e `/` do INÍCIO do nome; `Documentos-Empresa/../../x` atravessa
 * e um extrator ingênuo grava fora do diretório de destino. Correção: o nome vindo do banco vira só um
 * nome-base seguro (`safeArchiveEntryName`), sempre dentro de `Documentos-Empresa/`, único no pacote
 * (`UniqueFileNamer`). Dados fictícios; nenhum acesso a S3/banco reais (módulos substituídos).
 */
import { describe, it, expect, vi, beforeEach } from "vitest";
import { inflateRawSync, crc32 } from "node:zlib";
import { zipParts } from "../helpers/xlsxParts";
import { safeArchiveEntryName, UniqueFileNamer } from "../../services/packageAuthority";

const companyDocs: Array<{ type: string; fileKey: string | null; fileName: string | null }> = [];

vi.mock("../../db", () => ({ getAllCompanyDocuments: vi.fn(async () => companyDocs) }));
vi.mock("../../storage", () => ({ storageGet: vi.fn(async (key: string) => ({ url: `https://storage.invalid/${encodeURIComponent(key)}` })) }));
vi.mock("../../services/proposalGenerator", () => ({
  generatePropostaComercial: vi.fn(async () => Buffer.from("%PDF-proposta")),
  generateMinutaContrato:   vi.fn(async () => Buffer.from("contrato")),
  generateTermoReferencia:  vi.fn(async () => Buffer.from("tr")),
}));

/** Nomes das entradas lidos do diretório central do ZIP (o que um extrator usaria). */
function centralDirectoryNames(zip: Buffer): string[] {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  expect(eocd).toBeGreaterThanOrEqual(0);
  let p = zip.readUInt32LE(eocd + 16);
  const names: string[] = [];
  while (zip.readUInt32LE(p) === 0x02014b50) {
    const n = zip.readUInt16LE(p + 28), e = zip.readUInt16LE(p + 30), c = zip.readUInt16LE(p + 32);
    names.push(zip.subarray(p + 46, p + 46 + n).toString("utf8"));
    p += 46 + n + e + c;
  }
  return names;
}

/** Conteúdo de cada entrada (descomprimido) com verificação do CRC-32 declarado. */
function readEntries(zip: Buffer): Map<string, Buffer> {
  let eocd = -1;
  for (let i = zip.length - 22; i >= 0; i--) if (zip.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  let p = zip.readUInt32LE(eocd + 16);
  const out = new Map<string, Buffer>();
  while (zip.readUInt32LE(p) === 0x02014b50) {
    const method = zip.readUInt16LE(p + 10), crc = zip.readUInt32LE(p + 16), csize = zip.readUInt32LE(p + 20);
    const n = zip.readUInt16LE(p + 28), e = zip.readUInt16LE(p + 30), c = zip.readUInt16LE(p + 32), lho = zip.readUInt32LE(p + 42);
    const name = zip.subarray(p + 46, p + 46 + n).toString("utf8");
    const start = lho + 30 + zip.readUInt16LE(lho + 26) + zip.readUInt16LE(lho + 28);
    const raw = zip.subarray(start, start + csize);
    const data = method === 8 ? inflateRawSync(raw) : Buffer.from(raw);
    expect(crc32(data) >>> 0).toBe(crc);
    out.set(name, data);
    p += 46 + n + e + c;
  }
  return out;
}

/** Destino que um extrator ingênuo calcularia (join + normalize POSIX). */
function escapes(entry: string): boolean {
  const parts: string[] = [];
  for (const seg of entry.replace(/\\/g, "/").split("/")) {
    if (seg === "..") { if (!parts.length) return true; parts.pop(); }
    else if (seg && seg !== ".") parts.push(seg);
  }
  return entry.startsWith("/") || /^[A-Za-z]:/.test(entry);
}

const MALICIOUS = [
  "../../../etc/passwd",
  "..\\..\\Windows\\System32\\evil.dll",
  "/etc/cron.d/x",
  "C:\\Users\\Public\\x.bat",
  "sub/../../fora.pdf",
  "..",
  ".",
  "",
  "   ",
  "nul.pdf",
  "a\u0000b.pdf",
  "a\nb\r.pdf",
  "x".repeat(500) + ".pdf",
  '<>:"|?*.pdf',
];

describe("S–W · nomes de entrada ZIP", () => {
  it("reprodução: o archiver preserva `../` no meio do nome (vetor de Zip Slip existia)", async () => {
    const names = centralDirectoryNames(await zipParts({ "Documentos-Empresa/../../fora.txt": "x" }));
    expect(names).toEqual(["Documentos-Empresa/../../fora.txt"]);
    expect(escapes(names[0])).toBe(true);
  });

  it("S · nomes legítimos (acentos, espaços, extensão) são preservados", () => {
    expect(safeArchiveEntryName("Certidão Negativa de Débitos.pdf")).toBe("Certidão Negativa de Débitos.pdf");
    expect(safeArchiveEntryName("CNPJ 12.345.678-0001-90.PDF")).toBe("CNPJ 12.345.678-0001-90.PDF");
    expect(safeArchiveEntryName("contrato_social_v2.docx")).toBe("contrato_social_v2.docx");
    expect(safeArchiveEntryName("Certida\u0303o.pdf")).toBe("Certidão.pdf"); // NFD → NFC
  });

  it("T · nomes inválidos/maliciosos viram nome-base seguro (sem separador, `..`, raiz, controle)", () => {
    for (const raw of MALICIOUS) {
      const safe = safeArchiveEntryName(raw, "DOCUMENTO.pdf");
      expect(safe.length).toBeGreaterThan(0);
      expect(safe.length).toBeLessThanOrEqual(120);
      expect(safe).not.toMatch(/[\\/\u0000-\u001f<>:"|?*]/);
      expect(safe).not.toMatch(/^\.+$/);
      expect(safe.startsWith(".")).toBe(false);
      expect(escapes(`Documentos-Empresa/${safe}`)).toBe(false);
    }
    expect(safeArchiveEntryName("../../../etc/passwd")).toBe("passwd");
    expect(safeArchiveEntryName("..", "DOCUMENTO.pdf")).toBe("DOCUMENTO.pdf");
    expect(safeArchiveEntryName("nul.pdf")).toBe("_nul.pdf");
    expect(safeArchiveEntryName("x".repeat(500) + ".pdf").endsWith(".pdf")).toBe(true);
  });

  it("U · colisões: nomes repetidos (inclusive só por maiúsculas) recebem sufixo determinístico", () => {
    const namer = new UniqueFileNamer();
    const got = ["a.pdf", "A.PDF", "a.pdf", "sub/../a.pdf"].map((n) => namer.claim(`Documentos-Empresa/${safeArchiveEntryName(n)}`));
    expect(got).toEqual(["Documentos-Empresa/a.pdf", "Documentos-Empresa/A_2.PDF", "Documentos-Empresa/a_3.pdf", "Documentos-Empresa/a_4.pdf"]);
  });

  describe("V/W · generateProposalZip (pacote real, dependências substituídas)", () => {
    beforeEach(() => {
      companyDocs.length = 0;
      vi.stubGlobal("fetch", vi.fn(async (url: string) => new Response(Buffer.from(`conteudo:${url}`))));
    });

    it("estrutura segura: toda entrada fica no pacote, sem travessia, sem colisão com as fixas, conteúdo íntegro", async () => {
      companyDocs.push(
        ...MALICIOUS.map((fileName, i) => ({ type: "certidao", fileKey: `docs/${i}`, fileName })),
        { type: "cnpj", fileKey: "docs/legit", fileName: "Cartão CNPJ.pdf" },
        { type: "cnpj", fileKey: "docs/dup", fileName: "Cartão CNPJ.pdf" },
        { type: "../../tipo", fileKey: "docs/semnome", fileName: null },
        { type: "x", fileKey: null, fileName: "sem-arquivo.pdf" },
      );
      const { generateProposalZip } = await import("../../services/proposalZipGenerator");
      const zip = await generateProposalZip({
        orgaoNome: "Órgão Fictício", orgaoCnpj: "00.000.000/0000-00", orgaoEndereco: "Rua Fictícia", orgaoCidade: "Cidade",
        orgaoEstado: "PR", orgaoCep: "00000-000", responsavelNome: "Pessoa Fictícia", responsavelEmail: "ficticio@example.invalid",
        responsavelTelefone: "0000-0000", planName: "Plano", planPrice: 1, planSlug: "plano",
      });
      const names = centralDirectoryNames(zip);
      expect(names.slice(0, 3)).toEqual(["1-Proposta-Comercial.pdf", "2-Minuta-Contrato.docx", "3-Termo-Referencia.docx"]);
      const docs = names.slice(3);
      expect(docs).toHaveLength(MALICIOUS.length + 3); // o documento sem fileKey não entra (comportamento mantido)
      for (const n of docs) {
        expect(n.startsWith("Documentos-Empresa/")).toBe(true);
        expect(n.slice("Documentos-Empresa/".length)).not.toMatch(/[\\/]/);
        expect(escapes(n)).toBe(false);
      }
      expect(new Set(names.map((n) => n.toLowerCase())).size).toBe(names.length);
      expect(docs).toContain("Documentos-Empresa/Cartão CNPJ.pdf");
      expect(docs).toContain("Documentos-Empresa/Cartão CNPJ_2.pdf");
      expect(docs).toContain("Documentos-Empresa/TIPO.pdf");
      expect(docs).toContain("Documentos-Empresa/passwd");
      // W · integridade: CRC confere e cada entrada carrega exatamente o conteúdo do seu documento.
      const entries = readEntries(zip);
      expect(entries.get("1-Proposta-Comercial.pdf")?.toString()).toBe("%PDF-proposta");
      expect(entries.get("Documentos-Empresa/Cartão CNPJ.pdf")?.toString()).toBe(`conteudo:https://storage.invalid/${encodeURIComponent("docs/legit")}`);
      expect(entries.get("Documentos-Empresa/Cartão CNPJ_2.pdf")?.toString()).toBe(`conteudo:https://storage.invalid/${encodeURIComponent("docs/dup")}`);
    });
  });
});

describe("auditoria independente — nomes ZIP", () => {
  it("barras parecidas, bidi e nomes reservados com vários pontos são neutralizados", () => {
    expect(safeArchiveEntryName("a∕..∕b.pdf")).not.toMatch(/[∕]/);
    expect(safeArchiveEntryName("．．／x.pdf")).not.toMatch(/／/);
    expect(safeArchiveEntryName("a⁄b.pdf")).toBe("a_b.pdf");
    expect(safeArchiveEntryName("‮fdp.exe")).toBe("fdp.exe");
    expect(safeArchiveEntryName("nul.tar.gz")).toBe("_nul.tar.gz");
    expect(safeArchiveEntryName("CONIN$")).toBe("_CONIN$");
    expect(safeArchiveEntryName("COM¹.txt")).toBe("_COM¹.txt");
  });
});
