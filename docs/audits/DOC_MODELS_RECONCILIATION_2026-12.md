# DOC-MODELS — Reconciliação dos 20 Modelos-Mestre (dez/2026)

> **Natureza deste documento:** manifesto técnico SANITIZADO (sem conteúdo das fontes, sem dados pessoais, sem dados de órgão real).
> Registra a identidade (SHA-256), a versão declarada, a compilabilidade pelo motor documental compartilhado, os consumidores atuais
> e a classificação de integração de cada modelo. **Não é aprovação jurídica nem institucional.** Nenhum modelo foi promovido,
> derivado, publicado ou vinculado por esta reconciliação; nenhuma revisão publicada ou binding foi alterado.
>
> Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED` (verificação técnica automatizada; não substitui revisão humana).

## 1. Fontes e integridade

- Acervos recebidos do Owner (pacote de fontes de 11/12/2026): `Modelos-Mestre` (44 arquivos) e `Modelos Contratuais` (24 arquivos).
- Integridade: **68/68** arquivos conferem com o Anexo D do handoff (SHA-256).
- As fontes **não são versionadas no repositório**: contêm timbre, nomes de agentes públicos, CNPJ e contatos de um órgão real.
  Apenas os hashes abaixo identificam a versão analisada.
- Pacotes recuperados (SHA-256 do ZIP): `Modelos-Mestre` `16cc7e5af6f04de8be28ae75b064999d1f76cc4e13012d8cd1609313aae58b1d`;
  `Modelos Contratuais` `9824a9c842e20d6982b6f80f8d9fcac648762594fa841da3fdda92fedfd5ebf2`. Ambos extraídos fora do repositório; os 68
  arquivos conferem com o Anexo D.
- Relatórios de controle consultados (14, cada um em MD e DOCX): 10 em `Modelos-Mestre` (concorrência eletrônica BLL, concorrência
  eletrônica Compras.gov, concorrência presencial, contratação direta, DFD-ETP-TR, modelo-mestre 1.0.2 do pregão BLL, pesquisa de preços,
  pregão eletrônico Compras.gov, pregão presencial, projeto básico) e 4 em `Modelos Contratuais` (aditivo/apostilamento/extinção, ata,
  contratos, parecer).
- Ferramenta de compilação: script descartável fora do repositório que chama as funções do próprio repositório
  (`compileApprovedMaster` + `validateVariableCatalog2`) com mapeamento/catálogo SINTÉTICOS gerados só para a prova estrutural. Produziu
  apenas relatórios técnicos locais (matriz, inventário de placeholders, conferência do Anexo D), **não versionados**. Nada além da
  matriz abaixo foi incorporado ao repositório: a prova é **somente estrutural** (a fonte compila); não há mapeamento, catálogo nem
  pacote governado novo.
- Todas as fontes declaram estado `READY_FOR_LEGAL_REVIEW` (não aprovado). Vários itens dos relatórios de controle estão em
  `BLOCKED_FOR_LEGAL_REVIEW`.

## 2. Matriz dos 20 modelos

Compilação: “estrutural” = o compilador puro (`masterCompiler.ts`) aceita a fonte com um mapeamento sintético gerado só para a prova
estrutural. A integração real exige **mapeamento governado (`tpl-master-mapping/2`) e catálogo próprios por modelo**; o mapeamento do BLL
não serve aos demais (faltam placeholders/condições/âncoras).

| # | Modelo | Versão fonte | SHA-256 (fonte) | Compila (estrutural) | `TemplateDocumentKind` | Consumidor atual | Classificação |
|---|---|---|---|---|---|---|---|
| 1 | edital-pregao-eletronico-bll | 1.0.2-draft | `c07ed529738cad2b5c24fd94f69328688354507ed7acedee033387cee52e9b2e` | sim (AST idêntica à do pacote do repo) | edital | `modelPackages.ts` → `editalBridgeService`/`templateCompositionService` | existente reaproveitável — **proveniência divergente** (§3) |
| 2 | edital-pregao-eletronico-comprasgov | 1.0.0-draft | `d499a98d6139dd26e3b025064b7e017eaffce302fdd485ba10db8e595940bab7` | sim | edital | escopo aceito; sem pacote | apto p/ integração (diferença vs BLL: +6/−6 placeholders, +2/−2 condições — não é superconjunto) |
| 3 | edital-pregao-presencial | 1.0.0-draft | `dcbf42bdb8d613fbc6169c29fdf61fc706d7873cda30c507422fd63750ecf3f9` | sim | edital | sem pacote | apto p/ integração |
| 4 | edital-concorrencia-eletronica-bll | 1.0.1-draft | `bf24b8f013fb47cb6458bcd4f70054ac86dd0ab754e2319108a15ac556b3688b` | sim | edital | escopo aceito; sem pacote | apto p/ integração |
| 5 | edital-concorrencia-eletronica-comprasgov | 1.0.1-draft | `41ea00abba4f1d5e06df0b106e43125084fae10ab98768fc7a87ac42fca30900` | sim | edital | escopo aceito; sem pacote | apto p/ integração |
| 6 | edital-concorrencia-presencial | 1.0.1-draft | `b44d17090297181aa03daf3f1390eccb25c7f780ccaa8d3e5e786095dffa81ab` | sim | edital | sem pacote | apto p/ integração |
| 7 | dfd | 1.0.0-draft | `b59bde0bb503c056b13de0d50d56510f63a8a353920e1fe01b2dd83ba5e3ef09` | sim | dfd | `generateDFD` (legado/IA) | depende de extensão técnica (catálogo + resolvedores DFD + ponte) |
| 8 | etp | 1.0.0-draft | `b016aaefe5289d59385e3e71283a5ffb7d713d437252d51e2e9fe927ac18b56a` | sim | etp | `generateETP` (legado/IA) | depende de extensão técnica |
| 9 | tr-bens-servicos | 1.0.0-draft | `bd1d8b62210f417cc0ea2c660704e82ec38c17d0c8a14b1150eff830ea01fb1b` | sim | tr | `generateTR` + parâmetros estruturados do TR | depende de extensão técnica |
| 10 | pesquisa-precos | 1.0.0-draft | `7d413dd7fd567cf2785e0962ce93122700fbd949a7322dfe423ace83847f3e1d` | sim | — | Price Research Workspace (não documental) | depende de extensão técnica (sem kind) |
| 11 | projeto-basico | 1.0.0-draft | `db6413af57028eb399eaed6f37fcaf65908b5718a3514197c3a973dfe1b8e1ee` | sim | — | nenhum | depende de extensão técnica (sem kind/fluxo) |
| 12 | contratacao-direta | 1.0.0-draft | `873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2` | sim | — | workspace de contratação direta (sem motor institucional) | depende de extensão técnica (sem kind) |
| 13 | contrato-aquisicao-bens | 1.0.0-draft | `a1742487ef544577efea54e06cdd1c4298abb8679de96e2dc4d40166405d08b2` | sim | contrato | Contract Workspace (`generateContractDocument`) | depende de extensão técnica (sem fonte CONTRACT) |
| 14 | contrato-obras-engenharia | 1.0.0-draft | `0b4e4d61789f8122c3759d3ef656e84c887b2c06359ad1e7d3425efe3763a142` | sim | contrato | idem | depende de extensão técnica |
| 15 | contrato-prestacao-servicos | 1.0.0-draft | `e3b68d4d776ab9ae49aa1c12408deee48b9a213d16dcf5a4f22c8aabb9898672` | sim | contrato | idem | depende de extensão técnica |
| 16 | termo-aditivo | 1.0.0-draft | `e4436499fc39efd771594f463e7954850ffda1bb7481d563039ea7bd6419dc7b` | sim | aditivo | `createAddendum` + `generateAmendmentTerm` | depende de extensão técnica |
| 17 | termo-apostilamento | 1.0.0-draft | `91d04bc39ce960ed6e8e6570582f4de12a09e751225f6a31869ee20cdd462bf2` | sim | — | `createApostille` + `generateApostilleTerm` | depende de extensão técnica (sem kind) |
| 18 | termo-extincao-contratual | 1.0.0-draft | `dd37bd92a9424a1c59a11714568dfea25ae80c3dfc7ee7ee36ccba836cf98f73` | sim | — | `generateRescissionTerm` | depende de extensão técnica (sem kind) |
| 19 | parecer-juridico | 1.0.0-draft | `a49e0574104c3e0b2fdf2b2359d9b10d77803ef1ff4fda3d80ae69610d0660f9` | sim | parecer | Legal Opinion Workspace | depende de revisão jurídica + extensão |
| 20 | ata-registro-precos | 1.0.0-draft | `8f9d131e9ca0a4f6b1620155f32eafc348820a009f42926703b1e108c2e08068` | sim | — | legado (`documentsRouter` tipo "ata") | **BLOCKED_FOR_LEGAL_REVIEW** (prática local contrato × ata) |

Lacunas técnicas transversais para os modelos 7–20 (registradas, **não implementadas nesta missão**):
`TemplateDocumentKind` sem pesquisa de preços, projeto básico, contratação direta, ata, apostilamento e extinção; `VariableSource2`
sem `CONTRACT`, `LEGAL_OPINION` e `PRICE_RESEARCH`; `DocRefKind2` sem `ATA`.
> **Atualização de 13/12/2026 (§12):** as extensões transversais acima foram implementadas no motor compartilhado, sem migration — ver a
> matriz final por camada em §12.3.

## 3. Representação jurídica do BLL (1.0.1 e candidata 1.0.2) — corrigida sem reescrever o histórico

- **Origem do rótulo:** `approvedPackage.json` (pacote da Revisão 1, `1.0.1-draft`) registra `APROVADO_PELA_PROCURADORIA_EXTERNO_AO_SISTEMA`.
  Não há no repositório nem no acervo parecer, ato ou documento da Procuradoria que o comprove. O acervo diz o contrário: a 1.0.1 foi
  "congelada para revisão jurídica" (`FROZEN_FOR_LEGAL_REVIEW`), e a 1.0.2 está `READY_FOR_LEGAL_REVIEW`.
- **Consumidores e influência:** o rótulo não é lido em runtime, não é persistido no banco e não aparece na UI. Seu único consumidor era a
  verificação `SAME_APPROVED_PACKAGE` do registro de candidata, que comparava o mesmo objeto com ele mesmo (tautológica).
- **Correção (não destrutiva):** `approvedPackage.json` foi mantido intacto (registro histórico congelado; o SHA fixado em teste segue
  igual). Cada versão ganhou `legalReview.json` próprio, com estado efetivo `PENDENTE_REVISAO_JURIDICA`, `inSystemEvidence: null` e o
  rótulo antigo marcado como declaração não verificada. A regra de domínio (`legalReviewStatus.ts`) só representa aprovação com evidência
  legítima (tipo, referência e SHA-256 do documento comprobatório). A verificação da candidata passou a se chamar
  `SAME_FROZEN_SOURCE_PACKAGE` (identidade de fonte, não aprovação). Ela agora também exige estado jurídico próprio, da mesma versão e sem
  aprovação sem evidência (`LEGAL_REVIEW_OWN_NO_UNEVIDENCED_APPROVAL`).
- A candidata 1.0.2 **não** foi promovida, registrada, publicada ou vinculada. AST da fonte 1.0.2 = AST do pacote (diferenças só em
  notas/cabeçalho).

## 4. Atualização normativa — LC 238/2026 sobre a LC 123/2006 (arts. 48 e 49)

- **Fontes tentadas:**
  - Planalto (LC 238 e Decreto 12.807/2025): sem resposta do servidor.
  - Câmara, LC 238/2026: lida (texto oficial, DOU 21/10/2026, Ed. Extra-A).
  - Câmara, LC 123/2006 consolidada: lida.
  - gov.br, página de valores da Lei 14.133: lida; o ato vigente é o Decreto 12.807/2025, atualizado em 30/12/2025, e não há ato para 2027.
  - DOU (in.gov.br): página carrega, mas o texto vem por script, então os valores não foram extraídos.
  - Os valores de 2026 do conjunto governado V1 (curadoria anterior) **não foram reconferidos** no texto do decreto nesta rodada.
- **Implementado (domínio puro + serviço):**
  - `lc123Exclusivity.ts` separa regra, parâmetro monetário, vigência, fonte, aplicabilidade, data juridicamente relevante (declarada) e
    revisão humana.
  - Até 31/12/2026 vale a redação da LC 147/2014: art. 48, I com R$ 80.000,00 do próprio texto legal; o MEI não existe nesse regime.
  - A partir de 01/01/2027 vale o art. 10, II da LC 238:
    - art. 48, I: ME/EPP até o valor do art. 75, I;
    - art. 48, IV: MEI facultativo até a metade do art. 75, II, comparado sem arredondamento;
    - art. 49, III: nova redação, que inclui os MEI.
  - O parâmetro vem do resolvedor governado (`lc123ExclusivityService.ts`). Valor só do exercício anterior conta como
    `ANNUAL_UPDATE_NOT_CONFIRMED` (2026 ≠ 2027). Parâmetro ausente dá aplicabilidade `INDETERMINADA`, sem bloquear e sem presumir valor.
  - Testes usam fixtures explicitamente SINTÉTICAS, não promovidas.
- **Histórico preservado:**
  - A ativação de um conjunto normativo substituía todos os ativos.
  - Agora `referenceSetSupersession.ts` recusa (`LEGAL_REFERENCE_HISTORY_GAP`) um conjunto novo que não cubra a vigência e não contenha,
    idênticos, os valores dos conjuntos substituídos.
  - A atualização anual entra como nova janela de override: 2026 com fim exclusivo em 01/01/2027, 2027 aberta.
- **Contratação direta legada:**
  - Antes, `article.includes("75, I")` casava também os incisos III e IV, e os limites eram nominais de 2021. Isso recusava casos
    legítimos (ex.: emergência do inciso VIII limitada a R$ 50 mil) e aceitava valores acima do limite vigente.
  - Agora o inciso é lido exatamente. Só os incisos I e II têm limite, sempre o vigente governado na data de Brasília.
  - Limite indisponível gera pendência registrada na auditoria, nunca teto presumido. `DISPENSA_LIMITS` ficou sem consumidor de produção.
- **Pendências oficiais (não inventadas):**
  - valores do art. 75 para 2027, cujo ato do Poder Executivo não foi localizado;
  - curadoria do conjunto V2 com as janelas 2026 e 2027 (mecanismo descrito em §4.2 — **não criado sem o valor oficial**).
- Corpus `data/lc_123_2006.txt` **atualizado** nesta continuidade (redação da LC 238 nos arts. 48, I e IV, e 49, III, anotada com a
  produção de efeitos em 01/01/2027); versão do corpus `lc-123-2006` 1.0.0 → 1.1.0.

### 4.1 Continuidade pós-PR #389 — dispensa por valor (art. 75, I/II) e consumidor real da LC 238

- **Defeito corrigido (P1 — enquadramento indevido):** o catálogo legado “Art. 75, I” misturava o inciso I com compras/outros serviços,
  e o caminho legado aceitava qualquer objeto sob o limite do inciso I. Agora (`art75ValueAssessment.ts`, domínio puro):
  - a **natureza do objeto** (obras/serviços de engenharia, manutenção de veículos ⇒ inciso I; compras e outros serviços ⇒ inciso II)
    define o inciso; inciso incompatível com a natureza é bloqueante;
  - comparação **estrita** (valor *inferior* ao limite vigente; igual ao limite é recusado);
  - **somatório do exercício** por natureza no mesmo órgão (§1º): dispensas do ano, exceto canceladas e art. 74; registros legados sem
    natureza contam para os dois incisos (conservador) e geram pendência, sem bloquear rascunho;
  - **§2º** (consórcio público/agência executiva): limite dobrado, registrado como declarado;
  - **§7º** (manutenção de veículos até o valor próprio): só dispensa o somatório e **não é hipótese autônoma**; sem valor governado do
    §7º, aplica-se o somatório com pendência;
  - **limite só do exercício da data juridicamente relevante** (valor de 2026 nunca é reutilizado em 2027 ⇒ `LIMITE_NAO_VERIFICADO`);
  - natureza não classificada ⇒ pendência, sem enquadramento positivo e sem bloquear o rascunho seguro.
- **Caminho legado:** a leitura corrige o “Art. 75, I” misto (inciso I apenas), retira o `valueLimit` nominal dos incisos de valor e marca
  “Sob revisão jurídica” os incisos III, IV, VIII, XII e XIII cujos textos divergem da Lei 14.133 (correção **na leitura**, sem escrita
  no banco; documentos históricos preservados). O seed foi corrigido e esses incisos saem do catálogo ativo de instalações novas.
- **Formulário:** a dispensa pede a natureza do objeto (uma escolha); a gravação registra `metadata.art75` (natureza, inciso aplicável,
  situação, data).
- **Exclusividade ≠ dispensa:** a LC 123 (arts. 48/49) é avaliada à parte (`lc123ExclusivityService.assessLc123ForProcessItems`), por
  item do processo, a partir do cronograma do certame (divulgação ⇒ `PUBLICACAO_EDITAL`; senão sessão ⇒ `ABERTURA_PROPOSTAS`; nenhuma ⇒
  `SEM_DATA`). Precisão monetária determinística: a metade do art. 75, II é comparada como `valor × 2 ≤ base` em centavos inteiros
  (o meio centavo de bases ímpares nunca é arredondado a favor ou contra). Valor de item fracionário ⇒ `INDETERMINADA` com motivo.
  Exceções do art. 49 (II, III e IV) são exibidas sempre como **decisão humana**; a exclusividade de MEI é **faculdade** e nunca é
  decidida pelo sistema. Exibição no cartão “Participação por item” (apoio à decisão, nada gravado).
- **Classificação:** P1 corrigido (enquadramento positivo indevido de compras sob o inciso I). Nenhum ato vinculante foi produzido pelo
  defeito nesta base de testes; documentos emitidos anteriormente em tenants reais **não foram verificados** (sem acesso autorizado).

### 4.2 Mecanismo versionado para o valor de 2027 (preparado, não executado)

> Atualização de 01/01/2027: o candidato existe (`manifestV2.ts`, Portaria MGI nº 10.379/2026), não instalado nem ativado. As janelas são
> semiabertas: 2026 fecha com `effectiveTo = 2027-01-01`, e não 31/12/2026, que deixaria um dia sem valor. Roteiro:
> `docs/ops/legal-reference/LEGAL_REFERENCE_V2_2027_ACTIVATION.md`.

1. Publicado o ato oficial (decreto de atualização do art. 182), criar `manifestV2.ts` com as entradas do V1, a janela de 2026 **fechada**
   com fim exclusivo em 01/01/2027 e os overrides de 2027 com fonte, identificador, data de publicação e URL oficiais.
2. Generalizar o installer para o manifesto informado (hoje fixo no V1) e fixar os hashes do V2 em teste.
3. Instalar como **draft** (installer nunca ativa). A ativação continua sendo `pnpm db:reference:approve`, ato humano, e a regra de
   supersessão (`LEGAL_REFERENCE_HISTORY_GAP`) recusa um conjunto que não preserve, idênticos, os valores de 2026.
4. Até lá, toda avaliação com data em 2027 resulta em `LIMITE_NAO_VERIFICADO` / `ANNUAL_UPDATE_NOT_CONFIRMED`, sem valor presumido.
- Divergência registrada para decisão: no catálogo do Edital, `decisao.exclusivoMeEpp` tem fonte `ITEMS`, mas a matriz de autoridade
  aponta `CERTAME_CONFIG`. Não alterado (mudança de contrato de autoridade fora do escopo); a avaliação LC 123 por item não grava nada.
- Nenhum dos 20 modelos precisa de alteração manual: o limite é parâmetro resolvido, não texto fixo.

## 5. Adoção assistida pelos órgãos (onboarding, lote, atualização)

- `institutionalTemplates.derivation.adoptionPlan` (somente leitura) indica, por pacote vigente da plataforma, a situação do órgão:
  - adotar: deriva rascunho;
  - atual: nada a fazer;
  - atualização disponível sem customização: novo rascunho a partir da versão nova;
  - atualização disponível com customização: revisão humana, nada é sobrescrito automaticamente.
- Candidatos nunca entram no plano. A revisão jurídica pendente é sinalizada.
- `institutionalTemplates.derivation.deriveBatch`: preparação em lote (até 20) pelo fluxo de derivação existente.
  - É idempotente por item e uma falha não interrompe os demais.
  - Nunca aprova, publica ou vincula.
- **Continuidade pós-PR #389 — entregue:**
  - **Atualização de 3 vias na MESMA identidade** (`templateMerge3.ts` puro + `TemplateUpdateService`; rotas
    `derivation.updatePreview` e `derivation.prepareUpdate`). A = pacote adotado (procedência), B = revisão atual do órgão, C = pacote
    vigente. Unidades de fusão são as chaves estáveis do AST (seção, anexo, âncora de parágrafo, escolha, tabela dinâmica, slot de IA,
    referência documental); trechos sem chave são casados por conteúdo, nunca por posição. Mudanças de um lado só entram; conflitos
    exigem decisão explícita (órgão ou plataforma) — sem decisão nada é criado. O rascunho nasce com `createDraft` exclusivo por hash
    semântico (replay converge; concorrência idêntica gera um rascunho só), CAS na revisão do órgão (`STALE_STATE`), recusa de segundo
    rascunho com outras decisões e procedência `DERIVED` com lineage `PLATFORM_PACKAGE` da versão nova. Revisão publicada e vínculo
    vigente nunca mudam.
  - **Lote** prepara também atualizações sem conflito (na mesma identidade) e devolve as conflitantes para a prévia individual; modelo
    já atualizado retorna `ALREADY_CURRENT`.
  - **Configuração assistida** (painel em Modelos Institucionais): recomendação pelo uso real do órgão (processos por modalidade e
    plataforma; sem sinal ⇒ “sem sinal”, nunca desaconselhado), lacunas do Perfil de Licitações por modelo, seleção sugerida confirmada
    pela pessoa, preparação em lote com uma confirmação, “Abrir” para a leitura individual completa e diálogo de atualização com decisão
    por conflito. Publicação interna e vínculos continuam no fluxo existente, só com ato legítimo do órgão.
  - Testes: fusão (7 casos), plano/recomendação/apresentação (7), smoke MySQL `doc-models-template-update-mysql-smoke` (6 cenários: sem
    customização, customizado, conflito, replay, concorrência, estado obsoleto, segundo rascunho, publicada/vínculos intocados,
    isolamento, sinais de uso tenant-scoped).
- **Limitação conhecida:** só há hoje UMA versão vigente de pacote (BLL 1.0.1); a versão nova nos testes é fixture sintética injetada no
  serviço. A troca do vínculo para a revisão atualizada continua sendo decisão humana pelo fluxo de bindings.
- **Não entregue:** pacotes governados (mapeamento + catálogo) dos editais 2–6. A matriz de autoridade e as variáveis de plataforma são
  hoje específicas da BLL (`certameAuthority.ts:18,44-46,247-261`, `editalContextReuse.ts:184,196`, `editalAuthorityMatrix` com cobertura
  100% exigida, papel `numeroPregao` em `publicationSchedule`/`certameConfigService`, `candidateRegistrationService` só BLL). O
  Compras.gov não é superconjunto da BLL (+6/−6 placeholders, +2/−2 condições): exige mapeamento e catálogo curados por modelo, com
  revisão jurídica das condições — não é geração mecânica.

## 6. Evidência por modelo (situação após a continuidade pós-PR #389)

Legenda: ✅ existe e testado · ◐ parcial · ✖ inexistente. “Motor” = motor documental compartilhado (templates/revisões/bindings,
catálogo, resolvedores, composição, revisão, exportação, versionamento, provenance/lineage, tenant). Nenhum modelo foi aprovado,
publicado ou vinculado.

| # | Modelo | Pacote | Catálogo | Leitura | Composição | Resolvedores | Exportação | Governança | Testes | Limitação / bloqueio individual |
|---|---|---|---|---|---|---|---|---|---|---|
| 1 | Edital pregão eletrônico BLL | ✅ 1.0.1 (+1.0.2 candidata) | ✅ | ✅ | ✅ | ✅ | ✅ | ✅ adoção, lote, atualização 3 vias | ✅ smokes MySQL | revisão jurídica pendente; 1.0.2 não promovida |
| 2 | Edital pregão eletrônico Compras.gov | ✖ | ✖ | ✖ | ✖ (escopo aceito) | ◐ (genéricos) | ✖ | ✖ | estrutural | mapeamento/catálogo próprios; generalizar papéis BLL |
| 3 | Edital pregão presencial | ✖ | ✖ | ✖ | ✖ | ◐ | ✖ | ✖ | estrutural | idem + forma presencial sem plataforma |
| 4 | Edital concorrência eletrônica BLL | ✖ | ✖ | ✖ | ✖ (escopo aceito) | ◐ | ✖ | ✖ | estrutural | mapeamento/catálogo próprios |
| 5 | Edital concorrência eletrônica Compras.gov | ✖ | ✖ | ✖ | ✖ | ◐ | ✖ | ✖ | estrutural | idem |
| 6 | Edital concorrência presencial | ✖ | ✖ | ✖ | ✖ | ◐ | ✖ | ✖ | estrutural | idem |
| 7 | DFD | ✖ | ✖ | ✖ | legado IA | ◐ (canônico do processo) | legado | ✖ | estrutural | catálogo + ponte DFD no motor |
| 8 | ETP | ✖ | ✖ | ✖ | legado IA | ◐ | legado | ✖ | estrutural | idem |
| 9 | TR bens e serviços | ✖ | ✖ | ✖ | legado IA + bloco estruturado | ◐ (parâmetros do TR) | legado | ✖ | estrutural | idem |
| 10 | Pesquisa de preços | ✖ | ✖ | ✖ | ✖ | ◐ (Price Research) | ✖ | ✖ | estrutural | ver §7 |
| 11 | Projeto básico | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | ✖ | estrutural | ver §7 |
| 12 | Contratação direta | ✖ | ✖ | ✖ | workspace próprio | ◐ (art. 74/75 governado) | ✖ | ✖ | estrutural + art. 75 | ver §7 |
| 13 | Contrato aquisição de bens | ✖ | ✖ | ✖ | Contract Workspace | ◐ | ◐ | ✖ | estrutural | fonte `CONTRACT` no catálogo |
| 14 | Contrato obras/engenharia | ✖ | ✖ | ✖ | idem | ◐ | ◐ | ✖ | estrutural | idem |
| 15 | Contrato prestação de serviços | ✖ | ✖ | ✖ | idem | ◐ | ◐ | ✖ | estrutural | idem |
| 16 | Termo aditivo | ✖ | ✖ | ✖ | `generateAmendmentTerm` | ◐ | ◐ | ✖ | estrutural | idem |
| 17 | Termo de apostilamento | ✖ | ✖ | ✖ | `generateApostilleTerm` | ◐ | ◐ | ✖ | estrutural | ver §7 |
| 18 | Termo de extinção contratual | ✖ | ✖ | ✖ | `generateRescissionTerm` | ◐ | ◐ | ✖ | estrutural | ver §7 |
| 19 | Parecer jurídico | ✖ | ✖ | ✖ | Legal Opinion Workspace | ◐ | ◐ | ✖ | estrutural | revisão jurídica + fonte `LEGAL_OPINION` |
| 20 | Ata de registro de preços | ✖ | ✖ | ✖ | legado (`documentsRouter`) | ✖ | ✖ | ✖ | estrutural | **BLOCKED_FOR_LEGAL_REVIEW** + ver §7 |

## 7. Os 6 tipos documentais ausentes — extensão mínima no motor compartilhado

Restrição técnica comum: `document_kind` é `varchar(16)`. Os identificadores `contratacao_direta` (18), `ata_registro_precos` (19) e
`extincao_contratual` (19) não cabem: usar identificadores curtos (`contr_direta`, `ata_rp`, `extincao`) **ou** migration versionada que
amplie a coluna — o segundo caminho exige autorização específica (migration remota). `canonicalSources` hoje é ancorado em `processId`.

| Tipo | Implementações reutilizáveis | Dados autoritativos | Extensão mínima | Dependências reais | Leitura/composição progressiva | Bloqueio específico |
|---|---|---|---|---|---|---|
| Pesquisa de preços (prontidão alta) | Price Research Workspace, sessões promovidas, itens governados, `canonicalSources` do processo | sessões de pesquisa promovidas e itens do processo | kind `pesquisa_precos` (16 ✔); fonte `PRICE_RESEARCH` no catálogo v2; `dataTable` de cotações | catálogo + pacote curado | sim (tabela dinâmica por sessão) | mapeamento do modelo-mestre; nenhuma fonte paralela de preço |
| Projeto básico (média) | composição do TR, parâmetros estruturados do TR | não há dados estruturados próprios (obra/serviço de engenharia) | kind `projeto_basico`; reaproveitar fontes do TR; campos técnicos como pendência humana | decisão de produto sobre fluxo (obra ≠ TR) | sim, com pendências declaradas | sem fonte estruturada de engenharia — não inventar |
| Contratação direta (média) | workspace de contratação direta, `art75ValueAssessment`, resolvedor normativo governado | contratação direta (sujeito do workspace), art. 74/75 governado | kind curto `contr_direta`; ancorar `canonicalSources` no sujeito da contratação (não em `processId`) | adaptação de `canonicalSources` | sim | identificador > 16 caracteres; âncora de sujeito |
| Ata de registro de preços (baixa) | `documentsRouter` legado (tipo “ata”) | não há tabela de ata/registro de preços | kind curto `ata_rp`; `DocRefKind2` `ATA`; tabela própria (migration) | revisão jurídica (prática local contrato × ata) + migration | não antes da decisão jurídica | **BLOCKED_FOR_LEGAL_REVIEW** |
| Apostilamento (média) | `createApostille` + `generateApostilleTerm`, Contract Workspace | contrato vigente e apostilamentos | kind `apostilamento` (13 ✔); fonte `CONTRACT` no catálogo v2 | fonte `CONTRACT` (compartilhada com 13–16) | sim | fonte `CONTRACT` inexistente no catálogo v2 |
| Extinção contratual (média-baixa) | `generateRescissionTerm` | não há tabela de evento de extinção | kind curto `extincao`; fonte `CONTRACT`; evento de extinção registrado | fonte `CONTRACT` + registro de evento | sim, com pendências | sem evento estruturado de extinção |

## 8. HOM-20 — correspondência de métricas (camadas distintas, nunca igualadas)

Evidência da última execução (`hom20-faithful-progressive-draft-mysql-smoke`, manifesto `tplm1_0d5f865088146b18eb`), sem nova execução
nesta rodada porque não houve mudança material no fluxo de composição do Edital:

| Camada | Métrica | Valor | O que conta |
|---|---|---|---|
| Preparação (tela) | `pendingFieldsInPreparation` | 142 | campos da preparação sem valor e não resolvidos automaticamente (inclui campos que um único dado preenche em vários lugares) |
| Composição (rascunho) | `draftGaps` | 73 valores / 16 decisões / 1 célula de tabela (90) | lacunas distintas que impedem a emissão oficial |
| Texto composto | `markersInDraft` | 133 | marcadores `[REVISAR]`/pendência renderizados; uma lacuna pode aparecer em várias cláusulas |
| Revisão | `reviewIssues` | 91 | apontamentos da inspeção de revisão (códigos), incluindo os que não são lacunas de dado |
| Histórico do órgão | pendências históricas | 75 | lista operacional da homologação (camada humana/processual) |

- As camadas medem coisas diferentes e **não devem ser forçadas a coincidir**. Explicações prováveis das diferenças, **não verificadas
  item a item**: a preparação pode exibir um mesmo dado em mais de uma seção (142 > 90); o texto composto pode repetir a mesma lacuna em
  várias cláusulas (133 > 90); a revisão inclui códigos que não são lacunas de dado (91 vs 90 não indica correspondência).
- A correspondência **item a item** com as 75 pendências históricas exige a lista nominal dessas pendências, que não está no repositório
  (vem da execução da HOM-20 por ChatGPT Work). Classificação: `BLOCKED` até essa lista ser fornecida; nenhuma igualdade artificial foi
  declarada.
- Nenhuma composição mutável foi executada em staging; a candidata BLL 1.0.2 não foi promovida; as declarações jurídicas não verificadas
  seguem como tal.

## 9. Proteção da branch `staging` — recomendação técnica (não aplicada)

Estado observado: `staging` sem proteção (`protected: false`, regras `[]`; o endpoint de proteção responde 403 — o que **não** é
evidência de proteção). O único ruleset existente é “Proteção da Branch Main”. Nada foi alterado.

Recomendação: ruleset para `staging` exigindo PR (sem push direto), histórico linear (squash), bloqueio de force-push e exclusão, e os
**5 checks reais** da CI, com estes nomes exatos:

1. `Typecheck + Lint (gate)`
2. `Auditoria de Dependências (gate de não-regressão)`
3. `Testes Automatizados (gate)`
4. `Build de Produção (gate)`
5. `Smoke MySQL + Isolamento (gate)`

`Deploy (Preparação)` não deve ser exigido (é pulado em PR). Exigir “branch atualizada antes do merge” é opcional; recomenda-se ativar.

## 10. Auditoria independente (somente leitura) e correções

Sem achados P0. Achados P1 corrigidos na mesma rodada, com testes:

| Achado | Correção | Evidência |
|---|---|---|
| P1-1 — sem natureza do objeto o valor não era confrontado com limite algum | Sem natureza, o limite verificado do inciso declarado serve de **teto**: valor igual/acima bloqueia; abaixo não enquadra positivamente (pendência). Em 2027, sem parâmetro publicado, permanece `LIMITE_NAO_VERIFICADO` não bloqueante — decisão do Owner de não travar rascunho seguro | smoke art75 (MySQL) |
| P1-2 — bases instaladas só têm o registro legado misto "Art. 75, I"; apresentado como só inciso I, bloqueava compras | Registro misto passa a valer como **I ou II pela natureza do objeto** (correção na leitura, sem escrita no banco); seed passa a inserir só o que falta | unit legado + smoke art75 |
| P1-3 — fusão duplicava conteúdo quando uma âncora era inserida/removida entre trechos sem chave | Recorte dos trechos sem chave só é confiável se o conteúdo for o mesmo de A; senão fusão por bloco inteiro (conflito `STRUCTURE_AMBIGUOUS` quando as duas partes mudaram) | unit merge3 (cenários A, B, C) |
| P1-4 — trecho removido pelo órgão e alterado pela plataforma ia para o fim | Fica na posição da versão nova | unit merge3 |
| P1-5 — lote reutilizava a chave de idempotência entre identidades do mesmo pacote; rascunho órfão (procedência não gravada) travava o CAS | Chave por identidade (hash de pacote + identidade); órfão reconhecido só quando é rascunho sem procedência com hash semântico idêntico ao da fusão recalculada | smoke atualização U7 |
| P1-6 — `directContracts.update` mudava o valor sem reavaliar o art. 75 e o cliente podia sobrescrever `metadata.art75` | `metadata.art75` é apurado só pelo servidor; mudança de valor de dispensa reavalia (governado ou legado), excluindo o próprio registro do somatório | integração do router |

Backlog P2 (não impeditivo): `validateGovernedValue` estrito para todos os locators; valor dobrado (§ 2º) em `resolvedValueOverrideCents`; coluna `year` × `asOfDate` no somatório; § 2º sem campo na tela; chave de `docRef` sem ordem; corrida CAS × `createDraft` com decisões diferentes; diálogo de atualização sem o texto dos trechos; identidades mistas (atual/desatualizada) no plano; recomendação por `includes` (falso positivo) e processos arquivados contados; ordenação/rotulagem de vigência no corpus.

## 11. Art. 75, § 1º — unidade gestora declarada e data da reavaliação (fechamento do PR #391)

- **Achado 1 (P1, reproduzido):** com a unidade gestora em texto livre, uma contratação anterior de R$ 40.000 em "Sec. Saúde" era
  excluída do somatório de uma nova de R$ 35.000 em "Secretaria de Saúde" ⇒ `DENTRO_DO_LIMITE` indevido. Não existe cadastro
  autoritativo de unidade gestora no domínio (`department_permissions` é escopo de permissão; o CNPJ de `organizations` identifica o
  tenant). Correção: a unidade declarada é preservada como evidência e continua exigida para o enquadramento positivo, mas **nunca
  exclui** registro do somatório — a soma é a de todas as contratações registradas do órgão no exercício (superconjunto seguro).
  Sem bloqueio da minuta; § 7º preservado.
- **Achado 2 (P1, comprovado no código):** alterar só a unidade gestora reavaliava com a data de hoje, regravando `asOfDate` (outro
  exercício e outros parâmetros) e apagando a avaliação anterior. Correção: mudar só a unidade reavalia na data juridicamente relevante
  já registrada (ou na de criação, em Brasília); mudar o valor continua sendo nova avaliação na data corrente. Registram-se `evaluatedAt`
  (execução), `reassessment.reason` e `previous` (avaliação anterior), também no histórico de auditoria. Parâmetro indisponível no
  exercício pertinente ⇒ `LIMITE_NAO_VERIFICADO` (pendência), nenhum valor presumido.

## 12. DOC-EXCELLENCE-01 e extensões transversais (13/12/2026)

> Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Testes em MySQL 8 **descartável** com tenants sintéticos (996451/996452);
> nenhum dado da organização 1, nenhuma escrita em tenant remoto, nenhuma migration nova, nenhuma chamada paga de IA. Nenhum modelo foi
> promovido, derivado, publicado ou vinculado; a BLL 1.0.2 continua candidata.

### 12.1 Exportação exata da minuta, pacote com anexos e manifesto (DOC-EXPORT / DOC-PACK / DOC-TRACE)

- **Rota:** `procurementProcess.exportDraftSnapshot` (leitura do tenant, mesmo RBAC da exportação existente). Recebe o **pin exato** da
  minuta (`documentId`, `revision`, `contentHash`) — nunca "a última". Modos: `INDIVIDUAL` (um arquivo), `CONSOLIDATED` (peças
  referenciadas incorporadas no lugar exato da referência) e `ZIP` (pacote). Formatos DOCX e/ou PDF.
- **Snapshot exato:** a revisão *k* é reconstruída do ledger append-only (`generated_document_edits.previous_content`) e conferida por
  SHA-256; revisão atual = conteúdo vigente. Falhas fechadas: `DRAFT_HISTORY_NOT_VERIFIABLE`, `SNAPSHOT_REVISION_NOT_FOUND`,
  `SNAPSHOT_CONTENT_UNAVAILABLE`, `SNAPSHOT_INTEGRITY_FAILURE`, `SNAPSHOT_PIN_MISMATCH`.
- **Origem de composição:** o M1 (`GENERATION`) cuja saída composta corresponde à revisão (ou à revisão anterior mais próxima). Revisões
  editadas depois da composição são marcadas `changedAfterComposition` com a `originRevision` — as referências seguem as do M1 de origem.
- **Pacote ZIP:** `01_<principal>`, peças `NN_<tipo>_minuta_rN`, `00_<principal>_consolidado` (só quando completo), `manifest.json`
  (formato `licigov-doc-package/1`, SHA-256 e tamanho de cada arquivo, modelo/revisão/catálogo/pacote de plataforma) e `LEIA-ME.txt`
  com **COMPLETO/INCOMPLETO** e as pendências. Peça indisponível ⇒ pacote INCOMPLETO e consolidado recusado (`PACKAGE_INCOMPLETE`):
  nada é reconstruído nem substituído pela versão vigente.
- **Marca:** toda exportação de minuta leva "MINUTA — NÃO EMITIDA OFICIALMENTE"; revisão histórica é rotulada "REVISÃO HISTÓRICA".
  Não é emissão, não grava rascunho, M1/M2 nem documento oficial; registra evento do processo e `activity_logs`
  (`draft_snapshot_exported`).
- **DOC-TRACE (hash de PDF divergente):** demonstrado que cada renderização gera bytes novos (data de criação gravada por pdfkit/docx):
  mesmo conteúdo ⇒ mesmo `contentSha256` e mesmo `packageContentId`, mas `artifactHash` diferente (smoke S3/S4). Isso **explica** a
  classe de divergência entre `e6010ef9…ff10` e `33081d73…6224`; a causa específica daquele par histórico é **NOT_VERIFIED** (os bytes
  originais não foram reexaminados). O manifesto passa a separar hash do conteúdo e hash do arquivo.
- **UI:** **PARTIAL** — API pronta e testada; o botão na tela do processo depende de expor o pin da minuta ao cliente (próximo incremento).

### 12.2 Extensões transversais do motor (sem migration)

- `TemplateDocumentKind` + `pesquisa_precos`, `projeto_basico`, `contr_direta`, `ata_rp`, `apostilamento`, `extincao` — todos ≤ 16
  caracteres (`varchar(16)` atual). Composição desses tipos é **recusada** (sem tipo oficial alvo) até existir pacote curado.
- `ata_rp`: vínculo recusado com `PUBLICATION_BLOCKED`/`BLOCKED_FOR_LEGAL_REVIEW` (`SRP_WITHOUT_ATA_LOCAL_PRACTICE`) — nada é gravado.
- `VariableSource2` + `PRICE_RESEARCH` (resolvido do processo: Itens canônicos + preço de referência governado; orçamento sigiloso ⇒
  nenhum valor; preço não autoritativo ⇒ `PENDENTE`), `CONTRACT` e `LEGAL_OPINION` (recusa `SUBJECT_NOT_SUPPORTED`: o sujeito não é o
  processo — nunca omitidas em silêncio nem presumidas). Chaves do manifesto acrescentadas **ao final** (as 12 originais e a ordem
  preservadas: hash/replay intactos).
- `DocRefKind2` + `ATA` (rótulo "Ata de registro de preços").
- Normativos: `LIMITE_NAO_VERIFICADO` e `ANNUAL_UPDATE_NOT_CONFIRMED` preservados; nenhum valor de 2027 foi consultado ou inventado.

### 12.3 Matriz final dos 20 modelos (por camada)

Estados: PASS · PARTIAL · BLOCKED · BLOCKED_FOR_LEGAL_REVIEW · NOT_RUN · NOT_APPLICABLE. "Revisão jurídica" é sempre
`HUMAN_REVIEW_NOT_VERIFIED`: nenhuma fonte foi aprovada (todas `READY_FOR_LEGAL_REVIEW`).

| # | Modelo | Tipo no motor | Fonte de dados | Pacote/catálogo governado | Composição | Export. exata/pacote | Estado geral | Bloqueio individual |
|---|---|---|---|---|---|---|---|---|
| 1 | Edital pregão eletrônico BLL | PASS | PASS | PASS (1.0.1; 1.0.2 candidata) | PASS | PASS (smoke S1–S7) | PARTIAL | revisão jurídica; 1.0.2 não promovida |
| 2 | Edital pregão eletrônico Compras.gov | PASS | PARTIAL | BLOCKED | BLOCKED | PASS (motor comum) | PARTIAL | mapeamento/catálogo curados próprios |
| 3 | Edital pregão presencial | PASS | PARTIAL | BLOCKED | BLOCKED | PASS (motor comum) | PARTIAL | idem |
| 4 | Edital concorrência eletrônica BLL | PASS | PARTIAL | BLOCKED | BLOCKED | PASS (motor comum) | PARTIAL | idem |
| 5 | Edital concorrência eletrônica Compras.gov | PASS | PARTIAL | BLOCKED | BLOCKED | PASS (motor comum) | PARTIAL | idem |
| 6 | Edital concorrência presencial | PASS | PARTIAL | BLOCKED | BLOCKED | PASS (motor comum) | PARTIAL | idem |
| 7 | DFD | PASS | PARTIAL | NOT_RUN | PARTIAL (legado IA) | PASS (minuta DFD) | PARTIAL | catálogo + ponte DFD |
| 8 | ETP | PASS | PARTIAL | NOT_RUN | PARTIAL (legado IA) | PASS (minuta ETP) | PARTIAL | idem |
| 9 | TR bens e serviços | PASS | PARTIAL | NOT_RUN | PARTIAL (legado IA + bloco estruturado) | PASS (TR histórico v1 no smoke) | PARTIAL | idem |
| 10 | Pesquisa de preços | PASS (`pesquisa_precos`) | PASS (`PRICE_RESEARCH`, smoke S8) | NOT_RUN | BLOCKED (sem alvo oficial) | NOT_APPLICABLE | PARTIAL | pacote curado + tipo oficial |
| 11 | Projeto básico | PASS (`projeto_basico`) | BLOCKED (sem fonte de engenharia) | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | decisão de fluxo obra × TR |
| 12 | Contratação direta | PASS (`contr_direta`) | PARTIAL (art. 75 governado) | NOT_RUN | BLOCKED (âncora de sujeito) | NOT_APPLICABLE | PARTIAL | `canonicalSources` ancorado no sujeito |
| 13 | Contrato aquisição de bens | PASS | BLOCKED (`CONTRACT` recusa por sujeito) | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | resolvedor do contrato como sujeito |
| 14 | Contrato obras/engenharia | PASS | BLOCKED | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | idem |
| 15 | Contrato prestação de serviços | PASS | BLOCKED | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | idem |
| 16 | Termo aditivo | PASS | BLOCKED | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | idem |
| 17 | Termo de apostilamento | PASS (`apostilamento`) | BLOCKED | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | idem |
| 18 | Termo de extinção contratual | PASS (`extincao`) | BLOCKED | NOT_RUN | BLOCKED | NOT_APPLICABLE | PARTIAL | + evento de extinção estruturado |
| 19 | Parecer jurídico | PASS | BLOCKED (`LEGAL_OPINION` recusa por sujeito) | NOT_RUN | BLOCKED | NOT_APPLICABLE | BLOCKED_FOR_LEGAL_REVIEW | revisão jurídica + resolvedor do parecer |
| 20 | Ata de registro de preços | PASS (`ata_rp`, vínculo recusado) | NOT_RUN | NOT_RUN | BLOCKED | NOT_APPLICABLE | BLOCKED_FOR_LEGAL_REVIEW | `SRP_WITHOUT_ATA_LOCAL_PRACTICE` |

Por que os pacotes 2–20 não foram gerados nesta rodada: o mapeamento `tpl-master-mapping/2` e o catálogo de cada modelo são **curados**
(o do BLL tem 160 entradas, 48 condições e 185 variáveis) — não há gerador mecânico confiável, e as fontes contêm dados de órgão real que
não podem ser versionadas. Produzir um pacote "automático" seria apresentar como governado algo não revisado.

### 12.4 Roteiro de homologação em staging (Work / pessoa real)

Ambiente: staging, **tenant sintético identificado** (nunca a organização 1). Automação produz evidência `MECHANISM_ONLY`; as etapas de
conferência de conteúdo exigem pessoa real (`BLOCKED_HUMAN_REVIEW` até lá).

1. Processo sintético com TR em minuta e Edital BLL composto a partir da minuta exata do TR (fluxo P14.3 já homologado).
2. Alterar o TR (gera a revisão 2). Exportar o Edital (`exportDraftSnapshot`, modo `CONSOLIDATED`, PDF): o Anexo I deve conter o TR da
   **revisão 1** com a linha de integridade SHA-256 — nunca o TR vigente.
3. Exportar em `ZIP`; conferir `LEIA-ME.txt` = COMPLETO e os SHA-256 do `manifest.json` contra os arquivos.
4. Repetir a exportação: `packageContentId` igual, `artifactHash` diferente (DOC-TRACE).
5. Pin com hash alterado ⇒ recusa `CONFLICT`; outro processo/tenant ⇒ `NOT_FOUND` (nenhuma substituição por "a última").
6. Pessoa real: ler o PDF consolidado (marca de minuta em todas as páginas, paginação, cabeçalho institucional) — `BLOCKED_HUMAN_REVIEW`
   até essa leitura.


### 12.5 Auditoria independente (somente leitura) do delta DOC-EXCELLENCE-01

- **P0:** nenhum (tenant, RBAC, pin exato, integridade, replay e fail-closed conferidos no código).
- **P1 corrigido:** `PRICE_RESEARCH` com quantidade prevista ausente/em conflito produzia total R$ 0 como referência governada — agora
  recusa `PLANNED_QUANTITY_MISSING` (mesma regra do quadro de itens).
- **P2 corrigidos:** orçamento sem decisão de divulgação deixou de ser rotulado "sigiloso" (`SEM_DECISAO_DIVULGACAO`, sem valores);
  chave de storage da exportação recebeu sufixo aleatório (sem sobrescrita em exportações simultâneas).
- **P2 em backlog (fail-closed, sem conteúdo errado entregue):** consolidação com várias peças procura no texto já acumulado (deve
  localizar no original e substituir de trás para frente); rótulo da referência oficial derivado do tipo oficial, não do `DocRefKind`
  do composer (registrar `kind` na referência oficial de manifests futuros); `logActivity` sem `entityId`/`actorRole` de admin de
  plataforma; leitura de rascunho e ledger fora de transação (falso `DRAFT_HISTORY_NOT_VERIFIABLE` sob edição concorrente); limite de
  tamanho só no ZIP e após renderização; `findCompositionOrigin` não restringe M1 por data de gravação.

## 13. Continuidade pós-PR #392 — integração real dos 20 modelos (14/12/2026)

> Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`.
> - Ambiente: MySQL 8 **descartável**, tenants sintéticos 996461/996462. Nenhum dado da organização 1 e nenhuma escrita em staging ou tenant remoto.
> - Nenhuma migration, nenhuma chamada paga de IA.
> - Nenhum candidato promovido, adotado ou vinculado em órgão real. A BLL 1.0.2 continua candidata e não há Edital v5.
> - Os snapshots da HOM-20 estão intactos.
> - As emissões "oficiais" do smoke são versões preparatórias **sintéticas** do banco descartável. Não são atos institucionais.

