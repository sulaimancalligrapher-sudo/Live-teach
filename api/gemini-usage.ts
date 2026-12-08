import {
  setCorsHeaders,
  parseBody,
} from './_shared.ts';
import {
  getGeminiUsageReport,
  updateGeminiUsageSettings,
} from './_geminiUsage.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') {
    return res.status(204).end();
  }

  try {
    if (req.method === 'GET') {
      const report = await getGeminiUsageReport();
      return res.status(200).json(report);
    }

    if (req.method === 'POST') {
      const body = parseBody(req);
      const updated = await updateGeminiUsageSettings({
        planTier: body.planTier,
        dailyLimits: body.dailyLimits,
        resetToday: Boolean(body.resetToday),
      });
      return res.status(200).json(updated);
    }

    return res.status(405).json({ success: false, error: 'Method not allowed' });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Unexpected error in gemini-usage endpoint',
    });
  }
}
