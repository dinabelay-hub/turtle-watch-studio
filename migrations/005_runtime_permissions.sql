DO $$
DECLARE
  app_schema text := current_schema();
  target_table text;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'turtle_watch_runtime') THEN
    RETURN;
  END IF;

  EXECUTE format('GRANT USAGE ON SCHEMA %I TO turtle_watch_runtime', app_schema);
  FOREACH target_table IN ARRAY ARRAY[
    'schema_migrations', 'users', 'auth_sessions', 'participants',
    'assessment_sessions', 'session_signal_quality', 'session_features',
    'session_predictions', 'audit_events', 'app_policies', 'research_consent'
  ] LOOP
    EXECUTE format('GRANT SELECT ON TABLE %I.%I TO turtle_watch_runtime', app_schema, target_table);
    EXECUTE format(
      'CREATE POLICY express_runtime ON %I.%I TO turtle_watch_runtime USING (true) WITH CHECK (true)',
      app_schema, target_table
    );
  END LOOP;

  EXECUTE format('GRANT INSERT ON %I.users, %I.audit_events TO turtle_watch_runtime', app_schema, app_schema);
  EXECUTE format('GRANT UPDATE (is_active, updated_at) ON %I.users TO turtle_watch_runtime', app_schema);
  EXECUTE format('GRANT INSERT, UPDATE ON %I.participants, %I.session_signal_quality, %I.session_features, %I.app_policies, %I.research_consent TO turtle_watch_runtime',
    app_schema, app_schema, app_schema, app_schema, app_schema);
  EXECUTE format('GRANT INSERT, UPDATE, DELETE ON %I.assessment_sessions TO turtle_watch_runtime', app_schema);
  EXECUTE format('GRANT INSERT, DELETE ON %I.auth_sessions, %I.session_predictions TO turtle_watch_runtime', app_schema, app_schema);
  EXECUTE format('GRANT UPDATE (last_seen_at) ON %I.auth_sessions TO turtle_watch_runtime', app_schema);
END
$$;