### 13.1 O que mudou no motor compartilhado (nenhum motor por tipo)

- **Sujeitos documentais pinados (Frente C).** As fontes `CONTRACT` e `LEGAL_OPINION` têm resolvedor real.
  - A composição recebe `subjects.contractId` / `subjects.legalOpinionId` e lê a linha do workspace do próprio órgão. Número/ano, contratado e valor (em centavos) vêm do contrato e são caminhos de autoridade, recusados como escrita humana.
  - Os campos governados de cada sujeito usam CAS, ledger e trava da linha (`contract.subject_fields`, `legal_opinion.subject_fields`).
  - Falhas fechadas: sem pin ⇒ `SUBJECT_PIN_REQUIRED`, verificado antes de qualquer leitura; outro órgão ⇒ `SUBJECT_NOT_FOUND`; outro processo ⇒ `SUBJECT_NOT_LINKED`. O sujeito entra no digest da fonte.
  - `SUBJECT_NOT_SUPPORTED` deixou de existir.
- **Contratação Direta como sujeito.**
  - A composição se ancora no sujeito de contratação tipado (`contracting_subjects`):
    - `contr_direta` só sobre o workspace da Direta;
    - DFD, ETP, TR, Pesquisa e Projeto Básico, sobre Licitação **ou** Direta;
    - Edital, contratos, termos e parecer, só sobre a Licitação.
  - A instrução da Direta tem tipo oficial próprio, `instrucao_direta` (domínio `contratacao_direta`).
  - Os preparatórios da Direta gravam a linhagem `contratacao_direta`. Os pins oficiais leem o domínio pela regra única do sujeito (`businessDomainForLineageRead`) em vez do valor fixo da Licitação.
  - A Direta não tem projeção `ciclo` (não existe essa máquina de estados nela); nada é traduzido.
