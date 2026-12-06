# PROMPT 16 — LICIGOV-MODULAR: independência funcional, integração inteligente e homologação pré-comercial

> Evidência de testes: **MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED** (MySQL 8 descartável; órgãos sintéticos 961611/961612;
> storage mockado). Nenhum teste automatizado é revisão humana, parecer jurídico ou homologação. A organização 1 não foi tocada.

## A. Objetivo e baseline

- **Objetivo:** cada módulo funciona sozinho e se integra quando contratado. A prioridade era remover a dependência obrigatória do
  Parecer Jurídico **interno** na publicação da Contratação Direta e na formalização de aditivo, sem enfraquecer a exigência legal.
- **Baseline:** `origin/staging` = `7bfeb8f` (PR #367, Prompts 15/15.1/15.2). Última migration: `0321_contracting_subjects`.
- **Branch:** `claude/licigov-modular-precommercial-saisod`. O nome foi fixado pelo ambiente desta sessão; o PROMPT não definia
  um nome obrigatório.
- **Constituição:** nova seção "LICIGOV-MODULAR — Independência funcional e integração progressiva" em
  `docs/architecture/PRODUCT_NORTH_STAR.md`, antes de "Princípios Arquiteturais". Traz o texto do Owner, a regra fundamental, os
  "Limites do princípio" e a observação sobre o Kernel. Também entrou o item 14 nas Decisões Arquiteturais Consolidadas.

## B. Mapa de dependências reais entre módulos (discovery dirigido, código conferido)

| Consumidor | Dependência | Tipo antes | Situação agora |
|---|---|---|---|
| Contratação Direta → publicação | Parecer Jurídico interno (`legal_opinion` request assinado e correspondente) | **Obrigatória** quando `requiresLegalOpinion` | Atendida por parecer interno **ou** externo anexado/referenciado **ou** dispensa fundamentada |
| Contratos → formalização de aditivo de valor/objeto | Parecer interno vinculado ao aditivo e ao termo | **Obrigatória** | Mesmo trio de caminhos; o externo fica vinculado ao termo vigente |
| Contratação Direta → elaboração (DFD, proposta, contratado, checklist) | Parecer | Não bloqueava | Inalterado; a pendência é só orientativa |
| Contratação Direta → ratificação | Parecer | Não bloqueava | Inalterado; nenhum bloqueio novo (Frente F) |
| Contratos ← Direta/Licitação | Herança | Opcional (`createManual`, `registerInForceContract`) | Já independente |
| Parecer Jurídico ← solicitação institucional | Módulo consumidor | Opcional | Já independente (entrada pela solicitação) |
| Licitação DFD → ETP → TR → Edital | Encadeamento documental | Intencional (fluxo do produto) | Fora do escopo do princípio |
| Licenciamento `licensed_modules` | — | **Não aplicado no backend** (só leitura pela UI) | Mantido; a UI se adapta. Não foi criada infraestrutura paralela |

## C. Caminhos implementados (A–E)

- **A. Parecer interno:** o fluxo governado ficou intacto (solicitação, assinatura, correspondência material v1/v2/v3,
  ressalvas). A regressão p14-1 passou.
- **B. Parecer externo:** pode ser **anexado** (PDF validado por MIME e magic bytes, SHA-256, chave S3 por tenant/recurso) ou
  **referenciado** (identificação específica obrigatória; referências genéricas como "parecer" ou "S/N" são recusadas).
  - Campos: autor, cargo (opcional; se ausente, grava "não informado no documento externo"), data do ato, conclusão informada
    (favorável / com ressalvas / desfavorável / não informada) e observações.
  - Gravação no ledger append-only `institutional_decisions` com `decisionType=legal_opinion_record`, CAS (`expectedRevision`),
    idempotência e histórico. **Não há migration**, porque `subject_type` é varchar(48).
  - `decidedByUserId = null`: o autor externo nunca é atribuído a um usuário do sistema (INV-13).
  - Evidências fixas: `origin:external`, `content:not_verified` e `correspondence:declared_by_recorder`. A visão expõe
    `contentVerified:false` e `signatureVerified:false`. Não há assinatura fictícia nem correspondência material presumida.
- **C. Dispensa fundamentada:** exige gestor (manager), fundamento com pelo menos 20 caracteres e cargo de quem dispensou. A
  dispensa **nunca** é automática por falta de licença.
- **D. Pendente:** a mensagem é proporcional e não comercial ("Análise jurídica pendente. Você pode continuar elaborando os
  documentos preparatórios. Para publicar, vincule o parecer…"). Nada da elaboração é bloqueado.
- **E. Legado:** o registro externo serve para pareceres já emitidos fora do sistema. O documento histórico não é recriado nem
  aprovado por presunção.

**Correspondência material:** o registro grava `material-binding:v<N>:<snapshot>` com o fingerprint vigente (v3, compatível com
v1/v2).
- Se houver alteração material posterior, o registro fica **divergente** e deixa de atender. O registro não é apagado.
- Superar o registro só é possível com a instrução editável (`EXTERNAL_LEGAL_SUPERSEDE_PROTECTED`); o primeiro registro é sempre
  permitido.
- No aditivo, o vínculo é com `term:<id>:v<versão>`. Termo alterado gera `ADDENDUM_LEGAL_OPINION_STALE_TERM`. Aditivo fora de
  `minuta`/`aguardando_parecer` recusa o registro.

**Conclusão:** valem as regras do parecer interno. Conclusão desfavorável recusa; "com ressalvas" exige confirmação de ressalvas
atendidas; "não informada" não atende fora da dispensa.

**TOCTOU:** `generatePublications` e `formalizeAddendum` releem o registro vigente **sob lock** dentro da transação. Se ele mudou,
retornam CONFLICT.

## D. Arquivos

- **Domínio:**
  - `server/domain/externalLegalOpinion.ts` (novo, puro);
  - `server/domain/institutionalDecision.ts` (tipo e assuntos novos).
- **Dados:**
  - `server/db/institutionalDecisions.ts`: lock do assunto Direta/aditivo e `getCurrentDecision` com `locking`;
  - `server/db/directProcurement.ts`: executor transacional.
- **Serviços:**
  - `server/services/externalLegalOpinionService.ts` (novo);
  - `directProcurementService.ts`: compliance, gate de publicação e J3;
  - `contractService.ts`: `formalizeAddendum`.
- **Routers e RBAC:**
  - `directProcurementRouter.ts` e `contractWorkspaceRouter.ts`, com 3 procedures cada;
  - matrizes congeladas `directProcurementRbacMatrix.ts` e `contractWorkspaceRbac.ts`.
- **Cliente:**
  - `ExternalLegalOpinionCard.tsx` (novo, genérico Direta/aditivo);
  - `LegalOpinionPanel.tsx`, que se adapta à licença `parecer_juridico`;
  - `AddendumWorkspace.tsx`, com a opção "parecer externo" no select.
- **CI:** smoke P16 adicionado ao job `mysql-smoke`.

## E. Licenciamento e segurança

- **RBAC no backend:**
  - registro: `institutionalProcedure("operator")`, que exige membership real e recusa a projeção do admin de plataforma;
  - dispensa: `assertInstitutionalRoleAtLeast(manager)`;
  - leituras e downloads: `tenantProcedure`.
- **Tenant:**
  - toda leitura e escrita filtra pelo órgão, e o lock do assunto também tem escopo de tenant;
  - download só para chave emitida pelo servidor (Direta) ou com o prefixo `contratos/{contractId}/` (aditivo);
  - o teste cruzado entre órgãos devolve NOT_FOUND.
- **Upload:** a idempotência é verificada **antes** do upload. Em falha ou replay, o arquivo é descartado e não fica órfão.
- **Licença:** `licensed_modules` continua sem aplicação no backend (estado anterior, documentado). A UI só **oculta** o pedido
  interno quando `licensed === false` explícito. Nenhum caminho de dados depende da licença, e os caminhos externos pertencem ao
  módulo consumidor.

## F. Riscos residuais J1, J2 e J3

- **J3 — rebaixamento de exigência do checklist após a ratificação: CORRIGIDO.**
  - `syncContextualChecklist` relê o fundamento atual.
  - Elevar uma exigência é sempre permitido. Rebaixar só acontece com a instrução editável, sob `runWithDirectInstructionLock`.
  - Com a instrução protegida, o rebaixamento é adiado e o evento é registrado. Coberto pelo smoke (J3).
- **J1 — leitura da ratificação fora da transação em caminhos de proposta/origem: P2 de backlog.** A publicação e a formalização
  revalidam sob lock, e não houve reprodução de efeito indevido.
- **J2 — corrida entre rascunho e promoção: P2 de backlog.** O CAS existente impede perda silenciosa. A correção exige mudar o
  contrato de rascunho, que fica fora do escopo.

## G. Testes (cenários 1–10)

| # | Cenário | Evidência |
|---|---|---|
| 1 | Sem módulo jurídico: pendência proporcional, elaboração livre | smoke M1 |
| 2 | Parecer externo anexado libera a publicação sem pedido interno | smoke M1 |
| 3 | Parecer referenciado; referência genérica recusada | smoke M2 + unit |
| 4 | Alteração material ⇒ registro divergente; superação protegida após a ratificação | smoke M3 |
| 5 | Dispensa: manager obrigatório, fundamento e cargo | smoke M4 + unit |
| 6 | Idempotência (replay e CONFLICT), CAS e upload não órfão | smoke M5 |
| 7 | Aditivo sem módulo jurídico: externo vinculado ao termo vigente; termo alterado ⇒ stale | smoke A1 |
| 8 | Isolamento entre órgãos (NOT_FOUND cruzado) | smoke M2/M5 |
| 9 | Checklist não rebaixa após a ratificação (J3) | smoke J3 |
| 10 | Fluxo interno preservado; RBAC das matrizes congeladas | p14-1, prompt09, new006 (contrato + MySQL), direct-procurement-rbac-contract |

**Resultados locais no estado final:**
- unit P16: 6/6;
- smoke P16: 7/7;
- suítes relacionadas: 387/387 (p13, p14-1, legacy-contracts, contratos de RBAC, gates de aditivo e templates);
- prompt09: 3/3;
- new006 MySQL: 8/8;
- testes que leem a Constituição e os componentes: PASS.

## H. Auditoria independente e correções

Um auditor somente leitura revisou o delta inteiro.

- **P0:** nenhum. Tenant, RBAC, autoria (`decidedByUserId: null`, conteúdo e assinatura não verificados), CAS, TOCTOU, uploads e o
  fluxo do parecer interno foram verificados sem violação.
- **P1-1 — CORRIGIDO.** O replay idempotente ignorava conclusão, cargo e fundamento: a mesma chave com a conclusão corrigida
  devolvia o registro antigo como sucesso. Agora a comparação inclui cargo, motivo (conclusão, observações e fundamento) e
  conclusão; qualquer diferença gera CONFLICT. Coberto no smoke M5.
- **P2-1 — CORRIGIDO.** Com a instrução protegida, não era possível substituir um registro que já não correspondia ao estado
  material. Agora a substituição é permitida quando o registro corrente não atende, porque isso não troca uma base jurídica válida.
  Superar um registro correspondente continua recusado (`EXTERNAL_LEGAL_SUPERSEDE_PROTECTED`). Coberto no smoke M3.
- **P2-2 — CORRIGIDO.** A revalidação na publicação passou a usar leitura travante (`locking: true`), igual ao aditivo.
- **P2-3 — CORRIGIDO.** A formalização compara o vínculo do registro com o termo que ela mesma carregou e revalidou sob lock.
- **Backlog:**
  - **P2-4:** envio duplo concorrente com a mesma chave recebe CONFLICT em vez de replay. É fail-closed e o arquivo é descartado.
  - **P2-5:** se o commit for gravado e a confirmação se perder, o descarte remove o arquivo referenciado. É raro; a correção é
    consultar a chave antes de descartar.
- **Observação:** na Direta, o gate de publicação não avalia a conclusão, nem a do parecer interno nem a do externo. É paridade
  preexistente, não regressão. O aditivo aplica as regras de conclusão nos dois caminhos.

Depois das correções, só houve verificação dirigida ao delta: typecheck, lint e os smokes P16, prompt09 e p14-1, mais unitários,
26/26.

## I. Gates locais

- Instalação congelada (`pnpm install --frozen-lockfile`): PASS.
- `pnpm check` (tsc): PASS.
- ESLint dos alterados (`--max-warnings 0`): PASS.
- Vitest dos afetados e smokes MySQL: PASS (seção G).
- `pnpm build`: PASS.
- `pnpm audit:gate`: 0 high/critical, baseline 0 (não foi ampliada).
- SheetJS `xlsx-0.20.3` intacto.
- Migration 0321 intacta; sem migration nova; fingerprints v1/v2/v3 inalterados.

## J. CI, merge e deploy

Os cinco gates (typecheck+lint, unit, mysql-smoke, build, audit/security) rodam no HEAD do PR. O merge squash na `staging` usa
`expectedHeadSha`, e o deploy é **automático**: sem deploy ou rollback manual, sem migration nova e sem SQL remoto. Os resultados
reais ficam na descrição do PR e no relatório final da missão, sem commit documental na staging depois do deploy.

## K. Preflight da homologação humana (somente leitura) e roteiro

**Preflight:**
- URL de staging: o serviço `licigov-pro` do ambiente `staging` no Railway, conferido via health público.
- O tenant sintético precisa estar identificado como sintético. A organização 1 contém referências reais e **não** é usada na
  homologação.
- Os usuários de homologação existem como variáveis de ambiente da sessão, mas as credenciais **não** foram lidas nem exibidas.
  Não foram criados usuários, nem redefinidas senhas, nem alteradas permissões ou licenças.
- **A execução depende de confirmação do Owner e de pessoas reais.**

**Roteiro (preparado, NÃO executado):**

1. **Jornada 1 — Licitação:** criar o processo; gerar e revisar o DFD, removendo os `[REVISAR]` com conferência real; o gestor
   emite. Seguir com ETP → TR → Edital pelo modelo institucional **BLL**: conferir o modelo selecionado, a versão fixada no
   documento, a exportação DOCX/PDF e a recusa de regeneração após a emissão.
2. **Jornada 2 — Dispensa sem módulo jurídico:**
   - num tenant sintético com `parecer_juridico` não licenciado, conferir que o painel mostra a pendência proporcional e oculta o
     pedido interno;
   - anexar um parecer externo real (PDF) e conferir hash, data, autor, conclusão, o aviso "não verificado" e o download;
   - publicar;
   - reabrir e alterar o valor da proposta: o registro deve aparecer como divergente e a publicação deve ser recusada;
   - registrar o novo parecer sobre o estado atual, que deve passar a atender.
3. **Jornada 3 — Dispensa com parecer interno:** o fluxo interno completo (solicitação, assinatura pelo jurídico real,
   correspondência), para comparar com a Jornada 2.
4. **Jornada 4 — Aditivo de valor:**
   - gerar o termo e registrar um parecer externo referenciado;
   - formalizar como gestor;
   - em outro aditivo, editar o termo depois do registro e conferir a recusa por termo alterado;
   - registrar a dispensa fundamentada como gestor e conferir que um operador não consegue dispensar.

As decisões jurídicas e os atos de autoridade são feitos **somente** por pessoas reais com competência. Até isso acontecer, o
relatório classifica as etapas como `BLOCKED_HUMAN_REVIEW`.

## L. Classificações finais (separadas)

| Dimensão | Classificação |
|---|---|
| Constituição (LICIGOV-MODULAR) | INCORPORADA |
| Desenvolvimento | PASS (gates locais) |
| Auditoria do delta | 0 P0; P1 corrigido; P2-1..3 corrigidos; P2-4/5 em backlog |
| CI / merge / deploy staging | ver relatório final da missão e o PR |
| Migration 0321 | preservada; sem migration nova |
| Licenciamento no backend | NÃO APLICADO (estado anterior, documentado; a UI se adapta) |
| Homologação humana | NOT_VERIFIED — preparada, não executada |
| Liberação comercial | NÃO DECLARADA |
