-- Staging role test: execute with role przero_c13_runtime,
-- never with the owner or any role that bypasses RLS.
SELECT current_user AS effective_role,
       (SELECT rolbypassrls FROM pg_roles WHERE rolname=current_user) AS bypass_rls,
       (SELECT relrowsecurity FROM pg_class WHERE oid='public.rule_evaluation_states'::regclass) AS rls_enabled,
       (SELECT count(*) FROM pg_policies
        WHERE schemaname='public' AND tablename='rule_evaluation_states'
          AND current_user=ANY(roles)) AS matching_policies;
-- Write/read/delete roundtrip uses a synthetic scoped key; delete only that key.
BEGIN;
INSERT INTO public.rule_evaluation_states(scope_key,state)
 VALUES ('przero_c13_runtime_smoke', '{"triggered":false}'::jsonb)
 ON CONFLICT(scope_key) DO UPDATE SET state=EXCLUDED.state;
SELECT scope_key,state FROM public.rule_evaluation_states
 WHERE scope_key='przero_c13_runtime_smoke';
DELETE FROM public.rule_evaluation_states
 WHERE scope_key='przero_c13_runtime_smoke';
ROLLBACK;
