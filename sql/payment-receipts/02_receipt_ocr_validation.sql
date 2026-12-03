-- Batch 02 / 2. Allowlist only the untrusted metadata shape from Batch 01.
begin;
create or replace function public.shadow_receipt_clean_ocr_v1(p_ocr jsonb)
returns jsonb language plpgsql immutable security invoker set search_path = '' as $$
declare
  v_fields jsonb; v_result jsonb := '{}'::jsonb; v_key text; v_val jsonb;
  v_warnings jsonb := '[]'::jsonb; v_warning jsonb; v_amount numeric;
begin
  if p_ocr is null or jsonb_typeof(p_ocr) <> 'object' or octet_length(p_ocr::text) > 8192 then
    raise exception 'RECEIPT_INVALID_OCR';
  end if;
  v_fields := coalesce(p_ocr->'fields','{}'::jsonb);
  if jsonb_typeof(v_fields) <> 'object' then raise exception 'RECEIPT_INVALID_FIELDS'; end if;
  foreach v_key in array array['transactionId','reference','senderName','receiverName','currency','paymentTime'] loop
    v_val := v_fields->v_key;
    if v_val is null or v_val = 'null'::jsonb then continue; end if;
    if jsonb_typeof(v_val) <> 'string' or length(v_fields->>v_key) > 160 then raise exception 'RECEIPT_INVALID_FIELD'; end if;
    if v_key in ('transactionId','reference') and (v_fields->>v_key) !~ '^[A-Za-z0-9][A-Za-z0-9._/-]{4,127}$' then raise exception 'RECEIPT_INVALID_ID'; end if;
    if v_key = 'currency' and (v_fields->>v_key) not in ('USD','KHR') then raise exception 'RECEIPT_INVALID_CURRENCY'; end if;
    v_result := v_result || jsonb_build_object(v_key, v_val);
  end loop;
  v_val := v_fields->'amountMinor';
  if v_val is not null and v_val <> 'null'::jsonb then
    if jsonb_typeof(v_val) <> 'number' then raise exception 'RECEIPT_INVALID_AMOUNT'; end if;
    v_amount := (v_fields->>'amountMinor')::numeric;
    if v_amount <> trunc(v_amount) or v_amount <= 0 or v_amount > 9007199254740991 then raise exception 'RECEIPT_INVALID_AMOUNT'; end if;
    v_result := v_result || jsonb_build_object('amountMinor',v_amount);
  end if;
  if p_ocr ? 'warnings' then
    if jsonb_typeof(p_ocr->'warnings') <> 'array' or jsonb_array_length(p_ocr->'warnings') > 32 then raise exception 'RECEIPT_INVALID_WARNINGS'; end if;
    for v_warning in select value from jsonb_array_elements(p_ocr->'warnings') loop
      if jsonb_typeof(v_warning) <> 'string' or length(v_warning #>> '{}') > 80 then raise exception 'RECEIPT_INVALID_WARNING'; end if;
      v_warnings := v_warnings || jsonb_build_array(v_warning);
    end loop;
  end if;
  -- Client-supplied trust/status/confidence cannot decide financial state.
  return jsonb_build_object('fields',v_result,'warnings',v_warnings,'trusted',false,'status','needs_review');
end;
$$;
revoke all on function public.shadow_receipt_clean_ocr_v1(jsonb) from public, anon, authenticated, service_role;
commit;
