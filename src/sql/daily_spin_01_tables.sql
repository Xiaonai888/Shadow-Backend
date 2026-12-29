BEGIN;
CREATE TABLE IF NOT EXISTS public.daily_spin_days (
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 day_key date NOT NULL,
 earned integer NOT NULL DEFAULT 0 CHECK (earned BETWEEN 0 AND 5),
 used integer NOT NULL DEFAULT 0 CHECK (used BETWEEN 0 AND 6),
 PRIMARY KEY(user_id,day_key), CHECK(used <= earned+1)
);
CREATE TABLE IF NOT EXISTS public.daily_spin_unlock_events (
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 event_id text NOT NULL CHECK(length(event_id) BETWEEN 1 AND 200),
 day_key date NOT NULL, PRIMARY KEY(user_id,event_id)
);
CREATE TABLE IF NOT EXISTS public.daily_spin_claims (
 user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 request_id uuid NOT NULL, day_key date NOT NULL,
 result jsonb NOT NULL, PRIMARY KEY(user_id,request_id)
);
ALTER TABLE public.daily_spin_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_spin_unlock_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.daily_spin_claims ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.daily_spin_days,public.daily_spin_unlock_events,public.daily_spin_claims FROM PUBLIC,anon,authenticated;
COMMIT;
