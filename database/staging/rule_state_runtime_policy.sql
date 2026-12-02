-- Ciclo 13: restricted application runtime access to rule evaluation state.
-- Apply only on reviewed staging before activating RULE_EVALUATION_PERSISTENCE.
-- Never add this role to neon_superuser, bypass RLS or grant browser access.
-- Replace role name only after confirming the actual staging runtime identity.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='przero_c13_runtime') THEN
    RAISE EXCEPTION 'Expected staging runtime role missing: przero_c13_runtime';
  END IF;
END $$;
GRANT SELECT,INSERT,UPDATE,DELETE ON TABLE public.rule_evaluation_states TO przero_c13_runtime;
DROP POLICY IF EXISTS rule_state_runtime_only ON public.rule_evaluation_states;
CREATE POLICY rule_state_runtime_only ON public.rule_evaluation_states
  FOR ALL TO przero_c13_runtime USING (true) WITH CHECK (true);
REVOKE ALL ON public.rule_evaluation_states FROM PUBLIC;
