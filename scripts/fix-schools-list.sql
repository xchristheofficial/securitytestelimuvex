-- Fix schools_list to handle NULL input from like() which returns null for empty queries
CREATE OR REPLACE FUNCTION platform.schools_list(p_search text DEFAULT ''::text)
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path TO 'public', 'pg_temp'
AS $function$
  SELECT COALESCE(jsonb_agg(row_to_json(s) ORDER BY s.name), '[]'::jsonb)::jsonb
  FROM (
    SELECT s.id, s.name, s.slug, s.currency, s.timezone, s.locale, s.country, s.created_at,
      (SELECT count(*)::int FROM memberships m WHERE m.school_id = s.id AND m.status = 'active') as member_count
    FROM schools s
    WHERE (coalesce($1, '') = '' OR s.name ILIKE '%' || $1 || '%' OR s.slug ILIKE '%' || $1 || '%')
    ORDER BY s.created_at DESC
    LIMIT 500
  ) s;
$function$;
