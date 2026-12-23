import { describe, expect, it } from "vitest";
import { firstStepsForRole } from "./firstSteps";

describe("COMMERCIAL-READINESS-01 — primeiros passos por papel", () => {
  it("administrador do órgão vê configuração mínima na ordem identidade → equipe → modelos → processo", () => {
    for (const role of ["owner", "admin"]) expect(firstStepsForRole(role).map((s) => s.key)).toEqual(["identidade", "equipe", "modelos", "processo"]);
  });
  it("gestor e operador veem só a entrada de trabalho — a autoridade segue no backend", () => {
    for (const role of ["manager", "operator"]) expect(firstStepsForRole(role).map((s) => s.key)).toEqual(["processo"]);
  });
  it("visualizador (e papel ausente/desconhecido) não recebe convite para criar processo: só a consulta", () => {
    for (const role of ["viewer", undefined, null, "qualquer"]) expect(firstStepsForRole(role).map((s) => s.key)).toEqual(["acompanhar"]);
  });
  it("todos os destinos são rotas existentes do app", () => {
    for (const s of [...firstStepsForRole("owner"), ...firstStepsForRole("viewer")]) expect(["/personalizacao-documentos", "/usuarios", "/modelos-institucionais", "/processos"]).toContain(s.path);
  });
});
