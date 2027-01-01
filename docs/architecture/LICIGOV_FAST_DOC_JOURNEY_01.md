# LICIGOV-FAST-DOC-JOURNEY-01 — jornada documental centrada na minuta

> Implementa a diretriz [`LICIGOV_FAST_MINUTA_PRIMEIRO.md`](LICIGOV_FAST_MINUTA_PRIMEIRO.md) para DFD, Pesquisa de Preços, ETP, TR e Edital.
> Usa só o motor documental comum. Não há tabela, migration, motor, prompt ou chamada de IA nova.
> Evidência automatizada: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. A aprovação da experiência é humana e não foi feita.

## 1. A tela de um documento

`DocumentWorkbench` é a mesma mesa para os cinco documentos. Ordem na tela: situação, aviso de desatualização (se houver), minuta, pendências, ferramentas.

| Parte | Componente | Regra |
|---|---|---|
| Situação | `currencyChip` (`client/src/lib/documentWorkbench.ts`) | Minuta, versão e atualidade sempre juntas. Leitura indisponível nunca é mostrada como atual. |
| Aviso e atualização | `DocumentCurrencyAlert` | O que mudou, o que entra, o que sai, e a atualização em um clique. |
| Minuta | área de leitura existente (ou o editor existente) | Visível na primeira tela em 1366×900 e 1920×1080. |
| Pendências | `DocumentPendingRail` | Uma linha por informação, com o número de trechos e os documentos afetados. "Ver no texto" rola até o trecho. "Informar aqui" usa a captura governada existente. |
| Ferramentas | `BoundTemplateDraftSection` e blocos do Edital | Recolhidas quando há minuta; abertas quando ainda não há. |

Nada foi retirado: registro de dados, propostas da IA, modelo, citações, parâmetros, conferências e emissão continuam na tela e no servidor.

## 2. Contrato de atualidade

`procurementProcess.documentCurrency` (leitura, por órgão e processo) devolve um `DocumentCurrency` por documento. A origem é a mesma revalidação que barra a emissão
(`inspectTemplateReview`), e não um segundo detector.

| Estado | Quando | Na tela |
|---|---|---|
| `ABSENT` | Não há minuta | Ação de elaborar |
| `CURRENT` | As fontes atuais reproduzem a composição | "Atual com as fontes" |
| `CURRENT` com `unaffectedBy` | Há registro novo, mas o texto seria o mesmo | Aviso neutro: atualizar antes de emitir, porque a emissão exige recompor |
| `OUTDATED` | Uma fonte mudou o texto, ou a minuta usada como base tem versão mais nova | Alerta, com versão usada, versão vigente e trechos que entram |
| `ISSUED` | A minuta é igual à versão emitida | "Igual à versão emitida" |
| `NOT_VERIFIABLE` | Documento importado, digitado ou com registro de composição inválido | "Atualidade não verificada", com o motivo |

- `updateFirst`: o documento usado como base também está desatualizado e deve ser atualizado antes.
- `suggestions.reusable = false`: a atualização retira do texto as sugestões da IA ainda não conferidas. A tela avisa antes do clique.
- `notes`: observações de leitura (`server/domain/draftReadingNotes.ts`), como aprovação escrita no modelo que ainda não foi dada. Não alteram texto, hash nem emissão.

## 3. Recomposição, versões e arquivo

- Atualizar chama a composição canônica já existente (`compose.generate` ou `generateNotice`), sem IA. Valem CAS por hash, idempotência, papel de quem elabora e confirmação quando há edição humana.
- O Edital atualiza sozinho a versão do TR de base **somente** quando a base é a mesma minuta. Havendo TR emitido, a escolha continua sendo da pessoa (`trPinForUpdate`) e a tela avisa.
- A versão anterior fica no histórico e pode ser exportada como "VERSÃO ANTERIOR DA MINUTA".
- O arquivo de minuta desatualizada sai com "MINUTA DESATUALIZADA". A nota aparece também ao lado dos botões de baixar. Documento oficial emitido não recebe aviso nem muda.
- Com a importação desligada, o que já foi registrado no processo permanece. Nenhum documento importado é relido.

## 4. Fatos, propostas e decisões

| Informação | Fonte | Quem confirma |
|---|---|---|
| Campos governados | Registro do processo (`recordProcessFields`, CAS) | Papel já exigido hoje |
| Quantidades pedidas | Tabela do ofício/DFD importado (`demandDocumentService.ts`), no conteúdo vigente, com a revisão humana | Gestor, com a lista à vista e editável |
| Quantidades cotadas | Pesquisa de Preços | Nunca viram necessidade; só a divergência é mostrada |
| Sugestões da IA | Ledger existente | Confirmação registrada na linha do tempo (`suggestionTrailService.ts`, derivada; sem evento novo) |
| Limiar CATMAT/CATSER | Perfil de Licitações, aba Parâmetros | Gestor, com prévia de impacto |

