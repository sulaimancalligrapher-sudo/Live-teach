import {
  setCorsHeaders,
  parseBody,
  evaluatePronunciationWithGemini,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const body = parseBody(req);
    const result = await evaluatePronunciationWithGemini({
      targetWord: body.targetWord,
      category: body.category,
      makhrajTip: body.makhrajTip,
      repeatCount: body.repeatCount,
      difficultyLevel: body.difficultyLevel,
      spokenText: body.spokenText,
      audioBase64: body.audioBase64,
      audioMimeType: body.audioMimeType,
      lang: body.lang,
    });

    if (!result.success) {
      return res.status(result.statusCode || 500).json({
        success: false,
        error: result.error || 'Evaluation failed',
        retryable: Boolean(result.retryable),
      });
    }

    return res.status(200).json({
      success: true,
      transcript: result.transcript || '',
      evaluation: result.evaluation,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Unexpected evaluation error',
    });
  }
}
