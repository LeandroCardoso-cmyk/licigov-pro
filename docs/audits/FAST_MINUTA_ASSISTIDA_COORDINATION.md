# LICIGOV-FAST MINUTA ASSISTIDA 01: contrato, matriz congelada e divisão por caminho

> Evidência técnica: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Dados sintéticos, IA simulada, banco descartável. Regra permanente:
> [`LICIGOV_FAST_MINUTA_PRIMEIRO.md`](../architecture/LICIGOV_FAST_MINUTA_PRIMEIRO.md).

## Base
`staging` `60f51cead27563ecf7b2005634fda0caf311f228`, árvore `4c121b424e6fd82e555b0452d3a0d401dab06659`. Sem migration.

## Contrato comum
1. **Uma ação.** `procurementProcess.proposeDocumentFields` (motor de IA, orçamento, proveniência e repetição segura já existentes) devolve `assistedDraftId`.
   A composição (`institutionalTemplates.compose.generate` ou `procurementProcess.generateNotice`) recebe `aiExecutionIds: [assistedDraftId]`.
2. **Cada campo tem uma política** em `server/domain/documentProposalPolicies/`:

   | Modo | O que a IA pode devolver | Marca na minuta |
   |---|---|---|
   | `fact` | cópia literal de trecho do documento importado | extraído do documento importado |
   | `writing` | redação apoiada em trecho literal da fonte, sem número, ato ou decisão nova | sugestão de redação |
   | `technical` | o usual para o objeto, genérico, sem fato, número, norma, preço, consulta, marca ou conclusão | sugestão técnica sem apoio em documento |
   | `human` | nada: só a pergunta e, se houver, o trecho do documento | lacuna ou decisão pendente |

3. **A proposta não vira dado do processo.** Entra no lugar da lacuna só na minuta progressiva. Dado registrado prevalece. A composição de emissão ignora
   propostas: apagar o marcador do texto não libera nada.
4. **Origem conferida ao gravar.** Documento trocado, dado de base alterado, importação desligada, outro processo, outro órgão ou outro documento: recusa sem alterar a minuta.
5. **Sem IA continua inteiro.** Falha do provedor não altera a minuta existente; o caminho determinístico permanece como ação própria.

Trecho de IA do modelo (`aiSlot`) usa a própria chave do trecho como nome na política.

## Cenários
A: número e objeto. B: ofício sintético importado (DOCX e PDF textual) e modelo institucional vinculado. C: dois itens com cotações canônicas válidas.
Fixture: `server/__tests__/helpers/minutaAssistidaFixture.ts`. IA simulada: `server/__tests__/helpers/minutaAssistidaAi.ts` (cada fatia acrescenta as respostas do seu documento).

## Matriz congelada (antes de qualquer mudança de comportamento)
Blocos narrativos elegíveis: 28 (DFD 3, ETP 12, Pesquisa 1, TR 10, Edital 2), em `ELIGIBLE_BLOCKS`. Com conteúdo na base: 0 em A, B e C.

| Documento | Marcadores A | B sem IA | C | Fatos explícitos do ofício em B | Lacunas únicas em B (dado / decisão) |
|---|---|---|---|---|---|
| DFD | 21 | 21 | 19 | 0 de 6 | 17 / 2 |
| ETP | 38 | 38 | 38 | 0 de 3 | 52 / 12 |
| Pesquisa de Preços | 27 | 27 | 44 | 0 de 2 | 28 / 5 |
| TR | 59 | 59 | 60 | 0 de 5 | 57 / 9 |
| Edital | 131 | 131 | 129 | 0 de 5 | 75 / 17 |

No Edital, o prazo "15 (quinze) dias" de uma cláusula fixa do modelo não conta como fato recuperado do ofício.
Gate de produto em B: pelo menos metade dos blocos elegíveis com conteúdo e nenhum fato explícito redigitado.

## Resultado integrado (mesma fixture, IA simulada)
Uma chamada de IA por documento, nenhum campo digitado. DOCX e PDF do ofício deram o mesmo resultado.

| Documento | Fatos em B (antes → depois) | Blocos em B | Blocos em A (só o objeto) | Fatos / blocos em C | Marcadores em B |
|---|---|---|---|---|---|
| DFD | 0 → 6 de 6 | 0 → 3 de 3 | 0 de 3 | 4 de 6 / 3 de 3 | 21 → 21 |
| ETP | 0 → 3 de 3 | 0 → 12 de 12 | 7 de 12 | 2 de 3 / 12 de 12 | 38 → 45 |
| Pesquisa de Preços | 0 → 2 de 2 | 0 → 1 de 1 | 0 de 1 | 0 de 2 / 1 de 1 | 27 → 31 |
| TR | 0 → 5 de 5 | 0 → 10 de 10 | 8 de 10 | 3 de 5 / 10 de 10 | 59 → 59 |
| Edital | 0 → 5 de 5 | 0 → 2 de 2 | 2 de 2 | 3 de 5 / 2 de 2 | 131 → 131 |
| **Total** | **0 → 21 de 21** | **0 → 28 de 28** | **17 de 28** | **12 de 21 / 28 de 28** | |

