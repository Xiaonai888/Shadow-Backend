import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
const reading = readFileSync(new URL('../src/sql/task_center_reading_reward_claim_atomic_v1.sql', import.meta.url), 'utf8')
const chest = readFileSync(new URL('../src/sql/task_center_reward_chest_claim_atomic_v1.sql', import.meta.url), 'utf8')

for (const [name, sql] of [['reading', reading], ['chest', chest]]) {
  test(`${name}: security-definer restricted to service_role`, () => {
    assert.match(sql, /SECURITY DEFINER SET search_path = pg_catalog/)
    assert.match(sql, /REVOKE ALL ON FUNCTION/)
    assert.match(sql, /FROM PUBLIC, anon, authenticated, service_role/)
    assert.match(sql, /TO service_role/)
    assert.match(sql, /BEGIN;[\s\S]*COMMIT;/)
  })
  test(`${name}: row-level serialization and transaction-aligned history`, () => {
    assert.match(sql, /FOR UPDATE/)
    assert.match(sql, /UPDATE public\.user_wallets/)
    assert.match(sql, /INSERT INTO public\.reader_reward_history/)
    assert.match(sql, /RETURN jsonb_build_object\('ok',true/)
  })
}

test('reading claim uses trusted milestones, does not permit duplicate credit', () => {
  assert.match(reading, /ARRAY\[60,300,600,1200,1800\]/)
  assert.match(reading, /ARRAY\[5,5,10,15,15\]/)
  assert.match(reading, /NOT \(v_new_claims @> jsonb_build_array\(v_milestone\)\)/)
  assert.match(reading, /IF v_reward = 0 THEN/)
  assert.match(reading, /reward_date = v_today FOR UPDATE/)
})

test('chest claim validates reward, refill period and availability', () => {
  assert.match(chest, /p_reward_coins NOT IN \(500,600,800,1000\)/)
  assert.match(chest, /v_elapsed_seconds \/ 14400/)
  assert.match(chest, /v_available < 1/)
  assert.match(chest, /WHERE user_id = p_user_id FOR UPDATE/)
})
