/**
 * MINUTA-REUSE-01 (C) — vínculo entre o que uma pessoa registrou a partir de uma proposta e a execução que a sustentou. Puro.
 *
 * O vínculo acompanha o próprio registro (campo governado ou fato do processo), sem estrutura nova. Quando o documento de origem muda, só cai a
 * conferência cujo trecho de apoio deixou de existir nele; as demais continuam válidas e nenhum valor é apagado ou trocado.
 */
import { valueFingerprint } from "./institutionalTemplates/profileDefaults";

/** Caminho do registro governado do processo que nenhum catálogo declara: preservado pelos escritores e fora dos dados do documento. */
export const PROPOSAL_CONFERENCE_PATH = "conferenciaPropostas";

export interface ProposalConferenceLink { /** Impressão do valor registrado. */ readonly value: string; /** Execução da proposta. */ readonly proposal: string }

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

export function readConferenceLinks(processSection: Readonly<Record<string, unknown>> | undefined): Readonly<Record<string, ProposalConferenceLink>> {
  const raw = processSection?.[PROPOSAL_CONFERENCE_PATH];
  if (!isObj(raw)) return {};
  return Object.fromEntries(Object.entries(raw).flatMap(([name, l]) => (isObj(l) && typeof l.value === "string" && typeof l.proposal === "string" ? [[name, { value: l.value, proposal: l.proposal }]] : [])));
}

/** O vínculo só vale para o valor que foi conferido: valor trocado depois é registro próprio da pessoa. */
export const linkHolds = (link: ProposalConferenceLink, currentValue: unknown): boolean => currentValue !== undefined && link.value === valueFingerprint(currentValue);

export const proposalOfSourceVersion = (sourceVersion: string | undefined): string | null => /(?:^|;)prop:([0-9a-f]{8,40})(?:;|$)/.exec(sourceVersion ?? "")?.[1] ?? null;

const plain = (s: string): string => s.replace(/\s+/g, " ").trim().toLowerCase();
/** O trecho que sustentou o registro continua no documento atual? Só espaçamento e caixa são tolerados. */
export const excerptStillPresent = (excerpt: string, documentText: string): boolean => plain(excerpt) !== "" && plain(documentText).includes(plain(excerpt));
