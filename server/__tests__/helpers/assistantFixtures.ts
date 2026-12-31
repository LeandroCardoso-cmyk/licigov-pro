/** EXP-V21 (E) — fixtures SINTÉTICAS do Tira Dúvidas: documentos inventados e um provider espião (nenhuma IA real). */
import { Document, Packer, Paragraph } from "docx";
import PDFDocument from "pdfkit";
import type { AIGenerateOptions, AIProvider } from "../../_core/ai/types";

export function textPdf(pages: string[][]): Promise<Buffer> {
  return new Promise((resolve) => {
    const doc = new PDFDocument({ margin: 40 });
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    pages.forEach((lines, i) => { if (i > 0) doc.addPage(); if (lines.length === 0) doc.rect(60, 60, 300, 200).fill("#cccccc"); lines.forEach((l) => doc.fillColor("black").text(l)); });
    doc.end();
  });
}
export const docxOf = (lines: string[]): Promise<Buffer> => Packer.toBuffer(new Document({ sections: [{ children: lines.map((l) => new Paragraph(l)) }] }));

export interface SpyProvider extends AIProvider { calls: { system: string; user: string; maxTokens?: number }[]; reply: string | ((user: string) => string | Promise<string>); finishReason: "stop" | "max_tokens" }
export function spyProvider(reply: SpyProvider["reply"] = "A dispensa por valor segue o art. 75 da Lei nº 14.133/2021."): SpyProvider {
  const p: SpyProvider = {
    name: "gemini", modelId: "gemini-3.8-flash", calls: [], reply, finishReason: "stop",
    generateText: async () => { throw new Error("não usado"); },
    generate: async (o: AIGenerateOptions) => {
      const text = (role: string) => o.messages.filter((m) => m.role === role).map((m) => String(m.content)).join("\n");
      p.calls.push({ system: text("system"), user: text("user"), maxTokens: o.maxTokens });
      const content = typeof p.reply === "function" ? await p.reply(text("user")) : p.reply;
      return { text: content, finishReason: p.finishReason, usage: { inputTokens: 10, outputTokens: 10, totalTokens: 20 } };
    },
  };
  return p;
}
