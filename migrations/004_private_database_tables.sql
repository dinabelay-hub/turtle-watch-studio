DO $$
DECLARE
  app_schema text := current_schema();
  table_name text;
  api_role text;
BEGIN
  FOREACH table_name IN ARRAY ARRAY[
    'schema_migrations', 'users', 'auth_sessions', 'participants',
    'assessment_sessions', 'session_signal_quality', 'session_features',
    'session_predictions', 'audit_events', 'app_policies', 'research_consent'
  ] LOOP
    EXECUTE format('ALTER TABLE %I.%I ENABLE ROW LEVEL SECURITY', app_schema, table_name);
    EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM PUBLIC', app_schema, table_name);

    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON TABLE %I.%I FROM %I', app_schema, table_name, api_role);
      END IF;
    END LOOP;
  END LOOP;

  IF app_schema <> 'public' THEN
    EXECUTE format('REVOKE ALL PRIVILEGES ON SCHEMA %I FROM PUBLIC', app_schema);
    FOREACH api_role IN ARRAY ARRAY['anon', 'authenticated', 'service_role'] LOOP
      IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = api_role) THEN
        EXECUTE format('REVOKE ALL PRIVILEGES ON SCHEMA %I FROM %I', app_schema, api_role);
      END IF;
    END LOOP;
  END IF;
END
$$;
