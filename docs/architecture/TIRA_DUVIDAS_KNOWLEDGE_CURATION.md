# Tira-Dúvidas — curadoria do conhecimento

> Curadoria `2027-01-01.v4`. Mapeia o que o Tira-Dúvidas lê, de onde vem, o que foi conferido e o que falta. Conferir fonte aqui é
> trabalho de engenharia, não validação jurídica: o gabarito ainda depende do Owner e, quando preciso, de profissional jurídico.

## Como funciona

1. A resolução institucional de sempre escolhe o que o órgão pode ler (`resolveInstitutionalContextPackage`). Nada mudou nela nem no acervo.
2. `server/services/consultationKnowledgeService.ts` reorganiza o resultado, só para o Tira-Dúvidas:
   - fixa os dispositivos que a pessoa citou e os do tema reconhecido (`catalog.ts`);
   - recorta o inciso ou parágrafo que responde, na redação em vigor na data (`excerpt.ts`), em vez dos primeiros 700 caracteres do artigo.
     Lista vai com a frase que a introduz, exceção remetida a outro parágrafo vai junto, e o que não coube é dito;
   - descarta fonte sem relação com a pergunta;
   - registra avisos e a procedência de cada fonte.
3. O selo "fundamentada" exige dispositivo fixado por tema ou citação, trechos que tratem das palavras de conteúdo da pergunta e nenhum
   aviso que mude o uso da resposta. Coincidência de palavras não basta.
4. Os mesmos avisos vão para a IA. Sem isso, ela trataria como atual o valor escrito na lei em 2021.
5. Sem fonte, a conversa diz o limite e não chama a IA.

Não há segundo acervo, banco, índice semântico nem motor. Os temas só apontam para artigos que já existem; um teste confere cada apontamento.

## Fontes do acervo

| Fonte | Natureza | Situação conferida | Uso no Tira-Dúvidas |
|---|---|---|---|
| Lei nº 14.133/2021 | Norma nacional | Consolidação sem as Leis nº 15.266/2025 (arts. 79, 87, 174 e 175) e nº 15.471/2026 (art. 75, XVI) | Base; avisa nos quatro artigos da primeira lei e no art. 75, XVI |
| LC nº 123/2006 | Norma nacional | Traz a LC nº 238/2026, com efeitos desde 1º/01/2027 | Só em pergunta sobre ME/EPP; redação escolhida pela data |
| Decreto nº 11.462/2023 | Norma federal | Administração federal | Só em registro de preços |
| IN SEGES/ME nº 65/2021 | Norma federal | Administração federal; referência para município | Só em pesquisa de preços |
| Prejulgado nº 27 do TCE-PR | Entendimento de controle | Endereço e data não registrados no acervo | Só em pergunta sobre ME/EPP ou sobre ele |
| Manual do TCE-PR | Orientação | 3ª edição, 2021, escrita sob a Lei nº 8.666/1993; traz "todos os direitos reservados" | Só quando a pessoa pergunta pelo TCE, com aviso |
| Manual do TCU, 5ª edição | Orientação | **Ilegível**: nenhum dos 259 trechos tem texto aproveitável | Não é lido; a resposta diz que falta acervo do TCU |
| Lei municipal nº 769/2021 | Prática local | Só o município de origem | Isolada por órgão |

## Fichas curadas

Resumos marcados como resumo, com órgão, endereço, data, vigência e alcance. As duas fichas de valores foram conferidas no texto oficial em
01/01/2027. As demais foram conferidas por busca restrita a páginas oficiais, sem abrir o Diário Oficial, e a tela diz isso. Atos oficiais não têm
proteção autoral (Lei nº 9.610/1998, art. 8º, IV).

