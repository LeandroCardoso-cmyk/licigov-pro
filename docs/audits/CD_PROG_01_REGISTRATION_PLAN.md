# CD-PROG-01 — plano fechado de registro posterior da candidata da instrução da Contratação Direta

**Origem:** HOM-INTEGRATED-FAST-02-CLOSURE-01 (Escopo B), 17/12/2026. **Natureza:** roteiro técnico; nada aqui foi executado em staging.
**Estado atual da candidata:** existe no código, testada, **não registrada, não publicada, não vinculada, não aprovada**. Revisão jurídica: `PENDENTE_REVISAO_JURIDICA`.

> **Atualização HOM-INTEGRATED-FAST-02-CLOSURE-02:** a extensão do §3 (a)(b)(c) foi IMPLEMENTADA. O pacote passa a ser REGISTRÁVEL como nova
> revisão DRAFT **somente** na org 3 confirmada como homologação sintética autorizada no backend (§3). Capacidade implementada ≠ registro
> realizado: o registro em staging depende da execução canônica pelo executor humano autenticado (§5).

## 1. Pacote exato (pinos dourados, conferidos em `cd-prog-01-direct-instruction-fidelity.test.ts`)

| Campo | Valor |
|---|---|
| modelKey | `CD_INSTRUCAO_CONTRATACAO_DIRETA` |
| sourceLogicalVersion | `1.0.0-draft.dr01.cdp1` |
| catalogVersion | `contratacao-direta/1.0.0-draft.c3.dr01.cdp1` |
| documentKind / slug | `contr_direta` / `contratacao-direta` |
| semanticHash | `9a140bfb571ef932ca3064d9041cc59fc3cab8d0bf0f9d2035818822fbc4b4ce` |
| catalogSha256 (canônico) | `bb209dfd19d336eb09f38be4495cd74f5f1682076562c3f6430d263cf85bc912` |
| mappingSha256 (canônico) | `38e9b21b0a7058e3f9cdef39e934446bc8107e17cfdbde92c866f68a1d756fb5` |
| sourceSha256 (fonte congelada) | `873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2` (inalterada) |
| Linhagem | base `1.0.0-draft.dr01` (`1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62` = rev1 publicada na org3) + patch-set `CD-PROG-01/contratacao-direta` (`b2b7c660d6d2cf0c5fa3d4f56eded3a37c59deae20cbc79ce8bfac3a1e5a14ae`) |

Catálogo e variáveis obrigatórias idênticos aos da DR01 (só a versão do catálogo muda); 6 parágrafos alterados (4.1, 5.1, 5.2, 5.3, 7.1, 8.2).

## 2. Por que NÃO era registrável antes da CLOSURE-02 (limite do mecanismo anterior)

A ferramenta controlada (`scripts/register-model-candidate.ts` → `candidateRegistrationService`) só aceita pacotes da allowlist versionada
(`candidateRegistrationAllowlist.ts`), em dois modos — nenhum cobre este caso:

1. **`FIRST_REGISTRATION`** — recusa quando a identidade já tem revisões (`IDENTITY_UNIQUE_FIRST`). Na org3 a identidade
   `contr_direta/contratacao-direta` já tem a rev1 PUBLICADA (DR01).
2. **`REVISION_ON_EXISTING_IDENTITY`** — desenhado para a BLL 1.0.2: a natureza da identidade já segue o pino (`wantKind`), mas as mensagens
   e a consulta de vínculos estão fixas em `edital`, e `verifyCandidatePackage` exige `SAME_AST` e `SAME_MAPPING` em relação à base (a BLL
   1.0.2 muda só o catálogo). A CD-PROG-01 muda a AST por definição.
3. A allowlist **não tem dimensão de organização**: um pino novo tornaria o pacote registrável (por execução explícita da ferramenta) em
   qualquer órgão. O mandato veda ampliar a elegibilidade global; por isso **nenhum pino foi acrescentado** nesta entrega.

## 3. Operação mínima — IMPLEMENTADA na CLOSURE-02

Extensão delimitada do registro, sem schema/migration, sem preset/adoção/onboarding, sem tocar a rev1:

- **(a)** pino da allowlist para `CD_INSTRUCAO_CONTRATACAO_DIRETA@1.0.0-draft.dr01.cdp1` com os valores da §1, modo de revisão sobre identidade
  existente, `baseline = { semanticHash: 1856aad2…8c62, catalogSha256: c2eb833b…e51e }`, e **restrição explícita de organização** (campo novo
  `organizations: [3]` no pino, verificado no plano e na escrita) — separa o registro específico da elegibilidade global; **implementado com a
  confirmação adicional de destino `requiresSyntheticHomologation`** (regra canônica `server/config/homologation.ts`: ambiente não produtivo,
  id na configuração administrativa `HOMOLOGATION_DEMONSTRATIVE_ORG_IDS`, nunca a org 1, slug real `homologacao-sintetica`);
- **(b)** generalizar `REVISION_ON_EXISTING_IDENTITY` por `documentKind` do pino (vínculos consultados e mensagens) e, para pino com
  `lineage`, trocar `SAME_AST/SAME_MAPPING` pela verificação de linhagem já existente (`verifyAllowlistedPackage`: hash recalculado,
  catálogo/mapeamento canônicos, base exata = baseline publicada, patch-set pinado) — sem relaxar nada para a BLL;