A tabela do ofício só é usada se for a única tabela com quantidades e se todas as linhas tiverem descrição, unidade e quantidade legíveis. Caso contrário, nada é proposto.
A evidência da proposta é o trecho literal da tabela, e por isso a conferência é refeita só quando a tabela muda.

## 5. Pesquisa de Preços

`priceResearchReview` explica por que cotações cadastradas ficam fora do quadro (fictícia, sem aprovação, rejeitada na importação), aponta preço discrepante e item com menos de três
cotações. Só orienta: não aprova, não rejeita, não recalcula e não muda a regra de elegibilidade. O preço fictício continua fora da referência.

## 6. Emissão

Sem mudança nas validações. `[REVISAR]`, decisões vinculantes, fontes alteradas, papel, autoridade e integridade continuam barrando a emissão no servidor.

## 7. Perfil de Licitações

Um formulário único virou seis seções: institucional, autoridades, plataformas, parâmetros, prazos e penalidades. O estado e o salvamento são os mesmos: trocar de seção não perde o que foi digitado, e o
resumo mostra o total de alterações. A aba Parâmetros passa a abrigar o limiar CATMAT/CATSER, que também aparece para órgão sem modelos institucionais.

## 8. Medição comparável

Mesma massa sintética (processo "sala 2", papel Operador), baseline `4b55bb63`. "Início" é a distância, em pixels, do topo até a minuta.

| 1366×900 | Início antes | Início depois | Minuta visível antes | Minuta visível depois | Altura antes | Altura depois |
|---|---|---|---|---|---|---|
| DFD | 1319 | 499 | 0 | 401 | 3051 | 2544 |
| Pesquisa (com 5 cotações na tela depois) | 705 | 334 | 195 | 566 | 2771 | 2261 |
| ETP | 1360 | 472 | 0 | 428 | 3145 | 2620 |
| TR | 1196 | 270 | 0 | 630 | 3186 | 2647 |
| Edital | 1579 | 440 | 0 | 460 | 6685 | 3002 |

Limites: os botões e seções visíveis **aumentaram** em DFD, Pesquisa, ETP e TR (de 20 a 32 para 34 a 46), porque cada pendência tem as próprias ações. No Edital caíram de 39 para 28. No celular (390 px) a minuta
do DFD e do Edital ainda começa fora da primeira tela. Tempo humano não foi medido e nenhum ganho de tempo é afirmado.

## 9. Cobertura

| Achado | DFD | Pesquisa | ETP | TR | Edital |
|---|---|---|---|---|---|
| A. Minuta em primeiro plano | sim | sim | sim | sim | sim |
| A. Uma informação, uma pendência | sim | sim | sim | sim | sim, com a base atualizada |
| B. Quantidades do ofício | sim | não se aplica | reaproveita | reaproveita | reaproveita |
| B. Próxima ação dos itens | — | sim | — | — | — |
| C. Aviso e atualização em um clique | sim | sim | sim | sim | sim |
| C. Aviso no arquivo | sim | sim | sim | sim | sim |
| D. Cotação fora do quadro, discrepância, amostra | — | sim | — | — | — |
| D. Ato não praticado, remissão, mapa de riscos, catálogo | declaração | — | riscos | aprovação, parcelamento, catálogo | catálogo |
| D. Código interno de sigilo fora do texto | — | sim | sim | sim | sim |

Testes: `server/__tests__/integration/fast-doc-journey-01-mysql-smoke.test.ts` (DJ-A a DJ-E), `server/__tests__/unit/fast-doc-journey-01.test.ts` e `client/src/fast-doc-journey-01.test.ts`.

## 10. Limites conhecidos

- A frase "Aprovo este Termo de Referência" e o item 8.2 do DFD vêm do texto do modelo. Aqui são apenas sinalizados; a redação condicional é assunto do catálogo de modelos.
- A troca do código interno de sigilo por texto comum muda a apresentação. Minutas em elaboração sem essa decisão aparecem como desatualizadas uma vez, até serem atualizadas. Documento emitido não muda.
- `PENDENTE`, `SIGILOSO` e `REFERENCIA_GOVERNADA` ainda são códigos internos em outros pontos do motor.
- Minuta sem modelo institucional (DFD e Pesquisa) não tem comparação automática.
