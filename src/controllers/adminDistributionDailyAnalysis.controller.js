import { parseDistributionAnalysisQuery } from '../services/storyDistributionAnalysisQuery.service.js'
import { readDistributionAnalysisPage } from '../services/storyDistributionAnalysisPage.service.js'
import { readCohortPreview } from '../services/storyDistributionCohortPreviewRead.service.js'


export async function getAdminDistributionDailyAnalysis(req, res) {
  res.set('Cache-Control', 'private, no-store')
  let options
  try {
    options = parseDistributionAnalysisQuery(req.query)
  } catch {
    return res.status(400).json({ ok: false, code: 'INVALID_ANALYSIS_QUERY' })
  }

  try {
    const result = await readDistributionAnalysisPage(options)
    return res.status(200).json(result)
  } catch (error) {
    const busy = error?.message === 'ANALYSIS_BUSY'
    console.error('DISTRIBUTION_ANALYSIS_READ_FAILED', error?.code || error?.message || 'UNKNOWN')
    return res.status(busy ? 429 : 503).json({
      ok: false,
      code: busy ? 'DISTRIBUTION_ANALYSIS_BUSY' : 'DISTRIBUTION_ANALYSIS_UNAVAILABLE',
    })
  }
}

export async function getAdminDistributionCohortPreview(req, res) {
  res.set('Cache-Control', 'private, no-store')

  const storyId = req.params.storyId

  if (
    typeof storyId !== 'string' ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(storyId)
  ) {
    return res.status(400).json({
      ok: false,
      code: 'INVALID_STORY_ID',
    })
  }

  let options

  try {
    options = parseDistributionAnalysisQuery(req.query)
  } catch {
    return res.status(400).json({
      ok: false,
      code: 'INVALID_ANALYSIS_QUERY',
    })
  }

  try {
    const result = await readCohortPreview({
      day: options.day,
      storyId: storyId.toLowerCase(),
    })

    return res.status(200).json({
      ...result,
      ok: true,
    })
  } catch (error) {
    console.error(
      'DISTRIBUTION_COHORT_PREVIEW_FAILED',
      error?.code || 'UNKNOWN'
    )

    return res.status(503).json({
      ok: false,
      code: 'COHORT_PREVIEW_UNAVAILABLE',
    })
  }
}
