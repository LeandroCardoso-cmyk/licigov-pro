import { describe, expect, it } from "vitest";
import { contractHref, contractsEntryFromSearch, newContractFromDirectHref } from "./contractsEntry";

describe("Contratos — entrada por link interno", () => {
  it("abre o contrato ou o assistente com a Direta escolhida; valor fora do formato é ignorado", () => {
    expect(contractsEntryFromSearch(contractHref("abc123").split("?")[1]!)).toEqual({ contractId: "abc123", directWorkspaceId: "" });
    expect(contractsEntryFromSearch(newContractFromDirectHref("dp1").split("?")[1]!)).toEqual({ contractId: "", directWorkspaceId: "dp1" });
    expect(contractsEntryFromSearch("?contrato=../x&direta=%3Cb%3E")).toEqual({ contractId: "", directWorkspaceId: "" });
  });
});
