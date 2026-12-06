-- Shared internal read projection for Admin. Never expose private user rows.
BEGIN;
CREATE OR REPLACE FUNCTION public.shadow_seller_admin_store_snapshot_v1(p_store uuid)
RETURNS jsonb LANGUAGE sql STABLE SECURITY INVOKER SET search_path=pg_catalog AS $$
 SELECT jsonb_build_object('id',s.id,'owner_user_id',s.owner_user_id,'slug',s.slug,
 'display_name',s.display_name,'bio',s.bio,'avatar_url',s.avatar_url,'status',s.status,
 'created_at',s.created_at,'updated_at',s.updated_at,
 'book_count',(SELECT count(*)::text FROM public.shadow_seller_books_v1 b WHERE b.store_id=s.id))
 FROM public.shadow_seller_stores_v1 s WHERE s.id=p_store;
$$;
REVOKE ALL ON FUNCTION public.shadow_seller_admin_store_snapshot_v1(uuid) FROM PUBLIC,anon,authenticated,service_role;
COMMIT;
