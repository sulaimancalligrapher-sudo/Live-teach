import { setCorsHeaders } from './_shared.ts';

function isPrivateOrBlockedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host.endsWith('.local') ||
    host.includes('metadata.google')
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const m172 = /^172\.(\d+)\./.exec(host);
  if (m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31) {
    return true;
  }
  return false;
}

function normalizeImageFetchUrl(raw: string): string {
  const trimmed = String(raw || '').trim();
  const driveIdMatch =
    trimmed.match(/drive\.google\.com\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    trimmed.match(/drive\.google\.com\/open\?id=([a-zA-Z0-9_-]+)/) ||
    trimmed.match(/drive\.google\.com\/uc\?.*id=([a-zA-Z0-9_-]+)/);
  if (driveIdMatch?.[1]) {
    return `https://drive.google.com/uc?export=download&id=${driveIdMatch[1]}`;
  }
  return trimmed;
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  const rawUrl = String(req.query?.url || '').trim();
  if (!rawUrl) {
    return res.status(400).json({ success: false, error: 'Missing url parameter' });
  }

  let parsed: URL;
  try {
    const normalized = normalizeImageFetchUrl(rawUrl);
    parsed = new URL(normalized);
  } catch {
    return res.status(400).json({ success: false, error: 'Invalid image URL' });
  }

  if ((parsed.protocol !== 'https:' && parsed.protocol !== 'http:') || isPrivateOrBlockedHost(parsed.hostname)) {
    return res.status(403).json({ success: false, error: 'Blocked URL protocol or host' });
  }

  try {
    const resp = await fetch(parsed.toString(), {
      method: 'GET',
      redirect: 'follow',
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; aistudio-build/1.0)',
        Accept: 'image/*,*/*;q=0.8',
      },
    });
    if (!resp.ok) {
      return res.status(resp.status).json({ success: false, error: `Upstream returned ${resp.status}` });
    }
    const contentType = String(resp.headers.get('content-type') || 'image/png').split(';')[0].trim();
    if (!contentType.startsWith('image/') && contentType !== 'application/octet-stream') {
      return res.status(415).json({ success: false, error: 'URL did not return an image' });
    }
    const arrayBuf = await resp.arrayBuffer();
    if (arrayBuf.byteLength > 8 * 1024 * 1024) {
      return res.status(413).json({ success: false, error: 'Image too large' });
    }
    res.setHeader('Content-Type', contentType.startsWith('image/') ? contentType : 'image/png');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    return res.status(200).send(Buffer.from(arrayBuf));
  } catch (err: any) {
    return res.status(502).json({ success: false, error: err?.message || 'Image fetch failed' });
  }
}
