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
  `organizations: [3]` no pino, verificado no plano e na escrita) — separa o registro específico da elegibilidade global. **Destino EXATO
  (CD-PROG-01-REGISTRATION-DESTINATION-FIX):** o pino declara `destination = { appEnv: "staging", organizationId: 3, organizationSlug:
  "prefeitura-sintetica-homologacao-02", identityId: "ti1009c499134b713c1e84", baselineRevisionId: "tr6174c300fd21ae2d3608" }`, conferido
  contra fontes AUTORITATIVAS (ambiente do processo, slug real e revisão PUBLICADA lidos no banco) no plano e dentro do lock da escrita; pino de
  revisão com linhagem sem destino ⇒ recusa. A versão anterior acoplava indevidamente o destino à política M8 de valores demonstrativos
  (`server/config/homologation.ts`), que é outro ato: a M8 **não** participa do registro e continua inalterada (recusa a org 3 no staging);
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

Destino confirmado por leitura no staging (17/12/2026, shell SSH do serviço): banco `railway`, `APP_ENV=staging`, org 3 "Prefeitura Sintética —
Homologação 02" com slug real `prefeitura-sintetica-homologacao-02`, flag `FF_INSTITUTIONAL_TEMPLATES_V1` ligada, identidade única
`contr_direta/contratacao-direta` = `ti1009c499134b713c1e84`, rev1 `tr6174c300fd21ae2d3608` PUBLISHED (`1856aad2…`, catálogo
`contratacao-direta/1.0.0-draft.c3.dr01`) e vínculo ativo `tb4e7afb6bb238228f6b4f` pinado nela. Nenhuma revisão CD-PROG-01 existia.

**Depois do deploy desta correção, reabrir o SSH** (o contêiner anterior pode não ser o ativo) e revalidar tudo antes do PLAN:

```bash
railway ssh --project 893a1317-51ad-4b18-9d9a-f6e579e09351 --environment e7cc21d0-22a8-4844-a29b-81ee1221e0d0 --service 2d497607-3208-4996-9295-0f919b6a93bd
cd /app
```

### 5.1 Revalidação (somente leitura) — destino do registro, com a política M8 só como informação

```bash
pnpm -s tsx -e '
import { createTemplateWorkflowPorts } from "./server/services/institutionalTemplates/integration";
import { getDb } from "./server/db/connection";
import { getOrganizationById } from "./server/db/organizations";
import { findRegistrationPin, registrationDestinationChecks } from "./server/domain/institutionalTemplates/candidateRegistrationAllowlist";
import { registrationAppEnv } from "./server/services/institutionalTemplates/registrationEnvironment";
import { HOMOLOGATION_CONFIG, homologationDemonstrativeAllowed } from "./server/config/homologation";
import { isFeatureEnabled } from "./server/services/featureFlagService";
import { sql } from "drizzle-orm";
(async () => {
  const db = await getDb(); if (!db) throw new Error("banco indisponível");
  const [r] = (await db.execute(sql`SELECT DATABASE() AS d`)) as unknown as [Array<{ d: string }>];
  const org = await getOrganizationById(3);
  const p = createTemplateWorkflowPorts();
  const pin = findRegistrationPin("CD_INSTRUCAO_CONTRATACAO_DIRETA", "1.0.0-draft.dr01.cdp1")!;
  const identityId = pin.destination!.identityId;
  const revs = await p.repository.listRevisions(3, identityId);
  const base = revs.find((x) => x.status === "PUBLISHED" && x.semanticHash === pin.baseline!.semanticHash) ?? null;
  const binds = (await p.repository.listBindings(3, { documentKind: "contr_direta", activeOnly: true })).filter((b) => b.identityId === identityId);
  const dest = registrationDestinationChecks(pin, 3, { appEnv: registrationAppEnv(), organizationSlug: org?.slug ?? null, identityId, baselineRevisionId: base?.id ?? null });
  console.log(JSON.stringify({
    database: r?.[0]?.d, appEnv: registrationAppEnv(), org3: org ? { id: org.id, nome: org.nome, slug: org.slug } : null,
    flagInstitutionalTemplates: await isFeatureEnabled("FF_INSTITUTIONAL_TEMPLATES_V1", 3),
    registrationDestination: { ok: dest.every((c) => c.ok), checks: dest.map((c) => `${c.ok ? "OK" : "FALHA"} ${c.id}`) },
    revisions: revs.map((x) => ({ id: x.id, revision: x.revision, status: x.status, semanticHash: x.semanticHash, catalog: x.variableCatalogVersion })),
    activeBindings: binds.map((b) => ({ id: b.id, pinnedRevisionId: b.pinnedRevisionId })),
    infoOnly_M8DemonstrativePrices: homologationDemonstrativeAllowed({ appEnv: HOMOLOGATION_CONFIG.appEnv, allowedOrgIds: HOMOLOGATION_CONFIG.allowedOrgIds, organization: org ? { id: org.id, slug: org.slug ?? null } : null }),
  }, null, 2));
  process.exit(0);
})().catch((e) => { console.error("ERRO:", e instanceof Error ? e.message : e); process.exit(2); });
'
```

