#!/usr/bin/env bash
# Runs the RLS/security test suite against a THROWAWAY local Postgres (never production).
# Usage: PGURL=postgres://postgres@localhost:5432/postgres npm run test:db
set -euo pipefail
PGURL="${PGURL:?set PGURL to a disposable Postgres superuser connection}"
DIR="$(cd "$(dirname "$0")" && pwd)"
psql "$PGURL" -q -c "drop database if exists hs_test" -c "create database hs_test"
T="${PGURL%/*}/hs_test"
psql "$T" -q -f "$DIR/00_supabase_stubs.sql" 2>/dev/null
for f in "$DIR"/../migrations/2026121700000{1,2,3}_*.sql; do psql "$T" -q -v ON_ERROR_STOP=1 -f "$f"; done
sed -e '/create extension/d' "$DIR"/../migrations/20261217000004_jobs_and_push.sql | psql "$T" -q >/dev/null
psql "$T" -q -f "$DIR/01_rls_security_test.sql" 2>&1 | grep -E "PASS|FAIL|ERROR|PASSED"
