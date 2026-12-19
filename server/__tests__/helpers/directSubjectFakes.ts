/**
 * PROMPT 15.1 — fakes para testes UNITÁRIOS com banco MOCKADO (sem MySQL). A guarda da instrução da Contratação Direta e a
 * resolução estrita do domínio do sujeito leem o banco real; nestes testes, que exercitam OUTRAS regras com executor falso,
 * elas são substituídas por versões explícitas: a guarda é no-op (o sujeito é um Processo Licitatório sintético) e o domínio é
 * o tipo informado, ou Licitação. O comportamento real é coberto pelos smokes MySQL (`p15-1-direct-governance-mysql-smoke`).
 */
export const directInstructionGuardFake = () => ({
  assertDirectInstructionWritableTx: async () => undefined,
  assertDirectInstructionWritable: async () => undefined,
  withDirectInstructionWritable: async (_o: number, _w: string, _op: string, fn: (tx: unknown) => Promise<unknown>) => fn({}),
  runUnderDirectInstruction: async (_o: number, _w: string, _op: string, _c: string, fn: (tx: unknown) => Promise<unknown>) => fn(undefined),
  runWithDirectInstructionLock: async (_o: number, _w: string, _c: string, fn: (tx: unknown, requireWritable: (op: string) => void) => Promise<unknown>) => fn(undefined, () => undefined),
  getDirectInstructionState: async () => null,
  loadDirectInstructionFacts: async () => ({ ratification: null, reopening: null, publicationCount: 0, registeredContractCount: 0 }),
});

export const businessDomainOfSubjectFake = async (_org: number, _id: string, kind?: "licitacao" | "direta") =>
  kind === "direta" ? ("contratacao_direta" as const) : ("processo_licitatorio" as const);
