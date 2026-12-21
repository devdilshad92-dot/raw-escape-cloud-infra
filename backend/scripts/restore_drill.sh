#!/usr/bin/env bash
# A disposable PostgreSQL 16 drill. Never connects to the operator's database.
set -euo pipefail
cd "$(dirname "$0")/.."
export POSTGRES_PASSWORD
POSTGRES_PASSWORD=$(openssl rand -hex 24)
cid=$(docker run --rm -d --tmpfs /var/lib/postgresql/data -p 127.0.0.1::5432 \
  -e POSTGRES_PASSWORD -e POSTGRES_DB=drill_source postgres:16-alpine)
trap 'docker stop "$cid" >/dev/null' EXIT
port=$(docker port "$cid" 5432/tcp | cut -d: -f2)
for _ in {1..45}; do
  docker exec "$cid" pg_isready -h 127.0.0.1 -U postgres >/dev/null && break
  sleep 1
done
export APP_ENV=test DATABASE_URL="postgresql+asyncpg://postgres:$POSTGRES_PASSWORD@127.0.0.1:$port/drill_source"
.venv/bin/python -m alembic upgrade head
.venv/bin/python -m scripts.seed
docker exec "$cid" createdb -U postgres drill_restore
docker exec "$cid" pg_dump -U postgres -Fc drill_source |
  docker exec -i "$cid" pg_restore -U postgres --exit-on-error --single-transaction -d drill_restore
snapshot() {
  docker exec "$cid" psql -XAt -v ON_ERROR_STOP=1 -U postgres -d "$1" -c \
    "SELECT version_num FROM alembic_version ORDER BY 1;
     SELECT count(*) FROM trips;
     SELECT count(*) FROM batches;
     SELECT count(*) FROM pg_tables WHERE schemaname='public';"
}
expected=$(snapshot drill_source)
actual=$(snapshot drill_restore)
[[ "$expected" == "$actual" ]]
[[ $(sed -n '2p' <<<"$actual") -gt 0 ]]
echo "Restore verified (migration, trips, batches, public tables)"
echo "$actual"
