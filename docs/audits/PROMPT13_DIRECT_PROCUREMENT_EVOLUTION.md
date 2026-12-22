# PROMPT 13 — Evolução integrada da Contratação Direta (HOM-22, HOM-23, HOM-24 + RH-01)

> Dossiê durável da missão. Classificação final: **PARTIAL** (ver §A). Nenhum merge, deploy, escrita remota ou alteração de
> processos de homologação foi feito. Evidências mutáveis produzidas exclusivamente em MySQL local descartável, com órgãos
> **sintéticos** (960931/960932 e fixtures existentes). Testes com provider de IA **simulado**: comprovam mecanismo, não a
> qualidade substantiva da IA real (NOT_VERIFIED).

## A. Resumo executivo e classificação

**O que mudou para o servidor:**
- **Fundamento legal:** escolhido entre as hipóteses dos arts. 74 e 75, com descrição e requisitos de cada uma. Para o art. 75, I e II, o limite de valor vigente vem do conjunto de referência governado, com fonte e vigência.
- **Checklist:** adapta-se à hipótese. Ao trocar o fundamento, nada é apagado: o que não se aplica passa a opcional.
- **Parecer jurídico:**
  - solicitação idempotente, inclusive com cliques simultâneos;
  - situação visível no processo, com a conclusão quando houver parecer;
  - publicação bloqueada sem parecer governado quando o fluxo o exige.
- **Contratado:** identificação do futuro contratado e razão da escolha (art. 72, VI), com CPF/CNPJ validados e versões sucessivas.
- **Preço:**
  - a fonte "Documento" exige evidência real anexada ao checklist;
  - um valor histórico deixa de ser usado quando a fonte já não o sustenta (15.5).
- **Fontes jurídicas usadas pela IA:** classificadas por natureza (15.4): norma × prejulgado de TCE × orientação/manual.
- **Sugestão de justificativa (RH-01):** usa o parâmetro normativo verificado (Decreto nº 12.807/2025) em vez de valor de memória. Também usa os itens, os quantitativos, a pesquisa (com sua natureza) e as propostas.
- **Interface:**
  - perfis respeitados: visualizador só consulta; ratificar e publicar exigem gestor;
  - download dos anexos;
  - linha do tempo em português;
  - rótulos administrativos nos blocos de transparência da IA.

**Classificação: PARTIAL.** A implementação no escopo foi concluída, auditada e coberta por testes, mas cinco critérios obrigatórios dependem de componentes estruturais que não foram simulados (§V):
- importação efetiva de documentos;
- reaproveitamento do que fosse extraído;
- elaboração de DFD/ETP/TR na Contratação Direta;
- Itens Inteligentes independentes da pesquisa;
- núcleo compartilhado de itens.

A infraestrutura de ingestão e itens está acoplada a `procurementProcessesTable` (Processo Licitatório). As opções de início agora dizem a verdade: **registram a origem**; o documento é anexado no checklist.

## B. Baseline

| Item | Valor |
|---|---|
| Repositório | `LeandroCardoso-cmyk/licigov-pro` |
| Branch | `feat/hom-direct-procurement-evolution` |
| Base | `staging` @ `e4ee3e23359d6d2581403430ba4463746e77d226` (merge-base = origin/staging no fechamento; staging não avançou durante a missão) |
| Ambiente de testes | MySQL 8 local isolado (`127.0.0.1:3307`), sem `DATABASE_URL` remoto |
| HEAD entregue / SHA remoto / PR | ver §S |

## C. Dependências confirmadas (Prompts 11, 11.2 e 12)

- **#360 (P11), #361 (P12) e #362 (11.2):** já estão em `staging` (HEAD base `e4ee3e23`).
- **Smokes P11 e P12:** `p11-int001-items-without-price-research-mysql-smoke.test.ts` e `prompt12-cognitive-integrity-mysql-smoke.test.ts` passam na suíte completa final.
- **Herdado do P12:** removidos a confiança artificial e o histórico institucional fictício (confirmado em RH-01).

## D. Arquitetura encontrada e o que foi reutilizado

