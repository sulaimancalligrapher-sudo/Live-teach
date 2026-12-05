import {
  setCorsHeaders,
  parseBody,
  isAllowedSpokeUrl,
  redactTelegramConfigSecrets,
} from './_shared.ts';

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();

  if (req.method === 'GET') {
    const targetUrl = String(req.query?.url || '').trim();
    if (!targetUrl || !isAllowedSpokeUrl(targetUrl)) {
      return res.status(400).json({ success: false, error: 'رابط سكربت spoke-2 غير صالح' });
    }
    try {
      const response = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; aistudio-build/1.0)',
        },
        redirect: 'follow',
      });
      const text = await response.text();
      try {
        const json = JSON.parse(text);
        const safeJson = targetUrl.includes('get_telegram_config')
          ? redactTelegramConfigSecrets(json)
          : json;
        return res.status(response.status).json(safeJson);
      } catch {
        return res.status(response.status).json({
          success: false,
          error: 'الاستجابة من سكربت spoke-2 ليست JSON صالحاً',
          rawSnippet: text.slice(0, 200),
        });
      }
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || 'تعذر الاتصال بسكربت spoke-2',
      });
    }
  }

  if (req.method === 'POST') {
    const body = parseBody(req);
    const targetUrl = String(body.url || '').trim();
    const payload = body.payload || {};
    if (!targetUrl || !isAllowedSpokeUrl(targetUrl)) {
      return res.status(400).json({ success: false, error: 'رابط سكربت spoke-2 غير صالح' });
    }
    try {
      const response = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain;charset=utf-8',
          Accept: 'application/json',
          'User-Agent': 'Mozilla/5.0 (compatible; aistudio-build/1.0)',
        },
        body: JSON.stringify(payload),
        redirect: 'follow',
      });
      const text = await response.text();
      try {
        const json = JSON.parse(text);
        return res.status(response.status).json(json);
      } catch {
        return res.status(200).json({ success: response.ok, rawSnippet: text.slice(0, 200) });
      }
    } catch (err: any) {
      return res.status(502).json({
        success: false,
        error: err?.message || 'تعذر إرسال البيانات إلى سكربت spoke-2',
      });
    }
  }

  return res.status(405).json({ success: false, error: 'Method not allowed' });
}
