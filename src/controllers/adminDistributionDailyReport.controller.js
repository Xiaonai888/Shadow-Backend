import { readDistributionDailyReport } from '../services/storyDistributionDailyReport.service.js';

export async function getAdminDistributionDailyReport(req, res) {
  res.set('Cache-Control', 'private, no-store');
  try {
    const report = await readDistributionDailyReport();
    if (!Array.isArray(report?.rows)) throw new Error('INVALID_REPORT');
    return res.status(200).json({
      ok: true,
      ...report,
      rows: report.rows.slice(0, 10),
      limit: 10,
    });
  } catch (error) {
    console.error('DISTRIBUTION_DAILY_REPORT_FAILED', error?.code || 'UNKNOWN');
    return res.status(503).json({ ok: false, code: 'DISTRIBUTION_REPORT_UNAVAILABLE' });
  }
}