- **Citação em linha do TR pinado** (fonte `TR`, `referencia`), no mesmo padrão de DFD/ETP/Pesquisa. No catálogo da Direta, `referencia.documentoDefinicaoObjeto` deixou de ser campo PROCESS digitável.
- **Cadeia oficial (026b2d0).** O pin em linha só é exigido para o que o AST alcança (fim da autorreferência da Pesquisa). Pesquisa e Projeto Básico passam a ser emitíveis e exportáveis.
- **Exportação exata (Frente E).**
  - Contrato, aditivo, apostilamento, rescisão, parecer inicial e instrução da Direta usam o **mesmo** renderer institucional.
  - `SNAPSHOT_KINDS` é a fonte única da rota e da tela. A regra tipo × sujeito fica no guard compartilhado.
- **Adoção e atualização (Frente F).** O mecanismo é genérico por tipo, com os candidatos excluídos por construção (`adoptablePackages`/`getModelPackage`). Testes cobrem o plano e o merge de 3 vias com os ASTs reais dos 19 pacotes.

### 13.2 Matriz dos 20 modelos por camada

Legenda: PASS · PARTIAL · BLOCKED · NOT_RUN · NOT_APPLICABLE · BLOCKED_FOR_LEGAL_REVIEW.

Colunas:

| Coluna | Significado |
|---|---|
| **Pacote** | Compilação com gate de paridade (`tpl-master-compiler/2`). |
| **Fontes** | Resolvedores reais. |
| **Composição** | `compose.generate` em MySQL real: binding → fontes → composição → rascunho + M1 + versão `gerado`. |
| **Export.** | Exportação exata DOCX/PDF. |
| **Emissão** | Versão `emitido` sintética. |
| **Gov.** | Adoção/atualização. |
| **Impl.** | Implantação institucional. |

