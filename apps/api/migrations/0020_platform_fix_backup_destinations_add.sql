-- 0020: Fix backup_destinations_add — remove RETURNING clause without INTO target.
-- The jsonb result is built from local variables, so RETURNING is unnecessary.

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
  VALUES (v_id, p_kind, p_path, p_enabled, v_now);

  RETURN jsonb_build_object('id', v_id, 'kind', p_kind, 'path', p_path, 'enabled', p_enabled, 'created_at', v_now);
END;
$$;