| Necessidade | Reutilizado (não recriado) |
|---|---|
| Limites legais (RH-01, 15.4) | Conjunto de referência governado (`resolveGovernedReference`, `manifestV1`: Decreto 12.807/2025, R$ 65.492,11 para o art. 75, II), estendido de forma aditiva para devolver o override escolhido (fonte, URL, vigência). Novo `resolveNormativeLimit` em `legalFrameworkAssistant` (ponto canônico). |
| Natureza das fontes (15.4) | `OfficialDocument.bindingLevel` do corpus oficial, traduzido por `legalSourceNature.ts` (sem classificador novo). |
| Parecer | Institutional Request Engine (`requestInstitutionalReview`, `readLegalOpinionForConsumer`, proveniência `GOVERNED_LEGAL_OPINION`). |
| Documentos | Motor documental único (`generateOfficialDocument`). Novo tipo `razao_escolha` no mesmo pipeline, sem motor por tipo. |
| Preço | Linhagem governada da pesquisa (M8/SEM-042) e evidências do checklist (PR-16). |
| Checklist/evidências | `required_documents` + `evidenceStorageService`, com nova URL assinada na fronteira do Kernel. |
| RBAC | `orgRoleProcedure` / `institutionalProcedure` / matriz congelada, com 5 entradas novas. No cliente, `useProcessPermissions` + `ReadOnlyNotice`. |
| CPF/CNPJ | `cnpjValidator.ts` (CNPJ). CPF com dígitos verificadores em `normalizeContractorDocument`. |

## E. Causas compartilhadas

1. **Parâmetro normativo ausente do contexto da IA** (GOV-053/055, IA-048). Sem o valor verificado, o modelo supria o limite de memória (redação original de 2021). O mecanismo governado já existia, mas não era consultado pela sugestão.
2. **Marcação de valores sem separar natureza** (GOV-054). Todo R$ fora da referência registrada era tratado como "fato não declarado", inclusive o limite legal.
3. **Contexto factual incompleto** (IA-044/045). Itens, quantitativos, pesquisa e propostas já registrados não eram enviados à IA.
4. **Leitura da linhagem do preço** (achado nos testes). `getPriceJustification` separa o token de linhagem, e o avaliador só o procurava nas referências cruas. Todo preço de pesquisa era classificado como "declarado", afetando a sugestão e a conferência do limite.
5. **`requireWorkspace` lançava `Error` genérico.** Leituras de outro órgão respondiam INTERNAL_SERVER_ERROR em vez de NOT_FOUND.
6. **Rótulos em inglês duplicados em três painéis** (UX-188). Agora vêm de uma constante única (`client/src/lib/recommendationLabels.ts`).

## F. Implementação por frente

| Frente | Entregue |
|---|---|
| A — Origem | Opções de início com rótulos honestos ("A partir de memorando"…) e aviso de que nada é importado. "Modalidade" → "Tipo de contratação". |
| B — Fundamentação | `directLegalBasisCatalog.ts`: arts. 75 (I, II, III, VIII) e 74 (I, II, III a–h, IV, V) com requisitos. Parser tolerante e corrigido na auditoria (conjunção "e" e "c/c" não viram alínea). `getLegalBasisGuidance` traz o limite governado. Evento "Fundamento legal preliminar … a confirmar pela autoridade competente". |
| C — Preço | Fonte "Documento" ligada à evidência real (`evidencia-checklist:<id>:<sha256>`). Prefixo reservado recusado nas demais fontes. Substituição do arquivo suspende o valor. 15.5 em `evaluatePriceReferenceForReuse`. |
| D — Condução e contratado | Plataforma selecionável e evento só quando a configuração muda. Proposta com CNPJ/CPF validado. `recordContractorChoice`/`getContractorChoice`: versões `razao_escolha` não emitidas; com proposta escolhida, o contratado é o fornecedor dela. |
| E — Checklist | Checklist contextual (art. 72 + hipótese), com sincronização aditiva e itens de outra hipótese como opcionais. Item combinado legado substituído pelos requisitos separados. Download por URL assinada (5 min) e nome do arquivo. A substituição preserva o objeto anterior e registra o hash anterior na timeline. A razão da escolha registrada atende o item correspondente. |
| F — Parecer | Solicitação idempotente com identidade determinística por ciclo. Descrição com fundamento, situação do preço, checklist (só exigidos) e referências com hash. Sem regressão de etapa. `getLegalOpinionTracking` considera parecer governado de qualquer solicitação e mostra a conclusão. |
| G — RBAC | 5 procedures na matriz congelada (2 escrita operador; 3 leitura). Interface condicionada ao papel. |
| H — IA | 15.4 (natureza das fontes no contexto e nas citações). 15.5 (preço histórico). RH-01 (parâmetros normativos × fatos, itens/pesquisa/propostas, regras para benefícios e alternativas). Origem dos dados em linguagem administrativa. |
| I — Motor documental | `razao_escolha` no pipeline único. A justificativa de preço lista os documentos de referência com hash. |
| J — Autorização e publicidade | Publicação exige parecer governado quando o fluxo o exige (gate posto **depois** dos gates existentes, para preservar a precedência dos erros). Item "Autorização da autoridade competente" só é validado após decisão "ratificado". |
| K — UX | Painéis de condução, parecer e contratado. Rótulos da timeline em português. Fuso horário do Parecer corrigido (ISO UTC na leitura) e UTC explícito nos eventos novos da timeline. |

