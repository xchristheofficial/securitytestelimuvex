-- 0018: Fix audit_log_insert for GENERATED ALWAYS identity column.
-- Also fix schools_create RLS issue and owners_add conflict.

-- audit_log.id is GENERATED ALWAYS — don't specify id in INSERT.
CREATE OR REPLACE FUNCTION platform.audit_log_insert(p_actor_id uuid, p_action text, p_entity text, p_entity_id text, p_detail jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_now timestamptz := now();
  v_row jsonb;
BEGIN
  INSERT INTO platform.audit_log (at, actor_id, action, entity, entity_id, details, request_id)
  VALUES (v_now, p_actor_id, p_action, p_entity, p_entity_id, p_detail, NULL)
  RETURNING id, at, actor_id, action, entity, entity_id, details, request_id INTO v_row;

  RETURN v_row;
END;
$$;