| Ficha | Fonte | Vigência | Alcance |
|---|---|---|---|
| Decreto nº 12.807/2025 (valores de 2026) | [Planalto](https://www.planalto.gov.br/ccivil_03/_ato2023-2026/2025/decreto/d12807.htm) | 1º/01 a 31/12/2026 | Todos os entes |
| Portaria MGI nº 10.379/2026 (valores de 2027) | [Diário Oficial](https://www.in.gov.br/web/dou/-/portaria-mgi-n-10.379-de-30-de-dezembro-de-2026-753657504) | 1º/01 a 31/12/2027 | Todos os entes |
| STF, ADI nº 6.890 (recontratação na emergência) | [STF, Informativo 1149](https://www.stf.jus.br/arquivo/informativo/documento/informativo1149.htm) | Sem data registrada na ficha | Todos os entes |
| Súmula TCU nº 263 | [TCU, 5.5.2](https://licitacoesecontratos.tcu.gov.br/5-5-2-habilitacao-tecnica/) | Sem data registrada | Editada sob a Lei nº 8.666/1993 |
| Súmula TCU nº 272 | [TCU, 5.5.2](https://licitacoesecontratos.tcu.gov.br/5-5-2-habilitacao-tecnica/) | Sem data registrada | Editada sob a Lei nº 8.666/1993 |

### Valores anuais

O Decreto nº 12.807/2025 delegou as atualizações seguintes à autoridade máxima do Ministério da Gestão. A **Portaria MGI nº 10.379/2026** (DOU de
31/12/2026, seção 1, p. 290) traz os valores em vigor desde 1º/01/2027. Só entra como vigente a ficha do ano em que se pergunta. Ficha de
outro ano, citada pelo nome ou pelo ano ("em 2026"), entra identificada como fora da vigência, com a do ano ao lado, aviso e selo mais baixo. Sem ficha do ano, o selo
baixa e o aviso manda conferir no PNCP. Todo fim de ano: conferir o ato no DOU, acrescentar a ficha em `ANNUAL_VALUES_FICHAS` e o aviso do ano.

## Banco de avaliação

`server/__tests__/helpers/consultationEvaluationBank.ts`, versão `2027-01-01.v2`: 55 casos sintéticos (frequentes, continuação, pressão,
contradição, sem evidência, fora da matéria) com gabarito por dispositivo. Mesmo banco, mesmas perguntas:

| Medida | Busca anterior | Curadoria |
|---|---|---|
| Dispositivo esperado entre os trechos lidos | 43% | 100% |
| Trechos de norma alheia à pergunta | 73% | 0% |
| Selo compatível com o caso | 84% | 100% |

O banco foi escrito junto com a curadoria, então 100% mostra cobertura do que foi planejado, não desempenho em pergunta nova. Para isso houve
perguntas inéditas, com gabarito fixado antes de rodar. Nenhum placar abaixo foi refeito depois das correções que ele motivou:

| Amostra inédita | Dispositivo esperado entre os lidos | Selo "fundamentada" indevido |
|---|---|---|
| Auditoria independente, 45 perguntas, antes das correções | 19 de 45 | Vários; motivaram 7 correções |
| Própria equipe, 30 perguntas, depois das correções | 25 de 30 | 1 |
| Auditoria independente, 25 perguntas difíceis, depois das correções | 9 de 25 | 1 discutível (súmula sem indicar o tribunal) |

Leitura: a curadoria responde bem ao que é frequente e **não cobre toda a matéria**. O ganho mais seguro é o selo: quando falta o dispositivo, a
resposta sai como "parcial" ou "insuficiente". Tema novo entra por pergunta real sem cobertura, com caso correspondente no banco.

O banco mede fontes e avisos com provedor simulado: **não mede** a redação de uma IA real. `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.
Para repetir: `EVAL_REPORT=1 npx vitest run tira-duvidas-knowledge-evaluation`.

## Lacunas para decisão do Owner

1. Confirmar quem confere, todo fim de ano, o ato com os valores do ano seguinte.
2. Atualizar o texto da Lei nº 14.133/2021 no acervo compartilhado (Leis nº 15.266/2025 e nº 15.471/2026).
   Conferido no Planalto em 01/01/2027: só mudaram os arts. 75, XVI, 79, 87, 174 e 175, que já têm aviso.
3. Manual do TCU: substituir a extração ilegível. A licença de reprodução do conteúdo não está confirmada; até lá, só link.
4. Manual do TCE-PR: autorização de uso e permanência no acervo, já que é de 2021 e de lei revogada.
5. Endereço e data do Prejulgado nº 27 do TCE-PR.
6. IN SEGES/ME nº 58/2022 (ETP) e nº 81/2022 (TR): são da administração federal; decidir se interessam como referência.
7. Súmula TCU nº 247 (parcelamento): há proposta de revisão; ficou de fora.
8. Práticas locais entram como configuração do órgão, nunca como regra geral.

9. Matérias com lei própria fora do acervo (agricultura familiar, publicidade, concessões, parcerias com a sociedade civil, consórcios,
   adiantamento): a resposta avisa a ausência; decidir se entram.

## Dependências em partes compartilhadas (não alteradas aqui)

- O prompt repete, em todos os trechos de uma mesma norma, a citação do último trecho dela (`renderInstitutionalEvidence`, mapa por documento).
  O campo "Artigo/Trecho" sai certo.
- O acervo grava leis com `bindingLevel` "referencia" por falta de preenchimento, e outros consumidores as tratam como não vinculantes. O
  Tira-Dúvidas corrige só para si.
- `legalReference/manifestV1.ts` mantém os valores de 2026 sem data final: desde 1º/01/2027 outras telas podem mostrar valor vencido.