## G. Matriz dos achados da homologação

> Os identificadores **CD-001 a CD-037** não têm definição disponível nesta missão (nem no prompt nem nos relatórios acessíveis). Para não inventar descrições, a matriz usa as **evidências observadas** (§7 do Prompt 13) e os identificadores **RH-01** recebidos.

| Evidência / ID | Causa | Tratamento | Teste | Resultado |
|---|---|---|---|---|
| HOM-22 "Criar DFD" sem editor; sem jornada DFD/ETP/TR | Infra documental acoplada ao Processo Licitatório | Rótulo honesto; DFD anexado no checklist | wizard (texto) | Dependência transversal |
| HOM-23 "Importar Memorando" sem importação | Idem | Idem | — | Dependência transversal |
| Caracterização da necessidade sem persistência | Sem tabela própria (SEM-042) | Mantido, com orientação para a Justificativa | baseline S42-1 | Já atendido pela baseline |
| Copiloto genérico, histórico fictício, confiança 85% | P12 | — | prompt12 smoke | Já atendido pela baseline (confirmado em RH-01) |
| Pesquisa só por colagem; sem advertência sobre cotações fictícias | M8 baseline + natureza das cotações | Fatos à IA com natureza "demonstrativa"; aviso de valor suspenso | p13-rh01, P13-8 | Parcialmente atendido (importação de planilha não implementada) |
| "Manual" e "Documento" iguais | Fonte documento sem evidência | Documento exige anexo real com hash | P13-7, P13-11d | Corrigido |
| Plataforma fixa; dois eventos de condução | Clique gerava registro; plataforma fixa | Seletor; evento só na mudança | P13-4 | Corrigido |
| Proposta sem CNPJ/CPF; campo Protocolo sem explicação | Sem validação | Validação de DV quando informado; texto explicativo | P13-6, P13-10 | Corrigido |
| Sem comparação, seleção e razão da escolha | Inexistente | Seleção da proposta + razão da escolha versionada | P13-6, P13-11c | Parcialmente atendido (sem quadro comparativo por critérios) |
| Checklist não refletia informações existentes | Checklist fixo por tipo | Checklist contextual; razão da escolha atende o item | P13-5, P13-11 | Corrigido (outros documentos internos: backlog) |
| Exemplo "Art. 75, II" na inexigibilidade | Placeholder fixo | Placeholder por tipo + seletor de hipótese | UI | Corrigido |
| Exclusividade e notória especialização agrupadas | Item combinado | Requisitos separados por hipótese; combinado legado → opcional | unit planChecklistSync | Corrigido |
| Sem requisitos da alínea "f" | Sem catálogo | Catálogo com requisitos de capacitação | unit, P13-5 | Corrigido |
| Arquivo sem nome, visualização ou download | Sem endpoint | Nome derivado + download assinado; histórico na substituição | P13-9 | Corrigido (visualização inline: backlog) |
| HOM-24: mesmo usuário solicita e assume o parecer; competência não demonstrada | Domínio Parecer (atribuição NEW-007) | — | — | Dependência transversal (Parecer Jurídico) |
| Pendências e Em andamento simultâneos | Domínio Parecer | — | — | Não verificado |
| Parecerista sem documentos nem contexto | Descrição pobre; sem referências | Descrição com fundamento, preço, checklist; referências com hash | P13-1, P13-11e | Corrigido |
| Copiloto Jurídico automático; confiança 81% | Domínio Parecer / P12 | — | — | Não verificado nesta missão |
| Origem ainda "Aguardando parecer" e oferecendo "Solicitar" | Sem acompanhamento | Painel de situação; botão oculto com pedido ativo ou parecer disponível | P13-1 | Corrigido |
| Divergência visual de 3 h | Leitura sem "Z" | `fromDbDatetime` na leitura do Parecer | suíte | Corrigido |
| **GOV-053** R$ 50.000,00 como limite do art. 75, II | Causa E1 | Parâmetro verificado (Decreto 12.807/2025, vigência, data de referência) nos fatos e na orientação | p13-rh01 | Corrigido |
| **GOV-054** limite marcado como "valor não consta do processo" | Causa E2 | Marcação separa normativo × factual | p13-rh01 | Corrigido |
| **GOV-055** vigência, atualizações e precedência | E1 | Resolução por data no conjunto ativo; lacuna de vigência ⇒ insuficiência declarada | p13-rh01 (2025/2026/2027) | Corrigido para limites de valor do art. 75. Revogações e precedência de outros dispositivos: backlog |
| **IA-044** itens não aproveitados | E3 | Itens e quantitativos nos fatos | p13-rh01 | Corrigido (mecanismo) |
| **IA-045** pesquisa demonstrativa não contextualizada | E3 | Natureza + totais nos fatos | p13-rh01 | Corrigido (mecanismo) |
| **IA-046** benefícios presumidos | Instrução genérica | Regra explícita contra presunções | p13-rh01 | Corrigido (mecanismo); qualidade real NOT_VERIFIED |
| **IA-047** alternativas genéricas | Idem | Regra de alternativas concretas sustentadas por fatos | p13-rh01 | Idem |
| **IA-048** resolução determinística | E1 | `resolveNormativeLimit` sobre o conjunto governado | p13-rh01 | Corrigido |
| **UX-188** Reasoning/Explainability/Provenance | E6 | Constante única em 3 painéis + texto de origem em português | tsc/lint | Corrigido |

