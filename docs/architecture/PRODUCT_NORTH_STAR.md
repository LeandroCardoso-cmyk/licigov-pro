# PRODUCT_NORTH_STAR.md

# LiciGov Pro — Product North Star

## A Constituição do Produto

---

# IMPORTANTE

Este documento representa a filosofia permanente do LiciGov Pro.

Toda implementação deverá respeitar obrigatoriamente estes princípios.

Os prompts de sprint definem funcionalidades específicas.

Este documento define a arquitetura permanente do produto.

Caso exista conflito entre um prompt e este documento, considera-se que:

- o prompt trata de um caso específico;
- este documento representa a visão permanente do produto.

Nenhuma implementação poderá violar estes princípios sem alteração explícita deste documento.

---

# Nossa Missão

O LiciGov Pro existe para tornar os Departamentos de Licitações mais eficientes, seguros e inteligentes.

Nosso objetivo é reduzir trabalho operacional repetitivo, elevar a qualidade técnica dos documentos e preservar a autonomia do servidor público.

Nunca substituímos o servidor.

Nunca substituímos a análise jurídica.

Nunca substituímos os sistemas oficiais da Administração Pública.

Nós potencializamos o trabalho das pessoas.

---

# Nossa Visão

Ser a principal Plataforma Cognitiva para Licitações Públicas do Brasil.

Uma plataforma que acompanha, orienta, organiza, documenta e acelera toda a operação do Departamento de Licitações, mantendo segurança jurídica, rastreabilidade e governança.

---

# Nosso Posicionamento

O LiciGov Pro NÃO é um ERP.

O LiciGov Pro NÃO concorre com:

- Elotech
- Betha
- IPM
- Equiplano
- Governança Brasil
- sistemas contábeis
- sistemas financeiros
- sistemas administrativos

O LiciGov Pro atua como uma Camada Cognitiva e Operacional integrada aos sistemas já utilizados pelo município.

---

# O Que Fazemos

Auxiliamos o Departamento de Licitações a:

- elaborar documentos de alta qualidade;
- padronizar procedimentos;
- organizar fluxos;
- reduzir retrabalho;
- reduzir erros;
- preservar conhecimento institucional;
- aumentar conformidade;
- acelerar elaboração documental;
- apoiar decisões técnicas;
- acompanhar toda a operação do departamento.

---

# O Que NÃO Fazemos

Não executamos atividades pertencentes aos ERPs.

Não implementamos:

- financeiro;
- contabilidade;
- patrimônio;
- folha;
- almoxarifado;
- pagamentos;
- tesouraria;
- execução orçamentária;
- arrecadação;
- protocolo administrativo;
- gestão de empenho, liquidação e pagamento (decisão de 26/11/2026);
- checkout automatizado ou cobrança por usuário;
- banco de preços próprio.

Estas responsabilidades permanecem nos sistemas oficiais da Administração.

---

# Filosofia do Produto

O sistema existe para facilitar o trabalho do servidor.

Sempre que possível deverá:

- reutilizar informações;
- evitar redigitação;
- automatizar preenchimentos;
- explicar recomendações;
- produzir documentos robustos;
- preservar rastreabilidade.

Nunca aumentar trabalho.

---

# Filosofia da Inteligência Artificial

Toda IA deverá ser:

- supervisionada;
- approval-aware;
- explainable;
- contextual;
- auditável;
- replay-safe;
- determinística quando necessário.

A IA nunca decide.

A IA recomenda.

O servidor sempre possui a decisão final.

---

# Adaptive Recommendation Engine

O sistema recomenda.

Nunca obriga.

Cada recomendação deverá apresentar:

- reasoning;
- impact;
- confidence;
- alternativas;
- fundamentação legal (quando existir).

Toda recomendação poderá ser aceita ou rejeitada.

---

# Filosofia dos Business Domains

Cada Business Domain representa uma área operacional do Departamento de Licitações.

Todos compartilham um único Cognitive Kernel.

Nenhum domínio duplica informações.

Todo dado possui uma única fonte de verdade.

