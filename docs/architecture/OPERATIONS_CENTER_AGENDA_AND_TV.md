# Centro de Operações: agenda, listagem de processos e Modo TV

Origem: OPS-UX-TV-01. Nenhuma tabela, migration, flag ou permissão foi criada.

## Agenda por urgência
- Fonte: os mesmos itens do calendário (`operational_events`, registros operacionais com data e sessões de certame derivadas).
- `shared/operationalAgenda.ts` reúne os lembretes automáticos (90/60/30/15/7 dias) de um mesmo contrato, aditivo ou ata numa linha.
  Agrupar é só apresentação: cada prazo continua em `members`, com id e data próprios. Nada é gravado.
- Atos, publicações e etapas de workflow não viram compromisso. Só tarefa registrada e não finalizada aparece como atrasada.
- Faixas: atrasada, hoje, até 7 dias, 8 a 30 dias, depois. Na mesma faixa, compromisso vem antes de lembrete automático.

## Listagem de processos
- `procurementProcess.searchProcesses`: busca (número, objeto, unidade requisitante), filtros, ordem e página no servidor. As linhas já
  chegam restritas ao órgão e à geração ativa, então contagens e opções de filtro não revelam outro órgão.
- **Etapa registrada**, **Situação** e **Documentos** são colunas separadas: minuta ou versão emitida nunca altera a etapa.
- Exercício: o ano que consta no número; sem ano no número, o de criação do registro (horário de Brasília).

## Modo TV (`/centro-operacoes/tv`)
- `departmentOperation.tvPanel` usa `institutionalProcedure("viewer")`: vínculo real e ativo, relido do banco a cada atualização.
  O acesso técnico de administrador da plataforma é recusado. Não há rota pública, link, credencial ou renovação de sessão.
- O payload é a lista fechada de `shared/tvPanel.ts`: tipo, número administrativo, data e horário. Título, objeto, contratado,
  responsável, observação, documento, minuta, parecer e id interno não têm campo. Número fora do formato administrativo é omitido.
- Os dados ficam só na memória da tela. Sessão encerrada, recusa, vínculo revogado ou troca de usuário/órgão apaga e bloqueia. Falha de
  rede mantém a última leitura sinalizada como desatualizada e a retira após 10 minutos sem confirmação.
- Leitura a cada 60 s; com falha, tentativas em 15, 30, 60 s e assim por diante, até 5 min. Pausar congela a tela e a
  alternância, mas o acesso continua sendo reconferido no mesmo intervalo.
- A sessão segue o prazo normal da conta: ao expirar, alguém precisa entrar de novo. Conta com mais de um vínculo escolhe o órgão antes de reabrir.
- Se o banco ficar indisponível durante uma leitura, a autenticação não se confirma e a tela bloqueia (falha fechada): é preciso entrar
  ou reabrir o Modo TV.

### Roteiro para homologação em TV física (ainda não realizada)
1. Entrar com conta de **Visualizador** de um órgão sintético e abrir Centro de Operações → Modo TV.
2. Conferir leitura a 3 m, ausência de rolagem, hora e data de Brasília, e as visões Dia, Semana e Mês.
3. Pausar, retomar, alternar visões, trocar o tema, sair com Esc.
4. Desligar a rede por 1 min e por mais de 10 min; religar.
5. Encerrar a sessão e, depois, revogar o vínculo em outro computador: a agenda precisa sair da tela na leitura seguinte (até 60 s).
6. Regressão: Centro de Operações (filtros, Ver prazos, Ver todos), calendário nas três visões e listagem de processos.
