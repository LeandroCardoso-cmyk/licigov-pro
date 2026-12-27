/**
 * EXP-V21 (frente E) — Guarda de DOCX para o anexo pontual.
 *
 * O conversor monta o documento inteiro em memória: um arquivo de poucos KB com centenas de milhares de parágrafos passa pela guarda
 * geral de zip-bomb e ocupa mais de 1 GB. Aqui se mede o que de fato custa, a quantidade de marcações, descompactando com teto.
 */
import { inflateRawSync } from "zlib";

const MAX_INFLATED = 40 * 1024 * 1024;
/** Um documento de cem páginas costuma ter dezenas de milhares de marcações. */
const MAX_TAGS = 250_000;
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const LT = 0x3c;

/** `true` quando o arquivo é grande demais, usa zip64 ou não pôde ser medido com segurança. */
export function docxTooHeavy(buf: Buffer): boolean {
  try {
    let end = buf.length - 22;
    const floor = Math.max(0, end - 65_535);
    while (end >= floor && buf.readUInt32LE(end) !== EOCD) end--;
    if (end < floor) return true;
    const entries = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    if (entries === 0xffff || at === 0xffffffff) return true;
    let inflated = 0;
    let tags = 0;
    for (let i = 0; i < entries; i++) {
      if (buf.readUInt32LE(at) !== CENTRAL) return true;
      const method = buf.readUInt16LE(at + 10);
      const compressed = buf.readUInt32LE(at + 20);
      const local = buf.readUInt32LE(at + 42);
      const name = buf.toString("utf8", at + 46, at + 46 + buf.readUInt16LE(at + 28));
      at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
      if (compressed === 0xffffffff || local === 0xffffffff || buf.readUInt32LE(local) !== LOCAL) return true;
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const raw = buf.subarray(from, from + compressed);
      const left = MAX_INFLATED - inflated;
      if (left <= 0) return true;
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: left });
      inflated += data.length;
      if (inflated > MAX_INFLATED) return true;
      if (/\.(?:xml|rels)$/i.test(name)) for (let p = data.indexOf(LT); p !== -1; p = data.indexOf(LT, p + 1)) if (++tags > MAX_TAGS) return true;
    }
    return false;
  } catch {
    return true;
  }
}
