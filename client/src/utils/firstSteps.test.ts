import { describe, expect, it } from "vitest";
import { firstStepsForRole } from "./firstSteps";

describe("COMMERCIAL-READINESS-01 — primeiros passos por papel", () => {
  it("administrador do órgão vê configuração mínima na ordem identidade → equipe → modelos → processo", () => {
    for (const role of ["owner", "admin"]) expect(firstStepsForRole(role).map((s) => s.key)).toEqual(["identidade", "equipe", "modelos", "processo"]);
  });
  it("demais papéis (e papel ausente) veem só a entrada de trabalho — a autoridade segue no backend", () => {
    for (const role of ["manager", "operator", "viewer", undefined, null, "qualquer"]) expect(firstStepsForRole(role).map((s) => s.key)).toEqual(["processo"]);
  });
  it("todos os destinos são rotas existentes do app", () => {
    for (const s of firstStepsForRole("owner")) expect(["/personalizacao-documentos", "/usuarios", "/modelos-institucionais", "/processos"]).toContain(s.path);
  });
});
