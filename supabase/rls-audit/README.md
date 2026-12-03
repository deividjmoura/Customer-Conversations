# RLS / Multi-tenant isolation audit (disposable local PostgreSQL)

This directory contains a reproducible, automated audit of the repository's
row-level security and multi-tenant isolation. It runs against a **disposable
local PostgreSQL** — never against remote Supabase or production.

## What it verifies

Two tenants (Org A / Org B) are created with users, sellers (active + inactive),
WhatsApp connections, customers, conversations, messages, notes, tags and quick
replies. The audit then checks, under the `authenticated` role (RLS enforced) and
the `service_role` (privileged RPCs):

- **Reads**: a tenant cannot read another tenant's conversations, customers,
  connections, notes, tags or quick replies.
- **Writes**: a tenant cannot update or delete another tenant's rows (RLS blocks
  or no-ops silently, leaving the row intact).
- **UUID tampering**: a tenant cannot insert a message into another tenant's
  conversation.
- **Scoped RPCs**: `list_conversation_messages`, `mark_conversation_read`,
  `update_conversation_workflow`, `create_customer_note`, `delete_customer_note`,
  `update_customer_note` and `list_customer_notes` all fail closed when called
  against another tenant's conversation/note.
- **A2 scoped send authorization** (`send_outbound_message`, migration 0028):
  returns only the validated `connection_id`/`phone` for the caller's own
  tenant; rejects another tenant's conversation and also a deliberately
  inconsistent row in which an Org A conversation references an Org B
  WhatsApp connection. Both failure cases return `conversation_not_found`.
- **Privileged Baileys RPCs** (`ingest_baileys_message_v2`,
  `set_baileys_connection_status`, `get_baileys_connection_identity`,
  `list_baileys_connections`) work for `service_role` and reject the
  `authenticated` role (`42501 not_authorized`).
- **`list_baileys_connections`** excludes inactive sellers (migration 0027).
- **`record_admin_access`** is fire-and-forget: it never blocks send/read and
  never records access to another tenant's conversation; it is not granted to
  `service_role`.
- **`private.current_org_id()`** resolves to the correct org for each tenant.
- **`anon`** cannot insert rows.

## Reproducing

The audit is intentionally isolated. Never point it at a Supabase URL, production
connection string or a database containing real customer data.

```bash
# Start a disposable PostgreSQL 16 database
docker run --rm --name cc-audit \
  -e POSTGRES_USER=user -e POSTGRES_PASSWORD=audit \
  -e POSTGRES_DB=cc_audit -p 55432:5432 -d postgres:16

# Wait until PostgreSQL is healthy, then create Supabase-compatible stubs
until docker exec cc-audit pg_isready -U user -d cc_audit; do sleep 1; done
export PGPASSWORD=audit
psql -h 127.0.0.1 -p 55432 -U user -d cc_audit \
  -v ON_ERROR_STOP=1 -f supabase/rls-audit/bootstrap.sql

# Install reproducible dependencies, including the locked audit-only pg driver
npm ci

# Apply all migrations in order to this empty, disposable database
for migration in supabase/migrations/*.sql; do
  echo "Applying $migration"
  psql -h 127.0.0.1 -p 55432 -U user -d cc_audit \
    -v ON_ERROR_STOP=1 -f "$migration"
done

# Recreate two tenants and execute the audit
export FIXTURE="$(node supabase/rls-audit/fixture.mjs)"
node supabase/rls-audit/rls_audit.mjs
node supabase/rls-audit/group-broadcast-audit.mjs
```

The fixture deliberately creates one inconsistent relationship that the
current schema's independent foreign keys allow: a conversation belonging to
Org A references a WhatsApp connection belonging to Org B. The scoped-send RPC
must reject it. The fixture deletes/recreates only rows inside `cc_audit`.

Scripts use `127.0.0.1:55432`, database `cc_audit`, user `user`; change the
constants at the top of `fixture.mjs` and `rls_audit.mjs` only when using another
disposable local PostgreSQL. `bootstrap.sql` provides the minimum `auth` and
`storage` schema stubs required by migrations; it does not emulate Supabase Auth.

## Result (2026-12-02)

- PostgreSQL 16.16 (GitHub Actions, disposable service container)
- Migrations applied: `0001`–`0028` (all 28 SQL files, including the demo seed only inside the empty disposable database), plus auth/storage stubs
- Audit: **38 passed, 0 failed**

No cross-tenant isolation failure was found. In particular, an Org A
conversation deliberately linked to an Org B WhatsApp connection was rejected
by `send_outbound_message` with the same generic not-found response used for
cross-tenant conversations. The audit also exercised RLS reads/writes,
privileged RPC grants, the `search_path` settings and
`private.current_org_id()` helper.

## Limitations

- The `auth.uid()`/`auth.role()` stubs simulate Supabase JWT claims via
  `set_config('request.jwt.claims', ...)`; they are not the real Supabase auth
  layer, but they exercise the same policy expressions.
- The audit is a static + behavioral check of the migrations and policies; it
  does not test real WhatsApp session/credential operations.

## Group/broadcast supplement (#78, 2026-12-03)

`group-broadcast-audit.mjs` adds behavioral coverage using the same disposable
PostgreSQL database and fixture. It executes inside a transaction and always
rolls back: same JID/external ID across two tenants, group vs. broadcast
identity, live/history/own-device unread counts, participant identity,
status rejection, media RPC v2 scoping by JID/connection, object-prefix
validation, inbox/message RLS and privileged RPC grants. These checks exercise
real SQL, not string matching in migration files.

This is **not** acceptance evidence for a production migration, Railway deploy,
or a real WhatsApp group/broadcast test. Those operational criteria of #78
remain unverified until an operator records them in the issue.
