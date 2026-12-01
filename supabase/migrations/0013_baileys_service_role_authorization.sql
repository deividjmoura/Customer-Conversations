-- Supabase secret API keys are gateway-authenticated and do not necessarily
-- populate request.jwt.claim.role. PostgREST still applies the database role
-- through SET ROLE, so authorize these RPCs using the active SQL role.
-- Preserve each function body and change only its authorization predicate.

do $migration$
declare
  v_signature text;
  v_definition text;
  v_old text := 'current_setting(''request.jwt.claim.role'', true)';
  v_new text := 'current_setting(''role'', true)';
begin
  foreach v_signature in array array[
    'public.ingest_baileys_message(uuid,text,text,text,text,text,text,text,timestamptz,text,text,bigint)',
    'public.set_baileys_connection_status(uuid,text)',
    'public.get_baileys_connection_identity(uuid)'
  ]
  loop
    v_definition := pg_get_functiondef(v_signature::regprocedure);
    if position(v_old in v_definition) = 0 then
      raise exception 'Expected authorization predicate not found in %', v_signature;
    end if;
    execute replace(v_definition, v_old, v_new);
  end loop;
end;
$migration$;

notify pgrst, 'reload schema';