Em todas as linhas:

- revisão humana = `HUMAN_REVIEW_NOT_VERIFIED`;
- revisão jurídica = pendente (fontes `READY_FOR_LEGAL_REVIEW`);
- implantação = NOT_APPLICABLE, porque o candidato não é registrável pela API, não tem binding real e não é promovido.

| # | Modelo (modelKey · versão) | Fonte SHA-256 (12) | AST (hash) | Tipo | Pacote | Fontes | Composição | Export. | Emissão | Gov. | Bloqueio / limitação específica |
|---|---|---|---|---|---|---|---|---|---|---|---|
| 1 | EDITAL_PREGAO_ELETRONICO_BLL · 1.0.1 (vigente) | 6795b2abc858 | — (vigente) | edital | PASS | PASS | PASS (smokes CI) | PASS | PASS (HOM-20 histórica) | PASS | revisão jurídica; 1.0.2 candidata não promovida |
| 2 | EDITAL_PREGAO_ELETRONICO_COMPRASGOV · 1.0.0-draft | d499a98d6139 | 4d02bd25…f3e0c7a9 | edital | PASS | PASS | PASS (cadeia, pins TR/ETP/Pesquisa) | PASS (motor comum) | NOT_RUN | PASS (candidato não adotável) | remissão condicional 17.1.8 (P2) |
| 3 | EDITAL_PREGAO_PRESENCIAL · 1.0.0-draft | dcbf42bdb8d6 | 5250d692…c3959661 | edital | PASS | PASS | PASS | PASS (motor comum) | NOT_RUN | PASS | remissão 9.1.1 (P2) |
| 4 | EDITAL_CONCORRENCIA_ELETRONICA_BLL · 1.0.1-draft | bf24b8f013fb | 9788e81b…ee675fcf | edital | PASS | PASS | PASS (bem comum recusado por regra legal) | PASS (motor comum) | NOT_RUN | PASS | 14.1 com inversão de fases (P2) |
| 5 | EDITAL_CONCORRENCIA_ELETRONICA_COMPRASGOV · 1.0.1-draft | 41ea00abba4f | 6ce2613c…266bb96b | edital | PASS | PASS | PASS | PASS (motor comum) | NOT_RUN | PASS | idem 14.1 (P2) |
| 6 | EDITAL_CONCORRENCIA_PRESENCIAL · 1.0.1-draft | b44d17090297 | 579fbfbb…1b6364fc | edital | PASS | PASS | PASS | PASS (motor comum) | NOT_RUN | PASS | — |
| 7 | DFD_FORMALIZACAO_DEMANDA · 1.0.0-draft | b59bde0bb503 | ver README | dfd | PASS | PASS | PASS | PASS (DOCX inspecionado) | NOT_RUN | PASS | assinatura duplicada no DFD (P2) |
| 8 | ETP_ESTUDO_TECNICO_PRELIMINAR · 1.0.0-draft | b016aaefe528 | 6bf6aa7e…54bd95bd | etp | PASS | PASS | PASS (pin Pesquisa) | PASS | PASS (Licitação e Direta) | PASS | — |
| 9 | TR_TERMO_REFERENCIA_BENS_SERVICOS · 1.0.0-draft | bd1d8b62210f | ff24e0f3…cbf8f915 | tr | PASS | PASS | PASS (pins ETP/Pesquisa) | PASS | PASS (Licitação e Direta) | PASS | — |
| 10 | PP_PESQUISA_PRECOS · 1.0.0-draft | 7d413dd7fd56 | 053a0f95…e364b8da | pesquisa_precos | PASS | PASS (`PRICE_RESEARCH`, itens canônicos) | PASS | PASS (DOCX inspecionado) | PASS (Licitação e Direta) | PASS | — |
| 11 | PB_PROJETO_BASICO_ENGENHARIA · 1.0.0-draft | db6413af5702 | dd0dbf90…f478c7f8 | projeto_basico | PASS | PARTIAL (dados de engenharia são campos governados; sem fonte de engenharia própria) | PASS (pin ETP) | PASS | NOT_RUN | PASS | `DocRefKind2` sem PROJETO_BASICO (a Direta cita o TR) |
| 12 | CD_INSTRUCAO_CONTRATACAO_DIRETA · 1.0.0-draft | 873fab069548 | a183f8bb…9f06ec05 | contr_direta → `instrucao_direta` | PASS (recompilado) | PASS (sujeito Direta; parecer pinado) | PASS (workspace real da Direta, pins TR/ETP/Pesquisa) | PASS (DOCX inspecionado) | NOT_RUN | PASS | LEGAL_OPINION exigida estaticamente: Direta **sem** parecer não compõe (P2) |
| 13 | CT_CONTRATO_AQUISICAO_BENS · 1.0.0-draft | a1742487ef54 | 8d8862a5…601b1557 | contrato | PASS | PASS (contrato pinado) | PASS | PASS (ZIP DOCX+PDF inspecionado) | NOT_RUN (*) | PASS | um vínculo `contrato` por escopo (ver 13.4) |
| 14 | CT_CONTRATO_OBRAS_ENGENHARIA · 1.0.0-draft | 0b4e4d61789f | 3636e1ad…dd13ee94 | contrato | PASS | PASS | PASS | PASS (motor comum) | NOT_RUN (*) | PASS | idem; `periodicidadeMedicao` enum × string (P2) |
| 15 | CT_CONTRATO_PRESTACAO_SERVICOS · 1.0.0-draft | e3b68d4d776a | 2b031a75…ae36a5f8 | contrato | PASS | PASS | PASS | PASS (motor comum) | NOT_RUN (*) | PASS | idem |
| 16 | TA_TERMO_ADITIVO · 1.0.0-draft | e4436499fc39 | 8c9ab7eb…d3b13eb4 | aditivo | PASS | PASS (contrato + parecer pinados) | PASS | PASS (motor comum) | NOT_RUN (*) | PASS | parecer em todo aditivo × `addendumRequiresLegalOpinion`; base do art. 125 (revisão jurídica) |
| 17 | AP_TERMO_APOSTILAMENTO · 1.0.0-draft | 91d04bc39ce9 | e3af43aa…637871aa | apostilamento | PASS | PARTIAL (percentual de reajuste sem série oficial do índice) | PASS (mecanismo) | PASS (motor comum) | NOT_RUN (*) | PASS | **produção bloqueada** até existir fonte do índice; `ApostilleKind` diverge |
| 18 | EX_TERMO_EXTINCAO_CONTRATUAL · 1.0.0-draft | dd37bd92a942 | 20dcd889…3b1b23f9 | extincao → `rescisao` | PASS | PASS (forma de extinção é escolha humana; nenhum evento fictício) | PASS | PASS (motor comum) | NOT_RUN (*) | PASS | incisos dos arts. 137/139 só por numeral |
| 19 | PJ_PARECER_JURIDICO_CONTRATACOES · 1.0.0-draft | a49e0574104c | eb5366d5…473cbdb4 | parecer → `parecer_inicial` | PASS | PASS (parecer pinado) | PASS | PASS (motor comum) | NOT_RUN | PASS | BLOCKED_FOR_LEGAL_REVIEW (conteúdo é ato do procurador) |
| 20 | RP_ATA_REGISTRO_PRECOS · 1.0.0-draft | 8f9d131e9ca0 | 01f39afb…e1cab912 | ata_rp | PASS (estrutura técnica) | NOT_RUN | BLOCKED (vínculo recusado) | NOT_APPLICABLE | NOT_APPLICABLE | PASS | `SRP_WITHOUT_ATA_LOCAL_PRACTICE` / BLOCKED_FOR_LEGAL_REVIEW; concordância "do {{MODALIDADE}}"; assinatura por fornecedor |

