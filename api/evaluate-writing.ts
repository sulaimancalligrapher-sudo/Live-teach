import {
  setCorsHeaders,
  parseBody,
  evaluateWritingWithGemini,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  try {
    const body = parseBody(req);
    const result = await evaluateWritingWithGemini({
      targetTitle: body.targetTitle,
      topic: body.topic,
      category: body.category,
      difficulty: body.difficulty,
      repeatCount: body.repeatCount,
      imageBase64: body.imageBase64,
      imageMimeType: body.imageMimeType,
      lang: body.lang,
      stepStats: body.stepStats || null,
      templateStats: body.templateStats || null,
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
      evaluation: result.evaluation,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err?.message || 'Unexpected writing evaluation error',
    });
  }
}
