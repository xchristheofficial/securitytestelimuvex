-- 0021: SECURITY DEFINER helpers for platform-owner mutations/reads that
-- previously issued raw SQL against FORCE RLS tables (schools, memberships,
-- identity.users, sync_devices). Every function enforces platform.is_owner().

CREATE OR REPLACE FUNCTION platform.schools_update(p_id uuid, p_patch jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_row schools%ROWTYPE;
BEGIN
  IF NOT platform.is_owner() THEN
    RAISE EXCEPTION 'Only a platform owner can update schools.' USING ERRCODE = '42501';
  END IF;

  UPDATE schools
  SET
    name     = COALESCE(p_patch->>'name', name),
    currency = COALESCE(p_patch->>'currency', currency),
    timezone = COALESCE(p_patch->>'timezone', timezone),
    locale   = COALESCE(p_patch->>'locale', locale),
    country  = COALESCE(p_patch->>'country', country)
  WHERE id = p_id
  RETURNING * INTO v_row;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN to_jsonb(v_row);
END;
$$;

CREATE OR REPLACE FUNCTION platform.school_admins_list(p_school_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_result jsonb;
BEGIN
  IF NOT platform.is_owner() THEN
    RAISE EXCEPTION 'Only a platform owner can list school admins.' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(row_to_json(a) ORDER BY a.full_name), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT u.id, u.email, u.username, u.full_name, u.status, m.id AS membership_id, r.key AS role
    FROM memberships m
    JOIN identity.users u ON u.id = m.user_id
    JOIN membership_roles mr ON mr.school_id = m.school_id AND mr.membership_id = m.id
    JOIN roles r ON r.school_id = mr.school_id AND r.id = mr.role_id
    WHERE m.school_id = p_school_id
      AND m.status = 'active'
      AND r.key IN ('owner', 'principal', 'administrator')
  ) a;

  RETURN v_result;
END;
$$;

CREATE OR REPLACE FUNCTION platform.school_admin_provision(
  p_school_id uuid,
  p_user_id uuid,
  p_full_name text,
  p_role_key text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_role_id uuid;
  v_membership_id uuid;
BEGIN
  IF NOT platform.is_owner() THEN
    RAISE EXCEPTION 'Only a platform owner can provision school admins.' USING ERRCODE = '42501';
  END IF;

  SELECT id INTO v_role_id
  FROM roles
  WHERE school_id = p_school_id AND key = p_role_key;

  IF v_role_id IS NULL THEN
    RAISE EXCEPTION 'Role % not found in school %.', p_role_key, p_school_id USING ERRCODE = 'P0002';
  END IF;

  UPDATE identity.users
  SET full_name = COALESCE(NULLIF(p_full_name, ''), full_name)
  WHERE id = p_user_id;

  INSERT INTO memberships (id, user_id, school_id, status)
  VALUES (gen_random_uuid(), p_user_id, p_school_id, 'active')
  ON CONFLICT (school_id, user_id) DO UPDATE SET status = 'active'
  RETURNING id INTO v_membership_id;

  INSERT INTO membership_roles (school_id, membership_id, role_id)
  VALUES (p_school_id, v_membership_id, v_role_id)
  ON CONFLICT DO NOTHING;

  RETURN jsonb_build_object(
    'user_id', p_user_id,
    'membership_id', v_membership_id,
    'role', p_role_key
  );
END;
$$;

CREATE OR REPLACE FUNCTION platform.device_revoke(
  p_school_id uuid,
  p_user_id uuid,
  p_device_id text,
  p_reason text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF NOT platform.is_owner() THEN
    RAISE EXCEPTION 'Only a platform owner can revoke devices.' USING ERRCODE = '42501';
  END IF;

  UPDATE sync_devices
  SET revoked_at = now(), revoked_reason = p_reason
  WHERE school_id = p_school_id AND user_id = p_user_id AND device_id = p_device_id;

  RETURN FOUND;
END;
$$;
