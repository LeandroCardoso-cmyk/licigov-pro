/**
 * COMMERCIAL-READINESS-01 — contrato textual do bloqueio de licença e da entrada do órgão (sem banco).
 * O bloqueio em si (off/observe/enforce, estados, escopo, consulta preservada) já é provado por `admin-1`/`admin-6`.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { MODULE_NOT_LICENSED_MESSAGE } from "../../services/moduleLicenseEnforcement";

const root = path.resolve(__dirname, "../../..");

describe("COMMERCIAL-READINESS-01", () => {
  it("a recusa por licença diz o que continua disponível e com quem agir, sem prometer preço, prazo ou contratação automática", () => {
    expect(MODULE_NOT_LICENSED_MESSAGE).toContain("não está disponível");
    expect(MODULE_NOT_LICENSED_MESSAGE).toMatch(/Consultas e exportações .* continuam disponíveis/);
    expect(MODULE_NOT_LICENSED_MESSAGE).toMatch(/administrador do órgão .* suporte do LiciGov Pro/);
    expect(MODULE_NOT_LICENSED_MESSAGE).not.toMatch(/R\$|\bpre[çc]o\b|\bdias?\b|automatic/i);
  });

  it("a tela de boas-vindas usa a lista única de primeiros passos (sem rota ou fluxo próprio)", () => {
    const src = readFileSync(path.join(root, "client/src/pages/BemVindo.tsx"), "utf8");
    expect(src).toContain("firstStepsForRole(role)");
    expect(src).not.toMatch(/trpc\.\w+\.\w+\.useMutation/); // nenhuma escrita ao abrir a tela
  });
});
