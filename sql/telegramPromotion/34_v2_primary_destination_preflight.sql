select c.conname,pg_get_constraintdef(c.oid) as definition
from pg_constraint c
where c.conrelid in (to_regclass('public.telegram_promotion_settings'),to_regclass('public.telegram_promotion_queue'))
order by c.conrelid,c.conname;

select language,enabled,channel_id is not null as has_primary,enabled_at is not null as previously_activated
from public.telegram_promotion_settings order by language;

select to_regclass('public.telegram_promotion_destinations') is not null as registry_ready,
       to_regclass('public.telegram_promotion_destination_deliveries') is not null as delivery_ready,
       to_regclass('public.telegram_promotion_primary_destinations') is not null as primary_ready;
