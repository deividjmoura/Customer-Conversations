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
  releases the validated `connection_id`/`phone` for a tenant's own
  conversation and rejects another tenant's conversation with
  `conversation_not_found`, preventing cross-tenant sends.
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

Requirements: a local PostgreSQL (any recent version) reachable with a superuser
connection. The audit recreates the database from scratch.

1. Start a disposable PostgreSQL (example using the same embedded-postgres used
   during the audit):

   ```bash
   # one-time: create the database
   createdb -h 127.0.0.1 -p 55432 cc_audit
   ```

2. Apply the repository migrations in order, plus Supabase stubs for the
   `auth` schema (`auth.users`, `auth.uid()`, `auth.role()`, `auth.jwt()`) and
   the `storage` schema (`storage.buckets`, `storage.objects`,
   `storage.foldername()`) that the migrations reference. See the setup script
   used during the audit for the exact stub definitions.

3. Create the fixture and run the audit:

   ```bash
   FIXTURE="$(node supabase/rls-audit/fixture.mjs)" \
     node supabase/rls-audit/rls_audit.mjs
   ```

The scripts connect to `127.0.0.1:55432`, database `cc_audit`, user `user`.
Adjust the `HOST`/`PORT`/`USER`/`DB` constants at the top of `rls_audit.mjs` if
your local PostgreSQL uses different values.

## Result (2026-12-02)

- PostgreSQL 19.0.0-beta.20 (embedded, local, disposable)
- Migrations applied: 0001–0028 (all 28), plus auth/storage stubs
- Audit: **37 passed, 0 failed**

No cross-tenant isolation failure was found. The audit confirmed that RLS
policies, `SECURITY DEFINER`/`SECURITY INVOKER` choices, `search_path` settings,
grants/revokes and the `private.current_org_id()` helper together prevent
cross-tenant reads, writes, privileged RPC misuse and UUID tampering.

## Limitations

- The `auth.uid()`/`auth.role()` stubs simulate Supabase JWT claims via
  `set_config('request.jwt.claims', ...)`; they are not the real Supabase auth
  layer, but they exercise the same policy expressions.
- The audit is a static + behavioral check of the migrations and policies; it
  does not test real WhatsApp session/credential operations.
