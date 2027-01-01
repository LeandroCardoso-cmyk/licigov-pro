# Referência normativa V2 (2026 e 2027): conteúdo, instalação e ativação

> **Estado: CANDIDATO.** Não instalado, não aprovado e não ativado em nenhum ambiente compartilhado. Integrar este código não grava nada.
> Instalar e ativar são escritas **GLOBAIS** (valem para todos os órgãos do ambiente) e exigem autorização expressa do Owner, uma para cada passo e ambiente.

## 1. O que o V2 contém

- Fonte única: `server/domain/legalReference/manifestV2.ts`. Nove dispositivos com valor, em duas janelas semiabertas: `[2026-01-01, 2027-01-01)`
  (Decreto nº 12.807/2025) e `[2027-01-01, …)` (Portaria MGI nº 10.379/2026, DOU de 31/12/2026).
- Art. 75, I e II ficam em `legal_value_overrides`. Os outros sete dispositivos ficam em `coverageManifest.referenceValues`, selados por
  `coverageManifestHash`. Motivo: não são hipóteses de dispensa oferecidas pelo sistema, e o valor do art. 6º, XXII não cabe na coluna inteira. Sem migration.
- O V1 (`manifestV1.ts`) não muda: hash `332a9cb3ff8477eddc5cf94790a13d7ea9bd7a8c5855078f7f567f5400196832`.
- Hash do V2, conferido em teste e por `pnpm tsx server/scripts/legalReferenceManifestHashes.ts`:
  `8dc7642ae3800b2b8dc7972ca9d29953120c5a9d45876cddccf698cfad63b607`.
- 2028 não é presumido: o valor de 2027 vira "não verificado" em 01/01/2028, até existir o conjunto do novo exercício.

## 2. Antes da ativação (como o sistema se comporta hoje, com o V1 ativo)

- Data de 2026: limite de 2026, com a fonte.
- Data de 2027: "não verificado". O valor de 2026 não é apresentado como vigente e o do candidato não é usado.
- Contratação direta por valor em 2027 fica, portanto, sem comparação automática de limite até a ativação. É o efeito esperado, não uma falha.

## 3. Roteiro (um ambiente por vez, staging antes de produção)

1. **Autorização escrita do Owner** para instalar no ambiente nomeado, com o hash do V2.
2. Backup conferido e SHA implantado igual ao SHA homologado.
3. Instalar como rascunho: `pnpm db:install:reference --version 2`. Repetir o comando deve responder `noop`.
4. Conferir, sem ativar: versão 2 em `draft`, `content_hash` igual ao da seção 1, V1 ainda `active`.
5. **Conferência por pessoa** dos 18 valores contra o DOU e o Planalto. O agente não faz esta etapa no lugar da pessoa.
6. **Autorização escrita do Owner** para ativar. Depois, pessoa autorizada executa:
   `pnpm db:reference:approve --version 2 --expected-hash <hash da seção 1> --actor-user-id <id> --approval-source "<autorização>" --correlation-id "<id>"`.
   O V1 passa a `superseded` e continua guardado.
7. Conferência de leitura: 31/12/2026 devolve 2026; 01/01/2027 devolve 2027; 01/01/2028 devolve "não verificado".
8. **Busca da fundamentação jurídica:** os resumos indexados são ligados ao hash do conjunto. Depois da ativação, os do V1 deixam de valer como ativos e é
   preciso gerar os do V2 com `pnpm tsx scripts/materialize-governed-law-corpus.ts --environment <staging|production> --as-of-date <AAAA-MM-DD>`,
   primeiro com `--dry-run`, depois com `--apply --run-id <uuid>` (em produção, também `--production-approved`).
   **O `--apply` chama o serviço de IA (embeddings) e tem custo: exige autorização própria.** Até lá a busca fica sem esses sete resumos; limites e valores não dependem deles.

## 4. Como voltar atrás

- **Antes do passo 6:** nada a desfazer; o rascunho não é lido. Não apagar o registro.
- **Depois do passo 6:** reativar o V1 é **recusado de propósito** (`LEGAL_REFERENCE_HISTORY_GAP`), porque apagaria 2027. Erro de conteúdo se corrige com um conjunto
  V3, pelo mesmo roteiro. Problema grave imediato: restauração do backup do passo 2, decidida pelo Owner.
- **Código:** reverter a aplicação não altera o banco. Uma versão anterior da aplicação lê o V2 ativo pelos mesmos campos do art. 75, I e II.

## 5. O que o V2 não decide

Aplicabilidade do art. 49 da LC nº 123, regra local mais favorável (art. 47, parágrafo único), unidade de disputa, somatório do art. 75, § 1º, e opção pela
licitação só para MEI continuam sendo decisão de pessoa competente do órgão.