## H. Antes × depois (principais)

| Situação | Antes | Depois |
|---|---|---|
| Publicar sem parecer, com o parecer exigido | Permitido | `DIRECT_LEGAL_OPINION_REQUIRED` (sem escrita) |
| Solicitar parecer 2× (ou com cliques simultâneos) | 2 solicitações | 1 (replay / mesma identidade) |
| Operador valida "Autorização" sem decisão | Permitido | `AUTHORIZATION_DECISION_REQUIRED` |
| Limite do art. 75, II na sugestão | Memória do modelo (R$ 50.000,00) | Parâmetro verificado (R$ 65.492,11, Decreto 12.807/2025) ou "não verificado" |
| Preço de pesquisa no contexto | Sempre "declarado" (bug) | vigente / declarado / suspenso com motivo |
| Ler processo de outro órgão | INTERNAL_SERVER_ERROR | NOT_FOUND |

## I. 15.4 — Natureza das fontes jurídicas

- **Natureza de cada fonte:** `legalSourceNatureOf(bindingLevel)` classifica a fonte. Só `mandatory` é norma; um valor desconhecido vira `referencia`, nunca vinculante.
- **Contexto da IA:** o bloco de contexto agrupa as fontes por natureza (Normas → Prejulgados de TCE → Orientações/manuais → Outras referências) e diz para usar prejulgados e orientações apenas como apoio interpretativo.
- **Citações:** citações não normativas recebem a etiqueta da natureza.
- **Testes:** unidade em `p13-direct-procurement-domain`; o contrato em `sprint49-copilots` foi atualizado para o novo título da seção.

## J. 15.5 — Preços históricos

