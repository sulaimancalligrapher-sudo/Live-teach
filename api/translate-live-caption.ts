import {
  setCorsHeaders,
  parseBody,
  translateLiveCaptionWithAiRouter,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const { text } = parseBody(req);
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ success: false, error: 'Text is required' });
    }

    const result = await translateLiveCaptionWithAiRouter(text);
    return res.status(200).json({
      success: Boolean(result && (result.th || result.en)),
      th: result?.th || '',
      en: result?.en || '',
      engine: result?.engine || 'none',
    });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Server error' });
  }
}
