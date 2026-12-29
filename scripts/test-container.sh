#!/usr/bin/env bash
# All accounts, keys and data below are synthetic and confined to an isolated network.
set -euo pipefail
image=${1:?Accounting image required}
suffix="$$-$RANDOM"
network="accounting-test-$suffix"
db="$network-db"
app="$network-app"
restore_app="$network-restore"
original_app="$app"
trap 'docker rm -f "$original_app" "$restore_app" "$db" >/dev/null 2>&1 || true; docker network rm "$network" >/dev/null 2>&1 || true' EXIT
docker network create --internal "$network" >/dev/null
docker run -d --name "$db" --network "$network" \
  -e POSTGRES_USER=fixture_admin -e POSTGRES_DB=postgres \
  -e POSTGRES_PASSWORD=fixture_admin_only postgres:17.12-bookworm >/dev/null
for _ in $(seq 1 60); do
  if docker exec "$db" pg_isready -U fixture_admin -d postgres >/dev/null 2>&1; then break; fi
  sleep 1
done
docker exec "$db" pg_isready -U fixture_admin -d postgres >/dev/null
docker exec "$db" psql -v ON_ERROR_STOP=1 -U fixture_admin -d postgres -c "CREATE ROLE accounting LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD 'fixture_only'" >/dev/null
docker exec "$db" createdb -U fixture_admin -O accounting accounting_test
docker run -d --name "$app" --network "$network" --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  -e "ACCOUNTING_DATABASE_URL=postgres://accounting:fixture_only@$db:5432/accounting_test?sslmode=disable" \
  -e ACCOUNTING_SECRET_KEY=fixture-only-key-at-least-32-characters \
  -e ACCOUNTING_AUTH_EMAIL_VERIFICATION_REQUIRED=false \
  -e ACCOUNTING_AUTH_SESSION_COOKIE_SECURE=false "$image" >/dev/null
request() { docker exec "$app" curl --silent --show-error "$@"; }
wait_ready() {
  for _ in $(seq 1 60); do
    if request --fail http://127.0.0.1:8080/readyz >/tmp/accounting-ready-$suffix 2>/dev/null; then
      if grep -q '"database":"ok"' /tmp/accounting-ready-$suffix; then
        rm -f /tmp/accounting-ready-$suffix
        return
      fi
    fi
    sleep 1
  done
  rm -f /tmp/accounting-ready-$suffix
  return 1
}
wait_ready
test "$(docker exec "$app" id -u)" = 10001
request --fail http://127.0.0.1:8080/healthz | grep -q '"status":"ok"'
request --fail http://127.0.0.1:8080/ | grep -q 'Accounting'
request --fail -H "Accept: text/html" http://127.0.0.1:8080/home | grep -q 'Accounting'
asset=$(request --fail http://127.0.0.1:8080/ | sed -n 's/.*src="\(\/assets\/[^"]*\)".*/\1/p')
test -n "$asset"
request --fail "http://127.0.0.1:8080$asset" >/dev/null
test "$(request -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/assets/missing.js)" = 404
test "$(request -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/books)" = 404
test "$(request -o /dev/null -w '%{http_code}' http://127.0.0.1:8080/api/v1/books)" = 401
payload='{"email":"container-fixture@example.test","password":"synthetic fixture passphrase"}'
test "$(request -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$payload" http://127.0.0.1:8080/api/v1/auth/register)" = 201
test "$(request -c /tmp/fixture-cookie -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$payload" http://127.0.0.1:8080/api/v1/auth/login)" = 200
test "$(request -b /tmp/fixture-cookie -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d '{"name":"Synthetic release ledger","reportingCurrency":"CAD"}' http://127.0.0.1:8080/api/v1/books)" = 201
request --fail -b /tmp/fixture-cookie http://127.0.0.1:8080/api/v1/books | grep -q 'Synthetic release ledger'
docker restart "$app" >/dev/null
wait_ready
test "$(request -c /tmp/fixture-cookie -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$payload" http://127.0.0.1:8080/api/v1/auth/login)" = 200
request --fail -b /tmp/fixture-cookie http://127.0.0.1:8080/api/v1/books | grep -q 'Synthetic release ledger'
# Exercise isolated same-version recovery, not merely the database dump exit code.
docker stop "$app" >/dev/null
docker exec "$db" createdb -U fixture_admin -O accounting accounting_restored
docker exec "$db" bash -e -o pipefail -c 'pg_dump -U accounting -Fc accounting_test | pg_restore --exit-on-error -U accounting -d accounting_restored'
docker run -d --name "$restore_app" --network "$network" --read-only --tmpfs /tmp \
  --cap-drop ALL --security-opt no-new-privileges \
  -e "ACCOUNTING_DATABASE_URL=postgres://accounting:fixture_only@$db:5432/accounting_restored?sslmode=disable" \
  -e ACCOUNTING_SECRET_KEY=fixture-only-key-at-least-32-characters \
  -e ACCOUNTING_AUTH_EMAIL_VERIFICATION_REQUIRED=false \
  -e ACCOUNTING_AUTH_SESSION_COOKIE_SECURE=false "$image" >/dev/null
app="$restore_app"
wait_ready
test "$(request -c /tmp/fixture-cookie -o /dev/null -w '%{http_code}' -H 'Content-Type: application/json' -d "$payload" http://127.0.0.1:8080/api/v1/auth/login)" = 200
request --fail -b /tmp/fixture-cookie http://127.0.0.1:8080/api/v1/books | grep -q 'Synthetic release ledger'
printf 'Container acceptance passed: nonroot, read-only runtime, SPA, auth boundary, SQL readiness, restart persistence and isolated native recovery.\n'
