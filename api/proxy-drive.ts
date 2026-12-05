import { setCorsHeaders, isAllowedGoogleDriveRedirectUrl } from './_shared.ts';

function detectMediaContentType(buf: Uint8Array, fallbackType: string | null): string | null {
  if (buf.length >= 4) {
    // WebM / Matroska: 1A 45 DF A3
    if (buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) {
      return 'audio/webm';
    }
    // OGG: "OggS"
    if (buf[0] === 0x4f && buf[1] === 0x67 && buf[2] === 0x67 && buf[3] === 0x53) {
      return 'audio/ogg';
    }
    // WAV: "RIFF"...."WAVE"
    if (
      buf.length >= 12 &&
      buf[0] === 0x52 &&
      buf[1] === 0x49 &&
      buf[2] === 0x46 &&
      buf[3] === 0x46 &&
      buf[8] === 0x57 &&
      buf[9] === 0x41 &&
      buf[10] === 0x56 &&
      buf[11] === 0x45
    ) {
      return 'audio/wav';
    }
    // MP4 / M4A: ...."ftyp"
    if (
      buf.length >= 8 &&
      buf[4] === 0x66 &&
      buf[5] === 0x74 &&
      buf[6] === 0x79 &&
      buf[7] === 0x70
    ) {
      return 'audio/mp4';
    }
    // MP3 ID3 or MPEG sync frame
    if (
      (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
      (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
    ) {
      return 'audio/mpeg';
    }
    // PDF: "%PDF"
    if (buf[0] === 0x25 && buf[1] === 0x50 && buf[2] === 0x44 && buf[3] === 0x46) {
      return 'application/pdf';
    }
  }
  return fallbackType;
}

async function fetchWithDriveRedirects(initialUrl: string, headers: Record<string, string>) {
  let targetUrl = initialUrl;
  let redirectCount = 0;
  let response: Response;
  while (true) {
    response = await fetch(targetUrl, { headers, redirect: 'manual' });
    if (
      response.status === 301 ||
      response.status === 302 ||
      response.status === 303 ||
      response.status === 307 ||
      response.status === 308
    ) {
      const loc = response.headers.get('location');
      if (loc && redirectCount < 5) {
        const nextUrl = loc.startsWith('/') ? `${new URL(targetUrl).origin}${loc}` : loc;
        if (!isAllowedGoogleDriveRedirectUrl(nextUrl)) {
          throw new Error('Blocked unsafe redirect target');
        }
        targetUrl = nextUrl;
        redirectCount += 1;
        continue;
      }
    }
    return response;
  }
}

export default async function handler(req: any, res: any) {
  setCorsHeaders(res);
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).send('Method not allowed');
  }

  const driveId = String(req.query?.id || '').trim();
  if (!driveId || !/^[a-zA-Z0-9_-]{4,120}$/.test(driveId)) {
    return res.status(400).send('Missing or invalid id parameter');
  }

  try {
    const reqHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
    };
    const rangeHeader = req.headers?.range;
    if (typeof rangeHeader === 'string' && rangeHeader.trim()) {
      reqHeaders['Range'] = rangeHeader.trim();
    }

    let response = await fetchWithDriveRedirects(
      `https://drive.google.com/uc?export=download&id=${driveId}`,
      reqHeaders
    );

    if (response.status === 404) {
      return res.status(404).send('الملف غير موجود في Google Drive أو تم حذفه');
    }
    if (response.status === 403) {
      return res
        .status(403)
        .send('ملف Google Drive مقيد الوصول. يرجى ضبط المشاركة إلى أي شخص لديه الرابط.');
    }

    const initialContentType = response.headers.get('content-type') || '';
    if (initialContentType.includes('text/html')) {
      const html = await response.text();
      const confirmMatch = html.match(/confirm=([a-zA-Z0-9_-]+)/);
      if (confirmMatch && confirmMatch[1]) {
        response = await fetchWithDriveRedirects(
          `https://drive.google.com/uc?export=download&id=${driveId}&confirm=${confirmMatch[1]}`,
          reqHeaders
        );
      } else {
        return res
          .status(403)
          .send('يتطلب هذا الملف في Google Drive إذن وصول عام (Anyone with the link)');
      }
    }

    const upstreamType = response.headers.get('content-type');
    const rawArrBuf = await response.arrayBuffer();
    const buf = Buffer.from(rawArrBuf);

    const isGenericOrMedia =
      !upstreamType ||
      upstreamType.startsWith('audio/') ||
      upstreamType.includes('octet-stream') ||
      upstreamType.includes('video/webm') ||
      upstreamType.includes('binary');

    const finalType =
      (isGenericOrMedia ? detectMediaContentType(buf, upstreamType) : upstreamType) ||
      'application/octet-stream';

    res.setHeader('content-type', finalType);
    res.setHeader('cache-control', 'public, max-age=3600');
    res.setHeader('accept-ranges', 'bytes');

    const total = buf.length;
    if (typeof rangeHeader === 'string' && /^bytes=\d*-\d*$/i.test(rangeHeader.trim())) {
      const [startStr, endStr] = rangeHeader.trim().replace(/^bytes=/i, '').split('-');
      const start = startStr ? parseInt(startStr, 10) : 0;
      const end = endStr ? Math.min(parseInt(endStr, 10), total - 1) : total - 1;
      if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end && start < total) {
        const chunk = buf.subarray(start, end + 1);
        res.setHeader('content-range', `bytes ${start}-${end}/${total}`);
        res.setHeader('content-length', String(chunk.length));
        return res.status(206).send(req.method === 'HEAD' ? undefined : chunk);
      }
    }

    res.setHeader('content-length', String(total));
    return res.status(response.status === 206 ? 206 : 200).send(req.method === 'HEAD' ? undefined : buf);
  } catch (err: any) {
    console.error('Vercel proxy-drive error:', err?.message || err);
    return res.status(500).send('Error proxying media from Google Drive');
  }
}
