select position('pending_moderation' in pg_get_functiondef('internal.apply_frontend_post_command(uuid,boolean)'::regprocedure))>0 as corrections_enabled;
