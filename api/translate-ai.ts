import {
  setCorsHeaders,
  parseBody,
  translateTextWithAiRouter,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const { text, targetLang } = parseBody(req);
    if (!text || typeof text !== 'string') {
      return res.status(400).json({ success: false, error: 'Text is required' });
    }

    const safeLang: 'th' | 'en' = targetLang === 'th' ? 'th' : 'en';
    const result = await translateTextWithAiRouter(text, safeLang);
    if (result?.translated) {
      return res.status(200).json({
        success: true,
        translated: result.translated,
        engine: result.engine,
      });
    }

    return res.status(200).json({ success: false, error: 'Translation unavailable' });
  } catch (err: any) {
    return res.status(500).json({ success: false, error: err?.message || 'Server error' });
  }
}