(*) A emissão de contratos, termos e parecer não passa por `promoteOfficial`: tem fluxo próprio (assinatura e controle jurídico). Por isso a
revalidação de documento de sujeito não carrega o pin e falha fechada (`SUBJECT_PIN_REQUIRED`), em vez de emitir sem o sujeito.

**Resumo honesto:** 19 dos 20 modelos são compostos pelo motor compartilhado sobre dados reais do banco descartável (sujeitos reais
criados pelos serviços do produto). A Ata permanece bloqueada por decisão jurídica. Isso **não** é "integração 20/20":

- revisão jurídica e homologação humana estão pendentes em todos;
- a implantação institucional não se aplica a candidatos;
- o apostilamento tem bloqueio de produção (série do índice).

### 13.3 Artefatos sintéticos inspecionados (CA-07)

Artefatos gerados pelo smoke (`DOC_MODELS_ARTIFACT_DIR`, fora do repositório; dados 100% sintéticos) e inspecionados visualmente
(PDF → PNG). Esta é uma inspeção técnica do agente e **não** substitui leitura humana.

| Artefato | Conferido | Achado |
|---|---|---|
| Pacote ZIP do contrato (DOCX + PDF de 9 páginas + `manifest.json` + `LEIA-ME.txt`, `dpk_8337add9…b978`) | cabeçalho institucional, marca "MINUTA — NÃO EMITIDA OFICIALMENTE" e paginação em todas as páginas; quadro-resumo; valor R$ 4.567,89 da linha do contrato; número no padrão `NNN/AAAA` | nenhum defeito de renderização |
| DOCX da instrução da Direta (3 páginas após conversão) | Partes I–VIII do art. 72, quadros de habilitação e propostas, marca e paginação | citação em linha repete o tipo ("o Relatório de Pesquisa de Preços Relatório de Pesquisa de Preços (sintético), versão 2") |

