-- 0017: Fix SECURITY DEFINER function bugs from 0016.
-- - audit_log.id is bigint (not uuid): use a sequence.
-- - backup_destinations_add RETURNING inside plpgsql needs a sub-select.
-- - jsonb_agg returns null on empty sets: wrap with COALESCE.

-- Fix jsonb_agg null on empty sets for the three list functions
CREATE OR REPLACE FUNCTION platform.users_list(p_search text DEFAULT '')
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(row_to_json(u) ORDER BY u.email), '[]'::jsonb)::jsonb
  FROM (
    SELECT u.id, u.email, u.username, u.full_name, u.status, u.last_login_at, u.created_at
    FROM identity.users u
    WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%' OR u.username ILIKE '%' || $1 || '%' OR u.full_name ILIKE '%' || $1 || '%')
    ORDER BY u.created_at DESC
    LIMIT 500
  ) u;
$$;

CREATE OR REPLACE FUNCTION platform.devices_list(p_search text DEFAULT '')
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(row_to_json(d) ORDER BY d.last_seen), '[]'::jsonb)::jsonb
  FROM (
    SELECT d.school_id, s.name as school_name, d.user_id, u.email, d.device_id, d.kind, d.name, d.app_version, d.last_seen, d.registered_at
    FROM sync_devices d
    LEFT JOIN schools s ON s.id = d.school_id
    LEFT JOIN identity.users u ON u.id = d.user_id
    WHERE ($1 = '' OR d.device_id ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%' OR s.name ILIKE '%' || $1 || '%')
    ORDER BY d.last_seen DESC
    LIMIT 500
  ) d;
$$;

CREATE OR REPLACE FUNCTION platform.schools_list(p_search text DEFAULT '')
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT COALESCE(jsonb_agg(row_to_json(s) ORDER BY s.name), '[]'::jsonb)::jsonb
  FROM (
    SELECT s.id, s.name, s.slug, s.currency, s.timezone, s.locale, s.country, s.created_at,
      (SELECT count(*)::int FROM memberships m WHERE m.school_id = s.id AND m.status = 'active') as member_count
    FROM schools s
    WHERE ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR s.slug ILIKE '%' || $1 || '%')
    ORDER BY s.created_at DESC
    LIMIT 500
  ) s;
$$;

-- Sequence for audit_log.id (bigint, no default)
CREATE SEQUENCE IF NOT EXISTS platform.audit_log_id_seq START 1;

-- Recreate audit_log_insert with bigint id via nextval
CREATE OR REPLACE FUNCTION platform.audit_log_insert(p_actor_id uuid, p_action text, p_entity text, p_entity_id text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id bigint;
  v_now timestamptz := now();
BEGIN
  SELECT nextval('platform.audit_log_id_seq') INTO v_id;

  INSERT INTO platform.audit_log (id, at, actor_id, action, entity, entity_id, details, request_id)
  VALUES (v_id, v_now, p_actor_id, p_action, p_entity, p_entity_id, p_detail, NULL)
  RETURNING id, at, actor_id, action, entity, entity_id, details, request_id INTO v_id, v_now;

  RETURN jsonb_build_object(
    'id', v_id,
    'at', v_now,
    'actor_id', p_actor_id,
    'action', p_action,
    'entity', p_entity,
    'entity_id', p_entity_id,
    'details', p_detail
  );
END;
$$;

-- Recreate backup_destinations_add with proper RETURNING
CREATE OR REPLACE FUNCTION platform.backup_destinations_add(p_kind text, p_path text, p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_now timestamptz := now();
  v_result jsonb;
BEGIN
  INSERT INTO platform.backup_destinations (id, kind, path, enabled, created_at)
  VALUES (v_id, p_kind, p_path, p_enabled, v_now)
  RETURNING id, kind, path, enabled, created_at INTO v_result;

  RETURN v_result;
END;
$$;

-- Recreate backup_schedule_update with proper RETURNING
CREATE OR REPLACE FUNCTION platform.backup_schedule_update(p_enabled boolean, p_interval_minutes integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated_at timestamptz := now();
  v_result jsonb;
BEGIN
  UPDATE platform.backup_schedule SET enabled = p_enabled, interval_minutes = p_interval_minutes, updated_at = v_updated_at WHERE id = 1
  RETURNING enabled, interval_minutes, updated_at INTO v_result;

  RETURN v_result;
END;
$$;

-- Recreate ai_settings_update with proper RETURNING
CREATE OR REPLACE FUNCTION platform.ai_settings_update(p_model text, p_provider text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated_at timestamptz := now();
  v_result jsonb;
BEGIN
  INSERT INTO platform.settings (key, value, updated_at) VALUES ('ai.model', jsonb_build_object('model', p_model), v_updated_at)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
  INSERT INTO platform.settings (key, value, updated_at) VALUES ('ai.provider', jsonb_build_object('provider', p_provider), v_updated_at)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;

  SELECT jsonb_build_object('model', p_model, 'provider', p_provider, 'updated_at', v_updated_at) INTO v_result;
  RETURN v_result;
END;
$$;
