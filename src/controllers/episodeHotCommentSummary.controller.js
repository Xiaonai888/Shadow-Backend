import { supabase } from '../config/supabase.js'
import { markRequestDiagnostic } from '../services/trafficDiagnostic.service.js'

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Coalesce only concurrent reads; do not serve cached comment counts.
const inFlightSummaries = new Map()
const MAX_IN_FLIGHT_SUMMARIES = 256

function readHotSummary(episodeId) {
  const existing = inFlightSummaries.get(episodeId)
  if (existing) return existing

  const request = (async () => {
    const { data, error } = await supabase.rpc(
      'get_episode_hot_comment_summary',
      { p_episode_id: episodeId }
    )
    if (error) throw error
    return data
  })()

  if (inFlightSummaries.size < MAX_IN_FLIGHT_SUMMARIES) {
    inFlightSummaries.set(episodeId, request)
    request.finally(() => {
      if (inFlightSummaries.get(episodeId) === request) {
        inFlightSummaries.delete(episodeId)
      }
    }).catch(() => {})
  }
  return request
}

export async function getEpisodeHotCommentSummary(req, res) {
  const episodeId = String(req.params.episodeId || '').trim()

  if (!UUID_PATTERN.test(episodeId)) {
    return res.status(400).json({
      ok: false,
      code: 'INVALID_EPISODE_ID',
      message: 'Valid episode ID is required',
    })
  }

  let stage = 'hot_summary_rpc'
  try {
    const data = await readHotSummary(episodeId)
    stage = 'hot_summary_response'
    if (!data || typeof data.episode_found !== 'boolean') {
      const failure = new Error('Invalid hot comment summary RPC response')
      failure.code = 'INVALID_HOT_SUMMARY_RESPONSE'
      throw failure
    }

    if (!data.episode_found) {
      return res.status(404).json({
        ok: false,
        code: 'EPISODE_NOT_FOUND',
        message: 'Episode not found',
      })
    }
    res.setHeader('Cache-Control', 'private, no-store')
    return res.status(200).json({
      ok: true,
      episode_id: episodeId,
      total: Math.max(0, Number(data.total || 0)),
      hot_comment: data.hot_comment || null,
    })
  } catch (error) {
    const rootCode = String(error?.code || error?.name || 'UNKNOWN')
      .replace(/[^a-zA-Z0-9_]/g, '_')
      .slice(0, 60)

    markRequestDiagnostic({
      feature: 'episode_hot_comment_summary',
      stage,
      error_code: rootCode,
      response_status: 500,
    })
    console.error('GET EPISODE HOT COMMENT SUMMARY ERROR:', error)
    return res.status(500).json({
      ok: false,
      code: 'EPISODE_HOT_COMMENT_SUMMARY_FAILED',
      message: 'Failed to load hot comment summary',
    })
  }
}
