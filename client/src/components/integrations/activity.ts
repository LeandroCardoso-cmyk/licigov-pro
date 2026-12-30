/** EXP-V21 B1 — apresentação da trilha de uso. O início de uma operação só aparece quando não houve desfecho registrado. */
const LABELS: Readonly<Record<string, string>> = {
  "conexao.autorizar": "Autorizou a conexão", "conexao.revogar": "Desconectou", "politica.ligada": "Liberou a conexão no órgão", "politica.desligada": "Bloqueou a conexão no órgão",
  "aplicativo.ligado": "Habilitou aplicativo no órgão", "aplicativo.desligado": "Desligou aplicativo no órgão",
  buscar_processos: "Buscou processos", consultar_processo: "Consultou processo", listar_prazos: "Consultou prazos", listar_pendencias: "Consultou pendências",
  resumo_departamento: "Consultou o resumo", listar_tarefas: "Listou tarefas", consultar_tarefa: "Consultou tarefa", criar_tarefa: "Criou tarefa",
  atualizar_tarefa: "Atualizou tarefa", comentar_tarefa: "Comentou tarefa", criar_processo: "Abriu processo", preparar_documento: "Preparou rascunho",
  consultar_analise: "Consultou verificação de habilitação", preparar_diligencia: "Preparou minuta de diligência",
  buscar_contratos: "Buscou contratos", consultar_contrato: "Consultou contrato", buscar_contratacoes_diretas: "Buscou contratações diretas",
  cadastrar_minuta_contrato: "Cadastrou minuta de contrato", registrar_legado: "Registrou legado",
};
export const activityLabel = (tool: string): string => LABELS[tool] ?? tool;

export const OUTCOME_LABEL = { started: "Sem desfecho registrado", ok: "Concluída", denied: "Recusada", error: "Falhou" } as const;

export function summarizeActivity<T extends { correlationId: string; tool: string; outcome: keyof typeof OUTCOME_LABEL }>(entries: readonly T[]): T[] {
  const finished = new Set(entries.filter((e) => e.outcome !== "started").map((e) => `${e.correlationId}:${e.tool}`));
  return entries.filter((e) => e.outcome !== "started" || !finished.has(`${e.correlationId}:${e.tool}`));
}
