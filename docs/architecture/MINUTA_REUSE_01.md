# MINUTA-REUSE-01 — um registro, todos os documentos

Reaproveitamento de informações nas minutas da Licitação (DFD, ETP, Pesquisa de Preços, TR e Edital). Não há tabela, migration, modelo publicado nem chamada de IA novos: tudo usa os registros que já existiam.

## Onde cada informação é registrada

| Informação | Registro usado | Quem registra | Tela |
|---|---|---|---|
| Unidade requisitante | fato do processo `demand.requestingUnit` | Operador | DFD, “Unidade requisitante”; nas demais etapas enquanto faltar |
| Forma, local e prazo de entrega | fatos `tr.param.*` | Operador | propostas do documento importado ou parâmetros do TR |
| Demais propostas com campo no processo | registro governado do processo | Gestor | “Propostas para conferir”, no DFD, ETP, Pesquisa de Preços e TR |
| Quadro de itens | Itens da contratação | fluxo próprio | nunca pela proposta |
| Modo de disputa, horário da sessão, validade da proposta, exequibilidade (e demais padrões elegíveis) | registro governado do processo | Gestor, uma confirmação para todos | preparação do Edital |
| CNPJ e sítio | cadastro do órgão | Administrador do órgão | Configurações do órgão |

## Regras

1. **Padrão do Perfil é sugestão até ser confirmado no processo.** Ele preenche a minuta com a marca de revisão. A confirmação guarda o valor, a revisão e a impressão do Perfil. Se o Perfil mudar depois, só o padrão que mudou volta a ser sugestão. Valor ajustado pela pessoa ou decidido antes no processo não é perguntado de novo. Processos cuja minuta foi elaborada antes desta regra passam a pedir a confirmação na próxima composição; documento emitido não muda.
2. **Emissão continua completa.** A composição para emissão não usa padrão sem confirmação, cadastro inválido, marcador nem dado cujo trecho de origem deixou de existir. Tirar a marca do texto não resolve a pendência.
3. **CNPJ e sítio** seguem uma regra única para tela e servidor (`shared/institutionalIdentityRules.ts`). Valor novo inválido é recusado antes de gravar. No sítio já cadastrado, a composição só exige endereço http(s); domínio sem ponto é recusado apenas em gravação nova. Valor antigo inválido não impede alterar os demais campos nem elaborar a minuta: vira pendência com o lugar da correção. Não há limpeza em massa.
4. **Proposta registrada guarda a execução que a sustentou.** Se o documento importado for trocado, cai apenas a conferência cujo trecho não existe mais. A pessoa mantém o valor ou registra o atual; nada é apagado. Vale para a Licitação; na Contratação Direta, que não tem a revisão do processo, o registro da proposta continua como antes, sem essa trava.
5. **Revisão do processo** (Visão Geral) mostra uma linha por informação. A identidade é a dependência que o compositor registrou no marcador (`draftMarkers`), nunca o texto. Estados: texto do modelo, recuperado de fonte, sugestão da IA e pendência.
6. O sistema não verifica a titularidade da unidade nem presume a unidade a partir do usuário.

## Contagem de referência

Com a massa sintética versionada em `server/__tests__/fixtures/minuta-reuse-proposals.json` e o motor real: 292 ocorrências em 156 informações; registrar a unidade retira 5; registrar as propostas com destino deixa 244 (eram 261 com os campos aceitos antes). São ocorrências no texto, não economia de tempo. Teste: `server/__tests__/unit/minuta-reuse-01-counts.test.ts`.

## Rótulos do documento importado

O prefill antigo do DFD reconhece “Setor/unidade demandante:”. A minuta assistida lê a unidade pelo conteúdo, com qualquer rótulo, e o registro passa pela conferência da pessoa. Por isso o leitor antigo não foi alterado.

## Fora desta entrega

Botão administrativo da importação e tempo limite por operação; novas políticas, unidades e titulares; revisão de modelos; histórico completo da identidade do órgão; quadro de itens a partir da proposta.
