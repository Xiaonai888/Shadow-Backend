// Install the two SQL functions first, then run this script from the repo root.
// Applies only reading-reward and reward-chest handlers; fails closed on drift.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { applyManualClaimAtomic } from './applyTaskCenterManualClaimAtomic.mjs'
import { patch as applyCheckInClaim } from './applyTaskCenterCheckinAtomic.mjs'

const TARGET = 'src/controllers/tasks.controller.js'

function replaceHandler(source, name, rpcName, oldMarkers, replacement) {
  const start = source.indexOf(`export async function ${name}(req, res) {`)
  if (start < 0) throw new Error(`${name} export missing`)
  const next = source.indexOf('\nexport async function ', start + 12)
  const end = next < 0 ? source.length : next
  const original = source.slice(start, end)
  if (original.includes(`'${rpcName}'`)) return { code: source, changed: false }
  if (!oldMarkers.every(marker => original.includes(marker))) {
    throw new Error(`${name} changed unexpectedly; no files written`)
  }
  return { code: source.slice(0,start)+replacement+source.slice(end), changed: true }
}

const readingHandler = `export async function claimReadingReward(req, res) {
  try {
    const userId = getUserId(req)
    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }

    // The SQL RPC serializes the reward row, credits the wallet and writes
    // history in one transaction. Never fall back to separate writes.
    await getOrCreateWallet(userId)
    const { data: result, error } = await supabase.rpc(
      'claim_task_center_reading_reward_v1', { p_user_id: userId }
    )
    if (error) throw error
    if (!result || typeof result.ok !== 'boolean') {
      throw new Error('Invalid atomic reading reward claim response')
    }
    if (!result.ok) {
      const status = result.status === 400 ? 400 : 409
      return res.status(status).json({
        ok: false,
        message: result.message || 'No reading reward available to claim',
        ...(result.reading_reward
          ? { reading_reward: publicReadingReward(result.reading_reward) }
          : {}),
      })
    }
    const amount = Number(result.reward_coins)
    if (!result.wallet || !result.reading_reward || !result.history_item ||
        !Number.isInteger(amount) || amount <= 0 || amount > 50) {
      throw new Error('Invalid atomic reading reward claim result')
    }
    return res.status(200).json({
      ok: true,
      wallet: publicWallet(result.wallet),
      reading_reward: publicReadingReward(result.reading_reward),
      reward: { coins: amount, gems: amount },
      history_item: publicHistoryItem(result.history_item),
      message: 'Reading reward claimed',
    })
  } catch (error) {
    console.error('CLAIM READING REWARD ERROR:', error)
    return res.status(500).json({
      ok: false, message: 'Failed to claim reading reward', error: error.message,
    })
  }
}
`

const chestHandler = `export async function claimRewardChest(req, res) {
  try {
    const userId = getUserId(req)
    if (!userId) {
      return res.status(401).json({ ok: false, message: 'User is required' })
    }
    // A missing chest or wallet can be created before the atomic claim.
    // The award uses getRandomChestCoins() = 30/50/80/100, not gift coins.
    // The SQL function locks the chest before checking refill/availability.
    await getOrCreateRewardChest(userId)
    await getOrCreateWallet(userId)
    const rewardCoins = getRandomChestCoins()
    const { data: result, error } = await supabase.rpc(
      'claim_task_center_reward_chest_v1',
      { p_user_id: userId, p_reward_coins: rewardCoins }
    )
    if (error) throw error
    if (!result || typeof result.ok !== 'boolean') {
      throw new Error('Invalid atomic reward chest claim response')
    }
    if (!result.ok) {
      return res.status(result.status === 400 ? 400 : 409).json({
        ok: false,
        message: result.message || 'Chest is not ready yet',
        ...(result.chest ? { chest: publicRewardChest(result.chest) } : {}),
      })
    }
    const amount = Number(result.reward_coins)
    if (!result.wallet || !result.chest || !result.history_item ||
        ![30,50,80,100].includes(amount)) {
      throw new Error('Invalid atomic reward chest claim result')
    }
    return res.status(200).json({
      ok: true,
      wallet: publicWallet(result.wallet),
      chest: publicRewardChest(result.chest),
      reward: { coins: amount, gems: amount },
      history_item: publicHistoryItem(result.history_item),
      message: 'Reward chest claimed',
    })
  } catch (error) {
    console.error('CLAIM REWARD CHEST ERROR:', error)
    return res.status(500).json({
      ok: false, message: 'Failed to claim reward chest', error: error.message,
    })
  }
}
`

export function applyRemainingAtomicClaims(source) {
  // Prerequisite: Batch 44 must be applied first to avoid overlooking it.
  if (!source.includes("'claim_task_center_manual_reading_mission_v1'")) {
    throw new Error('Batch 44 manual claim patch is missing. Run node scripts/applyTaskCenterManualClaimAtomic.mjs first.')
  }
  const reading = replaceHandler(source, 'claimReadingReward',
    'claim_task_center_reading_reward_v1',
    [".from('reader_reading_rewards')", ".from('user_wallets')", ".from('reader_reward_history')"], readingHandler)
  const chest = replaceHandler(reading.code, 'claimRewardChest',
    'claim_task_center_reward_chest_v1',
    [".from('reader_reward_chests')", ".from('user_wallets')", ".from('reader_reward_history')"], chestHandler)
  return { code: chest.code, changed: reading.changed || chest.changed }
}

// Batch 47: one safe, idempotent operation for all four existing atomic claims.
// Nothing is written until every transformation succeeds. Smart Auto is untouched.
export function applyAllTaskCenterAtomicClaims(source) {
  const manual = applyManualClaimAtomic(source)
  const readingChest = applyRemainingAtomicClaims(manual.code)
  const finalCode = applyCheckInClaim(readingChest.code)
  const expected = [
    'claim_task_center_manual_reading_mission_v1',
    'claim_task_center_reading_reward_v1',
    'claim_task_center_reward_chest_v1',
    'claim_task_center_checkin_v1',
  ]
  for (const rpc of expected) {
    if (!finalCode.includes(`'${rpc}'`)) {
      throw new Error(`Missing required Task Center RPC: ${rpc}`)
    }
  }
  // Reject any old award-writing code remaining inside the four claim handlers.
  const readFn = name => {
    const from = finalCode.indexOf(name)
    if (from < 0) throw new Error(`Claim handler not found: ${name}`)
    const end = finalCode.indexOf('\nexport async function ', from + name.length)
    return finalCode.slice(from, end < 0 ? finalCode.length : end)
  }
  const checks = [
    ['export async function claimReadingMissionReward(req, res) {', [".from('user_wallets')", ".from('reader_reward_history')"]],
    ['export async function claimReadingReward(req, res) {', [".from('reader_reading_rewards')", ".from('user_wallets')", ".from('reader_reward_history')"]],
    ['export async function claimRewardChest(req, res) {', [".from('reader_reward_chests')", ".from('user_wallets')", ".from('reader_reward_history')"]],
  ]
  for (const [fnName, forbidden] of checks) {
    const body = readFn(fnName)
    if (forbidden.some(marker => body.includes(marker))) {
      throw new Error(`Legacy claim writes remain in ${fnName}`)
    }
  }
  return { code: finalCode, changed: finalCode !== source }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const file = resolve(process.cwd(), TARGET)
  const source = readFileSync(file, 'utf8')
  const result = applyAllTaskCenterAtomicClaims(source)
  if (result.changed) writeFileSync(file, result.code)
  console.log(result.changed ? `Integrated four Task Center atomic claims into ${TARGET}` : `Four Task Center atomic claims already integrated`)
}
