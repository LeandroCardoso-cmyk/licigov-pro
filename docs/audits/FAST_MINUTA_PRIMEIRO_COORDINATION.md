# Minuta primeiro: coordenação das fatias

> Decisão: [LICIGOV_FAST_MINUTA_PRIMEIRO.md](../architecture/LICIGOV_FAST_MINUTA_PRIMEIRO.md) · Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`

**Status: BASE_READY (com adendo 1: fatos registrados, quantidade pendente e recomposição).** Partida: `staging` em `7e2a5c84ee4c8ac0c1d0ae936b99731f897f3c69` (PR #436). A base comum é o commit publicado em
`coord/fast-minuta-primeiro-base`; o SHA exato consta do comunicado de abertura e do ref remoto. As fatias partem desse SHA e não o alteram.

## O que impedia a primeira minuta

| Situação | Antes | Na base |
|---|---|---|
| Processo só com o objeto: ETP, TR | recusados por falta de itens | saem com o quadro de itens marcado como pendente |
| ETP com itens | recusado por uma decisão (contratações vinculadas) | sai; a decisão fica pendente e nenhum ramo é escolhido |
| Pesquisa de Preços sem itens | recusada | sai com o quadro de preços marcado como pendente |
| Item sem quantidade prevista | documento inteiro recusado | sai com a quantidade daquela linha pendente e sem total |
| Minuta feita antes desta correção | sem caminho para recompor na mesma versão do modelo | pode ser recomposta, com histórico e confirmação de edição |
| Instrução da Direta sem registros | afirmava consultas, declarações e ausência de fracionamento | cada afirmação sem registro vira pendência |
| Pesquisa, contrato e extinção na tela | pendências e formulário acima do botão | mesma ordem do DFD, do ETP e do TR |

## Contrato comum

1. **Compor** usa a rota existente `institutionalTemplates.compose.generate`, sem dado digitado e sem IA. Dado ausente vira `[REVISAR: …]`.
2. **Emitir** não mudou: recomposição estrita, itens obrigatórios (HD-01) e recusa enquanto houver marcador. Só a minuta foi ampliada (HD-01-A).
3. **Decisão ausente** em grupo excludente: fica pendente na minuta (`pendingChoices` em `composer2.ts`); na emissão continua `CHOICE_NOT_EXACTLY_ONE`.
4. **Processo sem itens**: escopo `absentItems`, concedido pelo servidor a ETP, Pesquisa, TR e Edital (HD-01-A trata de TR e Edital; a HD-01 nunca alcançou ETP e Pesquisa). A quantidade ausente fica pendente na própria linha.
5. **Afirmação de fato no texto do modelo**: regra em `unprovenClaims.<domínio>.ts` com o parágrafo exato, o trecho e o registro que o sustenta. Vale
   igual na minuta e na emissão. Não há expressão regular sobre o documento nem mudança no modelo publicado.
   Minuta anterior a esta base que contenha um desses trechos precisa ser recomposta antes da emissão; documento emitido não muda.
6. **Tela**: elaborar → minuta, edição e exportação → citações → pendências recolhidas (`DfdComplements`, que aceita qualquer documento).
7. **Dados já registrados** entram na minuta sem clique, por um gancho único: `draftFacts.ts`. Cada fatia preenche só o seu provedor
   (`draftFacts.procurement.ts` ou `draftFacts.domains.ts`), que lê os próprios registros e devolve `{ source, path, value, origin }`. A base preenche
   apenas o caminho ausente e descarta decisão, valor derivado, citação e tipo inválido. Nada é gravado. A pré-verificação e a revisão devolvem
   `draftFacts` (rótulo e origem); a emissão não usa o gancho e continua exigindo o registro (`DRAFT_FACT_NOT_REGISTERED` na revisão).
   Divergência e valor calculado ficam fora do provedor: continuam como sugestão na tela.

## Quem escreve onde

| Conta | Caminhos exclusivos |
|---|---|
| C1 | `domain/institutionalTemplates/{composer2,progressiveDraft,unprovenClaims,unprovenClaimTypes}.ts`; `services/institutionalTemplates/{templateCompositionService,governedBlockingFields,ports,draftFacts}.ts` e `adapters/**`; `components/procurement/{BoundTemplateDraftSection,DfdComplements,Disclosure,GovernedFieldsCapture}.tsx`; `components/registered-facts/**`; `helpers/minutaPrimeiroWorld.ts`; CI; `graphify-out/`; este registro |
| C2 | telas e serviços de DFD, ETP, Pesquisa, TR e Edital; `documentFieldProposals.ts`; `editalProjections.ts`; `unprovenClaims.procurement.ts`; `draftFacts.procurement.ts` |
| C3 | `components/{direct-procurement,contract-workspace,legal-opinion}/**` e seus serviços; `registeredFacts.ts`, `registeredFactsService.ts`; `draftFacts.domains.ts`; `unprovenClaims.direct.ts` e novos arquivos de regras para contratos e parecer (C1 inclui no registro) |

Mudança necessária em arquivo de outra conta: descrever a causa e o patch no PR da fatia; o dono aplica.

## Fixtures e comandos

- `openMinutaWorld` (`server/__tests__/helpers/minutaPrimeiroWorld.ts`): `scarceProcess`, `richProcess`, `scarceDirect`, compor, exportar DOCX/PDF, tentar emitir. Cada suíte usa ids de órgão próprios.
- MySQL 8 descartável, `pnpm db:migrate:release`, depois
  `pnpm exec vitest run server/__tests__/unit/fast-minuta-primeiro-base.test.ts server/__tests__/integration/fast-minuta-primeiro-mysql-smoke.test.ts`.
- Antes de entregar: `pnpm check`, lint, build e os testes da fatia no HEAD final. Smoke novo é informado à C1, que o inclui no CI.

## Pontos para as fatias

- C2: comprovar o Edital a partir da minuta do TR em processo sem itens (o escopo existe na base; a jornada ainda não foi provada); levar ao TR valores que já existem no processo; o aviso inicial do Edital pede TR oficial, embora aceite a minuta do TR.
- C3: a instrução da Direta ainda mostra lacunas e captura acima do botão; sugestões só atualizam após recarregar a página; o item 8.2 traz "AUTORIZO" como texto do ato.

Pendência que bloqueie o início das fatias: nenhuma.

## Resultado da integração

Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Órgão sintético em banco descartável; nenhuma emissão, publicação, parecer ou ato foi praticado.

### Antes e depois no navegador (1366 × 768, processo só com o objeto)

| Documento | Antes (staging `7e2a5c84`) | Depois |
| --- | --- | --- |
| DFD | Elabora em 2 cliques | Igual |
| ETP | Não elabora: exige itens e pesquisa oficial | Elabora em 2 cliques |
| Pesquisa de Preços | Não elabora sem itens; com itens, botão a 3.640 px do topo | Elabora em 2 cliques; botão a 283 px |
| TR | Não elabora: exige itens e documentos oficiais | Elabora em 2 cliques |
| Edital (modelo BLL) | Botão desligado, a 2.659 px | Elabora a partir da minuta do TR; botão a 975 px |
| Instrução da Direta | Botão a 6.996 px | Botão a 459 px |
| Contrato | Botão a 718 px | Botão a 496 px |
| Aditivo, apostilamento e extinção | Botão só depois de abrir "Minuta composta por modelo" | Botão visível na própria aba |

Nenhum campo digitado para obter a primeira minuta. No Edital a pessoa ainda escolhe forma e plataforma. Edital sem modelo institucional vinculado segue pela
geração por IA, que continua exigindo itens.

### Afirmação do modelo só com o próprio registro

Texto fixo que afirma um fato vira pendência quando falta o registro **daquele** fato. Registro de assunto próximo não serve de prova. A regra está em
`server/domain/institutionalTemplates/unprovenClaims.*.ts`. Lacunas do modelo, em que não há campo para registrar o fato e a pendência é permanente:

| Modelo | Fato sem campo |
| --- | --- |
| Aditivo, contrato contínuo | Previsão da prorrogação no contrato e no edital, ateste da autoridade, concordância do contratado |
| Aditivo e extinção, reequilíbrio | Pedido feito dentro da vigência; alocação do risco e natureza da variação (aditivo) |
| Pesquisa de Preços, consulta direta | Juntada dos pedidos, das respostas e da ausência de resposta |
| Direta, licitação deserta ou fracassada | Manutenção das condições do edital anterior |
| Direta, fornecedor exclusivo | Vínculo com o objeto sem preferência por marca; conferência da autenticidade e da abrangência |
| Direta, notória especialização | Adequação do trabalho a este objeto |

Consequências:

- na Direta e na Pesquisa de Preços, a pessoa confere o documento e substitui a pendência na edição da minuta, com histórico;
- nos termos de contrato não há edição livre da minuta. Prorrogação de contrato contínuo e reequilíbrio saem como minuta e podem ser exportados, mas não podem ser
  adotados pelo modelo até o catálogo ganhar esses campos;
- a data de emissão não chega à composição. Validade de documentos e "há menos de 1 ano" são conferidas contra a data mais recente registrada no processo; a conferência na
  data do Termo continua humana.

### Fora do escopo, para decisão futura

- Campos novos no catálogo do aditivo, da extinção e da Direta para as lacunas acima.
- Aditivo e apostilamento por modelo para contrato originado da Contratação Direta.
- Na Pesquisa de Preços, a declaração do responsável (sem vínculo com fornecedores, suporte juntado) e as conclusões do relatório são texto do ato de quem o assina e
  seguem sem verificação automática; Edital, contratos, TR e Projeto Básico também não têm regras próprias.
- Texto digitado durante o instante em que o modelo do ETP ou do TR termina de carregar pode se perder no painel de importação.
