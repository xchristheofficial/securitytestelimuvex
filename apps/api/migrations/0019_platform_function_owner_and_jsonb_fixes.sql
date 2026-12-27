-- 0019: Fix platform SECURITY DEFINER functions.
-- 1. Dedicated role 'platform_fn' (BYPASSRLS) already created by admin.
--    Regular API connections (elimuvex_owner) still have RLS enforced.
-- 2. Fix RETURNING ... INTO jsonb → use jsonb_build_object.
-- 3. Grant table privileges to the new role.

-- 1. Grant privileges to platform_fn (role created by admin before migration)

-- Grant privileges on all tables the functions access
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO platform_fn;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO platform_fn;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA identity TO platform_fn;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA identity TO platform_fn;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA platform TO platform_fn;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA platform TO platform_fn;

-- 2. Fix backup_schedule_update: RETURNING INTO jsonb → jsonb_build_object
CREATE OR REPLACE FUNCTION platform.backup_schedule_update(p_enabled boolean, p_interval_minutes integer)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_updated_at timestamptz := now();
  v_enabled boolean;
  v_interval integer;
BEGIN
  UPDATE platform.backup_schedule SET enabled = p_enabled, interval_minutes = p_interval_minutes, updated_at = v_updated_at WHERE id = 1
  RETURNING enabled, interval_minutes INTO v_enabled, v_interval;

  RETURN jsonb_build_object('enabled', v_enabled, 'interval_minutes', v_interval, 'updated_at', v_updated_at);
END;
$$;

-- 3. Fix backup_destinations_add: RETURNING INTO jsonb → jsonb_build_object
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

  RETURN jsonb_build_object('id', v_id, 'kind', p_kind, 'path', p_path, 'enabled', p_enabled, 'created_at', v_now);
END;
$$;

-- 4. Fix audit_log_insert: RETURNING INTO jsonb → jsonb_build_object
CREATE OR REPLACE FUNCTION platform.audit_log_insert(p_actor_id uuid, p_action text, p_entity text, p_entity_id text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_id bigint;
BEGIN
  INSERT INTO platform.audit_log (at, actor_id, action, entity, entity_id, details, request_id)
  VALUES (v_now, p_actor_id, p_action, p_entity, p_entity_id, p_detail, NULL)
  RETURNING id INTO v_id;

  RETURN jsonb_build_object('id', v_id, 'at', v_now, 'actor_id', p_actor_id, 'action', p_action, 'entity', p_entity, 'entity_id', p_entity_id, 'details', p_detail);
END;
$$;

-- 5. Note: ALTER FUNCTION ... OWNER TO platform_fn requires superuser.
--    Executed separately by admin: see docs/PLATFORM_DEPLOY.md.
--    The function bodies above are correct; ownership change is a deployment step.
