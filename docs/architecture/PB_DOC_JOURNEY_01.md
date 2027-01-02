# PB-DOC-JOURNEY-01 — jornada do Projeto Básico no Processo Licitatório

> Usa só o motor documental comum e o livro de decisões existente. Não há tabela, migration, motor, prompt ou chamada de IA nova.
> Evidência automatizada: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Homologação por servidor, Engenharia e Jurídico não foi feita.

## 1. Termo de Referência ou Projeto Básico

- A escolha é uma decisão do processo (`documentoDefinicaoObjeto`, o mesmo campo lido pelos Editais de Concorrência e pela Pesquisa de Preços), registrada por gestor na própria etapa.
- Nada é inferido do objeto: serviço comum de engenharia pode usar TR. Sem decisão, a tela mostra a pendência e a jornada continua a de sempre.
- A etapa Projeto Básico aparece quando há decisão por ele ou quando já existe minuta ou versão oficial (processo legado). Documento existente nunca é escondido.
- A minuta pode ser preparada antes da decisão. A versão oficial não: `EMISSION_DEFINITION_DOCUMENT_PENDING`.

## 2. Peças técnicas feitas fora do sistema

Assunto `procurement.technical_piece` em `institutional_decisions` (`<processo>:<peça>`), só por acréscimo; arquivo no armazenamento de evidências.

| Regra | Onde |
|---|---|
| Versão, origem, responsável técnico, ART ou RRT são **declarados**; o sistema confere só formato, tamanho e SHA-256 | `server/domain/technicalPieces.ts` |
| Operador registra preliminar; oficial, troca de oficial, retirada e retorno de peça retirada exigem gestor com vínculo no órgão | `server/services/technicalPieceService.ts` |
| O download relê o arquivo, recusa se o SHA-256 não confere e entrega os mesmos bytes conferidos, sem link para o armazenamento | `technicalPieceDownload` |
| Peça retirada só é baixada por gestor, salvo se integra uma versão oficial | `officialPieceCitations.ts` |

As peças viram linhas sugeridas da relação do modelo (Parte III); só entram no documento quando a pessoa confere e registra. Em toda emissão do Projeto Básico, a relação
precisa trazer todas as peças registradas, oficiais e com os dados atuais (`EMISSION_TECHNICAL_PIECES_PENDING`), reconferidas sob a trava do processo. O Edital com Projeto Básico no Anexo I
só é emitido se as peças que o Projeto Básico oficial cita ainda valem como ele as descreve (peça acrescentada depois não impede).

## 3. Edital e pacote

O Anexo I é o Projeto Básico oficial fixado na emissão do Edital, integral no "Edital completo". As peças técnicas são **arquivos ao lado**: não entram no PDF nem no DOCX,
e a tela diz isso, com download de cada uma. Emissão mais nova do Projeto Básico, troca e retirada de peça são avisadas sem mudar o que foi emitido.

A emissão do Projeto Básico fixa, nos metadados da versão oficial, o registro exato de cada arquivo citado (peça, revisão e SHA-256); o pacote resolve por ele.

## 4. Limites conhecidos

- O arquivo da peça vai até 7 MB, porque o envio codificado precisa caber no limite de 10 MB por pedido.
- **Novo ciclo de versão oficial:** documento já emitido não pode ser recomposto com dados novos (`OFFICIAL_DOCUMENT_REQUIRES_NEW_VERSION_CYCLE`), regra de todos os documentos. Depois da
  emissão, o texto pode ser ajustado e reemitido enquanto as peças registradas forem as da relação. Peça trocada ou ART corrigida impede nova versão e novo Edital até o registro voltar
  a conferir; não há recomposição da relação. Depende de decisão do Owner.
- As candidatas `.port04` e `.mei1` continuam fora de distribuição; a redação depende de Jurídico e Engenharia.

Testes: `pb-doc-journey-01-mysql-smoke.test.ts` (MySQL), `pb-doc-journey-01-domain.test.ts` e `projetoBasicoView.test.ts`.
