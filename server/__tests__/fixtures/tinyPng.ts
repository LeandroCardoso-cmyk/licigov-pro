/** ADMIN-UX-03 — PNGs gerados em memória (fixtures de logotipo; nenhum arquivo externo). */
import { deflateSync } from "node:zlib";

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
  return Buffer.concat([len, td, c]);
};
const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** PNG com IHDR e IDAT arbitrários — para montar casos válidos e corrompidos. */
export function buildPng(opts: { width: number; height: number; colorType?: number; depth?: number; interlace?: number; idat: Buffer; omitEnd?: boolean }): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(opts.width, 0); ihdr.writeUInt32BE(opts.height, 4);
  ihdr[8] = opts.depth ?? 8; ihdr[9] = opts.colorType ?? 6; ihdr[12] = opts.interlace ?? 0;
  return Buffer.concat([SIGNATURE, chunk("IHDR", ihdr), chunk("IDAT", opts.idat), ...(opts.omitEnd ? [] : [chunk("IEND", Buffer.alloc(0))])]);
}

/** PNG 2×2 RGBA válido. */
export function tinyPng(): Buffer {
  const raw = Buffer.from([0, 16, 185, 129, 255, 16, 185, 129, 255, 0, 16, 185, 129, 255, 16, 185, 129, 255]);
  return buildPng({ width: 2, height: 2, idat: deflateSync(raw) });
}