- **(c)** testes: plano/escrita idempotentes em MySQL descartável, recusa fora da org3, recusa com baseline divergente, rev1 inalterada
  (hash, status PUBLISHED, binding) depois do registro, replay sem duplicar revisão.

## 4. Sequência posterior (cada etapa com seu próprio ator e autorização)

| # | Etapa | Ator | Observação |
|---|---|---|---|
| 1 | Aprovar e entregar §3 (código) | Owner autoriza; executor implementa | mandato próprio; CI 5/5 |
| 2 | `plan` da ferramenta na org3 (somente leitura) | executor, com autorização de leitura | confere pinos, baseline publicada, flag |
| 3 | Registro técnico: nova revisão **DRAFT** + procedência na identidade existente | operador humano da org3 / Owner com autorização de escrita em staging | idempotente; não aprova nem publica |
| 4 | Curadoria/readiness da revisão (prontidão, fidelidade) | executor (leitura) + revisão humana | não refazer a matriz dos 18 |
| 5 | Evidência jurídica, aprovação e publicação da revisão | **autoridade competente da org3** | ato institucional; nunca simulado pelo executor |
| 6 | Troca do vínculo `contr_direta` para a revisão exata | gestor da org3 | binding exato; rev1 permanece no histórico |
| 7 | Recompor a minuta da CD01 (r2) pela rota comum | operador da org3 | `[REVISAR]` esperados onde não há registro |
| 8 | Exportação PDF/DOCX da minuta r2 para inspeção | operador | exportar ≠ emitir |

A rev1 publicada (`1856aad2…`) e a minuta r1 da CD01 permanecem intactas em todas as etapas. Emissão, parecer e ratificação continuam
fora deste roteiro.

## 5. Execução canônica do registro técnico DRAFT (executor humano autenticado)

Pré-requisitos verificados pela própria ferramenta (o `plan` falha fechado se algum faltar): pino na allowlist; destino org 3 confirmado como
homologação sintética autorizada (configuração administrativa e slug real); flag `FF_INSTITUTIONAL_TEMPLATES_V1` ligada na org 3; identidade
`contr_direta/contratacao-direta` da org 3 com a rev1 `1856aad2…` PUBLICADA no catálogo `contratacao-direta/1.0.0-draft.c3.dr01`; nenhuma revisão
conflitante. A escrita refaz o plano dentro do lock; o vínculo ativo não é tocado.

Executar no ambiente com acesso legítimo ao banco de **staging** do projeto LiciGov Pro (ex.: shell do serviço no Railway, ambiente staging),
nunca com vínculo local de outro projeto. A confirmação de homologação sintética é calculada no PROCESSO da CLI: ele precisa ter
`APP_ENV` ≠ `production` e `HOMOLOGATION_DEMONSTRATIVE_ORG_IDS` contendo `3` (as mesmas variáveis do serviço de staging — por isso executar
no shell do próprio serviço); o slug real da org 3 é lido no banco e precisa ser `homologacao-sintetica`. Faltando qualquer um, o `plan`
recusa com `SYNTHETIC_HOMOLOGATION_DESTINATION` (nada é escrito).

```bash
# 1) PLANO — somente leitura (não precisa de credencial de executor)
pnpm tsx scripts/register-model-candidate.ts --organization-id=3 --identity-id=<id da identidade contr_direta/contratacao-direta da org 3> \
  --model-key=CD_INSTRUCAO_CONTRATACAO_DIRETA --package-version=1.0.0-draft.dr01.cdp1 \
  --expect-semantic-hash=9a140bfb571ef932ca3064d9041cc59fc3cab8d0bf0f9d2035818822fbc4b4ce \
  --expect-baseline-hash=1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62 \
  --expect-source-sha256=873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2 --json

# 2) EXECUÇÃO — só se o plano estiver APTO com ação REGISTER_DRAFT; executor = usuário AUTENTICADO, membro ativo da org 3 (papel ≥ operator)
CANDIDATE_EXECUTOR_EMAIL=<e-mail do executor> CANDIDATE_EXECUTOR_PASSWORD=<senha, só no terminal do executor> \
pnpm tsx scripts/register-model-candidate.ts --mode=execute ...(mesmos parâmetros)... --authority-file=authority.json \
  --confirm=REGISTER_CANDIDATE_DRAFT:3:<id da identidade>:9a140bfb571e --expect-database=<nome do banco de staging> --allow-production
```

`authority.json` (autoridade DECLARADA por quem executa, amarrada ao usuário autenticado; nunca preenchida por agente):
`{"decidedByName": "...", "decidedByRole": "...", "decidedAt": "AAAA-MM-DD", "basisReference": "...", "reason": "Registro técnico DRAFT da candidata CD-PROG-01 (não é aprovação)"}`.

Depois: repetir o `plan` (esperado: ação `NONE`, candidata `DRAFT`, procedência conferida, rev1 PUBLISHED, vínculo ativo na rev1).

