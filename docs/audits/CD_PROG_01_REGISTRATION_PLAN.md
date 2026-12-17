# CD-PROG-01 — plano fechado de registro posterior da candidata da instrução da Contratação Direta

**Origem:** HOM-INTEGRATED-FAST-02-CLOSURE-01 (Escopo B), 17/12/2026. **Natureza:** roteiro técnico; nada aqui foi executado em staging.
**Estado atual da candidata:** existe no código, testada, **não registrada, não publicada, não vinculada, não aprovada**. Revisão jurídica: `PENDENTE_REVISAO_JURIDICA`.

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

## 2. Por que ainda NÃO é registrável (limite concreto do mecanismo atual)

A ferramenta controlada (`scripts/register-model-candidate.ts` → `candidateRegistrationService`) só aceita pacotes da allowlist versionada
(`candidateRegistrationAllowlist.ts`), em dois modos — nenhum cobre este caso:

1. **`FIRST_REGISTRATION`** — recusa quando a identidade já tem revisões (`IDENTITY_UNIQUE_FIRST`). Na org3 a identidade
   `contr_direta/contratacao-direta` já tem a rev1 PUBLICADA (DR01).
2. **`REVISION_ON_EXISTING_IDENTITY`** — desenhado para a BLL 1.0.2: a natureza da identidade já segue o pino (`wantKind`), mas as mensagens
   e a consulta de vínculos estão fixas em `edital`, e `verifyCandidatePackage` exige `SAME_AST` e `SAME_MAPPING` em relação à base (a BLL
   1.0.2 muda só o catálogo). A CD-PROG-01 muda a AST por definição.
3. A allowlist **não tem dimensão de organização**: um pino novo tornaria o pacote registrável (por execução explícita da ferramenta) em
   qualquer órgão. O mandato veda ampliar a elegibilidade global; por isso **nenhum pino foi acrescentado** nesta entrega.

## 3. Operação mínima a aprovar separadamente (mandato próprio)

Extensão delimitada do registro, sem schema/migration, sem preset/adoção/onboarding, sem tocar a rev1:

- **(a)** pino da allowlist para `CD_INSTRUCAO_CONTRATACAO_DIRETA@1.0.0-draft.dr01.cdp1` com os valores da §1, modo de revisão sobre identidade
  existente, `baseline = { semanticHash: 1856aad2…8c62, catalogSha256: c2eb833b…e51e }`, e **restrição explícita de organização** (campo novo
  `organizations: [3]` no pino, verificado no plano e na escrita) — separa o registro específico da elegibilidade global;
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