**Avaliação:** `evaluatePriceReferenceForReuse` classifica o valor como vigente, declarado, suspenso (cotação fictícia identificada depois, valor alterado, fonte ausente ou evidência documental substituída) ou indisponível.

**Consumidores protegidos:**
- sugestão da IA (valor suspenso nunca chega como preço);
- conferência do limite;
- descrição do pedido de parecer;
- publicação (comportamento preservado).

**Cenários cobertos (P13-8 e P13-11d):**
- pesquisa válida;
- fictícia incluída depois;
- fonte alterada;
- reutilização histórica;
- ausência de valor.

## K. Segurança, multi-tenant, RBAC e competências

- **Isolamento:** toda consulta nova é filtrada por órgão e processo. Cross-tenant ⇒ NOT_FOUND (P13-1, P13-6, P13-9).
- **RBAC:** matriz congelada atualizada (138 casos no teste de contrato). Viewer recebe FORBIDDEN nas escritas. Ratificar, publicar e dispensar parecer continuam `institutionalProcedure("manager")`.
- **Arquivos:** a URL assinada só é emitida para chave emitida pelo servidor **deste** processo, com nome de arquivo sanitizado pelo servidor.
- **Autoridade humana:** nenhuma ação automatiza decisão. Razão da escolha e parecer não são atos decisórios, e os textos dizem isso. Fundamento é sempre "preliminar, a confirmar pela autoridade competente".

## L. Integridade documental, autoria e versionamento

- **Razão da escolha:** versões sucessivas no motor documental (status ≠ emitido), com autor e metadados (proposta, contratado, CPF/CNPJ, razão).
- **Evidências:** SHA-256 em todos os anexos. Na substituição, o objeto anterior é preservado e o hash anterior fica na timeline. A validação é zerada quando o arquivo muda (baseline).

## M. Idempotência, CAS e replay

- **Parecer:** solicitação com replay quando há pedido ativo, identidade determinística por ciclo e evento com `idempotencyKey`.
- **Condução:** sem escrita quando a configuração não muda.
- **Checklist:** sincronização idempotente (plano vazio).
- **Ratificação:** mantém CAS e idempotência (baseline).

## N. Testes executados (árvore final)

| Conjunto | Resultado |
|---|---|
| `p13-direct-procurement-domain` (unit) | 22 ✓ |
| `p13-rh01-normative-parameters` (unit) | 14 ✓ |
| `p13-direct-procurement-evolution-mysql-smoke` (MySQL real, 11 cenários) | 11 ✓ (registrado no `ci.yml`) |
| CD/Parecer/preço existentes (sem042-sem064, v1-functional-closure, legacy-contracts-continuity, m8, pr10-pr11, pr16, direct-procurement-rbac + contrato, new007, prompt12, sem062…) | ✓ (fixtures ajustadas em 3: §O) |
| Suíte completa (`vitest run`, MySQL local, árvore final — hash do código ee873efd…) | 651 arquivos ✓ / 10.433 testes ✓, 0 falhas, 13 ignorados |
| `tsc --noEmit`, `eslint --max-warnings 0` (arquivos alterados), `pnpm build`, `audit:gate` | ✓ |

**Não verificado:**
- qualidade substantiva da IA real (provider simulado);
- S3 real (storage em memória nos smokes);
- comportamento em staging remoto.

## O. Auditoria independente e correções

Auditoria somente leitura (agente independente) sobre o diff completo.

**P1 (corrigidos):**
1. Itens de hipótese anterior ficavam exigidos para sempre e bloqueavam a publicação. Correção: `planChecklistSync` (opcionais preservados, reversível).
2. Conjunção "e" lida como alínea. Correção: regex só aceita alínea após vírgula ou "alínea".

**P2 (corrigidos):**
- parecer governado "apagado" por nova solicitação;
- conclusão do parecer exibida;
- corrida na solicitação (identidade por ciclo);
- contratado divergente da proposta;
- duplo preenchimento da razão da escolha;
- evento "decision" trocado por "change";
- prefixo reservado e substituição da evidência do preço;
- contagem e hashes no pedido de parecer;
- rótulo de preço legado sem linhagem;
- razão da escolha guardada em metadados;
- reidratação do seletor de hipótese.