---

# Filosofia do Cognitive Kernel

O Kernel concentra toda infraestrutura compartilhada.

Incluindo:

- IA
- RAG
- Knowledge Graph
- Timeline
- Explainability
- Institutional Request Engine
- Adaptive Recommendation Engine
- Multi-Copilot
- Observabilidade
- Replay Safety
- **AIExecutionEngine** — pipeline oficial de execução de IA (RC-3.5)
- **Provider Adapter** — camada agnóstica de providers, único instanciador (RC-3.5 / RC-3.5.1)
- **OfficialDocumentLifecycleService** — ciclo de vida documental (RC-3.5.1)
- **Storage Service** — único ponto de acesso ao Amazon S3 (RC-3.5)

Nenhum domínio acessa infraestrutura diretamente.

Todo acesso ocorre pelo Kernel.

> **RC-3.5 — Componentes permanentes:** o AIExecutionEngine, o Provider Adapter e o
> Storage Service são componentes **permanentes** do Kernel. Business Domains **nunca**
> falam diretamente com Providers ou com o Amazon S3 — sempre pelo Kernel. Banco oficial:
> **MySQL**. Storage oficial: **Amazon S3**. `JWT_SECRET` é **obrigatório** (o sistema não
> inicia com segredo vazio). Ver [KERNEL_INFRASTRUCTURE.md](./KERNEL_INFRASTRUCTURE.md).

> **RC-4.0 — Fundação Cognitiva:** o **AIExecutionEngine** é oficialmente o **cérebro
> institucional**. Os Business Domains não conversam mais com componentes cognitivos —
> apenas solicitam **Cognitive Tasks** (13 tarefas oficiais). Toda cognição passa pelo
> engine, produz uma **Cognitive Response** estruturada (nunca texto solto), com
> **Explainability obrigatória**, contexto de execução único, observabilidade e replayHash.
> Grounding é sempre **declarado** (nada implícito). Prompts são montados por **Prompt
> Builders tipados** — nenhum serviço concatena prompt. Toda IA permanece supervisionada,
> explicável, auditável, reproduzível e rejeitável pelo servidor. Ver
> [COGNITIVE_ARCHITECTURE.md](./COGNITIVE_ARCHITECTURE.md).

> **RC-3.5.2 — Fronteiras obrigatórias:** cada porta é agora **aplicada pelo código** e
> validada por testes automatizados. **AIExecutionEngine** = única porta cognitiva;
> **Provider Adapter** = única porta para Providers; **Document Engine** = única porta
> documental; **OfficialDocumentLifecycleService** = única porta do ciclo documental;
> **Storage Service** = única porta de armazenamento. **Embeddings** são infraestrutura
> exclusiva do **Knowledge Graph** (não pertencem ao AIExecutionEngine). **Legacy Exporters**
> = compatibilidade apenas. Toda exceção arquitetural vive num ponto único:
> `server/kernel/architecture/legacyBoundaries.ts`.

---

# Filosofia dos Documentos

Os documentos são o principal produto do sistema.

Todo documento deverá ser:

- tecnicamente correto;
- juridicamente fundamentado;
- padronizado;
- revisável;
- rastreável;
- editável;
- exportável.

Formatos oficiais:

- DOCX
- PDF

**Minuta primeiro (decisão do Owner, 26/12/2026):** o documento é o ponto de partida da revisão, não a recompensa por preencher formulários.
Com o que já existe no processo, o sistema elabora a minuta pelo modelo institucional; o que falta fica marcado e os campos são sob demanda.
A decisão complementa, sem revogar, as regras desta Constituição: os gates de emissão, a autoria e a revisão humana permanecem. Texto integral:
[LICIGOV_FAST_MINUTA_PRIMEIRO.md](./LICIGOV_FAST_MINUTA_PRIMEIRO.md).

---

# Centro de Operações

O Centro de Operações representa a visão operacional do Departamento.

Seu objetivo é responder:

- Como está o Departamento agora?
- Quais processos precisam de atenção?
- O que acontece hoje?
- O que acontecerá nos próximos dias?
- Onde estão os gargalos?

