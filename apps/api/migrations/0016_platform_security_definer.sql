-- 0016: SECURITY DEFINER helpers to bypass school-scoped RLS for platform-owner queries.
-- identity.users has FORCE RLS; platform owners need cross-school visibility.

-- Platform-wide user listing (bypasses RLS on identity.users)
CREATE OR REPLACE FUNCTION platform.users_list(p_search text DEFAULT '')
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_agg(row_to_json(u) ORDER BY u.email)::jsonb
  FROM (
    SELECT u.id, u.email, u.username, u.full_name, u.status, u.last_login_at, u.created_at
    FROM identity.users u
    WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%' OR u.username ILIKE '%' || $1 || '%' OR u.full_name ILIKE '%' || $1 || '%')
    ORDER BY u.created_at DESC
    LIMIT 500
  ) u;
$$;

-- Platform-wide device listing (bypasses RLS on sync_devices)
CREATE OR REPLACE FUNCTION platform.devices_list(p_search text DEFAULT '')
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_agg(row_to_json(d) ORDER BY d.last_seen)::jsonb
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

-- Platform-wide school listing (bypasses RLS on schools)
CREATE OR REPLACE FUNCTION platform.schools_list(p_search text DEFAULT '')
RETURNS SETOF jsonb
LANGUAGE sql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
  SELECT jsonb_agg(row_to_json(s) ORDER BY s.name)::jsonb
  FROM (
    SELECT s.id, s.name, s.slug, s.currency, s.timezone, s.locale, s.country, s.created_at,
      (SELECT count(*)::int FROM memberships m WHERE m.school_id = s.id AND m.status = 'active') as member_count
    FROM schools s
    WHERE ($1 = '' OR s.name ILIKE '%' || $1 || '%' OR s.slug ILIKE '%' || $1 || '%')
    ORDER BY s.created_at DESC
    LIMIT 500
  ) s;
$$;

-- Insert a school as a platform owner (bypasses RLS on schools)
CREATE OR REPLACE FUNCTION platform.schools_create(p_name text, p_slug text, p_currency text, p_timezone text, p_locale text, p_country text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid;
  v_now timestamptz := now();
BEGIN
  INSERT INTO schools (id, name, slug, currency, timezone, locale, country, created_at)
  VALUES (gen_random_uuid(), p_name, p_slug, p_currency, p_timezone, p_locale, p_country, v_now)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object(
    'id', v_id,
    'name', p_name,
    'slug', p_slug,
    'currency', p_currency,
    'timezone', p_timezone,
    'locale', p_locale,
    'country', p_country,
    'created_at', v_now
  );
END;
$$;

-- Create a default admin user for a new school (bypasses RLS on identity.users and schools)
CREATE OR REPLACE FUNCTION platform.schools_create_admin(p_school_id uuid, p_email text, p_full_name text, p_password_hash text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_now timestamptz := now();
  v_membership_id uuid;
BEGIN
  INSERT INTO identity.users (id, email, full_name, status, password_hash, created_at)
  VALUES (gen_random_uuid(), p_email, p_full_name, 'active', p_password_hash, v_now)
  RETURNING id INTO v_user_id;

  INSERT INTO memberships (id, user_id, school_id, status, role, created_at)
  VALUES (gen_random_uuid(), v_user_id, p_school_id, 'active', 'admin', v_now)
  RETURNING id INTO v_membership_id;

  RETURN jsonb_build_object('user_id', v_user_id, 'membership_id', v_membership_id);
END;
$$;

-- Insert a platform owner (bypasses RLS on identity.users)
CREATE OR REPLACE FUNCTION platform.owners_add(p_user_id uuid, p_display_name text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_name text;
BEGIN
  SELECT full_name INTO v_name FROM identity.users WHERE id = p_user_id;

  INSERT INTO platform.owners (user_id, display_name, granted_by, created_at)
  VALUES (p_user_id, p_display_name, app.user_id(), v_now)
  ON CONFLICT (user_id) WHERE revoked_at IS NULL DO NOTHING;

  RETURN jsonb_build_object('user_id', p_user_id, 'display_name', p_display_name, 'created_at', v_now);
END;
$$;

-- Update platform settings (bypasses RLS on platform.settings)
CREATE OR REPLACE FUNCTION platform.settings_update(p_key text, p_value jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated_at timestamptz := now();
BEGIN
  UPDATE platform.settings SET value = p_value, updated_at = v_updated_at WHERE key = p_key;
  RETURN jsonb_build_object('key', p_key, 'value', p_value, 'updated_at', v_updated_at);
END;
$$;

-- Update backup schedule (bypasses RLS on platform.backup_schedule)
CREATE OR REPLACE FUNCTION platform.backup_schedule_update(p_enabled boolean, p_interval_minutes integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated_at timestamptz := now();
BEGIN
  UPDATE platform.backup_schedule SET enabled = p_enabled, interval_minutes = p_interval_minutes, updated_at = v_updated_at WHERE id = 1;
  RETURN jsonb_build_object('enabled', p_enabled, 'interval_minutes', p_interval_minutes, 'updated_at', v_updated_at);
END;
$$;

-- Insert a backup destination (bypasses RLS on platform.backup_destinations)
CREATE OR REPLACE FUNCTION platform.backup_destinations_add(p_kind text, p_path text, p_enabled boolean)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_now timestamptz := now();
BEGIN
  INSERT INTO platform.backup_destinations (id, kind, path, enabled, created_at)
  VALUES (v_id, p_kind, p_path, p_enabled, v_now)
  RETURNING id, kind, path, enabled, created_at;
END;
$$;

-- Update AI settings (bypasses RLS on platform.settings)
CREATE OR REPLACE FUNCTION platform.ai_settings_update(p_model text, p_provider text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated_at timestamptz := now();
BEGIN
  INSERT INTO platform.settings (key, value, updated_at) VALUES ('ai.model', jsonb_build_object('model', p_model), v_updated_at)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
  INSERT INTO platform.settings (key, value, updated_at) VALUES ('ai.provider', jsonb_build_object('provider', p_provider), v_updated_at)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at;
  RETURN jsonb_build_object('model', p_model, 'provider', p_provider, 'updated_at', v_updated_at);
END;
$$;

-- Insert an audit log entry (bypasses RLS on platform.audit_log)
CREATE OR REPLACE FUNCTION platform.audit_log_insert(p_actor_id uuid, p_action text, p_entity text, p_entity_id text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_id uuid := gen_random_uuid();
  v_now timestamptz := now();
BEGIN
  INSERT INTO platform.audit_log (id, at, actor_id, action, entity, entity_id, details, request_id)
  VALUES (v_id, v_now, p_actor_id, p_action, p_entity, p_entity_id, p_detail, NULL)
  RETURNING id, at, actor_id, action, entity, entity_id, details, request_id;
END;
$$;
