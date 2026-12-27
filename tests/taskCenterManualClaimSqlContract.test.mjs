import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const sql = readFileSync(new URL('../src/sql/task_center_manual_claim_atomic_v1.sql', import.meta.url), 'utf8')
test('SQL claim locks progress and guards claimed state', () => {
  assert.match(sql, /FOR UPDATE/)
  assert.match(sql, /v_progress\.claimed_at IS NOT NULL/)
  assert.match(sql, /claimed_at IS NULL/)
})
test('wallet update, progress update and history insert share transaction', () => {
  assert.match(sql, /BEGIN;/)
  assert.match(sql, /UPDATE public\.user_wallets/)
  assert.match(sql, /UPDATE public\.reader_reading_mission_progress/)
  assert.match(sql, /INSERT INTO public\.reader_reward_history/)
  assert.match(sql, /COMMIT;/)
})
test('service role only and safe search path', () => {
  assert.match(sql, /SECURITY DEFINER/)
  assert.match(sql, /SET search_path = pg_catalog/)
  assert.match(sql, /GRANT EXECUTE.*claim_task_center_manual_reading_mission_v1/s)
  assert.match(sql, /TO service_role;/)
})