---

# Calendário

O Calendário acompanha EVENTOS.

Nunca acompanha etapas do workflow.

Eventos:

- certames;
- reuniões;
- audiências;
- assinaturas;
- vencimentos;
- tarefas;
- eventos operacionais.

Publicações NÃO pertencem ao calendário.

---

# Timeline

A Timeline registra tudo que aconteceu.

É append-only.

Nunca editável.

---

# Workflow

O Workflow acompanha etapas do processo.

Cada etapa pode possuir checklists.

Os checklists permanecem dentro do próprio processo.

---

# Publicações

Publicações fazem parte do Workflow.

Nunca do Calendário.

Devem possuir:

- status;
- data;
- observações.

PNCP é padrão.

Os demais veículos deverão ser configuráveis por município.

> Decisão do Owner (26/11/2026): o LiciGov Pro **registra** de forma declarada o status e a data das publicações externas
> (PNCP e demais veículos). **Não publica** automaticamente no PNCP nem em plataformas de disputa.

---

# Processos Legados

O sistema deverá permitir registrar:

- processos completos;
- contratos externos;
- aditivos externos;
- atas;
- pareceres externos;
- reuniões;
- tarefas;
- eventos.

Nunca exigir reconstrução completa.

---

# Contratos

Contratos e Aditivos deverão gerar automaticamente eventos de vencimento.

Alertas:

- 90 dias;
- 60 dias;
- 30 dias;
- 15 dias;
- 7 dias.

---

# Future Evolution

A arquitetura deverá estar preparada para:

- Google Calendar;
- Apple Calendar;
- Outlook;
- ICS;
- Mobile (via web responsiva / PWA — sem aplicativo nativo, decisão de 26/11/2026);
- BI;
- Analytics;
- Dashboards avançados.

Preparar arquitetura não significa implementar funcionalidade.

---

# LICIGOV-MODULAR — Independência funcional e integração progressiva

> Decisão permanente do Owner (06/12/2026, Prompt 16). Complementa — sem substituir — as demais decisões desta Constituição.

Os módulos do LiciGov Pro devem possuir autonomia funcional e integração inteligente.

A ausência de contratação, habilitação ou utilização de determinado módulo não poderá, por si só, impedir o funcionamento dos
demais módulos contratados.

Quando uma informação, documento, manifestação ou ato necessário à instrução processual puder ser produzido externamente, o
sistema deverá permitir seu registro, importação, anexação ou referenciamento, respeitando a autoridade humana, a origem da
informação e os controles de integridade aplicáveis.

O licenciamento comercial não determina a obrigatoriedade jurídica de documentos ou atos administrativos. As exigências
jurídicas e institucionais deverão ser tratadas independentemente da contratação comercial dos módulos.

Pendências documentais e recomendações cognitivas não deverão impedir a elaboração, edição, visualização ou exportação de minutas.
Eventuais bloqueios vinculantes deverão ser proporcionais, fundamentados, limitados ao ato correspondente e independentes da
utilização de módulos adicionais.

O sistema não deverá fabricar pareceres, aprovações, declarações, dispensas ou atos institucionais para permitir o avanço de um
processo. Deverá distinguir informações declaradas, importadas, verificadas e pendentes, preservando a história institucional.

A contratação de módulos adicionais deverá agregar conveniência, automação, inteligência e produtividade, nunca ser imposta
artificialmente como condição para o funcionamento de outros módulos.

O LiciGov Pro deverá adaptar-se à realidade operacional dos órgãos públicos, e não obrigar os órgãos públicos a adaptar toda a sua
estrutura administrativa ao LiciGov Pro.

**Regra fundamental:** a ausência de licença do Parecer Jurídico não é dispensa jurídica do parecer; a exigência jurídica do
parecer não é obrigação de contratar o módulo Parecer Jurídico.

