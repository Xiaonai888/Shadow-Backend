import { providerGet, unavailable, observed, validId, safeText } from './providerRead.service.js'
const timestamp = value => { const n = typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN; return Number.isFinite(n) && Math.abs(n) <= 8640000000000000 ? new Date(n).toISOString() : null }
const sha = value => typeof value === 'string' && /^[a-f0-9]{7,64}$/i.test(value) ? value : null

async function vercelProject(project, { env, fetchImpl }) {
  const token = env.SHADOW_INFRA_VERCEL_TOKEN, teamId = env.SHADOW_INFRA_VERCEL_TEAM_ID
  if (!token || !validId(project) || (teamId && !validId(teamId))) return unavailable('NOT_CONFIGURED')
  const result = await providerGet('vercel', '/v6/deployments', { token, fetchImpl, query: { projectId: project, target: 'production', limit: 5, teamId: teamId || undefined } })
  if (result.status !== 'HEALTHY') return result
  if (!Array.isArray(result.data?.deployments)) return unavailable('INVALID_PROVIDER_RESPONSE')
  const deployments = result.data.deployments.filter(d => d?.target === 'production').slice(0,5).map(d => ({ id: safeText(d.uid, 128), state: safeText(d.readyState || d.state, 48), created_at: timestamp(d.createdAt ?? d.created), commit: sha(d.meta?.githubCommitSha) }))
  if (!deployments.length) return unavailable('NO_PRODUCTION_DEPLOYMENT_OBSERVED')
  // Latest attempt can fail while an older deployment still serves production.
  return observed({ deployments, latest_attempt: deployments[0], live_alias_verified: false })
}
async function renderService({ env, fetchImpl }) {
    const token =
    env.SHADOW_INFRA_RENDER_READ_TOKEN ||
    env.RENDER_API_KEY ||
    env.SYSTEM_RENDER_API_KEY

  const service =
    env.SHADOW_INFRA_RENDER_SERVICE_ID ||
    env.RENDER_SERVICE_ID ||
    env.SYSTEM_RENDER_SERVICE_ID
  if (!token || !validId(service)) return unavailable('NOT_CONFIGURED')
  const result = await providerGet('render', `/services/${service}/deploys`, { token, fetchImpl, query: { limit: 5 } })
  if (result.status !== 'HEALTHY') return result
  if (!Array.isArray(result.data)) return unavailable('INVALID_PROVIDER_RESPONSE')
  const deployments = result.data.filter(x => x?.deploy && typeof x.deploy === 'object').slice(0,5).map(({deploy:d}) => ({ id: safeText(d.id,128), state: safeText(d.status,48), created_at: timestamp(d.createdAt), finished_at: timestamp(d.finishedAt), commit: sha(d.commit?.id) }))
  return deployments.length ? observed({ deployments, latest_attempt: deployments[0], live_service_verified: false }) : unavailable('NO_DEPLOYMENT_OBSERVED')
}
export async function inspectDeploymentProviders({ env = process.env, fetchImpl = globalThis.fetch } = {}) {
  const options = { env, fetchImpl }
  const [reader, admin, render] = await Promise.all([vercelProject(env.SHADOW_INFRA_VERCEL_READER_PROJECT_ID, options), vercelProject(env.SHADOW_INFRA_VERCEL_ADMIN_PROJECT_ID, options), renderService(options)])
  return { reader_vercel: reader, admin_vercel: admin, render }
}