**P2 residual:** fuso horário da sessão MySQL (§V).

**Fixtures de testes existentes ajustadas:**
- `sem042-sem064` e `v1-functional-closure`: os cenários de status e extrato passam a registrar a dispensa do parecer pelo fluxo normal de gestor.
- `legacy-contracts-continuity`: CNPJ sintético com dígito verificador válido.
- `sprint49`: novo título da seção de fontes.

## P. Arquivos e contratos afetados

- **Servidor:**
  - `directProcurementService.ts`, `directProcurementRouter.ts`, `directProcurementRbacMatrix.ts`;
  - `legalFrameworkAssistant.ts` (`resolveNormativeLimit`), `db/legalReference.ts` (override no resultado, aditivo);
  - `db/directProcurement.ts`, `db/institutionalRequests.ts`, `db/officialDocuments.ts` (`getLatestByOrigin`), `db/legalOpinionWorkspace.ts`, `db/procurement.ts`;
  - `evidenceStorageService.ts`, `institutionalRetrievalService.ts`, `copilotContextEngineService.ts`, `copilotRecommendationService.ts`;
  - domínios novos: `directLegalBasisCatalog.ts`, `directLegalOpinionTracking.ts`, `officialCorpus/legalSourceNature.ts`;
  - domínios ajustados: `directProcurementJustificationSuggestion.ts`, `requiredDocumentEvidence.ts`, `officialDocument.ts` (+`razao_escolha`), `documentFormats.ts`.
- **Cliente:** componentes `direct-procurement/*` (3 novos), `lib/recommendationLabels.ts`, `ProcurementItemPanel.tsx`, `contract-workspace/CopilotPanel.tsx` (só rótulos).
- **Novos endpoints tRPC:** `recordContractorChoice` (operator), `getContractorChoice`, `getRequiredDocumentDownload`, `getLegalOpinionTracking`, `getLegalBasisGuidance` (leitura).
- **Ampliados:** `getJustifications` (+`priceReuse`), `requestLegalOpinion` (+`purpose`, `replayed`).

## Q. Migrations

Nenhuma. `razao_escolha` cabe em `official_documents.document_type varchar(40)`; `required_documents.required` já existia; `fileName` é derivado.

## R. Graphify e hooks

O hook `pre-commit` regenera o grafo no commit. `graphify-out/.graphify_root` é restaurado após o commit, conforme o contrato vigente.

## S. Branch, commits, PR e CI

Preenchido no relatório final da missão (SHA do HEAD, SHA remoto, número do PR e estado dos 5 gates de CI). Este arquivo é versionado junto com o código; o estado do CI fica registrado no PR.

## T. Roteiro de re-homologação humana (ambiente sintético)

> Executar somente na Prefeitura Sintética — Homologação 02. **Não** simular competência jurídica, não validar documentos que não foram conferidos, não marcar declarações fictícias.

### T.1 Dispensa 002/2026
1. Abrir o processo: dados, propostas e checklist anteriores preservados; o fundamento "Art. 75, II" aparece reconhecido no seletor.
2. Fundamento: conferir descrição, requisitos e o alerta de fracionamento. Com valor de referência registrado, conferir a linha "Limite de valor" (R$ 65.492,11, Decreto nº 12.807/2025, data de hoje).
3. Pesquisa demonstrativa: conferir a ressalva de cotações fictícias. Se houver justificativa por pesquisa, conferir a situação (vigente ou suspensa, com motivo).
4. Gerar a sugestão de justificativa. Esperado:
   - nenhum "R$ 50.000,00";
   - limite verificado sem marcador [REVISAR];
   - itens e quantitativos citados;
   - pesquisa citada como demonstrativa;
   - benefícios sem presunção de estoque;
   - alternativas concretas;
   - rótulos em português.
