/** EXP-V21 B1 — lógica pura do console de assistentes conectados. */
import { describe, expect, it } from "vitest";
import { MCP_TOOLS } from "../../../../server/mcp/tools";
import { activityLabel, summarizeActivity } from "./activity";
import { readAuthorizationParams } from "./authorizationParams";

const OK = "?response_type=code&client_id=a&redirect_uri=b&code_challenge=c&code_challenge_method=S256&state=s";

describe("pedido de autorização na URL", () => {
  it("lê o pedido completo", () => {
    expect(readAuthorizationParams(OK)).toMatchObject({ responseType: "code", clientId: "a", redirectUri: "b", codeChallenge: "c", codeChallengeMethod: "S256", state: "s" });
  });
  it("recusa pedido incompleto ou com parâmetro repetido", () => {
    for (const q of ["", OK.replace("client_id=a&", ""), `${OK}&redirect_uri=z`, `${OK}&state=z`]) expect(readAuthorizationParams(q)).toBeNull();
  });
});

describe("atividade", () => {
  it("esconde o início quando há desfecho e mostra quando não há", () => {
    const e = (correlationId: string, outcome: "started" | "ok") => ({ correlationId, tool: "criar_tarefa", outcome });
    expect(summarizeActivity([e("1", "ok"), e("1", "started"), e("2", "started")]).map((x) => [x.correlationId, x.outcome])).toEqual([["1", "ok"], ["2", "started"]]);
  });
  it("toda ferramenta tem rótulo em português", () => {
    for (const t of MCP_TOOLS) expect(activityLabel(t.name)).not.toBe(t.name);
  });
});
