/**
 * ADMIN-UX-03 — validação SÍNCRONA e completa do logotipo antes de qualquer uso pelo PDFKit.
 *
 * Motivo: o PDFKit (png-js) decodifica PNG com alfa de forma ASSÍNCRONA e lança o erro dentro de um callback do zlib —
 * fora de qualquer try/catch —, o que derrubaria o processo com um PNG corrompido. Um PNG pequeno com dimensões enormes
 * (bomba de descompressão) também bloquearia o servidor. Por isso o logotipo é inspecionado aqui, de forma síncrona e
 * limitada, no upload (recusa) e de novo antes de desenhar no PDF (omite com aviso — cobre também snapshots antigos).
 */
import { inflateSync } from "node:zlib";

/** Limite por lado: o logotipo é desenhado em 180×60 pt; 2048 px sobra com folga e mantém a decodificação barata. */
export const LOGO_MAX_SIDE_PX = 2048;

export type LogoImageCheck = { ok: true; width: number; height: number } | { ok: false; reason: string };

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const CHANNELS: Record<number, number> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };
const VALID_DEPTHS: Record<number, number[]> = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };

function fail(reason: string): LogoImageCheck {
  return { ok: false, reason };
}

function sideOk(width: number, height: number): boolean {
  return width >= 1 && height >= 1 && width <= LOGO_MAX_SIDE_PX && height <= LOGO_MAX_SIDE_PX;
}

/** PNG: estrutura de chunks, IHDR coerente, sem entrelaçamento, IDAT descomprimível no tamanho exato e filtros válidos. */
export function inspectPng(buf: Buffer): LogoImageCheck {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return fail("PNG inválido (assinatura).");
  let pos = 8;
  let header: { width: number; height: number; depth: number; colorType: number; interlace: number } | null = null;
  let hasPalette = false;
  let ended = false;
  const idat: Buffer[] = [];
  while (pos + 8 <= buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString("latin1", pos + 4, pos + 8);
    const dataStart = pos + 8;
    const dataEnd = dataStart + len;
    if (dataEnd + 4 > buf.length) return fail("PNG truncado.");
    const data = buf.subarray(dataStart, dataEnd);
    if (type === "IHDR") {
      if (header || len !== 13) return fail("PNG inválido (cabeçalho).");
      header = { width: data.readUInt32BE(0), height: data.readUInt32BE(4), depth: data[8], colorType: data[9], interlace: data[12] };
    } else if (!header) {
      return fail("PNG inválido (cabeçalho ausente).");
    } else if (type === "PLTE") {
      hasPalette = len > 0 && len % 3 === 0;
    } else if (type === "IDAT") {
      idat.push(data);
    } else if (type === "IEND") {
      ended = true;
      break;
    }
    pos = dataEnd + 4; // + CRC
  }
  if (!header || !ended || idat.length === 0) return fail("PNG incompleto.");
  const { width, height, depth, colorType, interlace } = header;
  if (!sideOk(width, height)) return fail(`Imagem grande demais (máximo ${LOGO_MAX_SIDE_PX}×${LOGO_MAX_SIDE_PX} px).`);
  if (!(colorType in CHANNELS) || !VALID_DEPTHS[colorType].includes(depth)) return fail("PNG com formato de cor não suportado.");
  if (colorType === 3 && !hasPalette) return fail("PNG indexado sem paleta.");
  if (interlace !== 0) return fail("PNG entrelaçado não é aceito — exporte o logotipo sem entrelaçamento.");
  const rowBytes = Math.ceil((width * CHANNELS[colorType] * depth) / 8);
  const expected = height * (rowBytes + 1);
  let raw: Buffer;
  try {
    raw = inflateSync(Buffer.concat(idat), { maxOutputLength: expected + 1 });
  } catch {
    return fail("PNG corrompido (dados de imagem ilegíveis).");
  }
  if (raw.length !== expected) return fail("PNG corrompido (tamanho dos dados de imagem incoerente).");
  for (let row = 0; row < height; row++) {
    if (raw[row * (rowBytes + 1)] > 4) return fail("PNG corrompido (filtro de linha inválido).");
  }
  return { ok: true, width, height };
}

/** JPEG: procura o SOF (dimensões) percorrendo os marcadores; o PDFKit só incorpora o JPEG, sem decodificar. */
export function inspectJpeg(buf: Buffer): LogoImageCheck {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return fail("JPEG inválido (assinatura).");
  let pos = 2;
  while (pos + 4 <= buf.length) {
    if (buf[pos] !== 0xff) return fail("JPEG corrompido (marcador).");
    const marker = buf[pos + 1];
    if (marker === 0xff) { pos += 1; continue; }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) { pos += 2; continue; }
    const len = buf.readUInt16BE(pos + 2);
    if (len < 2 || pos + 2 + len > buf.length) return fail("JPEG truncado.");
    const isSof = marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc;
    if (isSof) {
      if (len < 7) return fail("JPEG corrompido (SOF).");
      const height = buf.readUInt16BE(pos + 5);
      const width = buf.readUInt16BE(pos + 7);
      if (!sideOk(width, height)) return fail(`Imagem grande demais (máximo ${LOGO_MAX_SIDE_PX}×${LOGO_MAX_SIDE_PX} px).`);
      return { ok: true, width, height };
    }
    if (marker === 0xd9 || marker === 0xda) break;
    pos += 2 + len;
  }
  return fail("JPEG sem dimensões legíveis.");
}

/** Escolhe pelo conteúdo (assinatura), nunca só pelo MIME declarado. */
export function inspectLogoImage(buf: Buffer): LogoImageCheck {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(PNG_SIGNATURE)) return inspectPng(buf);
  if (buf.length >= 2 && buf[0] === 0xff && buf[1] === 0xd8) return inspectJpeg(buf);
  return fail("Formato de imagem não suportado (use PNG ou JPEG).");
}
