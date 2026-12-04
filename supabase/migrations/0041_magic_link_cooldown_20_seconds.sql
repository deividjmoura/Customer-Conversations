-- Reduz o intervalo mínimo de reenvio do link mágico para 20 segundos.
-- Mantém os limites de 5 envios por e-mail e 12 por IP em 15 minutos.
begin;

create or replace function public.consume_auth_rate_limit(
  p_email_key text,
  p_ip_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := pg_catalog.clock_timestamp();
  v_email_cooldown_sec constant integer := 20;
  v_email_window_sec constant integer := 900;
  v_email_max_req constant integer := 5;
  v_ip_window_sec constant integer := 900;
  v_ip_max_req constant integer := 12;
  v_email_row private.auth_rate_limits%rowtype;
  v_ip_row private.auth_rate_limits%rowtype;
  v_has_email boolean := false;
  v_has_ip boolean := false;
  v_elapsed_sec numeric;
  v_retry_sec integer;
  v_live_buckets integer;
begin
  if coalesce(pg_catalog.current_setting('role', true), '') <> 'service_role' then
    raise exception 'not_authorized' using errcode = '42501';
  end if;

  if p_email_key is null or p_email_key !~ '^email:[0-9a-f]{64}$' then
    raise exception 'invalid_rate_limit_key' using errcode = '22023';
  end if;

  if p_ip_key is not null and p_ip_key !~ '^ip:[0-9a-f]{64}$' then
    raise exception 'invalid_rate_limit_key' using errcode = '22023';
  end if;

  -- Ordem determinística (email:* antes de ip:*) elimina qualquer possibilidade
  -- de deadlock e serializa chamadas concorrentes entre múltiplas instâncias,
  -- inclusive quando o registro ainda não existe na tabela.
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtext('cc_auth_rl_v1'),
    pg_catalog.hashtext(p_email_key)
  );
  if p_ip_key is not null then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext('cc_auth_rl_v1'),
      pg_catalog.hashtext(p_ip_key)
    );
  end if;

  -- Limpeza oportunista limitada de janelas vencidas.
  delete from private.auth_rate_limits r
  where r.ctid in (
    select s.ctid
    from private.auth_rate_limits s
    where s.expires_at <= v_now
    limit 128
  );

  -- Avalia janela e cooldown por e-mail antes de incrementar contadores.
  select * into v_email_row
  from private.auth_rate_limits r
  where r.bucket_key = p_email_key
  for update;

  if found and v_email_row.expires_at > v_now then
    v_has_email := true;
    v_elapsed_sec := extract(epoch from (v_now - v_email_row.last_request_at));
    if v_elapsed_sec < v_email_cooldown_sec then
      v_retry_sec := greatest(
        1,
        pg_catalog.ceil(v_email_cooldown_sec - v_elapsed_sec)::integer
      );
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'email_cooldown',
        'retry_after_seconds', v_retry_sec
      );
    end if;

    if v_email_row.request_count >= v_email_max_req then
      v_retry_sec := greatest(
        1,
        pg_catalog.ceil(extract(epoch from (v_email_row.expires_at - v_now)))::integer
      );
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'email_window',
        'retry_after_seconds', v_retry_sec
      );
    end if;
  end if;

  -- Avalia janela por IP somente quando um IP confiável foi resolvido.
  if p_ip_key is not null then
    select * into v_ip_row
    from private.auth_rate_limits r
    where r.bucket_key = p_ip_key
    for update;

    if found and v_ip_row.expires_at > v_now then
      v_has_ip := true;
      if v_ip_row.request_count >= v_ip_max_req then
        v_retry_sec := greatest(
          1,
          pg_catalog.ceil(extract(epoch from (v_ip_row.expires_at - v_now)))::integer
        );
        return pg_catalog.jsonb_build_object(
          'allowed', false,
          'reason', 'ip_window',
          'retry_after_seconds', v_retry_sec
        );
      end if;
    end if;
  end if;

  -- Proteção contra exaustão de armazenamento caso novos buckets sejam abertos em rajada.
  if not v_has_email or (p_ip_key is not null and not v_has_ip) then
    select count(*)::integer into v_live_buckets
    from (
      select 1
      from private.auth_rate_limits r
      where r.expires_at > v_now
      limit 50001
    ) active_rows;

    if v_live_buckets > 50000 then
      return pg_catalog.jsonb_build_object(
        'allowed', false,
        'reason', 'ip_window',
        'retry_after_seconds', v_email_cooldown_sec
      );
    end if;
  end if;

  -- Gravação atômica do contador por e-mail e (quando aplicável) por IP confiável.
  if v_has_email then
    update private.auth_rate_limits
      set request_count = v_email_row.request_count + 1,
          last_request_at = v_now
    where bucket_key = p_email_key;
  else
    insert into private.auth_rate_limits (
      bucket_key, window_started_at, request_count, last_request_at, expires_at
    ) values (
      p_email_key,
      v_now,
      1,
      v_now,
      v_now + pg_catalog.make_interval(secs => v_email_window_sec)
    )
    on conflict (bucket_key) do update
      set window_started_at = excluded.window_started_at,
          request_count = 1,
          last_request_at = excluded.last_request_at,
          expires_at = excluded.expires_at;
  end if;

  if p_ip_key is not null then
    if v_has_ip then
      update private.auth_rate_limits
        set request_count = v_ip_row.request_count + 1,
            last_request_at = v_now
      where bucket_key = p_ip_key;
    else
      insert into private.auth_rate_limits (
        bucket_key, window_started_at, request_count, last_request_at, expires_at
      ) values (
        p_ip_key,
        v_now,
        1,
        v_now,
        v_now + pg_catalog.make_interval(secs => v_ip_window_sec)
      )
      on conflict (bucket_key) do update
        set window_started_at = excluded.window_started_at,
            request_count = 1,
            last_request_at = excluded.last_request_at,
            expires_at = excluded.expires_at;
    end if;
  end if;

  return pg_catalog.jsonb_build_object(
    'allowed', true,
    'reason', null,
    'retry_after_seconds', v_email_cooldown_sec
  );
end;
$$;

revoke all on function public.consume_auth_rate_limit(text, text) from public, anon, authenticated;
grant execute on function public.consume_auth_rate_limit(text, text) to service_role;

commit;