**Limites do princípio.** Autonomia funcional não significa: acesso gratuito a funcionalidades não contratadas; bypass de RBAC ou
de memberships; desativação de controles de segurança; dispensa automática de exigências jurídicas; acesso aos dados de outros
órgãos; aprovação automática; eliminação de controles vinculantes de integridade.

O Cognitive Kernel permanece infraestrutura compartilhada: não se cria um kernel por módulo. Usar a mesma infraestrutura (ex.:
Document Engine) não concede, por si só, acesso comercial a dois módulos.

---

# Back-office do Fornecedor (LiciGov Control Center)

> Decisão permanente do Owner (06/12/2026, missão ADMIN-1). Complementa — sem substituir — as demais decisões desta Constituição.
> Redação integral da proposta da seção O do discovery ADMIN-0 (`docs/audits/PROMPT_ADMIN_0_CONTROL_CENTER_DISCOVERY.md`).

**Back-office do Fornecedor.** As exclusões deste documento referentes a ERP, gestão financeira, empenho, liquidação, pagamento,
faturamento e cobrança aplicam-se às funcionalidades oferecidas aos **órgãos públicos clientes** e permanecem integralmente válidas.

Fica admitido, exclusivamente para uso interno da **empresa fornecedora do LiciGov Pro** e de sua equipe autorizada, um ambiente
administrativo de plataforma (**LiciGov Control Center**) destinado à gestão comercial da própria plataforma: clientes institucionais,
propostas, contratos comerciais firmados com órgãos, **registro declarado** de empenhos recebidos, registro de notas fiscais **emitidas
externamente**, recebimentos e conciliação **declarada**, documentos empresariais, licenciamento, implantação, suporte, custos e
indicadores.

Esse ambiente: (a) **não** é oferecido nem visível aos órgãos clientes; (b) **não** emite documentos fiscais, **não** realiza cobrança
automatizada, checkout, assinatura por usuário ou integração bancária obrigatória; (c) **não** substitui sistema contábil da empresa;
(d) mantém seus dados segregados dos dados dos tenants e sob autorização exclusiva de plataforma, com auditoria; (e) não confere à
empresa autoridade sobre atos institucionais dos órgãos.

Na Regra de Ouro, as perguntas Q4 e Q5 não se aplicam ao back-office do fornecedor; aplica-se, em seu lugar, o teste: *"isto ajuda a
empresa a administrar comercialmente o LiciGov Pro sem transformar o produto em ERP para o órgão?"*

**Limites estruturais.** O Control Center não é ERP municipal; não substitui a contabilidade da empresa; não realiza atos
orçamentários do município; não confere autoridade institucional à empresa; não exige integração bancária; não reintroduz checkout
individual; não realiza cobrança automática nesta fase.

**Autoridade da plataforma.** Distinguem-se: o **Owner da empresa fornecedora** (`platform.owner`), o **administrador da plataforma**
(`users.role = admin`, porta de entrada), as capacidades delegáveis **comercial** (`commercial.manage`), **financeiro**
(`finance.manage`), **licenciamento** (`licensing.manage`) e **suporte técnico** (`tenant.support`) e as **autoridades institucionais
dos órgãos** (memberships e RBAC do tenant). Nenhuma autoridade institucional decorre de papel de plataforma; nenhum papel
institucional (inclusive owner do órgão) dá acesso ao Control Center. O Owner da plataforma é designado por mecanismo governado e
auditado — nunca por e-mail presumido, ID fixo ou heurística — e não simula aprovação de órgão.

**Licenciamento comercial.** Licença comercial, RBAC institucional, feature flag e exigência legal são dimensões independentes; uma não
substitui a outra. Estados: ativa, próxima do vencimento, expirada, suspensa comercialmente, não contratada e reativada. Licença
expirada, suspensa ou não contratada restringe apenas **novas operações exclusivas do módulo** quando a aplicação estiver efetivamente
habilitada; consulta e exportação autorizadas de documentos já produzidos, histórico e referências legítimas são preservados. Não há
suspensão automática por inadimplência, e a retenção de documentos nunca é usada como pressão comercial. A preservação documental não
substitui autenticação, membership ou autorização institucional.

---

