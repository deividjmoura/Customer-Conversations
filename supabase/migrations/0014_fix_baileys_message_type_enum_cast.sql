-- Repair existing installations where 0011 created the RPC before the enum cast
-- was added to the historical migration. Safe on fresh installs too.
do $migration$
declare
  v_signature text := 'public.ingest_baileys_message(uuid,text,text,text,text,text,text,text,timestamptz,text,text,bigint)';
  v_definition text;
  v_old text := 'p_message_type, nullif(left(coalesce(p_content';
  v_new text := 'p_message_type::public.message_type, nullif(left(coalesce(p_content';
begin
  v_definition := pg_get_functiondef(v_signature::regprocedure);
  if position(v_new in v_definition) > 0 then
    return;
  end if;
  if position(v_old in v_definition) = 0 then
    raise exception 'Expected message_type assignment not found in %', v_signature;
  end if;
  execute replace(v_definition, v_old, v_new);
end;
$migration$;

notify pgrst, 'reload schema';
