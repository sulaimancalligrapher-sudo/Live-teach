import { GoogleGenAI } from '@google/genai';

export const DEFAULT_SPOKE2_WEBHOOK_URL =
  'https://script.google.com/macros/s/AKfycbwQ15Ic3QPpITK1GlWOMYY8PQBBhmWxuYuFa5nbHIPqS3A9_z9p9r-4Nd0VfWn6yKpO3g/exec';

export function setCorsHeaders(res: any) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type'
  );
}

export function parseBody(req: any): Record<string, any> {
  if (!req || req.body === undefined || req.body === null) return {};
  if (typeof req.body === 'string') {
    try {
      return JSON.parse(req.body || '{}');
    } catch {
      return {};
    }
  }
  return typeof req.body === 'object' ? req.body : {};
}

export function isAllowedSpokeUrl(raw: string): boolean {
  try {
    const parsed = new URL(String(raw || '').trim());
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'script.google.com' ||
        parsed.hostname.endsWith('.googleusercontent.com'))
    );
  } catch {
    return false;
  }
}

export function isAllowedGoogleDriveRedirectUrl(raw: string): boolean {
  try {
    const parsed = new URL(String(raw || '').trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'drive.google.com' ||
      host === 'docs.google.com' ||
      host.endsWith('.google.com') ||
      host.endsWith('.googleusercontent.com')
    );
  } catch {
    return false;
  }
}

export function redactTelegramConfigSecrets(json: any): any {
  if (!json || typeof json !== 'object') return json;
  const clone = Array.isArray(json) ? [...json] : { ...json };
  const redactCfg = (cfg: any) => {
    if (!cfg || typeof cfg !== 'object') return cfg;
    const out = { ...cfg };
    if ('botToken' in out) {
      out.hasBotToken = Boolean(String(out.botToken || '').trim());
      delete out.botToken;
    }
    return out;
  };
  if (clone.config && typeof clone.config === 'object') {
    clone.config = redactCfg(clone.config);
  }
  if (clone.data && typeof clone.data === 'object') {
    clone.data = redactCfg(clone.data);
  }
  if ('botToken' in clone) {
    clone.hasBotToken = Boolean(String(clone.botToken || '').trim());
    delete clone.botToken;
  }
  return clone;
}

interface CachedTelegramMeta {
  fetchedAt: number;
  botToken: string;
  botUsername: string;
  adminChatId: string;
}

const tgConfigCache = new Map<string, CachedTelegramMeta>();
const TG_CACHE_TTL_MS = 5 * 60_000;

export async function resolveServerTelegramConfig(webhookUrl?: string): Promise<{
  botToken: string;
  botUsername: string;
  adminChatId: string;
  tokenSource: 'env' | 'spoke2' | 'none';
  error?: string;
}> {
  const env = (globalThis as any).process?.env || {};
  const envToken = String(env.TELEGRAM_BOT_TOKEN || '').trim();
  const envAdminChatId = String(env.TELEGRAM_ADMIN_CHAT_ID || '').trim();
  const envBotUsername = String(env.TELEGRAM_BOT_USERNAME || '').trim();

  const candidateUrl =
    webhookUrl && isAllowedSpokeUrl(webhookUrl)
      ? webhookUrl.trim()
      : DEFAULT_SPOKE2_WEBHOOK_URL;

  const cached = tgConfigCache.get(candidateUrl);
  if (cached && Date.now() - cached.fetchedAt < TG_CACHE_TTL_MS) {
    const token = envToken || cached.botToken;
    return {
      botToken: token,
      botUsername: envBotUsername || cached.botUsername,
      adminChatId: envAdminChatId || cached.adminChatId,
      tokenSource: envToken ? 'env' : cached.botToken ? 'spoke2' : 'none',
    };
  }

  let spokeBotToken = '';
  let spokeBotUsername = '';
  let spokeAdminChatId = '';
  let fetchError = '';

  try {
    const sep = candidateUrl.includes('?') ? '&' : '?';
    const targetUrl = `${candidateUrl}${sep}action=get_telegram_config&_t=${Date.now()}`;
    const response = await fetch(targetUrl, {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Mozilla/5.0 (compatible; aistudio-build/1.0)',
      },
      redirect: 'follow',
    });
    const text = await response.text();
    const json = JSON.parse(text);
    const cfg = json?.config || json?.data || json;
    if (json && json.success !== false && cfg) {
      spokeBotToken = String(cfg.botToken || '').trim();
      spokeBotUsername = String(cfg.botUsername || '').trim();
      spokeAdminChatId = String(cfg.adminChatId || '').trim();
      tgConfigCache.set(candidateUrl, {
        fetchedAt: Date.now(),
        botToken: spokeBotToken,
        botUsername: spokeBotUsername,
        adminChatId: spokeAdminChatId,
      });
    } else {
      fetchError = String(json?.error || json?.message || 'تعذر قراءة إعدادات تيليغرام');
    }
  } catch (err: any) {
    fetchError = err?.message || 'تعذر الاتصال بإعدادات تيليغرام في spoke-2';
  }

  const finalToken = envToken || spokeBotToken;
  return {
    botToken: finalToken,
    botUsername: envBotUsername || spokeBotUsername,
    adminChatId: envAdminChatId || spokeAdminChatId,
    tokenSource: envToken ? 'env' : spokeBotToken ? 'spoke2' : 'none',
    error: finalToken ? undefined : fetchError || 'توكن بوت تيليغرام غير مضبوط',
  };
}

