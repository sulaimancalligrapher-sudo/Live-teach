import {
  setCorsHeaders,
  parseBody,
  synthesizeSpeechWithGeminiAndFallback,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const { text, lang, skipGemini } = parseBody(req);
    if (!text || typeof text !== 'string' || !text.trim()) {
      return res.status(400).json({ success: false, error: 'Text is required' });
    }

    const safeLang: 'ar' | 'th' | 'en' =
      lang === 'th' ? 'th' : lang === 'en' ? 'en' : 'ar';

    const result = await synthesizeSpeechWithGeminiAndFallback({
      text: text.trim().slice(0, 600),
      lang: safeLang,
      skipGemini: Boolean(skipGemini),
    });

    if (result.success) {
      return res.status(200).json({
        success: true,
        audioDataUrl: result.audioDataUrl,
        source: result.source,
      });
    }

    return res.status(200).json({ success: false, fallback: 'browser' });
  } catch {
    return res.status(200).json({ success: false, fallback: 'browser' });
  }
}
