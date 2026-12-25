#!/usr/bin/env bash
# Database logins (Postgres and its pooler) are accepted only from addresses on
# the project's Supabase network restrictions list. Only the backup job signs in
# directly, from a different GitHub address on every run, so it lists its own
# address while it works and takes it off again:
#
#   database-access.sh open    accept this runner's address only
#   database-access.sh close   accept no address
#
# The website is not affected: it uses the HTTPS API, never a database login.
# Without SUPABASE_NETWORK_TOKEN nothing is read or changed. A failure is
# written to problems.txt, so the backup is still stored and the run then fails.
set -uo pipefail

mode="${1:-}"
if [ "$mode" != open ] && [ "$mode" != close ]; then
  echo "usage: $0 open|close" >&2
  exit 2
fi

if [ -z "${SUPABASE_NETWORK_TOKEN:-}" ]; then
  echo "::warning::Database logins are not limited to the backup's address: SUPABASE_NETWORK_TOKEN is not set in the backup environment (docs/RUNBOOK.md, 'Database login addresses')."
  exit 0
fi

folder="$RUNNER_TEMP/backup"
mkdir -p "$folder"
problem() {
  echo "::error::$1"
  echo "$1" >> "$folder/problems.txt"
  exit 0
}

api="https://api.supabase.com/v1/projects/${SUPABASE_PROJECT_REF}/network-restrictions"
# Documentation-only addresses (RFC 5737, RFC 3849) that no computer can use.
# An empty list would mean "every address", so closed is these two alone.
v4='"192.0.2.1/32"'
v6='"2001:db8::1/128"'

# The token goes to curl on stdin, never on a command line or into a file.
request() {
  printf 'header = "Authorization: Bearer %s"\n' "$SUPABASE_NETWORK_TOKEN" |
    curl --config - --silent --fail --proto '=https' --max-time 30 \
      --header 'Content-Type: application/json' "$@" 2> /dev/null
}

if [ "$mode" = open ]; then
  address=$(curl -4 --silent --fail --proto '=https' --max-time 10 --retry 3 \
    https://www.cloudflare.com/cdn-cgi/trace 2> /dev/null | sed -n 's/^ip=//p')
  if ! [[ "$address" =~ ^([0-9]{1,3}\.){3}[0-9]{1,3}$ ]]; then
    problem "database logins not opened for the backup (this runner's address could not be read)"
  fi
  v4="${v4},\"${address}/32\""
fi

body="{\"dbAllowedCidrs\":[${v4}],\"dbAllowedCidrsV6\":[${v6}]}"
# True only when Supabase reports exactly this list as in force.
applied() {
  node -e '
    const [answer, wanted] = process.argv.slice(1).map((text) => JSON.parse(text));
    const list = (config) =>
      JSON.stringify([config.dbAllowedCidrs, config.dbAllowedCidrsV6].map((part) => [...part].sort()));
    process.exit(answer.status === "applied" && list(answer.config) === list(wanted) ? 0 : 1);
  ' "$1" "$body" 2> /dev/null
}

for attempt in 1 2 3; do
  answer=$(request --request POST --data "$body" "$api/apply") && break
  answer=""
  [ "$attempt" = 3 ] || sleep "${RETRY_SECONDS:-10}"
done
[ -n "$answer" ] || problem "database login addresses not changed (${mode}: Supabase refused or did not answer)"

for ((try = 0; try < ${CONFIRM_TRIES:-12}; try++)); do
  if applied "$answer"; then
    echo "Database logins: ${mode}."
    exit 0
  fi
  sleep "${RETRY_SECONDS:-10}"
  answer=$(request "$api") || answer=""
done
problem "database login addresses not confirmed (${mode}: Supabase did not report the change as applied)"