export async function sendDirectTelegramApi(params: {
  botToken: string;
  chatId: string;
  message: string;
  photoUrl?: string;
}): Promise<{ success: boolean; sentCount: number; message?: string }> {
  const token = String(params.botToken || '').trim();
  const chatId = String(params.chatId || '').trim();
  const text = String(params.message || '').trim().slice(0, 4096);
  const photoUrl = String(params.photoUrl || '').trim();

  if (!token) {
    return {
      success: false,
      sentCount: 0,
      message: 'توكن بوت تيليغرام غير متوفر على الخادم',
    };
  }
  if (!chatId || chatId.length > 64) {
    return {
      success: false,
      sentCount: 0,
      message: 'معرف تيليغرام (Chat ID) غير صالح أو فارغ',
    };
  }
  if (!text) {
    return {
      success: false,
      sentCount: 0,
      message: 'نص الرسالة فارغ',
    };
  }

  const isSafePhoto = /^https:\/\/.+/i.test(photoUrl);
  const endpoint = isSafePhoto ? 'sendPhoto' : 'sendMessage';
  const apiUrl = `https://api.telegram.org/bot${encodeURIComponent(token)}/${endpoint}`;

  const postTelegram = async (withHtml: boolean) => {
    const bodyObj: Record<string, any> = isSafePhoto
      ? {
          chat_id: chatId,
          photo: photoUrl,
          caption: text.slice(0, 1024),
          ...(withHtml ? { parse_mode: 'HTML' } : {}),
        }
      : {
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
          ...(withHtml ? { parse_mode: 'HTML' } : {}),
        };

    const r = await fetch(apiUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
    });
    const json: any = await r.json().catch(() => null);
    return { status: r.status, ok: Boolean(r.ok && json?.ok), json };
  };

  try {
    let attempt = await postTelegram(true);
    if (!attempt.ok) {
      const desc = String(attempt.json?.description || '');
      if (attempt.status === 400 && /can't parse entities|parse_mode/i.test(desc)) {
        attempt = await postTelegram(false);
      }
    }

    if (attempt.ok) {
      return {
        success: true,
        sentCount: 1,
        message: 'تم الإرسال عبر تيليغرام بنجاح',
      };
    }

    const rawDesc = String(attempt.json?.description || '').trim();
    let friendly = rawDesc || `فشل الإرسال من Telegram (HTTP ${attempt.status})`;
    if (/chat not found/i.test(rawDesc)) {
      friendly = 'المعرف غير موجود أو لم يبدأ الطالب محادثة /start مع البوت';
    } else if (/bot was blocked by the user/i.test(rawDesc)) {
      friendly = 'قام المستخدم بحظر البوت في تيليغرام';
    } else if (/Unauthorized/i.test(rawDesc)) {
      friendly = 'توكن بوت تيليغرام غير صحيح أو منتهي الصلاحية';
    } else if (/user is deactivated/i.test(rawDesc)) {
      friendly = 'حساب تيليغرام الخاص بالمستلم غير نشط';
    }
    return {
      success: false,
      sentCount: 0,
      message: friendly,
    };
  } catch (err: any) {
    return {
      success: false,
      sentCount: 0,
      message: err?.message || 'تعذر الاتصال بخادم Telegram API',
    };
  }
}

export function cleanJsonText(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/```$/i, '')
    .trim();
}

export function getGeminiClient(): GoogleGenAI | null {
  const env = (globalThis as any).process?.env || {};
  const apiKey = env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY;
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

export async function translateViaGoogleFree(
  text: string,
  targetLang: 'th' | 'en'
): Promise<string | null> {
  try {
    const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ar&tl=${targetLang}&dt=t&q=${encodeURIComponent(
      text.slice(0, 800)
    )}`;
    const r = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; aistudio-build/1.0)' },
    });
    if (!r.ok) return null;
    const json: any = await r.json();
    if (Array.isArray(json?.[0])) {
      const joined = json[0]
        .map((seg: any) => seg?.[0] || '')
        .join('')
        .trim();
      if (joined && joined !== text) return joined;
    }
    return null;
  } catch {
    return null;
  }
}

export async function translateViaMyMemory(
  text: string,
  targetLang: 'th' | 'en'
): Promise<string | null> {
  try {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(
      text.slice(0, 500)
    )}&langpair=ar|${targetLang}`;
    const r = await fetch(url);
    if (!r.ok) return null;
    const json: any = await r.json();
    const candidate = String(json?.responseData?.translatedText || '').trim();
    if (
      candidate &&
      candidate !== text &&
      !candidate.toUpperCase().includes('MYMEMORY WARNING')
    ) {
      return candidate;
    }
    return null;
  } catch {
    return null;
  }
}

export async function translateWithHttpFallbacks(
  text: string,
  targetLang: 'th' | 'en'
): Promise<string> {
  const g = await translateViaGoogleFree(text, targetLang);
  if (g) return g;
  const mm = await translateViaMyMemory(text, targetLang);
  if (mm) return mm;
  return '';
}