5. Justificativa do preço por "Documento": a seleção só oferece itens com arquivo anexado.
6. Forma de condução: trocar a plataforma; clicar de novo sem mudar não gera evento.
7. Propostas: um CNPJ inválido é recusado. Escolher uma proposta e registrar a razão da escolha (versão 1).
8. Checklist: item "Razão da escolha" marcado como atendido. Baixar um anexo. Substituir um anexo e conferir o hash anterior na linha do tempo.
9. Parecer: conferir a situação ("Encaminhado…"). O botão de nova solicitação não aparece enquanto há pedido ativo.
10. Linha do tempo: rótulos em português e horários coerentes com o Parecer.

### T.2 Inexigibilidade 003/2026
1. Selecionar "Art. 74, III, f": requisitos de notória especialização, profissionais, inviabilidade, razão da escolha e capacitação (necessidade/público, conteúdo programático) aparecem.
2. O item combinado antigo aparece como **opcional**, e o DFD fictício já anexado continua no histórico.
3. Registrar o futuro contratado (CNPJ válido) e a razão da escolha.
4. Baixar o DFD fictício anexado para conferir que a recuperação funciona. **Não validá-lo.**
5. Conferir que não existe limite de valor para a inexigibilidade.

### T.3 Nova contratação sintética
1. Criar com "A partir de memorando": a tela diz que nada é importado. Anexar o memorando no checklist.
2. Criar com "A partir de DFD a elaborar": registra a origem. A elaboração do DFD fica fora da Contratação Direta (dependência, §U).

### T.4 Segurança e atos reservados
- **Consulta (viewer):** aviso de somente leitura; nenhum botão de escrita; download disponível.
- **Operador:** elabora (fundamento, preço, propostas, razão da escolha, anexos, solicitação de parecer). Não ratifica nem publica (botões ausentes; servidor recusa).
- **Gestor com vínculo real:** registra a decisão da autoridade **informada** (não se torna a autoridade). Dispensar o parecer é decisão auditada. Publicar só depois dos gates.
- **Atribuição institucional:** a resposta e assinatura do parecer exigem procurador designado no domínio Parecer Jurídico.
- **Só em ambiente isolado:** tentativas entre órgãos e manipulação de referências (cobertas pelos smokes locais).

## U. Dependências para o Prompt 14

1. Ingestão de documentos (memorando, ofício, PDF, DFD externo) para workspaces da Contratação Direta: desacoplar a infraestrutura de `procurementProcessesTable` ou criar um adaptador de origem.
2. Elaboração e vinculação de DFD/ETP/TR no motor documental compartilhado, com `TemplateDocumentKind` para a Contratação Direta.
3. Itens Inteligentes na Contratação Direta, independentes da pesquisa, reutilizando o núcleo de itens.
4. Quadro comparativo de propostas por critérios (preço, prazo, habilitação), alimentando a razão da escolha.
5. Parecer Jurídico: segregação solicitante × parecerista, estados simultâneos (Pendências × Em andamento), início automático do copiloto.
6. Precedência normativa e revogações além dos limites do art. 75 (GOV-055 ampliado).

## V. Limitações e riscos residuais

- **Critérios bloqueados por dependência estrutural:** 2, 3, 4, 6 e 7 (§A, §U).
- **Fuso horário:** a conexão MySQL não fixa `time_zone`. Os novos eventos gravam UTC explícito, que é o que todos os leitores supõem (`…Z`). Se a sessão remota não for UTC, linhas antigas gravadas com `CURRENT_TIMESTAMP` podem aparecer deslocadas. Recomenda-se conferir `SELECT @@time_zone` em staging (leitura, não executada nesta missão).
- **Parecer desfavorável:** não bloqueia a publicação (a autoridade pode decidir contra o parecer). A conclusão é exibida.
- **IA:** mecanismo testado com provider simulado; qualidade substantiva NOT_VERIFIED.

## W. Ausência de alterações remotas não autorizadas

Esta missão **não**:
- fez merge nem deploy;
- escreveu em bancos remotos ou aplicou migrations remotas;
- alterou secrets, flags, policies, bindings ou o baseline de segurança;
- sincronizou CATMAT/CATSER;
- alterou os processos 001, 002 e 003/2026 nem dados da organização 1.

O único efeito remoto é o push da própria branch e a abertura do PR para `staging`. O CI de push roda apenas na `main`, e o deploy automático do Railway acompanha apenas a branch `staging`.

## X. Próximo incremento de maior valor comercial