Sobre o achado da citação: a fonte pede "número, versão e hash", mas `formatValue2` renderiza o título. Mudar esse formato global alteraria o texto composto de documentos já existentes, inclusive os snapshots da HOM-20, e quebraria a revalidação. Fica como P2: formato de citação versionado por catálogo.

### 13.4 Bloqueios específicos (sem simulação)

1. **Coexistência de modelos de contrato no mesmo órgão.**
   - Capacidade impedida: vincular ao mesmo tempo bens, obras e serviços para o tipo `contrato`.
   - Dependência ausente: dimensão de escopo "natureza do objeto"; o escopo persistido tem apenas modalidade, forma, plataforma, regime e critério.
   - Evidência: `BINDING_AMBIGUOUS` no smoke.
   - Por que não é resolvível agora: exige coluna nova (migration remota não autorizada).
   - Componente concluído: os 3 modelos são compostos por troca de vínculo.
   - Decisão necessária: Owner autorizar a migration da dimensão.
2. **Apostilamento — percentual de reajuste.**
   - Capacidade impedida: apostilamento de reajuste em produção.
   - Dependência ausente: série oficial do índice.
   - Evidência: README do pacote.
   - Por que não é resolvível agora: não se inventa valor oficial (CA-10).
   - Componente concluído: composição do mecanismo.
   - Decisão necessária: escolher a fonte oficial do índice.
