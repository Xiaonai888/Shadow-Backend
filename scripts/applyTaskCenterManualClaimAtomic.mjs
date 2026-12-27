// Run from Shadow-Backend root after installing the SQL migration:
// node scripts/applyTaskCenterManualClaimAtomic.mjs
// Only modifies the manual claim branch of tasks.controller.js; fails closed on drift.
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

export function applyManualClaimAtomic(source) {
  const functionStart = source.indexOf('export async function claimReadingMissionReward(req, res) {')
  if (functionStart < 0) throw new Error('Expected claimReadingMissionReward export not found')
  const functionEnd = source.indexOf('\nexport async function ', functionStart + 10)
  const tail = functionEnd < 0 ? source.length : functionEnd
  const fn = source.slice(functionStart, tail)
  if (fn.includes("'claim_task_center_manual_reading_mission_v1'")) {
    // A half-migrated handler must not be treated as successfully patched.
    if (fn.includes(".from('reader_reward_history')") ||
        fn.includes(".from('user_wallets')")) {
      throw new Error('Manual mission handler mixes atomic and legacy writes')
    }
    return { code: source, changed: false }
  }

  const anchorStart = '    const progress = await getOrCreateReadingMissionProgress(userId, mission)'
  const anchorEnd = '\n  } catch (error) {\n    console.error(\'CLAIM READING MISSION REWARD ERROR:\''
  const from = fn.indexOf(anchorStart)
  const to = fn.indexOf(anchorEnd, from)
  if (from < 0 || to < from || !fn.slice(from, to).includes(".from('user_wallets')") ||
      !fn.slice(from, to).includes(".from('reader_reward_history')")) {
    throw new Error('Manual claim structure changed: no files were modified')
  }

  const replacement = `    // One database transaction owns progress, wallet credit and history.
    // Check/create the wallet before the RPC; the RPC never creates it.
    await getOrCreateWallet(userId)

    const { data: atomicResult, error: atomicError } = await supabase.rpc(
      'claim_task_center_manual_reading_mission_v1',
      { p_user_id: userId, p_mission_id: mission.id }
    )
    if (atomicError) throw atomicError
    if (!atomicResult || typeof atomicResult.ok !== 'boolean') {
      throw new Error('Invalid manual reading mission claim response')
    }
    if (!atomicResult.ok) {
      const status = [400, 404, 409].includes(atomicResult.status)
        ? atomicResult.status : 409
      return res.status(status).json({
        ok: false,
        message: atomicResult.message || 'Reading mission has changed',
        ...(atomicResult.progress
          ? { mission: publicReadingMissionProgress(mission, atomicResult.progress) }
          : {}),
      })
    }
    const { wallet, progress, history_item: historyItem } = atomicResult
    const rewardCoins = Number(atomicResult.reward_coins)
    if (!wallet || !progress || !historyItem ||
        String(wallet.user_id) !== String(userId) ||
        String(progress.user_id) !== String(userId) ||
        String(progress.mission_id) !== String(mission.id) ||
        String(historyItem.user_id) !== String(userId) ||
        !Number.isFinite(rewardCoins) || rewardCoins < 0) {
      throw new Error('Invalid manual reading mission claim data')
    }

    return res.status(200).json({
      ok: true,
      wallet: publicWallet(wallet),
      mission: publicReadingMissionProgress(mission, progress),
      missions: await getReaderReadingMissions(userId),
      reward: { coins: rewardCoins, gems: rewardCoins },
      history_item: publicHistoryItem(historyItem),
      message: 'Reading mission reward claimed',
    })`

  const amended = fn.slice(0, from) + replacement + fn.slice(to)
  return { code: source.slice(0, functionStart) + amended + source.slice(tail), changed: true }
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(fileURLToPath(import.meta.url))) {
  const path = resolve('src/controllers/tasks.controller.js')
  const source = readFileSync(path, 'utf8')
  const result = applyManualClaimAtomic(source)
  if (result.changed) {
    writeFileSync(path, result.code)
    process.stdout.write('Patched src/controllers/tasks.controller.js (manual mission claim only)\n')
  } else {
    process.stdout.write('Manual mission claim already patched; no change\n')
  }
}
