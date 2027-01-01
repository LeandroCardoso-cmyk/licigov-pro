# PORT-04: Anexo I das Concorrências com Termo de Referência ou Projeto Básico

> PASS técnico não é homologação jurídica ou de engenharia, distribuição nem emissão legítima. Toda prova deste documento é
> `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`, feita em banco descartável com órgãos sintéticos.

## 1. O problema

As três Concorrências exigem Projeto Básico para obra, mas o Anexo I tinha título e referência exata só de Termo de Referência. Um modelo com os dois
documentos em ramos alternativos também não funcionava: o motor exigia o documento oficial de **todas** as referências do modelo, inclusive a do ramo
que não entra no texto (`OFFICIAL_PIN_REQUIRED`).

## 2. A solução no motor comum

- Cada referência documental guarda as condições sob as quais é alcançada (`docRefActivation.ts`). O motor avalia essas condições com os fatos
  governados do processo, usando o próprio compositor, e só pede o documento do ramo que vale.
- Decisão pendente: nenhum documento é pedido. Documento do ramo ausente: a minuta sai com a lacuna explícita no Anexo I; a emissão continua exigindo o documento oficial.
- Documento informado para o ramo que não vale: é conferido (órgão, processo, tipo, versão e hash) e descartado. Não entra em texto, registro de
  composição, referências, linhagem ou hash. Se for inválido, a geração é recusada.
- Mudança da decisão ou do documento: a minuta aparece como desatualizada; nada é trocado sem ação da pessoa.
- Modelos anteriores têm referência incondicional única: comportamento, hashes e replay não mudam.
- Sem migration, sem motor ou resolvedor próprio de Concorrência.

## 3. As três candidatas

| Modelo | Base preservada | Nova versão | Hash semântico |
|---|---|---|---|
| Concorrência Eletrônica BLL | `1.0.1-draft.dr01` (`912e7e55`) | `1.0.1-draft.dr01.port04` | `72ea40cf0642a8d8d7fce367c8e73925f8322e7c60fe468f2cc05881571d03dd` |
| Concorrência Eletrônica Compras.gov | `1.0.1-draft.dr01` (`fde45d72`) | `1.0.1-draft.dr01.port04` | `9b6bc76eea5d3de8d494e01bd18e4822ed65b211461025f5a1104cb71ffced5c` |
| Concorrência Presencial | `1.0.1-draft.dr01` (`35024301`) | `1.0.1-draft.dr01.port04` | `b3f59c22c548ba69de5fb736c75d6ee322a6b0f2947dcf5e6647389c43f6d095` |

O que mudou no texto: título do Anexo I; referência exata; os sete trechos que citam o documento junto do número do anexo; e a condição do item 1.1.1.
Identificador, papel e posição do anexo foram mantidos, então nenhuma remissão ou numeração muda. Regras e variáveis são as da base.

A versão de catálogo termina em `.c2.port04` (substitui `.dr01`) porque a coluna aceita 64 caracteres; a cadeia completa fica em `derivedFrom`. A
derivação passou a recusar versão acima do limite.

## 4. Governança

As candidatas estão fora da lista de registro, da adoção e da distribuição. Incluí-las é passo futuro, com mandato e revisão. As cinco versões
distribuídas, os pinos e as retenções (BLL 1.0.2 e DR01, CD-DR01, CD-PROG-01 e Ata) não foram tocados.

## 5. Provas

- `port-04-docref-contract.test.ts`: contrato do motor; no código anterior, 6 de 8 falham.
- `port-04-concorrencia-candidates.test.ts`: três modelos em dois ramos, numeração, derivação que falha fechada.
- `port-04-definition-document-mysql-smoke.test.ts`: cadeias reais (Pesquisa → ETP → TR, e Projeto Básico), 12 arquivos DOCX/PDF, pinos adulterados,
  outro processo, outro órgão, visualizador, repetição, emissão sintética, nova versão do Projeto Básico, troca da decisão e texto humano preservado.
- `editalDefinitionDocument.test.ts`: a tela pede um só documento.

## 6. O que a revisão humana precisa decidir

1. **Jurídico e Engenharia (PORT-04-REV):** aceitar a redação do Anexo I e do item 1.1.1. O item 1.1.1 estende aos anexos a equivalência entre "Termo de
   Referência" e Projeto Básico; cerca de 27 menções genéricas ao Termo de Referência (por exemplo, no item 1.6 e na minuta de contrato) dependem
   dela. A alternativa é trocar todas, uma a uma.
2. **Engenharia:** o item 1.1.1 agora depende do documento escolhido, e não só da natureza do objeto. Confirmar se serviço comum de engenharia pode usar
   Termo de Referência sem a equivalência.
3. **Owner:** se e quando incluir as candidatas na lista de registro e distribuir.

## 7. Limites conhecidos

- **A Licitação ainda não tem tela para elaborar, editar nem emitir o Projeto Básico.** O modelo, a composição e a emissão existem no servidor e foram
  provados por chamada direta às rotas. Pela tela, o Edital de obra chega só à minuta com a lacuna no Anexo I. É pré-requisito de qualquer
  distribuição das Concorrências para obra.
- Minuta do Edital feita sobre minuta do Projeto Básico: a desatualização é sinalizada, mas sem o comparativo de versões e trechos que existe para o TR.
- O Edital completo (arquivo único com o Projeto Básico oficial incorporado ao Anexo I) foi provado com emissão sintética em banco descartável, nos três
  modelos, com objeto de obra. Plantas, memoriais e planilhas anexos ao Projeto Básico não entram no arquivo único: seguem como arquivos próprios.
- As cláusulas de cronograma, recursos da União e natureza do Pregão (PORT-02, PORT-05, PORT-06 e ENG-01) não foram abertas.