3. **Ata.**
   - Capacidade impedida: composição e vínculo.
   - Dependência ausente: decisão jurídica sobre a prática local de SRP (`SRP_WITHOUT_ATA_LOCAL_PRACTICE`).
   - Componente concluído: estrutura técnica e recusa governada.
   - Decisão necessária: revisão jurídica humana.
4. **Revisão jurídica e homologação humana** de todos os modelos.
   - São atos humanos (C e D da missão), não simuláveis.

### 13.5 Roteiro HOM-A..E (homologação funcional posterior, staging, tenant sintético identificado; nada executado em staging)

- **HOM-A (DFD → ETP → Pesquisa/Itens → TR ou PB → Edital).** Coberto em ambiente isolado pelo teste "cadeia Pesquisa → ETP → TR/PB → Edital" (5 editais) e pelo DFD.
  - Em staging: repetir com pessoa real, conferir as citações exatas (título + versão emitida) e exportar o Edital consolidado.
- **HOM-B (Contratação direta → controle jurídico).** Coberto em ambiente isolado pelo teste da Direta: workspace real, itens canônicos, Pesquisa/ETP/TR emitidos na linhagem `contratacao_direta`, parecer real vinculado, instrução composta e exportada.
  - Em staging: procurador real abre o parecer; a pessoa responsável revisa a instrução.
- **HOM-C (Ata → Contrato → Aditivo/Apostila → Extinção).** Ata BLOCKED_FOR_LEGAL_REVIEW. Contrato (3 naturezas), aditivo, apostilamento e extinção são compostos em ambiente isolado sobre contrato e parecer reais pinados.
  - Em staging: conferir números, contratado e valor vindos do contrato e a recusa sem pin.
- **HOM-D (gestão contratual, colaboração, Centro de Operações, sem Control Center).** Nenhuma alteração nesta rodada.
  - O contrato composto é o mesmo `contract_workspaces` da gestão contratual, sem tabela paralela.
  - Verificar em staging que o rascunho composto aparece no fluxo existente.
- **HOM-E (adoção e atualização assistidas, sem alterar licenciamento).** Mecanismo validado com os ASTs reais (plano e merge de 3 vias). Os candidatos ficam fora da adoção até a promoção institucional.

### 13.6 Critérios de aceite

| CA | Estado | Evidência |
|---|---|---|
| CA-01 Preservação | PASS | HOM-20 e snapshots intactos; sem Edital v5; BLL 1.0.2 candidata; nenhuma migration |
| CA-02 Pacotes | PASS | pacote ZIP com manifesto, também para os novos tipos (contrato) |
| CA-03 Snapshots | PASS | exportação exata DOCX/PDF sem emissão, recomposição ou nova versão lógica (smokes) |
| CA-04 Integridade | PASS | `packageContentId` × `artifactHash`; pins id + versão + hash; sujeito no digest da fonte |
| CA-05 Fontes | PASS | reuso de `contract_workspaces`, `legal_opinion_workspaces`, `contracting_subjects`, itens canônicos e contexto canônico; nenhuma tabela nova |
| CA-06 Coerência | PASS | citações exatas entre Pesquisa, ETP, TR, Edital e instrução; domínio da linhagem coerente com o sujeito |
| CA-07 Excelência | PARTIAL | artefatos inspecionados (13.3); a citação duplicada exige formato versionado (P2) |
| CA-08 Acervo | PARTIAL | 20/20 na matriz, 19 compostos; Ata bloqueada juridicamente; apostilamento com bloqueio de produção |
| CA-09 Governança | PASS | adoção/atualização genéricas testadas; nenhuma promoção indevida |
| CA-10 Normativos | PASS | PR #391 preservado; `LIMITE_NAO_VERIFICADO` / `ANNUAL_UPDATE_NOT_CONFIRMED`; nenhum valor de 2027 |
| CA-11 Homologação técnica | PASS (técnica) · BLOCKED_HUMAN_REVIEW (funcional) | macroblocos HOM-A/B/C/E validados em ambiente isolado; roteiro em 13.5 |
| CA-12 Segurança | PASS | isolamento por órgão nos sujeitos, CAS por sujeito, trava de linha, replay idempotente; P0/P1 da auditoria corrigidos e retestados (13.8) |
| CA-13 Entrega | ver 13.8 e relatório final | — |

### 13.7 Backlog P2 (não impeditivo)

- **Remissões a itens condicionais:** 17.1.8 (Compras.gov), 9.1.1 (presencial), 14.1 com inversão de fases (concorrências e BLL vigente); `remissionScan` do BLL.
- **DFD:** supressão da assinatura duplicada.
- **Divergências de catálogo:** `periodicidadeMedicao` (enum × string), `modoDisputa` por plataforma, `quadroPrecosRegistrados` (9 × 5 colunas).
- **Revalidação e emissão de documentos de sujeito:** carregar o pin do sujeito no M1 (hoje a falha é fechada).
- **Fontes alcançadas só sob condição:** LEGAL_OPINION é exigida mesmo quando o parecer não se aplica (Direta sem parecer).
- **Citação em linha:** formato versionado por catálogo ("número, versão e hash").
- **Contratos:** um rascunho por processo e tipo; para vários contratos do mesmo processo, ancorar o rascunho no contrato.

### 13.8 Auditoria independente (somente leitura) e correções

Sem vazamento entre órgãos; Licitação legada sem registro de sujeito segue funcionando.

| Achado | Severidade | Correção | Evidência |
|---|---|---|---|
| Composição e registro de fontes governadas (`source_fields`, `budget_disclosure`) na Direta não passavam pela guarda da instrução protegida/histórica: depois da ratificação ainda era possível criar rascunho ou mudar fonte | P0 | `assertDirectInstructionWritableTx` na MESMA transação da composição (`templateCompositionService`) e do registro de decisão (`decisionRecorder`); no-op na Licitação | smoke MySQL: Direta ratificada ⇒ compose da instrução e do ETP e `recordBudgetDisclosure` recusados, nenhum rascunho novo |
| Citação em linha (DFD/ETP/Pesquisa/TR) alcançada só em ramo condicional exigia pin oficial (Direta sem ETP não compunha) | P1 | com `officialPins` informados, só exigem pin as citações obrigatórias incondicionais, os `docRef` e as pinadas | smoke: instrução da Direta com pins {PESQUISA, TR} compõe o ramo "Não foi elaborado Estudo Técnico Preliminar" |
| `CERTAME_CONFIG` aceito em processo da Direta | P1 | `assertProcessInTenant(..., {licitacaoOnly})` em `recordProcessFields` (fonte CERTAME_CONFIG) e `recordCertameConfig` | smoke: `recordCertameConfig` na Direta ⇒ NOT_FOUND |
| Pesquisa de Preços / Projeto Básico dispensavam o digest de autoria legado sem revalidação canônica garantida | P2 (corrigido) | emissão recusada quando `templateIssuance.prepare` não devolve revalidação (fail-closed) | integrações de emissão/promoção PASS |
| Comentário desatualizado no mapa de consumidores | P2 (corrigido) | texto atualizado | — |
| Botão do diálogo de exportação com fade `opacity-50` | P2 (corrigido) | token legível `disabled:bg-muted` | `darkmode-disabled.test.ts` PASS |

