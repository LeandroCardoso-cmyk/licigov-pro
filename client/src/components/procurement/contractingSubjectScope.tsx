import React from "react";

/**
 * PROMPT 15 — sujeito de contratação tipado no cliente. As MESMAS telas de Itens, Itens Inteligentes e DFD/ETP/TR servem ao
 * Processo Licitatório e à Contratação Direta; o domínio é declarado ao servidor (`subjectKind`), que valida o tipo contra o
 * registro de identidade do órgão (NOT_FOUND neutro em divergência). Fora do provider = Processo Licitatório, e o payload fica
 * BYTE A BYTE igual ao anterior (nenhum campo novo é enviado) — compatível com a tela e com os testes existentes.
 */
export type ContractingSubjectKind = "licitacao" | "direta";

export interface ContractingSubjectScope {
  readonly kind: ContractingSubjectKind;
  /** Objeto do sujeito (a Direta não tem `procurementProcess.loadProcess`; a tela recebe o objeto do próprio workspace). */
  readonly object?: string;
}

const Ctx = React.createContext<ContractingSubjectScope>({ kind: "licitacao" });

export function ContractingSubjectProvider({ kind, object, children }: ContractingSubjectScope & { children: React.ReactNode }) {
  const value = React.useMemo(() => ({ kind, object }), [kind, object]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useContractingSubject(): ContractingSubjectScope {
  return React.useContext(Ctx);
}

/** Puro: acrescenta `subjectKind` somente para a Direta (Licitação = input inalterado). */
export function scopedInput<T extends object>(kind: ContractingSubjectKind, input: T): T {
  return kind === "direta" ? ({ ...input, subjectKind: "direta" } as T) : input;
}

/** Hook: função que escopa o input de uma chamada tRPC ao sujeito corrente. */
export function useSubjectScope(): <T extends object>(input: T) => T {
  const { kind } = useContractingSubject();
  return React.useCallback(<T extends object>(input: T): T => scopedInput(kind, input), [kind]);
}
