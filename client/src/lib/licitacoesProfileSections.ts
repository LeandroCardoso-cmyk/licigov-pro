/**
 * LICIGOV-FAST-DOC-JOURNEY-01 — seções do Perfil de Licitações. Só organiza a APRESENTAÇÃO dos campos que o servidor já devolve: nenhum campo novo,
 * nenhuma regra, mesma gravação. Campo desconhecido cai em "Parâmetros" (nunca some da tela).
 */
export type ProfileSectionId = "institucional" | "autoridades" | "plataformas" | "parametros" | "prazos" | "penalidades";

export const PROFILE_SECTIONS: ReadonlyArray<{ readonly id: ProfileSectionId; readonly label: string; readonly hint: string }> = [
  { id: "institucional", label: "Dados institucionais", hint: "Canais, diário oficial, foro e portal do órgão." },
  { id: "autoridades", label: "Autoridades e responsáveis", hint: "Quem ocupa cada papel, com ato e vigência." },
  { id: "plataformas", label: "Plataformas", hint: "Endereço, regulamento e regras de cronograma da plataforma de disputa." },
  { id: "parametros", label: "Parâmetros", hint: "Políticas gerais, padrões propostos aos processos e sugestão de CATMAT/CATSER." },
  { id: "prazos", label: "Prazos", hint: "Prazos do órgão usados no Edital, no julgamento e no contrato." },
  { id: "penalidades", label: "Penalidades", hint: "Multas e base de cálculo." },
];

export function sectionOfField(f: { readonly name: string; readonly type: string }): ProfileSectionId {
  if (f.name.startsWith("instituicao.")) return "institucional";
  if (f.name.startsWith("sancoes.")) return "penalidades";
  if (f.type === "duration" || /(^|\.)(prazo|marcoInicial|antecedencia|janela|horario)/.test(f.name)) return "prazos";
  return "parametros";
}

export const isProfileSection = (v: string | null | undefined): v is ProfileSectionId => PROFILE_SECTIONS.some((s) => s.id === v);

/** Seção inicial: a pedida no endereço ou, sem pedido, a primeira com pendência. */
export const initialProfileSection = (search: string, pending: Readonly<Partial<Record<ProfileSectionId, number>>>): ProfileSectionId => {
  const asked = new URLSearchParams(search).get("secao");
  return isProfileSection(asked) ? asked : PROFILE_SECTIONS.find((s) => (pending[s.id] ?? 0) > 0)?.id ?? "institucional";
};
