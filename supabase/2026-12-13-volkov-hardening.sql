-- ARGUS Volkov: backend aanscherpen (nachtronde 13 dec 2026, nog niet toegepast).
-- Toepassen in het Supabase-project van Volkov via de SQL editor. Idempotent; er wordt geen data gewist.
-- 1. volkov_nearby: zoekstraal begrensd op 50 km.
-- 2. Nieuwe codewoorden minimaal 6 tekens (bestaande kanten houden hun codewoord).
-- 3. volkov_join: pogingen per kant na elkaar.

create or replace function public.volkov_nearby(p_lat double precision, p_lng double precision, p_km double precision default 10)
returns json language sql stable security definer set search_path to 'public', 'extensions' as $function$
  select coalesce(json_agg(x order by x.km), '[]'::json) from (
    select g.code, g.name,
      round((6371 * 2 * asin(sqrt(power(sin(radians(g.lat - p_lat)/2),2) + cos(radians(p_lat))*cos(radians(g.lat))*power(sin(radians(g.lng - p_lng)/2),2))))::numeric, 1) as km,
      (select count(*) from volkov_players p join volkov_factions f on f.id = p.faction_id where f.game_id = g.id and p.updated_at > now() - interval '30 minutes') as players,
      (select json_agg(json_build_object('name', f.name, 'color', f.color)) from volkov_factions f where f.game_id = g.id) as factions
    from volkov_games g
    where g.lat is not null and g.last_active > now() - interval '24 hours'
  ) x where x.km <= least(greatest(coalesce(p_km, 10), 0), 50);
$function$;

create or replace function public.volkov_create_game(p_name text, p_lat double precision, p_lng double precision, p_faction text, p_color text, p_codeword text)
returns json language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare g volkov_games; f volkov_factions;
begin
  if coalesce(length(trim(p_name)),0) < 2 or coalesce(length(trim(p_codeword)),0) < 6 then raise exception 'VOLKOV_INVALID'; end if;
  insert into volkov_games(code, name, lat, lng) values (volkov_new_code(), left(trim(p_name),60), p_lat, p_lng) returning * into g;
  insert into volkov_factions(game_id, name, color, pass_hash, token)
    values (g.id, left(trim(p_faction),40), coalesce(p_color,'#e3b341'), crypt(lower(trim(p_codeword)), gen_salt('bf')), encode(gen_random_bytes(24),'hex')) returning * into f;
  return json_build_object('game_id', g.id, 'code', g.code, 'faction_id', f.id, 'token', f.token);
end $function$;

create or replace function public.volkov_add_faction(p_code text, p_name text, p_color text, p_codeword text)
returns json language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare g volkov_games; f volkov_factions;
begin
  select * into g from volkov_games where code = upper(trim(p_code));
  if g.id is null then raise exception 'VOLKOV_NO_GAME'; end if;
  if coalesce(length(trim(p_name)),0) < 1 or coalesce(length(trim(p_codeword)),0) < 6 then raise exception 'VOLKOV_INVALID'; end if;
  if exists (select 1 from volkov_factions where game_id = g.id and lower(name) = lower(trim(p_name))) then raise exception 'VOLKOV_FACTION_EXISTS'; end if;
  insert into volkov_factions(game_id, name, color, pass_hash, token)
    values (g.id, left(trim(p_name),40), coalesce(p_color,'#d64545'), crypt(lower(trim(p_codeword)), gen_salt('bf')), encode(gen_random_bytes(24),'hex')) returning * into f;
  update volkov_games set last_active = now() where id = g.id;
  return json_build_object('game_id', g.id, 'code', g.code, 'faction_id', f.id, 'token', f.token);
end $function$;

create or replace function public.volkov_join(p_faction_id uuid, p_codeword text)
returns json language plpgsql security definer set search_path to 'public', 'extensions' as $function$
declare f volkov_factions; g volkov_games;
begin
  -- one attempt per faction at a time; the lock ends with the transaction (also on the error below)
  perform pg_advisory_xact_lock(hashtextextended('volkov_join:' || coalesce(p_faction_id::text, ''), 0));
  perform pg_sleep(0.3);
  select * into f from volkov_factions where id = p_faction_id;
  if f.id is null or f.pass_hash <> crypt(lower(trim(p_codeword)), f.pass_hash) then raise exception 'VOLKOV_BAD_CODEWORD'; end if;
  select * into g from volkov_games where id = f.game_id;
  return json_build_object('game_id', g.id, 'code', g.code, 'faction_id', f.id, 'token', f.token);
end $function$;