Esperado:
- `registrationDestination.ok: true`, com todas as verificações `OK`;
- `flagInstitutionalTemplates: true`;
- `revisions` = só a rev1 `tr6174c300fd21ae2d3608` PUBLISHED `1856aad2…`;
- `activeBindings` = `tb4e7afb6bb238228f6b4f` → `tr6174c300fd21ae2d3608`;
- `infoOnly_M8DemonstrativePrices: false` é o esperado e **não** bloqueia o registro (é outra política).

Qualquer divergência ⇒ parar.

### 5.2 PLAN (somente leitura, sem credencial)

```bash
pnpm -s tsx scripts/register-model-candidate.ts --organization-id=3 --identity-id=ti1009c499134b713c1e84 \
  --model-key=CD_INSTRUCAO_CONTRATACAO_DIRETA --package-version=1.0.0-draft.dr01.cdp1 \
  --expect-semantic-hash=9a140bfb571ef932ca3064d9041cc59fc3cab8d0bf0f9d2035818822fbc4b4ce \
  --expect-baseline-hash=1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62 \
  --expect-source-sha256=873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2
```

Só seguir com `Ação planejada: REGISTER_DRAFT · plano APTO` e todas as verificações `[OK ]`.

### 5.3 Execução pessoal (credencial e autoridade digitadas por você; senha em campo oculto)

```bash
read -r -p "E-mail do executor (membro ativo da org 3): " CANDIDATE_EXECUTOR_EMAIL; export CANDIDATE_EXECUTOR_EMAIL
read -r -s -p "Senha (não aparece na tela): " CANDIDATE_EXECUTOR_PASSWORD; echo; export CANDIDATE_EXECUTOR_PASSWORD
read -r -p "Seu nome: " A_NAME; read -r -p "Seu cargo/função: " A_ROLE; read -r -p "Base da decisão (mandato/ato): " A_BASIS; export A_NAME A_ROLE A_BASIS
node -e 'require("fs").writeFileSync("/tmp/authority-cdp1.json", JSON.stringify({decidedByName: process.env.A_NAME, decidedByRole: process.env.A_ROLE, decidedAt: new Date().toISOString().slice(0,10), basisReference: process.env.A_BASIS, reason: "Registro técnico DRAFT da candidata CD-PROG-01 (não é aprovação, publicação nem vínculo)"}))'

pnpm -s tsx scripts/register-model-candidate.ts --mode=execute --organization-id=3 --identity-id=ti1009c499134b713c1e84 \
  --model-key=CD_INSTRUCAO_CONTRATACAO_DIRETA --package-version=1.0.0-draft.dr01.cdp1 \
  --expect-semantic-hash=9a140bfb571ef932ca3064d9041cc59fc3cab8d0bf0f9d2035818822fbc4b4ce \
  --expect-baseline-hash=1856aad26d7ab004952ae3d132a144a6ba86cc35c90eb5acae1182ed245e8c62 \
  --expect-source-sha256=873fab069548fc17ba3c4f3a38c55abda7c355f32009e62e83fd194293d760c2 \
  --authority-file=/tmp/authority-cdp1.json \
  --confirm=REGISTER_CANDIDATE_DRAFT:3:ti1009c499134b713c1e84:9a140bfb571e --expect-database=railway --allow-production

unset CANDIDATE_EXECUTOR_EMAIL CANDIDATE_EXECUTOR_PASSWORD A_NAME A_ROLE A_BASIS; rm -f /tmp/authority-cdp1.json
```

`--allow-production` é só o nome da guarda de decisão humana explícita (vale em qualquer ambiente). `--expect-database=railway` confere o
banco conectado, mas o Railway costuma usar o nome `railway` em todos os ambientes: quem prova que é o staging é o destino exato do pino
(`APP_ENV=staging` do processo + slug, identidade e revisão PUBLISHED lidos no banco, com ids exatos). Grava **somente** o DRAFT e a procedência. Se a saída for incerta, **não repetir**:
ir direto a 5.4.

### 5.4 Verificação canônica (somente leitura)

1. Repetir 5.2. Esperado: `Ação planejada: NONE`, candidata `DRAFT`, procedência conferida.
2. Repetir 5.1. Esperado:
   - `revisions` = rev1 `tr6174c300fd21ae2d3608` PUBLISHED (inalterada) + uma nova DRAFT `9a140bfb…` no catálogo `contratacao-direta/1.0.0-draft.c3.dr01.cdp1`;
   - `activeBindings` idêntico (`tb4e7afb6bb238228f6b4f` → `tr6174c300fd21ae2d3608`);
   - nenhuma revisão APPROVED ou PUBLISHED nova.