P2 em backlog (não impeditivos): `businessDomainForLineageRead` resolvido mais de uma vez por chamada no `canonicalAdapter`; `ContractingSubjectUnresolvedError` não convertido em BLOCKED na inspeção de revisão; pin do sujeito ausente da exportação; revalidação de CONTRACT/LEGAL_OPINION sempre BLOCKED (minuta); bloqueio genérico das linhagens `contratos/*` e `parecer_juridico/*` no `documentEngine.generate` — **não aplicado** porque o Contract Workspace legado usa esse endpoint (teste `document-engine-generate-guard` o exige); custo O(R²) do diálogo de exportação; `resolveSlot` via `getProcess`; licença de contratos não exigida na composição.

Matriz (13.2) atualizada pelo P1-1: a instrução da Direta compõe sem ETP elaborado (pins Pesquisa + TR).

## 14. OPERATIONAL-CLOSURE-01 — fechamento operacional (14/12/2026)

Base: `staging` `dabcc1a` (PR #393). Evidência: `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. Preservados: HOM-20, Edital institucional v4,
TR preliminar v2, históricos, BLL 1.0.1 vigente e BLL 1.0.2 candidata. Nenhum Edital v5, nenhuma promoção, nenhum Control Center.
Pacote de revisão (Frente F): [`DOC_MODELS_LEGAL_REVIEW_PACKAGE_2026-12.md`](DOC_MODELS_LEGAL_REVIEW_PACKAGE_2026-12.md).

### 14.1 Correções não destrutivas da matriz 13.2 (o texto de 13.2 fica como registro histórico; valem estas correções)

| # | Afirmação em 13.2 | Correção |
|---|---|---|
| 1 | Linha 1 — "Gov. PASS" da BLL 1.0.1 | a BLL 1.0.1 tem **adoção histórica na organização sintética 3** (homologação); não há adoção em órgão real |
| 2 | Coluna "Gov. PASS (candidato não adotável)" nas linhas 2–20 | os **19 candidatos não são adotáveis**: PASS ali significa apenas que o mecanismo genérico de adoção/atualização foi testado com os ASTs |
| 3 | Linha 1 — "Emissão PASS (HOM-20 histórica)" | a HOM-20 **não comprovou emissão oficial do Edital v4**; comprovou composição, revisão e exportação no mecanismo (`MECHANISM_ONLY`) |
| 4 | Coluna "Export. PASS (motor comum)" | PASS de exportação ≠ **inspeção individual**: só os artefatos listados em 13.3 e no pacote F §5 foram abertos e inspecionados |
| 5 | Coluna "Composição PASS" | composição em banco descartável ≠ **disponibilidade institucional** (exige etapas 3–6 do pacote F §1) |
| 6 | Roteiro HOM-D ("nenhuma alteração") | HOM-D **exige validação funcional** em staging com pessoa real; nada foi validado funcionalmente |
| 7 | Linha 17 — apostilamento "PARTIAL (percentual de reajuste…)" | bloqueio **explícito**: o índice passa a vir do contrato (`reajuste.indice`, fonte CONTRACT), que hoje não o registra; sem série oficial integrada. Produção bloqueada |
| 8 | Linha 12 — "LEGAL_OPINION exigida estaticamente" | **corrigido** (Frente C): o parecer é fonte condicional; sem pin, a composição marca a pendência (`[REVISAR]`) e nunca infere dispensa |
| 9 | Linha 11 — "`DocRefKind2` sem PROJETO_BASICO" | **corrigido** no motor (`PROJETO_BASICO` em `DocRefKind2`, pin oficial `projeto_basico`); o catálogo da Direta ainda cita o TR (variante do catálogo pendente) |
| 10 | (*) — "revalidação de documento de sujeito falha fechada" | **corrigido** (Frente B): o M1 pina o sujeito; revalidação e recomposição carregam o pin |

### 14.2 O que mudou (sem migration; motor compartilhado)

- **Frente B — identidade documental por sujeito:** rascunho com id determinístico por (órgão, processo, tipo, sujeito) e marcador
  `sujeito:<chave>` em `sources`; reserva/escrita escolhem o rascunho do sujeito sob `FOR UPDATE`; linhagem oficial com `instrumentId` = sujeito;
  M1 com `subjects` (validado, selado, herdado na recomposição); exportação com um alvo por rascunho e o sujeito no manifesto.
  Documentos sem sujeito (DFD/ETP/TR/Edital) mantêm o id e o comportamento anteriores (replay preservado). Contrato/parecer **não** passam
  por `promoteOfficial` (ciclo próprio de assinatura/formalização preservado).
- **Frente C — fontes condicionais:** fonte de sujeito sem pin cujas variáveis só são exigidas sob `requiredWhen` deixa de ser exigida
  estaticamente; o composer avalia a condição. `PROJETO_BASICO` em `DocRefKind2`. Apostilamento: índice do contrato.
- **Frente D — excelência versionada:** `refFormat: "version_hash"` opt-in por catálogo (formato antigo intacto byte a byte; Edital vigente
  inalterado); DFD sem assinatura duplicada (guarda de presença). 7 catálogos avançados para `.c3` com recompilação PASS (paridade).
- **Frente E — segurança:** `documentEngine.generate` recusa (`GOVERNED_LINEAGE`) versões livres em `contratos`/`parecer_juridico` cuja
  origem é sujeito governado do órgão (workspace de contrato/parecer ou processo) — bypass reproduzido: a versão livre virava a "última
  versão" lida pela formalização. Origem livre segue aceita (sem bloqueio indiscriminado; sem consumidor cliente afetado).
  **Licença de contratos na composição:** não reproduzido como bypass — a composição exige o workspace do sujeito, criado sob
  `requireModuleLicense`; a política vigente declara que continuação de trabalho existente não é gated. Licenciamento inalterado.

### 14.3 Critérios de aceite

| CA | Estado | Evidência |
|---|---|---|
| CA-OP01 Preservação | PASS | HOM-20/v4/TR v2/BLL intactos; sem Edital v5; sem promoção; testes de pacotes e de publicação diferida PASS |
| CA-OP02 Coexistência dos contratos (Frente A) | **PREPARADO — depende de migration remota** | PR separado com migration 0328 (`scope_nature`), plano de aplicação/recuperação e smoke MySQL; **não mergeado** |
| CA-OP03 Identidade por sujeito (Frente B) | PASS | smoke MySQL "dois contratos do MESMO processo": rascunhos, linhagens, replay concorrente, CAS, tenant cruzado, M1, revalidação, exportação |
| CA-OP04 Fontes condicionais (Frente C) | PASS · índice BLOCKED (fonte externa) | Direta sem pin de parecer compõe com `[REVISAR]`; `PROJETO_BASICO`; índice do contrato |
| CA-OP05 Excelência (Frente D) | PASS (técnica) | `refFormat`, DFD, `.c3`, artefatos por macrogrupo com hashes (pacote F §5) |
| CA-OP06 Segurança (Frente E) | PASS | guard `GOVERNED_LINEAGE` com teste; licença documentada |
| CA-OP07 Pacote de revisão (Frente F) | PASS | 20 fichas, 7 etapas, questão da Ata |
| CA-OP08 Matriz corrigida (§10) | PASS | 14.1 |
| CA-OP09 Revisão jurídica / aprovação institucional | **BLOCKED_HUMAN_REVIEW** | ato humano; nada simulado |
| CA-OP10 Entrega (PR/CI/merge/deploy) | ver relatório final | — |

### 14.4 Bloqueios (sem simulação)

1. **Natureza do objeto autoritativa** — a dimensão é derivada do campo governado `processo.naturezaObjeto` (decisão humana); sem
   natureza confirmada não há escolha (NOT_BOUND). Aplicação remota da migration 0328 exige autorização específica do Owner.
2. **Índice de reajuste** — o contrato não registra índice/data-base e não há série oficial integrada (IBGE/BCB fora do allowlist).
   Decisão necessária: fonte oficial e registro do índice no contrato (campo governado).
3. **Emissão de contrato/parecer compostos** — ciclo próprio (assinatura/formalização); ponte do rascunho composto com o workspace
   (ativação da minuta) pendente de definição jurídica (já registrada no roadmap).
4. **Ata** — `SRP_WITHOUT_ATA_LOCAL_PRACTICE` (pacote F §2).
5. **Revisão jurídica e homologação humana** de todos os modelos.

### 14.5 Auditoria independente (somente leitura) do delta e correções

Nenhum P0: todas as consultas novas filtram por órgão; CAS e `expectedState` preservados; rascunhos e M1 de documentos **sem** sujeito
(DFD/ETP/TR/Edital) mantêm id e hash anteriores (replay preservado).

| Achado | Severidade | Tratamento |
|---|---|---|
| Citação versionada escondia o documento citado onde o texto não o nomeia (ETP/TR "no documento"; Direta "o {{documento de definição}}" com TR × Projeto Básico) | P1 (corrigido) | essas 3 variáveis mantêm o formato com título; teste unitário fixa a lista; smoke atualizado |
| Aditivo/apostilamento identificados pelo contrato, não pelo instrumento: um 2º termo do mesmo contrato disputa o rascunho do 1º | P1 **preexistente** (antes era pior: um rascunho por processo e tipo) | limitação registrada; próximo passo: pin do instrumento (aditivo/apostila) vindo de pessoa — backlog |
| Rascunhos de contrato/parecer compostos antes deste delta (sem o marcador `sujeito:`) não são adotados pela nova chave | P1 de dados legados | nenhum cliente envia `subjects` (só API/testes sintéticos); sem backfill; o descarte governado continua disponível |
| Testes do modo artefato: histórico de revisões órfão após descarte no banco descartável | P2 (corrigido no teste) | o laço retira também `generated_document_edits` do rascunho descartado |
| READMEs com hash de AST antigo (o hash semântico inclui a versão do catálogo) e contagens do apostilamento | P2 (corrigido) | hashes e contagens atualizados |
| `subjects` selado no M1 mesmo em tipos sem sujeito; N+1 em `listDraftsByProcessKind`; catálogos `.c2` retirados do registro em código | P2 | backlog (nenhum candidato `.c2` registrado em órgão real) |
