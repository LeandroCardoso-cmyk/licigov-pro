#!/usr/bin/env bash
# Seleção FAIL-CLOSED do ambiente de banco (produção × staging) para os workflows operacionais
# (db-backup.yml, schema-audit.yml). Testado em server/__tests__/unit/db-target-select.test.ts.
#
# SEC-AUD-2026-10 — por que existe: os secrets dos workflows são do repositório (sem GitHub Environment) e o
# backup agendado aponta para PRODUÇÃO. Ensaiar em staging trocando BACKUP_DATABASE_URL/AUDIT_DATABASE_URL
# deixaria o agendamento de produção apontado para staging (ou o inverso). Aqui cada ambiente tem secrets
# com NOME próprio e não existe fallback entre eles:
#   - produção: BACKUP_DATABASE_URL, BACKUP_ENCRYPTION_KEY, BACKUP_DB_SSL_CA, AUDIT_DATABASE_URL,
#               AUDIT_DB_SSL_CA, RESTORE_TARGET_URL  (nomes atuais, valores intactos), RESTORE_DB_SSL_CA (CA do
#               DESTINO do drill, nova);
#   - staging:  STAGING_<mesmo nome>.
# O workflow entrega os candidatos como PRODUCTION_<nome> e STAGING_<nome>; este script escolhe UM conjunto,
# exporta-o com o nome canônico (<nome>), apaga os demais candidatos e só então executa o comando.
#
# Regras (qualquer violação ⇒ exit 1 ANTES de conectar; nenhum valor é impresso):
#   1. evento `schedule` ⇒ sempre produção (um input diferente é erro);
#   2. `workflow_dispatch` ⇒ DB_TARGET_INPUT obrigatório e exatamente `production` ou `staging`;
#   3. qualquer outro evento ou execução fora do Actions ⇒ erro;
#   4. secrets obrigatórios do alvo ausentes ⇒ erro (staging NUNCA cai para o secret de produção);
#   5. staging no mesmo host:porta de produção, ou com a mesma chave de cifra ⇒ erro;
#   6. drill: destino ≠ origem (host:porta), destino ≠ banco do outro ambiente e nome do banco de destino
#      identificado como descartável (`licigov_restore_drill*`);
#   7. drill: CA do DESTINO (RESTORE_DB_SSL_CA) obrigatória nos dois ambientes, sem fallback para a CA da origem
#      (BACKUP_DB_SSL_CA) nem para a do outro ambiente; CA do destino idêntica à da origem ⇒ erro (instâncias
#      distintas têm CAs autogeradas distintas — igualdade indica secret trocado).
#
#   8. rehearsal (ensaio de migrations no destino do drill, PROD-DATA-GATE-01): as MESMAS regras 6–7 do drill, sem a
#      chave de cifra (o ensaio não lê o dump) — nunca aponta para a origem nem para o outro ambiente.
#   9. drill e rehearsal (PROD-DATA-GATE-02): secret REHEARSAL_FORBIDDEN_SERVER_UUIDS com exatamente 2 UUIDs válidos
#      e distintos (produção e staging), mascarados um a um no Actions e repassados normalizados ao comando.
#
# Uso: bash scripts/ops/select-db-target.sh <backup|audit|drill|rehearsal> -- <comando> [args…]
# Saída não sensível: GITHUB_OUTPUT ← target=<production|staging>; variável DB_TARGET no comando.
set -Eeuo pipefail

fail() { echo "❌ $*" >&2; exit 1; }

# mysql://user:senha@host[:porta]/banco[?…] → "host:porta" (minúsculo) e banco. Usa o ÚLTIMO '@'.
endpoint_of() {
  local rest="${1##*@}" hostport host port
  hostport="${rest%%/*}"; host="${hostport%%:*}"; port="3306"
  [ "$hostport" = "$host" ] || port="${hostport#*:}"
  printf '%s:%s' "$(printf '%s' "$host" | tr '[:upper:]' '[:lower:]')" "$port"
}
database_of() {
  local rest="${1##*@}" db
  db="${rest#*/}"; db="${db%%\?*}"
  [ "$db" != "$rest" ] || db=""
  printf '%s' "$db"
}

KIND="${1:-}"; shift || true
[ "${1:-}" = "--" ] || fail "Uso: select-db-target.sh <backup|audit|drill|rehearsal> -- <comando>"
shift
[ "$#" -gt 0 ] || fail "Comando ausente."

