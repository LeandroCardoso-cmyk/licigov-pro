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
const MAX_ATTRIBUTES = 500_000;
/** Conteúdo que encolhe mais de três vezes é texto ou XML (foto não encolhe): vira objetos em memória e tem teto próprio. */
const MAX_DENSE = 12 * 1024 * 1024;
const EOCD = 0x06054b50;
const CENTRAL = 0x02014b50;
const LOCAL = 0x04034b50;
const LT = 0x3c;
const EQUALS = 0x3d;

function occurrences(data: Buffer, byte: number, max: number): number {
  let n = 0;
  for (let p = data.indexOf(byte); p !== -1 && n <= max; p = data.indexOf(byte, p + 1)) n++;
  return n;
}

/** `true` quando o arquivo é grande demais, usa zip64 ou não pôde ser medido com segurança. */
export function docxTooHeavy(buf: Buffer): boolean {
  try {
    let end = buf.length - 22;
    const floor = Math.max(0, end - 65_535);
    while (end >= floor && buf.readUInt32LE(end) !== EOCD) end--;
    if (end < floor) return true;
    const entries = buf.readUInt16LE(end + 10);
    let at = buf.readUInt32LE(end + 16);
    // Qualquer campo fora do comum faz o leitor de ZIP procurar outro diretório (ZIP64, vários discos, deslocamento): só passa o ZIP simples.
    if (buf.readUInt32LE(end + 4) !== 0 || buf.readUInt16LE(end + 8) !== entries || entries === 0xffff || at + buf.readUInt32LE(end + 12) !== end) return true;
    let inflated = 0;
    let dense = 0;
    let tags = 0;
    let attributes = 0;
    // O leitor de ZIP percorre o diretório inteiro, não só o total declarado: a contagem tem de fechar exatamente no fim dele.
    let seen = 0;
    while (at < end) {
      if (buf.readUInt32LE(at) !== CENTRAL || ++seen > entries) return true;
      const method = buf.readUInt16LE(at + 10);
      const compressed = buf.readUInt32LE(at + 20);
      const local = buf.readUInt32LE(at + 42);
      at += 46 + buf.readUInt16LE(at + 28) + buf.readUInt16LE(at + 30) + buf.readUInt16LE(at + 32);
      if (compressed === 0xffffffff || local === 0xffffffff || buf.readUInt32LE(local) !== LOCAL) return true;
      const from = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const raw = buf.subarray(from, from + compressed);
      const left = MAX_INFLATED - inflated;
      if (left <= 0) return true;
      const data = method === 0 ? raw : inflateRawSync(raw, { maxOutputLength: left });
      inflated += data.length;
      if (inflated > MAX_INFLATED) return true;
      // Conta em toda entrada: nome, extensão e primeiros bytes não provam que o conteúdo é imagem. Foto real tem um "<" a cada 256 bytes,
      // e o teto de tamanho a mantém abaixo do limite de marcações.
      if (data.length > raw.length * 3) dense += data.length;
      tags += occurrences(data, LT, MAX_TAGS);
      attributes += occurrences(data, EQUALS, MAX_ATTRIBUTES);
      if (dense > MAX_DENSE || tags > MAX_TAGS || attributes > MAX_ATTRIBUTES) return true;
    }
    return seen !== entries || at !== end;
  } catch {
    return true;
  }
}
