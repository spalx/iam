#!/bin/bash
# Runs Postgres, and gives its exporter a read-only role and query statistics, on a new database and on one with data.
set -uo pipefail

provision() {
  # Only the final server listens on TCP; the one initdb runs on a new volume listens on its socket only.
  until pg_isready -q -h 127.0.0.1 -U "$POSTGRES_USER" -d "$POSTGRES_DB"; do
    sleep 2
  done
  # \getenv reads the password from the environment, so it never appears in a process's arguments.
  if psql -q -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" >/dev/null <<'SQL'
\getenv metrics_password DB_METRICS_PASSWORD
SELECT 'CREATE ROLE metrics LOGIN' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'metrics') \gexec
ALTER ROLE metrics WITH LOGIN PASSWORD :'metrics_password';
GRANT pg_monitor TO metrics;
CREATE EXTENSION IF NOT EXISTS pg_stat_statements;
SQL
  then
    echo "[db-start] the metrics role and query statistics are ready"
  else
    echo "[db-start] could not set up the metrics role; the database itself is unaffected"
  fi
}

provision &

# The stock entrypoint, as PID 1, so Postgres receives the container's stop signal.
exec docker-entrypoint.sh "$@"