case "$KIND" in
  backup) REQUIRED=(BACKUP_DATABASE_URL BACKUP_ENCRYPTION_KEY); OPTIONAL=(BACKUP_DB_SSL_CA) ;;
  audit)  REQUIRED=(AUDIT_DATABASE_URL AUDIT_DB_SSL_CA); OPTIONAL=() ;;
  drill)  REQUIRED=(BACKUP_DATABASE_URL BACKUP_ENCRYPTION_KEY RESTORE_TARGET_URL RESTORE_DB_SSL_CA); OPTIONAL=() ;;
  rehearsal) REQUIRED=(BACKUP_DATABASE_URL RESTORE_TARGET_URL RESTORE_DB_SSL_CA); OPTIONAL=() ;;
  *) fail "Tipo desconhecido: '$KIND' (esperado backup|audit|drill|rehearsal)." ;;
esac

EVENT="${GITHUB_EVENT_NAME:-}"
INPUT="${DB_TARGET_INPUT:-}"
# Drill e ensaio escrevem num destino: só por disparo manual explícito (o agendamento nunca os executa).
case "$KIND:$EVENT" in
  drill:schedule|rehearsal:schedule) fail "Tipo '$KIND' só por workflow_dispatch (nunca agendado)." ;;
esac
case "$EVENT" in
  schedule)
    [ -z "$INPUT" ] || [ "$INPUT" = "production" ] || fail "Execução agendada é sempre produção (input '$INPUT' recusado)."
    TARGET="production" ;;
  workflow_dispatch)
    case "$INPUT" in
      production|staging) TARGET="$INPUT" ;;
      *) fail "Informe o ambiente (input target = production | staging); valor ausente ou ambíguo." ;;
    esac ;;
  *) fail "Evento '${EVENT:-<nenhum>}' não suportado (só schedule e workflow_dispatch)." ;;
esac

if [ "$TARGET" = "staging" ]; then
  # Staging sem CA não tem legado a preservar: exige VERIFY_CA desde o primeiro run.
  [ "$KIND" != "backup" ] || REQUIRED+=(BACKUP_DB_SSL_CA)
  OPTIONAL=()
fi
PREFIX="$(printf '%s' "$TARGET" | tr '[:lower:]' '[:upper:]')_"
OTHER_PREFIX="PRODUCTION_"; [ "$TARGET" = "production" ] && OTHER_PREFIX="STAGING_"

declare -A CHOSEN=()
for name in "${REQUIRED[@]}"; do
  src="${PREFIX}${name}"
  [ -n "${!src:-}" ] || fail "Secret obrigatório ausente para ${TARGET}: ${PREFIX#PRODUCTION_}${name} (sem fallback para outro ambiente)."
  CHOSEN[$name]="${!src}"
done
for name in "${OPTIONAL[@]}"; do
  src="${PREFIX}${name}"
  CHOSEN[$name]="${!src:-}"
done

# Guardas de separação entre ambientes (comparação local; nada é impresso).
if [ "$TARGET" = "staging" ]; then
  for name in BACKUP_DATABASE_URL AUDIT_DATABASE_URL; do
    [ -n "${CHOSEN[$name]:-}" ] || continue
    prod="PRODUCTION_${name}"
    if [ -n "${!prod:-}" ] && [ "$(endpoint_of "${CHOSEN[$name]}")" = "$(endpoint_of "${!prod}")" ]; then
      fail "STAGING_${name} aponta para o mesmo host:porta de produção — recusado."
    fi
  done
  if [ -n "${CHOSEN[BACKUP_ENCRYPTION_KEY]:-}" ] && [ -n "${PRODUCTION_BACKUP_ENCRYPTION_KEY:-}" ] \
     && [ "${CHOSEN[BACKUP_ENCRYPTION_KEY]}" = "${PRODUCTION_BACKUP_ENCRYPTION_KEY}" ]; then
    fail "STAGING_BACKUP_ENCRYPTION_KEY igual à chave de produção — use uma chave própria de staging."
  fi
fi