- O número de marcadores não cai, por desenho: cada sugestão leva a própria marca de conferência. O que muda é que o marcador passa a acompanhar um texto.
- Em C, os itens e a unidade já registrados prevalecem sobre o texto do ofício. Os fatos que "faltam" são o texto do ofício, substituído pelo dado do processo.
- As lacunas únicas por causa ficam iguais às da base: a sugestão não registra o dado.
- As respostas simuladas foram escritas para o cenário. A medida prova o caminho (origem, filtro, marca, exportação), não a qualidade do texto da IA real.

## Mudanças de comportamento a conferir na revisão
1. **Pesquisa de Preços sem IA também muda:** quatro afirmações do modelo sem registro próprio viram pendência (documento de suporte por fonte, alcance da pesquisa, conclusão sobre o mercado e declaração pessoal do responsável). Duas não têm campo no modelo: a pessoa as resolve no texto antes de emitir. Minuta de Pesquisa composta antes precisa ser recomposta. As demais composições sem proposta continuam idênticas à base.
2. **Política alterada:** a solução como um todo (ETP) e as obrigações específicas do contratado (TR e Edital) deixam de ser só da pessoa e aceitam sugestão técnica marcada. O teste anterior foi ajustado a isso.
3. **Edital:** o trecho do modelo escrito pela IA exige aceite de pessoa na tela de revisão, além de retirar a marca do texto.

## Auditoria independente (somente leitura)
Nenhum achado P0. Duas leituras: a primeira apontou quatro P1; a segunda releu as correções e achou padrões comuns que ainda passavam em três deles, também fechados com teste. Os quatro: redação que afirmava ato, pesquisa ou parecer fora do trecho citado; sugestão técnica com aprovação, critério, exclusividade, exigência restritiva ou marca; trecho do Edital sem aceite na tela; fato extraído de frase negada, com preço sem "R$" ou de compra passada.

Pendências P2, sem correção nesta rodada:
- o filtro é uma lista de expressões: reduz, mas não elimina, afirmação indevida; a conferência humana continua necessária;
- unidade citada apenas como destinatária do ofício pode ser lida como requisitante;
- registrar um dado sugerido (unidade ou itens) vence as demais sugestões e pede nova chamada de IA;
- na gravação, só o documento importado é relido com trava; objeto e itens são conferidos fora dela;
- ETP 8.2: com itens só do ofício, o quadro de enquadramento de ME/EPP fica pendente;
- prazo editado à mão no TR diferente do ofício não gera aviso no Edital;
- o quadro de apuração da Pesquisa mostra o código interno da situação do preço antes da decisão de divulgação (anterior a esta entrega).

## Divisão por caminho
| Fatia | Caminhos de escrita |
|---|---|
| Integração | motor (`server/domain/institutionalTemplates/**`), contrato e serviços comuns (`server/services/authoring/**`, `dfdFieldProposalContract.ts`, `documentFieldProposals.ts`), roteadores, componentes comuns, fixture, IA simulada, CI e docs |
| Documentos | `server/domain/documentProposalPolicies/{etp,tr,edital}.ts`, tela do Edital |
| Pesquisa de Preços | `server/domain/documentProposalPolicies/pesquisaPrecos.ts`, `priceResearchSources*`, regras de afirmação sem prova da Pesquisa |

## Como repetir
`pnpm exec vitest run server/__tests__/unit/fast-minuta-assistida-contract.test.ts` e, com `DATABASE_URL` de banco descartável,
`pnpm exec vitest run server/__tests__/integration/fast-minuta-assistida-mysql-smoke.test.ts server/__tests__/integration/dfd-ai-bridge-01-mysql-smoke.test.ts`.

## Plano da próxima homologação (não executado)
1. **Ambiente:** staging, órgão sintético explicitamente identificado, processo novo. Nunca o órgão com referências reais. Dados só da fixture desta missão.
2. **Papéis:** Operador elabora; Gestor confere e registra; Visualizador deve ser recusado.
3. **Flag:** a leitura do documento importado depende de `FF_CANONICAL_INGESTION` do órgão. Conferir com `featureFlagAdmin.getTenantFlag`; ligar ou desligar com `setTenantFlag` só com autorização do Owner (procedimento em `docs/ops/INGESTION_RUNBOOK.md`). Desligada, a minuta sai sem o documento e as propostas anteriores deixam de valer.
4. **IA real, só com autorização própria:** uma chamada por documento, no máximo 10 no total, com o teto já existente de US$ 0,50 por operação. Parar no primeiro erro de orçamento ou de proveniência.
5. **Roteiro:** importar o ofício, elaborar os cinco documentos, conferir cada sugestão com a fonte, editar um trecho, recompor, exportar DOCX e PDF.
6. **Recusa:** tentar emitir com sugestão pendente e com a marca apagada do texto; as duas tentativas precisam ser recusadas.
7. **Comparação:** a mesma rubrica da referência textual (origem dos fatos, blocos preenchidos, faltas legítimas, fidelidade ao modelo), feita por uma pessoa.
8. **Reversão:** desligar a flag do órgão sintético, se foi ligada para o teste, e retirar as sugestões da minuta. Não há migration a desfazer.
