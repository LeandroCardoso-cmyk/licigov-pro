# COMMERCIAL-READINESS-01 — relatório técnico-operacional (C1, 20/12/2026)

> Evidência `MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED`. **Prontidão técnica não equivale a autorização de comercialização nem a aceite do piloto.**
> Sem migration, schema, flag, licença real, policy, secret, RBAC estrutural ou custo. Staging/produção/tenant real não foram escritos.

## 1. Baseline
Base staging `77bde7ff253fc8d2c96b24ebdfd9f5cc2df4003f` (inclui #421). `main` 772ab15. #419 (1c72992), #422 (bfe312a) e #423 (C3) não foram tocados.
Prova focal no baseline, MySQL 8 isolado e dados sintéticos: ADMIN-1..6, ADMIN-UX-02/03, convites, onboarding de modelos e RBAC de onboarding —
**11 arquivos / 113 testes verdes** (inclui jornada J-CC do primeiro contato ao painel do Owner, licença ativa/ausente/expirada/suspensa sob `enforce`, CAS/replay, segregação de funções).

## 2. A–D: estado anterior → resultado
| Bloco | Estado anterior (código + testes) | Resultado desta missão | Pronto × NOT_VERIFIED |
|---|---|---|---|
| A. Jornada B2G | Proposta → contrato assinado (arquivo obrigatório) → cliente/órgão → convite do 1º administrador (idempotente, recuperável) → licença → suporte; MFA/Owner/segregação provados | Guia operacional curto `docs/ops/GUIA_ONBOARDING_ORGAO_E_SUPORTE.md`; lacuna de **recuperação de acesso** delimitada (D2) | Pronto tecnicamente; convite real por e-mail NOT_VERIFIED |
| B. Control Center | Máquinas de estado fechadas, CAS por `rowVersion`, centavos, idempotência com `requestHash`, nota/recebimento limitados ao saldo, estorno auditado, sem comissão/câmbio/preço inventados | Nenhum defeito P0/P1 de código encontrado; incoerências comerciais×licença são decisão (D3) | Pronto; emissão fiscal/cobrança inexistentes por desenho |
| C. Licenciamento modular e onboarding no órgão | Motor único de licença; `enforcement` `off` por padrão; só 10 entradas de **nova** operação exclusiva gateadas; aditivo/apostila/parecer externo/dispensa/emissão/exportação/consulta **não** gateados (teste estrutural `admin-1`) | **Corrigido (P1 de UX):** (i) recusa por licença agora diz o que continua disponível e com quem agir; (ii) tela de boas-vindas ganhou "Primeiros passos" por papel (identidade → equipe → modelos → primeiro processo), reutilizando rotas existentes; teste unitário novo | Pronto; navegador real NOT_VERIFIED |
| D. Aceite e oferta | Relatórios ADMIN-6/PROMPT16 | Este relatório + decisões agrupadas (§4) | Sem material comercial; não prometer oferta antes do Owner e do piloto |

## 3. Achados dos investigadores (somente leitura) e tratamento
| Achado | Classe | Tratamento |
|---|---|---|
| Frontend mostra `error.message` cru e a mensagem não dizia como proceder | P1 | **Corrigido** (mensagem única no servidor, exibida por todos os assistentes) |
| Onboarding do órgão sem próximos passos (`BemVindo` só mostrava nome e perfil) | P1 | **Corrigido** |
| Órgão que perdeu o único administrador não tem ação de plataforma de recuperação (reenvio só para órgão sem membros) | P1 | **Não implementado**: exigiria capacidade/ação nova de plataforma sobre autoridade de tenant (fora do mandato). Runbook interino no guia §5; **decisão D2** |
| Licença pode ser concedida sem cliente/contrato ativo; cliente suspenso/encerrado ou contrato encerrado não gera alerta nem efeito sobre licença (`licenseEffect: none`) | P1 de política | **Decisão D3** (qual a regra comercial); nada alterado |
| UI do órgão só tem boolean "licenciado"; componentes `business-domains/*` sem uso em páginas; estado agendado exibido como "Não licenciado" | P2 | Backlog (não afeta o backend; enforcement `off`) |
| `requestLegalOpinion` interno recusado com licença expirada em processo em andamento | P2 | Mitigado por parecer externo/dispensa (não gateados); mensagem agora orienta |
| Referência de recebimento não única; teto de notas/empenho não ligado ao total do contrato; renovação sem término = indeterminada; replay de cliente sem conferir hash; `assertNotLastActiveAdmin` fora de transação; `onboardTenant` fora da auditoria do CC; legado `commercial.updateStatus` sem CAS | P2 | Backlog; recebimento é limitado ao saldo da nota e estornável |

Nenhum P0 encontrado (isolamento entre tenants, segregação Owner/operador/cliente/visualizador e revalidação dentro de transação conferidos).

## 4. Pacote único de decisões humanas (agrupadas)
1. **D1 — Política e rollout:** MFA obrigatório da equipe da plataforma e chave dedicada; rollout do enforcement (`observe` → `enforce`) por órgão, só por deliberação do Owner.
2. **D2 — Recuperação de acesso do órgão:** autorizar (ou não) uma ação de plataforma, com capacidade já existente (`tenant.support`), auditada e com segundo Owner, para reconcedê-lo a órgão sem administrador ativo; até lá, incidente manual com checkpoint.
3. **D3 — Coerência comercial × licença:** regra para cliente suspenso/encerrado e contrato encerrado/vencido (alerta apenas, bloqueio, ou nada); se licença sem contrato ativo é permitida.
4. **D4 — Comercial:** preço, condições, material de oferta, contrato/usuário real do piloto; preço oficial de IA e câmbio.
5. **D5 — Execução humana:** designar o Owner e executar o roteiro de homologação humana do Control Center (staging).

## 5. NOT_VERIFIED
Navegador real da tela de boas-vindas e dos assistentes; envio real de convite; homologação humana do Control Center; staging/produção.

## 6. Próximo incremento de maior valor
Decidir D2 e D3 (curtas) e, em seguida, uma única missão de homologação humana do Control Center com o Owner designado em staging.
