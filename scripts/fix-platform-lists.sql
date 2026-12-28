-- Fix platform list functions to handle NULL input from like()
CREATE OR REPLACE FUNCTION platform.users_list(p_search text DEFAULT ''::text)
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(row_to_json(u) ORDER BY u.email), '[]'::jsonb)::jsonb
  FROM (
    SELECT u.id, u.email, u.username, u.full_name, u.status, u.last_login_at, u.created_at
    FROM identity.users u
    WHERE (coalesce($1, '') = '' OR u.email ILIKE '%' || $1 || '%' OR u.username ILIKE '%' || $1 || '%' OR u.full_name ILIKE '%' || $1 || '%')
    ORDER BY u.created_at DESC
    LIMIT 500
  ) u;
$function$;

CREATE OR REPLACE FUNCTION platform.devices_list(p_search text DEFAULT ''::text)
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(row_to_json(d) ORDER BY d.last_seen), '[]'::jsonb)::jsonb
  FROM (
    SELECT d.school_id, s.name as school_name, d.user_id, u.email, d.device_id, d.kind, d.name, d.app_version, d.last_seen, d.registered_at
    FROM sync_devices d
    LEFT JOIN schools s ON s.id = d.school_id
    LEFT JOIN identity.users u ON u.id = d.user_id
    WHERE (coalesce($1, '') = '' OR d.device_id ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%' OR s.name ILIKE '%' || $1 || '%')
    ORDER BY d.last_seen DESC
    LIMIT 500
  ) d;
$function$;