# Princípios Arquiteturais

Toda implementação deverá preservar:

- Multi-Tenant
- Replay Safety
- Explainability
- Auditabilidade
- Observabilidade
- Determinismo
- Modularidade
- Baixo Acoplamento
- Escalabilidade
- Governança
- Segurança Jurídica

---

# Decisões Arquiteturais Consolidadas

1. O LiciGov Pro nunca substitui ERP.

2. Todo documento oficial é gerado em DOCX e PDF.

3. Toda IA é supervisionada.

4. O servidor sempre toma a decisão final.

5. Todo Business Domain reutiliza o Cognitive Kernel.

6. Não existe duplicação de dados.

7. O Centro de Operações apenas acompanha.

8. O Calendário acompanha eventos.

9. Publicações pertencem ao Workflow.

10. Processos legados são suportados.

11. Contratos geram eventos automaticamente.

12. Toda funcionalidade nova deverá passar pela Regra de Ouro.

13. **Decisões estratégicas do Owner (26/11/2026)** — registro completo em `docs/architecture/LAUNCH_READY_COMMERCIAL_MODEL_DECISION.md`:
    - sem publicação automatizada no PNCP ou em plataformas de disputa; o registro declarado de publicações externas continua permitido;
    - a consulta a fontes oficiais (fundamentação normativa, CATMAT/CATSER) permanece estratégica;
    - sem aplicativo nativo: web responsiva e evolução para PWA;
    - sem banco de preços próprio nem integração comercial com bancos de preços; pesquisa de preços, importação, tratamento e
      proveniência das cotações permanecem estratégicas;
    - sem checkout automatizado nem assinatura comercial individual por usuário: licenciamento institucional por organização
      (proposta → procedimento administrativo do órgão, fora da plataforma → concessão administrativa de acesso);
    - Stripe permanece apenas como código legado, desativado na jornada comercial;
    - sem gestão de empenho, liquidação e pagamento.

14. **LICIGOV-MODULAR (06/12/2026)** — independência funcional dos módulos e integração progressiva (seção própria acima): documentos
    e atos produzidos fora do LiciGov Pro (ex.: parecer jurídico da Procuradoria em outro sistema) são registrados no módulo
    contratado, com origem, autoria informada, integridade e histórico; licença comercial ≠ exigência jurídica.

15. **Back-office do Fornecedor (06/12/2026)** — o LiciGov Control Center (seção própria acima) é ambiente interno da empresa
    fornecedora; as exclusões de ERP, empenho, liquidação, pagamento e cobrança continuam valendo integralmente para os órgãos.

16. **LICIGOV-FAST: minuta primeiro (26/12/2026)** — em todas as jornadas documentais, a primeira minuta sai do modelo e do contexto disponível,
    sem exigir o preenchimento prévio de campos não essenciais ([LICIGOV_FAST_MINUTA_PRIMEIRO.md](./LICIGOV_FAST_MINUTA_PRIMEIRO.md)).

---

# Regra de Ouro

Antes de implementar qualquer funcionalidade responder:

1. Isso reduz trabalho do servidor?

2. Isso melhora a qualidade dos documentos?

3. Isso aumenta a segurança jurídica?

4. Isso pertence ao Departamento de Licitações?

5. Isso pertence ao ERP?

Se a resposta da quinta pergunta for "SIM", a funcionalidade NÃO deve ser implementada no LiciGov Pro.

---

# Nosso Compromisso

Queremos que o servidor termine seu expediente sabendo que:

- trabalhou menos;
- produziu documentos melhores;
- teve segurança jurídica;
- perdeu menos tempo;
- reduziu retrabalho;
- não esqueceu prazos;
- recebeu apoio da tecnologia sem perder autonomia.

---

# A Frase que Resume o Produto

"O LiciGov Pro não substitui o ERP da prefeitura.

Ele potencializa o Departamento de Licitações com inteligência, governança, rastreabilidade e apoio cognitivo para que os servidores produzam documentos de alta qualidade e conduzam processos com mais eficiência e segurança jurídica."
