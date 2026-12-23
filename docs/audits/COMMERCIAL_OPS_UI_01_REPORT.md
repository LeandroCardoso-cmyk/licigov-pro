# COMMERCIAL-OPS-UI-01 — Interface mínima de recuperação excepcional de acesso (D2) — Relatório único

Branch `claude/commercial-readiness-01` (Draft #425, sem merge e sem deploy). Candidata protegida pela C2 (#419) e branches C2/C3 não tocadas.

## 1. Escopo entregue
Apenas a interface do Control Center para `controlCenter.accessRecovery.*` (APIs, autoridade e mecanismo transacional já entregues em COMMERCIAL-GOVERNANCE-FAST-01). **Nenhuma alteração em `server/`, `drizzle/` ou migrations**; nenhum mecanismo novo de autorização, exceção comercial ou funcionalidade paralela.

- `client/src/pages/control-center/ControlCenterAccessRecovery.tsx` — página `/admin/recuperacao-acesso` (rota em `withPlatformAdmin`; link "Recuperação de acesso" só para `platform.owner`).
- `client/src/components/control-center/accessRecoveryModel.ts` — modelo puro (disponibilidade, rótulos de estado, ações por estado, validação, mensagens idênticas às do servidor).
- Testes: `client/src/commercial-ops-ui-01.test.ts` (14) e rota em `client/src/control-center.test.ts`.

Comportamento: **indisponibilidade explícita** sem governança ativa, sem ser Owner, com contagem de Owners desconhecida ou com menos de 2 Owners ativos (fail-closed; o servidor continua sendo a autoridade e revalida tudo). Com 2+ Owners: consulta por órgão + e-mail do administrador indicado; mostra estado (sem solicitação / aguardando segundo Owner / confirmada / executada / revogada / vencida), Owners ativos, solicitante/confirmador, validade e inelegibilidade (ex.: órgão ainda com administrador ativo). Ações por estado: solicitar, confirmar (outro Owner), revogar, emitir convite (diálogo único de confirmação). Chave de idempotência por intenção (descartada após sucesso). O token do convite nunca aparece (só por e-mail). A caixa de atestação ("Declaro, em meu próprio nome, que sou pessoa diferente…") **nunca vem marcada, nenhum código a marca**, o botão de confirmar a exige e ela é zerada a cada mudança de estado/solicitação.

## 2. Validação no navegador local (MECHANISM_ONLY — HUMAN_REVIEW_NOT_VERIFIED)
Banco MySQL local **descartável e dedicado** (`licigov_ui`, migrations versionadas via `db:migrate:release`), servidor em dev, e-mail em provider `console` com envio desligado (convite ficou `pending` na outbox; nenhum e-mail real), chave de IA apenas placeholder (nenhuma chamada). Contas técnicas sintéticas `ui-*@teste.local`, órgãos 9901xx/9902xx (nunca a org 1). Playwright/Chromium. Capturas em `/mnt/project-files/commercial-ops-ui-01/`:

| Cenário | Resultado |
|---|---|
| D3: 3 alertas de coerência na Visão geral (licença sem cliente; sem contrato vigente; cliente suspenso com licença); órgão coerente não gera alerta | observado (`d3-alertas-visao-geral.png`) |
| D2 com 1 Owner: banner "Indisponível: é preciso haver dois Owners ativos", sem formulário | observado (`d2-indisponivel-um-owner.png`) |
| D2 com 2 Owners técnicos: formulário disponível; validação de campos; órgão com admin ativo ⇒ "Não elegível", sem ações | observado |
| Solicitar pela interface; mesmo Owner não vê "Confirmar" (mensagem de mesmo ator) | observado |
| Segundo Owner: atestação **desmarcada** e botão "Confirmar" desabilitado | observado — **a confirmação humana NÃO foi executada** |
| Estado "confirmada": levado por **fixture de mecanismo** (serviço, conta técnica) só para renderizar a tela; emitir convite pela interface (diálogo), sem token na tela | observado; não é evidência de confirmação humana |
| Ciclo solicitar→revogar→solicitar com o mesmo texto (após correção do auditor) | estado final correto, sem falso sucesso |

Zero erros de console/página em todas as execuções.

## 3. Testes e gates
- `pnpm check` OK; eslint (arquivos alterados) OK; `pnpm build` OK.
- Vitest cliente: `commercial-ops-ui-01` 14/14, `control-center` 13/13, `control-center-ux` OK (paridade das mensagens com `ACCESS_RECOVERY_MESSAGES` para todos os códigos).
- Backend D2/D3 não foi alterado: testes MySQL/unit entregues anteriormente não foram repetidos sem alteração material.
- CI no HEAD final: ver comentário da issue privada / PR #425.

## 4. Auditor independente (somente leitura)
Sem P0. P1-A (chave de idempotência não descartada após sucesso ⇒ falso sucesso em replay) e P1-B (atestação/textos sobrevivendo a mudança de estado) **corrigidos e retestados** (unit estático + navegador). P2 corrigidos: `cleanError` (código ao fim da mensagem), revogação sempre possível mesmo com inelegibilidade nova, reconsulta com o mesmo alvo, `name` na assinatura da chave, validação pelo alvo consultado, `skipToken` no lugar do placeholder. P2 em backlog: o 2º Owner não vê a referência registrada (a API não a devolve; ele a digita de fonte externa e o servidor compara); botão "Emitir convite" continua disponível após emitir (reemissão decidida pelo servidor).

## 5. Segurança e isolamento
Sem migrations, secrets, flags, envs ou permissões reais; org 1 não tocada; nenhum convite/e-mail real; nenhuma simulação de independência humana ou de atestação (a caixa nunca foi marcada pela automação).

## 6. Risco residual e NOT_VERIFIED
- A recuperação continua dependendo de **um segundo Owner humano real e independente**; sem ele a tela mostra indisponível por desenho.
- NOT_VERIFIED: fluxo com duas pessoas reais, e-mail real de convite, aceite do convite pelo administrador no navegador, homologação humana/visual (D5) e integração em staging (aguarda fim do congelamento da C2 e autorização específica).