if [ "$KIND" = "drill" ] || [ "$KIND" = "rehearsal" ]; then
  tgt="${CHOSEN[RESTORE_TARGET_URL]}"
  [ "$(endpoint_of "$tgt")" != "$(endpoint_of "${CHOSEN[BACKUP_DATABASE_URL]}")" ] \
    || fail "Destino do drill no mesmo host:porta da origem — recusado."
  other="${OTHER_PREFIX}BACKUP_DATABASE_URL"
  if [ -n "${!other:-}" ] && [ "$(endpoint_of "$tgt")" = "$(endpoint_of "${!other}")" ]; then
    fail "Destino do drill no mesmo host:porta do banco do outro ambiente — recusado."
  fi
  case "$(database_of "$tgt")" in
    licigov_restore_drill|licigov_restore_drill_*) : ;;
    *) fail "Destino do drill não identificado como descartável: o banco precisa se chamar licigov_restore_drill[_sufixo]." ;;
  esac
  src_ca="${PREFIX}BACKUP_DB_SSL_CA"
  if [ -n "${!src_ca:-}" ] && [ "${CHOSEN[RESTORE_DB_SSL_CA]}" = "${!src_ca}" ]; then
    fail "${PREFIX#PRODUCTION_}RESTORE_DB_SSL_CA igual à CA da ORIGEM — informe a CA da instância de destino."
  fi
  # PROD-DATA-GATE-02 (SEG-02): identidade dos servidores PROIBIDOS (@@server_uuid de produção e de staging) vem só
  # do secret REHEARSAL_FORBIDDEN_SERVER_UUIDS — nunca de input público. Exatamente 2 UUIDs válidos e distintos; o
  # drill e o ensaio recusam um destino com qualquer um deles ANTES de decifrar/importar/DDL. Nenhum valor é impresso;
  # no GitHub Actions cada UUID é mascarado individualmente (a máscara do secret inteiro não cobre as partes).
  raw_uuids="${REHEARSAL_FORBIDDEN_SERVER_UUIDS:-}"
  [ -n "$raw_uuids" ] || fail "Secret REHEARSAL_FORBIDDEN_SERVER_UUIDS ausente (@@server_uuid de produção e de staging) — drill/ensaio recusados."
  IFS=', ' read -r -a uuid_list <<< "$(printf '%s' "$raw_uuids" | tr '\r\n\t' '   ')"
  declare -A uuid_seen=()
  norm_uuids=()
  for u in "${uuid_list[@]}"; do
    [ -n "$u" ] || continue
    # Só tokens com cara de identificador (≥ 8): uma máscara curta apagaria trechos legítimos do log.
    if [ "${GITHUB_ACTIONS:-}" = "true" ] && [ "${#u}" -ge 8 ]; then
      echo "::add-mask::$u"
      echo "::add-mask::$(printf '%s' "$u" | tr '[:upper:]' '[:lower:]')"
      echo "::add-mask::$(printf '%s' "$u" | tr '[:lower:]' '[:upper:]')"
    fi
    lu="$(printf '%s' "$u" | tr '[:upper:]' '[:lower:]')"
    [[ "$lu" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] \
      || fail "REHEARSAL_FORBIDDEN_SERVER_UUIDS contém valor que não é UUID — recusado."
    [ -z "${uuid_seen[$lu]:-}" ] || fail "REHEARSAL_FORBIDDEN_SERVER_UUIDS com UUID repetido — informe os 2 servidores distintos (produção e staging)."
    uuid_seen[$lu]=1
    norm_uuids+=("$lu")
  done
  [ "${#norm_uuids[@]}" -eq 2 ] \
    || fail "REHEARSAL_FORBIDDEN_SERVER_UUIDS precisa de exatamente 2 UUIDs (produção e staging); recebidos ${#norm_uuids[@]}."
  CHOSEN[REHEARSAL_FORBIDDEN_SERVER_UUIDS]="${norm_uuids[0]},${norm_uuids[1]}"
fi

# Remove TODOS os candidatos (dos dois ambientes) antes de executar o comando.
for v in $(compgen -e); do
  case "$v" in PRODUCTION_*|STAGING_*) unset "$v" ;; esac
done
unset DB_TARGET_INPUT
case "$KIND" in drill|rehearsal) : ;; *) unset REHEARSAL_FORBIDDEN_SERVER_UUIDS ;; esac
for name in "${!CHOSEN[@]}"; do
  export "$name=${CHOSEN[$name]}"
done
# O ensaio só precisava da origem para a comparação acima: ela não chega ao comando (menor privilégio).
[ "$KIND" != "rehearsal" ] || unset BACKUP_DATABASE_URL
export DB_TARGET="$TARGET"
[ -z "${GITHUB_OUTPUT:-}" ] || echo "target=$TARGET" >> "$GITHUB_OUTPUT"
echo "🎯 Alvo: ${TARGET} (evento ${EVENT}; tipo ${KIND})." >&2
exec "$@"