**Ingestão de documentos de origem na Contratação Direta** (memorando, ofício, DFD externo), com extração conferida pelo servidor, reaproveitando o pipeline de ingestão do Processo Licitatório e alimentando objeto, itens e justificativas. É o maior gargalo de redigitação observado em HOM-22/23 e a dependência de três dos cinco critérios bloqueados.

## Critérios de aceite funcionais (§22)

| # | Critério | Status |
|---|---|---|
| 1 | Formas de início coerentes com o anunciado | PARTIAL (rótulos honestos; importação inexistente) |
| 2 | Importação efetiva | BLOCKED (dependência estrutural, §U1) |
| 3 | Reaproveitamento de extração conferida | BLOCKED (depende de 2) |
| 4 | DFD/ETP/TR conforme aplicabilidade | BLOCKED (§U2); DFD só como anexo |
| 5 | Processos preexistentes sem atos retroativos | PARTIAL (sincronização preserva o histórico; sem fluxo dedicado) |
| 6 | Itens Inteligentes independentes da pesquisa | BLOCKED (§U3) |
| 7 | Núcleo compartilhado de itens | BLOCKED (§U3) |
| 8 | Pesquisa de preços compartilhada | PARTIAL (tabelas `price_research` compartilhadas; só colagem) |
| 9 | Fontes e evidências identificadas | PASS |
| 10 | Proteção contra preço fictício oficial | PASS |
| 11 | Revalidação de referências históricas | PASS |
| 12 | Fundamentação estruturada | PASS |
| 13 | Jornada adaptada às hipóteses | PARTIAL (checklist e orientação adaptam; seções do workspace seguem as flags existentes) |
| 14 | Exclusividade × notória especialização | PASS |
| 15 | Futuro contratado identificado | PASS |
| 16 | Comparação de propostas | PARTIAL (lista + seleção; sem quadro por critérios) |
| 17 | Razão da escolha | PASS |
| 18 | Justificativa de preço contextualizada | PASS |
| 19 | Checklist adaptado | PASS |
| 20 | Documentos internos no checklist | PARTIAL (razão da escolha; demais justificativas: backlog) |
| 21 | Upload, recuperação, integridade, substituição | PASS (mecanismo; S3 real NOT_VERIFIED) |
| 22 | Visualização e download autorizados | PARTIAL (download autorizado; visualização inline ausente) |
| 23 | Anexação × validação | PASS |
| 24 | Minutas sem aceite antecipado | PASS |
| 25 | Exportação de minutas identificadas | NOT_VERIFIED (painel de exportação da baseline; `razao_escolha` não exportado em teste) |
| 26 | Integração jurídica rastreável | PASS |
| 27 | Acompanhamento do parecer na origem | PASS |
| 28 | Prevenção de duplicidades | PASS |
| 29 | Classificação das fontes jurídicas | PASS |
| 30 | Assistência cognitiva com contexto e evidências | PARTIAL (mecanismo PASS; qualidade real NOT_VERIFIED) |
| 31 | Competências e decisões humanas | PASS |
| 32 | Proteção da emissão oficial | PASS |
| 33 | Preparação × realização da publicidade | PASS (já atendido pela baseline) |
| 34 | Compatibilidade com legados | PASS |
| 35 | Sem regressões nos módulos compartilhados | PASS (suíte completa: 10.433 ✓, 0 falhas) |

## Critérios de segurança (§23)

| Critério | Status |
|---|---|
| Isolamento efetivo entre tenants | PASS |
| Membership e escopos respeitados | PASS |
| Autorização no backend | PASS |
| Correções de RBAC anteriores preservadas | PASS |
| Proteção contra acesso indevido a arquivos | PASS |
| Sem referência documental cruzada entre órgãos | PASS |
| Autoria preservada | PASS |
| Idempotência | PASS |
| Integridade das versões | PASS |
| Proteção contra preço fictício usado oficialmente | PASS |
| Proteção contra evidência histórica inválida | PASS |
| Sem escalada para atos reservados | PASS |
| Sem validação ou aprovação automatizada pela IA | PASS |
| Dados reais e organizações remotas preservados | PASS (nada foi tocado) |
