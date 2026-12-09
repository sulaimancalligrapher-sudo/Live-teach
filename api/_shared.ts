import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { GeminiFeatureKey, recordGeminiApiCall } from './_geminiUsage.ts';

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
  const apiKey = String(
    env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || ''
  ).trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

export function getGeminiTtsClient(): GoogleGenAI | null {
  const env = (globalThis as any).process?.env || {};
  const apiKey = String(
    env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || ''
  ).trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {
      headers: { 'User-Agent': 'aistudio-build' },
    },
  });
}

function pcmBase64ToWavBase64(pcmBase64: string, sampleRate = 24000, channels = 1, bitsPerSample = 16): string {
  const bufObj = (globalThis as any).Buffer;
  if (!bufObj) return pcmBase64;
  const pcmBuf: Buffer = bufObj.from(pcmBase64, 'base64');
  // Already has RIFF/WAVE header
  if (pcmBuf.length >= 12 && pcmBuf.subarray(0, 4).toString('ascii') === 'RIFF') {
    return pcmBase64;
  }
  const byteRate = (sampleRate * channels * bitsPerSample) / 8;
  const blockAlign = (channels * bitsPerSample) / 8;
  const header = bufObj.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + pcmBuf.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(channels, 22);
  header.writeUInt32LE(sampleRate, 24);
  header.writeUInt32LE(byteRate, 28);
  header.writeUInt16LE(blockAlign, 32);
  header.writeUInt16LE(bitsPerSample, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(pcmBuf.length, 40);
  return bufObj.concat([header, pcmBuf]).toString('base64');
}

// Short in-memory cooldown when a model hits 429 RESOURCE_EXHAUSTED so we don't repeatedly hammer an exhausted quota
const model429CooldownMap = new Map<string, number>();

export function getGroqApiKey(): string {
  const env = (globalThis as any).process?.env || {};
  return String(env.GROQ_API_KEY || '').trim();
}

export async function synthesizeSpeechWithGeminiAndFallback(params: {
  text: string;
  lang: 'ar' | 'th' | 'en';
  skipGemini?: boolean;
}): Promise<
  | { success: true; audioDataUrl: string; source: 'gemini-tts' | 'google-tts' }
  | { success: false; fallback: 'browser' }
> {
  const cleanText = String(params.text || '').trim().slice(0, 600);
  if (!cleanText) return { success: false, fallback: 'browser' };

  const safeLang: 'ar' | 'th' | 'en' =
    params.lang === 'th' ? 'th' : params.lang === 'en' ? 'en' : 'ar';
  const langLabel =
    safeLang === 'th' ? 'Thai' : safeLang === 'en' ? 'English' : 'Arabic';

  // 1. Primary: Gemini 3.8 Flash Lite TTS (skipped completely when skipGemini is true, e.g., student live subtitles)
  const ttsAi = params.skipGemini ? null : getGeminiTtsClient();
  const ttsCooldownUntil = model429CooldownMap.get('gemini-3.8-flash-lite-tts') || 0;
  if (ttsAi && Date.now() >= ttsCooldownUntil) {
    try {
      const response = await ttsAi.models.generateContent({
        model: 'gemini-3.8-flash-lite-tts',
        contents: [
          {
            role: 'user',
            parts: [
              {
                text: cleanText,
                speechMetadata: {
                  style: `Clear, natural ${langLabel} pronunciation at a comfortable classroom pace`,
                },
              } as any,
            ],
          },
        ],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: { voiceName: 'Kore' },
            },
          },
        },
      });
      const inlineData = response.candidates?.[0]?.content?.parts?.[0]?.inlineData;
      recordGeminiApiCall({
        model: 'gemini-3.8-flash-lite-tts',
        feature: 'tts',
        success: Boolean(inlineData?.data),
        statusCode: inlineData?.data ? 200 : 500,
        errorMessage: inlineData?.data ? undefined : 'No audio inlineData returned',
        usageMetadata: (response as any)?.usageMetadata || null,
      });
      if (inlineData?.data) {
        const rawMime = String(inlineData.mimeType || 'audio/wav').toLowerCase();
        const needsWavWrap =
          rawMime.includes('pcm') || rawMime.includes('l16') || !rawMime.includes('wav');
        const wavB64 = needsWavWrap
          ? pcmBase64ToWavBase64(inlineData.data)
          : inlineData.data;
        const mime = needsWavWrap ? 'audio/wav' : inlineData.mimeType || 'audio/wav';
        return {
          success: true,
          audioDataUrl: `data:${mime};base64,${wavB64}`,
          source: 'gemini-tts',
        };
      }
    } catch (err: any) {
      const st = extractGeminiHttpStatus(err);
      if (st === 429) {
        model429CooldownMap.set('gemini-3.8-flash-lite-tts', Date.now() + 120_000);
      }
      recordGeminiApiCall({
        model: 'gemini-3.8-flash-lite-tts',
        feature: 'tts',
        success: false,
        statusCode: st,
        errorMessage: String(err?.message || err || ''),
      });
      console.warn('Gemini TTS error (falling back cleanly):', err?.message || err);
    }
  }

  // 2. Fallback: Google Translate TTS audio/mpeg proxy
  try {
    const gttsChunk = cleanText.slice(0, 200);
    const gttsUrl = `https://translate.googleapis.com/translate_tts?ie=UTF-8&client=tw-ob&tl=${safeLang}&q=${encodeURIComponent(
      gttsChunk
    )}`;
    const audioRes = await fetch(gttsUrl, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; aistudio-build/1.0)',
      },
    });
    if (audioRes.ok) {
      const arrBuf = await audioRes.arrayBuffer();
      if (arrBuf.byteLength > 256) {
        const b64 = (globalThis as any).Buffer
          ? (globalThis as any).Buffer.from(arrBuf).toString('base64')
          : '';
        if (b64) {
          return {
            success: true,
            audioDataUrl: `data:audio/mpeg;base64,${b64}`,
            source: 'google-tts',
          };
        }
      }
    }
  } catch {}

  return { success: false, fallback: 'browser' };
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

function getGradeLabelAr(score: number): string {
  if (score >= 90) return 'ممتاز';
  if (score >= 78) return 'جيد جداً';
  if (score >= 65) return 'جيد';
  if (score >= 50) return 'مقبول';
  return 'يحتاج إلى إعادة';
}

function normalizeEvalLang(raw?: string): 'ar' | 'th' | 'en' {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'th' || s.startsWith('th')) return 'th';
  if (s === 'en' || s.startsWith('en')) return 'en';
  return 'ar';
}

function getLocalizedGradeLabelServer(score: number, lang: 'ar' | 'th' | 'en'): string {
  const ar = getGradeLabelAr(score);
  if (lang === 'ar') return ar;
  if (lang === 'th') {
    if (score >= 90) return 'ดีเยี่ยม';
    if (score >= 78) return 'ดีมาก';
    if (score >= 65) return 'ดี';
    if (score >= 50) return 'พอใช้';
    return 'ต้องลองอีกครั้ง';
  }
  if (score >= 90) return 'Excellent';
  if (score >= 78) return 'Very Good';
  if (score >= 65) return 'Good';
  if (score >= 50) return 'Fair';
  return 'Needs Retry';
}

const GROQ_CHAT_MODEL = 'llama-3.3-70b-versatile';
const GROQ_VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
const GROQ_VISION_MONITOR_KEY = 'groq/llama-4-scout-vision';
const GROQ_WHISPER_MODEL = 'whisper-large-v3-turbo';

function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractGeminiHttpStatus(err: any): number {
  const direct = Number(err?.status || err?.code || err?.error?.code || 0);
  if (direct >= 400 && direct < 600) return direct;
  const msg = String(err?.message || '');
  if (msg.includes('429') || /RESOURCE_EXHAUSTED|quota|rate[- ]limit/i.test(msg)) {
    return 429;
  }
  if (msg.includes('503') || /UNAVAILABLE|overloaded/i.test(msg)) {
    return 503;
  }
  return 500;
}

function isRetryableGeminiCascadeError(err: any): boolean {
  const status = extractGeminiHttpStatus(err);
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function isTransientServerSpikeError(status: number): boolean {
  return status === 500 || status === 502 || status === 503 || status === 504;
}

function formatFriendlyGeminiErrorMessage(err: any, lang: 'ar' | 'th' | 'en', fallbackAr: string): string {
  const status = extractGeminiHttpStatus(err);
  if (status === 429) {
    if (lang === 'th') {
      return 'โควตาการใช้งาน AI ฟรีรายวันเต็มชั่วคราว กรุณาลองใหม่ภายหลัง หรือเปิดใช้งาน Billing / คีย์แบบชำระเงินใน Settings > Secrets';
    }
    if (lang === 'en') {
      return 'Free-tier AI daily quota has been reached. Please retry later or enable billing for your key in project Settings > Secrets.';
    }
    return 'تم استهلاك الحد اليومي المجاني لخدمة التقييم الذكي مؤقتاً. يرجى المحاولة لاحقاً أو تفعيل الفوترة للمفتاح في إعدادات المشروع (Settings > Secrets).';
  }

  let rawMsg = String(err?.message || '').trim();
  if (rawMsg.startsWith('{')) {
    try {
      const parsed = JSON.parse(rawMsg);
      rawMsg = String(parsed?.error?.message || parsed?.message || rawMsg).trim();
    } catch {}
  }

  if (!rawMsg || rawMsg.length > 260) {
    if (lang === 'th') return 'ไม่สามารถประเมินผลด้วย AI ได้ในขณะนี้ กรุณาลองใหม่อีกครั้ง';
    if (lang === 'en') return 'Unable to evaluate with AI right now. Please try again.';
    return fallbackAr;
  }
  return rawMsg;
}

async function generateWithGeminiModel(
  ai: GoogleGenAI,
  candidate: { model: string; thinkingLevel: ThinkingLevel; transientRetries: number },
  requestBase: {
    contents: any;
    responseSchema: Record<string, any>;
    feature: GeminiFeatureKey;
  }
) {
  const cooldownUntil = model429CooldownMap.get(candidate.model) || 0;
  if (Date.now() < cooldownUntil) {
    const quotaErr: any = new Error(`429 RESOURCE_EXHAUSTED (cooldown active for ${candidate.model})`);
    quotaErr.status = 429;
    throw quotaErr;
  }

  const maxAttempts = 1 + Math.max(0, candidate.transientRetries);
  let lastErr: any = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      const response = await ai.models.generateContent({
        model: candidate.model,
        contents: requestBase.contents,
        config: {
          thinkingConfig: { thinkingLevel: candidate.thinkingLevel },
          responseMimeType: 'application/json',
          responseSchema: requestBase.responseSchema,
        },
      });
      recordGeminiApiCall({
        model: candidate.model,
        feature: requestBase.feature,
        success: true,
        statusCode: 200,
        usageMetadata: (response as any)?.usageMetadata || null,
      });
      return response;
    } catch (err: any) {
      const status = extractGeminiHttpStatus(err);
      if (status === 429) {
        model429CooldownMap.set(candidate.model, Date.now() + 60_000);
      }
      recordGeminiApiCall({
        model: candidate.model,
        feature: requestBase.feature,
        success: false,
        statusCode: status,
        errorMessage: String(err?.message || err || ''),
      });
      lastErr = err;

      if (attempt < maxAttempts && isTransientServerSpikeError(status)) {
        console.warn(
          `Gemini model ${candidate.model} transient error (${status}), retrying same model in 850ms...`
        );
        await sleepMs(850);
        continue;
      }
      throw err;
    }
  }
  throw lastErr;
}

async function callGroqChatCompletion(params: {
  apiModel: string;
  monitorKey: string;
  messages: any[];
  responseFormatJson?: boolean;
  feature: GeminiFeatureKey;
  maxTokens?: number;
}): Promise<string | null> {
  const groqKey = getGroqApiKey();
  if (!groqKey) return null;
  const cooldownUntil = model429CooldownMap.get(params.monitorKey) || 0;
  if (Date.now() < cooldownUntil) return null;

  try {
    const resp = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${groqKey}`,
      },
      body: JSON.stringify({
        model: params.apiModel,
        messages: params.messages,
        temperature: 0.2,
        max_tokens: params.maxTokens || 700,
        ...(params.responseFormatJson ? { response_format: { type: 'json_object' } } : {}),
      }),
    });

    const json: any = await resp.json().catch(() => null);
    if (!resp.ok) {
      const st = Number(resp.status || 500);
      if (st === 429) {
        model429CooldownMap.set(params.monitorKey, Date.now() + 60_000);
      }
      recordGeminiApiCall({
        model: params.monitorKey,
        feature: params.feature,
        success: false,
        statusCode: st,
        errorMessage: String(json?.error?.message || `Groq HTTP ${st}`),
      });
      return null;
    }

    const content = String(json?.choices?.[0]?.message?.content || '').trim();
    const usage = json?.usage;
    recordGeminiApiCall({
      model: params.monitorKey,
      feature: params.feature,
      success: Boolean(content),
      statusCode: content ? 200 : 500,
      usageMetadata: usage
        ? {
            promptTokenCount: Number(usage.prompt_tokens || 0),
            candidatesTokenCount: Number(usage.completion_tokens || 0),
            totalTokenCount: Number(usage.total_tokens || 0),
          }
        : null,
    });
    return content || null;
  } catch (err: any) {
    recordGeminiApiCall({
      model: params.monitorKey,
      feature: params.feature,
      success: false,
      statusCode: 500,
      errorMessage: String(err?.message || err || 'Groq network error'),
    });
    return null;
  }
}

async function transcribeAudioWithGroqWhisper(params: {
  audioBase64: string;
  audioMimeType: string;
  promptWord?: string;
  feature: GeminiFeatureKey;
}): Promise<string> {
  const groqKey = getGroqApiKey();
  const monitorKey = `groq/${GROQ_WHISPER_MODEL}`;
  if (!groqKey || !params.audioBase64) return '';
  const cooldownUntil = model429CooldownMap.get(monitorKey) || 0;
  if (Date.now() < cooldownUntil) return '';

  const bufObj = (globalThis as any).Buffer;
  if (!bufObj) return '';

  try {
    const audioBuf: Buffer = bufObj.from(params.audioBase64, 'base64');
    if (!audioBuf || audioBuf.length < 128) return '';

    const ext = params.audioMimeType.includes('mp4')
      ? 'm4a'
      : params.audioMimeType.includes('ogg')
      ? 'ogg'
      : params.audioMimeType.includes('wav')
      ? 'wav'
      : 'webm';

    const form = new FormData();
    const audioBytes = new Uint8Array(audioBuf);
    form.append('file', new Blob([audioBytes], { type: params.audioMimeType || 'audio/webm' }), `speech.${ext}`);
    form.append('model', GROQ_WHISPER_MODEL);
    form.append('language', 'ar');
    form.append('temperature', '0');
    if (params.promptWord) {
      form.append('prompt', `كلمة عربية: ${params.promptWord}`);
    }

    const resp = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${groqKey}`,
      },
      body: form,
    });

    const json: any = await resp.json().catch(() => null);
    if (!resp.ok) {
      const st = Number(resp.status || 500);
      if (st === 429) {
        model429CooldownMap.set(monitorKey, Date.now() + 60_000);
      }
      recordGeminiApiCall({
        model: monitorKey,
        feature: params.feature,
        success: false,
        statusCode: st,
        errorMessage: String(json?.error?.message || `Groq Whisper HTTP ${st}`),
      });
      return '';
    }

    const txt = String(json?.text || '').trim();
    recordGeminiApiCall({
      model: monitorKey,
      feature: params.feature,
      success: true,
      statusCode: 200,
    });
    return txt;
  } catch (err: any) {
    recordGeminiApiCall({
      model: monitorKey,
      feature: params.feature,
      success: false,
      statusCode: 500,
      errorMessage: String(err?.message || err || 'Groq Whisper error'),
    });
    return '';
  }
}

// Unified Translation Router: 1) gemini-3.1-flash-lite -> 2) Groq (silent backup) -> 3) Google Free -> MyMemory
export async function translateTextWithAiRouter(
  text: string,
  targetLang: 'th' | 'en'
): Promise<{ translated: string; engine: string } | null> {
  const safeLang: 'th' | 'en' = targetLang === 'th' ? 'th' : 'en';
  const langName = safeLang === 'th' ? 'Thai' : 'English';
  const prompt = `Translate the following educational text from Arabic to natural, idiomatic ${langName}. Return ONLY the direct translation text with no markdown, quotes, or conversational explanations:\n\n${text}`;

  const ai = getGeminiClient();
  const geminiCooldownUntil = model429CooldownMap.get('gemini-3.1-flash-lite') || 0;
  if (ai && Date.now() >= geminiCooldownUntil) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: prompt,
      });
      const translated = (response.text || '').trim().replace(/^["']|["']$/g, '');
      recordGeminiApiCall({
        model: 'gemini-3.1-flash-lite',
        feature: 'translation',
        success: true,
        statusCode: 200,
        usageMetadata: (response as any)?.usageMetadata || null,
      });
      if (translated && translated !== text) {
        return { translated, engine: 'gemini' };
      }
    } catch (apiErr: any) {
      const stCode = extractGeminiHttpStatus(apiErr);
      if (stCode === 429) {
        model429CooldownMap.set('gemini-3.1-flash-lite', Date.now() + 60_000);
      }
      recordGeminiApiCall({
        model: 'gemini-3.1-flash-lite',
        feature: 'translation',
        success: false,
        statusCode: stCode,
        errorMessage: String(apiErr?.message || apiErr || ''),
      });
      console.warn('Gemini translate error, trying backup:', apiErr?.message || apiErr);
    }
  }

  // Silent 2nd Backup: Groq (only when Gemini failed or exhausted)
  const groqOut = await callGroqChatCompletion({
    apiModel: GROQ_CHAT_MODEL,
    monitorKey: `groq/${GROQ_CHAT_MODEL}`,
    feature: 'translation',
    messages: [{ role: 'user', content: prompt }],
    maxTokens: 400,
  });
  if (groqOut) {
    const clean = groqOut.replace(/^["']|["']$/g, '').trim();
    if (clean && clean !== text) {
      return { translated: clean, engine: 'groq' };
    }
  }

  const httpFallback = await translateWithHttpFallbacks(text, safeLang);
  if (httpFallback) {
    return { translated: httpFallback, engine: 'http-fallback' };
  }
  return null;
}

export async function translateLiveCaptionWithAiRouter(
  text: string
): Promise<{ th: string; en: string; engine: string } | null> {
  const prompt = `Translate this spoken Arabic educational sentence into natural, idiomatic Thai and English. Return ONLY a strict JSON object with keys "th" and "en" without markdown formatting or conversational text. Example: {"th": "...", "en": "..."}\n\nArabic: "${text}"`;

  const ai = getGeminiClient();
  const geminiCooldownUntil = model429CooldownMap.get('gemini-3.1-flash-lite') || 0;
  if (ai && Date.now() >= geminiCooldownUntil) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      recordGeminiApiCall({
        model: 'gemini-3.1-flash-lite',
        feature: 'translation',
        success: true,
        statusCode: 200,
        usageMetadata: (response as any)?.usageMetadata || null,
      });
      const parsed = JSON.parse(cleanJsonText(response.text || '{}'));
      if (parsed.th || parsed.en) {
        return {
          th: String(parsed.th || '').trim(),
          en: String(parsed.en || '').trim(),
          engine: 'gemini',
        };
      }
    } catch (apiErr: any) {
      const stCode = extractGeminiHttpStatus(apiErr);
      if (stCode === 429) {
        model429CooldownMap.set('gemini-3.1-flash-lite', Date.now() + 60_000);
      }
      recordGeminiApiCall({
        model: 'gemini-3.1-flash-lite',
        feature: 'translation',
        success: false,
        statusCode: stCode,
        errorMessage: String(apiErr?.message || apiErr || ''),
      });
      console.warn('Gemini live caption error, trying backup:', apiErr?.message || apiErr);
    }
  }

  // Silent 2nd Backup: Groq
  const groqRaw = await callGroqChatCompletion({
    apiModel: GROQ_CHAT_MODEL,
    monitorKey: `groq/${GROQ_CHAT_MODEL}`,
    feature: 'translation',
    messages: [{ role: 'user', content: prompt }],
    responseFormatJson: true,
    maxTokens: 350,
  });
  if (groqRaw) {
    try {
      const parsed = JSON.parse(cleanJsonText(groqRaw));
      if (parsed?.th || parsed?.en) {
        return {
          th: String(parsed.th || '').trim(),
          en: String(parsed.en || '').trim(),
          engine: 'groq',
        };
      }
    } catch {}
  }

  const [th, en] = await Promise.all([
    translateWithHttpFallbacks(text, 'th'),
    translateWithHttpFallbacks(text, 'en'),
  ]);
  if (th || en) {
    return { th, en, engine: 'http-fallback' };
  }
  return null;
}

export async function translateBatchWithAiRouter(
  items: Array<{ key: string; ar: string }>
): Promise<{ translations: Record<string, { th: string; en: string }>; engine: string }> {
  const prompt = `Translate each of the following Arabic educational phrases into natural Thai (th) and English (en).
Return ONLY a valid JSON object matching this exact schema (use the exact "key" values provided):
{
  "keyName": { "th": "Thai translation", "en": "English translation" }
}

Input items:
${JSON.stringify(items.map((i: any) => ({ key: String(i.key), ar: String(i.ar || '') })))}
`;

  const ai = getGeminiClient();
  const geminiCooldownUntil = model429CooldownMap.get('gemini-3.1-flash-lite') || 0;
  if (ai && Date.now() >= geminiCooldownUntil) {
    try {
      const response = await ai.models.generateContent({
        model: 'gemini-3.1-flash-lite',
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });
      recordGeminiApiCall({
        model: 'gemini-3.1-flash-lite',
        feature: 'translation',
        success: true,
        statusCode: 200,
        usageMetadata: (response as any)?.usageMetadata || null,
      });
      const parsed = JSON.parse(cleanJsonText(response.text || '{}'));
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return { translations: parsed, engine: 'gemini' };
      }
    } catch (apiErr: any) {
      const stCode = extractGeminiHttpStatus(apiErr);
      if (stCode === 429) {
        model429CooldownMap.set('gemini-3.1-flash-lite', Date.now() + 60_000);
      }
      recordGeminiApiCall({
        model: 'gemini-3.1-flash-lite',
        feature: 'translation',
        success: false,
        statusCode: stCode,
        errorMessage: String(apiErr?.message || apiErr || ''),
      });
      console.warn('Gemini batch translation error, trying backup:', apiErr?.message || apiErr);
    }
  }

  // Silent 2nd Backup: Groq
  const groqRaw = await callGroqChatCompletion({
    apiModel: GROQ_CHAT_MODEL,
    monitorKey: `groq/${GROQ_CHAT_MODEL}`,
    feature: 'translation',
    messages: [{ role: 'user', content: prompt }],
    responseFormatJson: true,
    maxTokens: 1600,
  });
  if (groqRaw) {
    try {
      const parsed = JSON.parse(cleanJsonText(groqRaw));
      if (parsed && typeof parsed === 'object' && Object.keys(parsed).length > 0) {
        return { translations: parsed, engine: 'groq' };
      }
    } catch {}
  }

  const fallbackTranslations: Record<string, { th: string; en: string }> = {};
  await Promise.all(
    items.map(async (item: any) => {
      const src = String(item.ar || item.key || '').trim();
      if (!src) return;
      const [th, en] = await Promise.all([
        translateWithHttpFallbacks(src, 'th'),
        translateWithHttpFallbacks(src, 'en'),
      ]);
      fallbackTranslations[String(item.key)] = { th, en };
    })
  );
  return { translations: fallbackTranslations, engine: 'http-fallback' };
}

export async function evaluatePronunciationWithGemini(params: {
  targetWord: string;
  category?: string;
  makhrajTip?: string;
  repeatCount?: number;
  difficultyLevel?: string;
  spokenText?: string;
  audioBase64?: string;
  audioMimeType?: string;
  lang?: string;
}): Promise<{
  success: boolean;
  statusCode: number;
  transcript?: string;
  evaluation?: {
    score: number;
    grade: string;
    gradeLocalized: string;
    isMatch: boolean;
    repetitionsDetected: number;
    requiredRepetitions: number;
    feedback: string;
    feedbackLocalized: string;
    makhrajAdvice: string;
    makhrajAdviceLocalized: string;
    detectedWord: string;
    engineUsed: 'ai' | 'speech';
  };
  error?: string;
  retryable?: boolean;
}> {
  const targetWord = String(params.targetWord || '').trim();
  if (!targetWord) {
    return { success: false, statusCode: 400, error: 'targetWord is required' };
  }

  const studentLang = normalizeEvalLang(params.lang);
  const requiredRepetitions = Math.max(1, Number(params.repeatCount || 1));
  const category = String(params.category || 'الكلمة').trim();
  const makhrajTip = String(params.makhrajTip || '').trim();
  const difficultyLevel = String(params.difficultyLevel || 'medium').trim();
  const spokenText = String(params.spokenText || '').trim();
  let audioBase64 = String(params.audioBase64 || '').trim();
  const base64CommaIdx = audioBase64.indexOf(',');
  if (base64CommaIdx !== -1) {
    audioBase64 = audioBase64.slice(base64CommaIdx + 1).trim();
  }
  let rawMime = String(params.audioMimeType || 'audio/webm').split(';')[0].trim().toLowerCase();
  if (rawMime === 'audio/x-m4a' || rawMime === 'audio/m4a') rawMime = 'audio/mp4';
  if (!rawMime || rawMime === 'audio/*') rawMime = 'audio/webm';

  const ai = getGeminiClient();
  const groqAvailable = Boolean(getGroqApiKey());
  if (!ai && !groqAvailable) {
    return {
      success: false,
      statusCode: 503,
      error: 'خدمة التقييم الذكي غير مهيأة حالياً على الخادم (GEMINI_API_KEY غير متوفر)',
      retryable: false,
    };
  }

  if (!audioBase64 && !spokenText) {
    return {
      success: false,
      statusCode: 400,
      error: 'يرجى تسجيل الصوت أو إرسال النص المسموع للتقييم',
    };
  }

  const targetLangName =
    studentLang === 'th' ? 'التايلاندية (Thai)' : studentLang === 'en' ? 'الإنجليزية (English)' : '';

  const promptText = `أنت معلم لغة عربية وتجويد ومخارج حروف متخصص لتقييم نطق الطلاب غير الناطقين بالعربية.
المطلوب من الطالب نطقه: «${targetWord}»
التصنيف: ${category}
مستوى الصعوبة: ${difficultyLevel}
عدد التكرارات المطلوب: ${requiredRepetitions}
${makhrajTip ? `ملاحظة المخرج المتوقعة: ${makhrajTip}` : ''}
${spokenText ? `نص أولي من المتصفح (للاستئناس فقط): ${spokenText}` : ''}

استمع بدقة للتسجيل الصوتي المرفق وقيّمه وفق المعايير التالية:
1. استخرج النص العربي الفعلي الذي نطقه الطالب (transcript) بدقة كما سُمع (وإن نطق اسم الحرف أو صوته بالنسبة لـ "الحرف" فاعتمده).
2. احسب عدد المرات الواضحة التي كرر فيها الطالب النطق (repetitionsDetected).
3. امنح درجة عادلة من 0 إلى 100 (score) تراعي وضوح المخرج، صحة الحركات والحروف، وعدد التكرارات المطلوب (${requiredRepetitions}). إذا كان الصمت تاماً أو كلاماً غير ذي صلة فاجعل الدرجة منخفضة جداً (0-25).
4. حدد هل النطق مقبول (isMatch: true إذا الدرجة >= 65).
5. اكتب تعليقاً تعليمياً مشجعاً ومختصراً باللغة العربية الفصحى (feedback) ونصيحة مخرج صوتي محددة باللغة العربية (makhrajAdvice) لتظهر للمعلم.${
    studentLang !== 'ar'
      ? `\n6. مهم جداً: اكتب أيضاً نسخة مترجمة وواضحة ومشجعة للطالب باللغة ${targetLangName} في حقلَي feedbackLocalized و makhrajAdviceLocalized.`
      : ''
  }`;

  try {
    const parts: any[] = [];
    if (audioBase64) {
      parts.push({
        inlineData: {
          mimeType: rawMime,
          data: audioBase64,
        },
      });
    }
    parts.push({ text: promptText });

    const schemaProps: Record<string, any> = {
      transcript: { type: Type.STRING, description: 'ما نطقه الطالب بالعربية' },
      score: { type: Type.INTEGER, description: 'الدرجة من 0 إلى 100' },
      isMatch: { type: Type.BOOLEAN, description: 'هل النطق صحيح ومطابق' },
      repetitionsDetected: { type: Type.INTEGER, description: 'عدد التكرارات المسموعة' },
      feedback: { type: Type.STRING, description: 'تعليق تشجيعي وتصحيحي مختصر بالعربية للمعلم' },
      makhrajAdvice: { type: Type.STRING, description: 'نصيحة مختصرة لمخرج الحرف بالعربية للمعلم' },
    };
    const requiredFields = ['transcript', 'score', 'isMatch', 'repetitionsDetected', 'feedback', 'makhrajAdvice'];

    if (studentLang !== 'ar') {
      schemaProps.feedbackLocalized = {
        type: Type.STRING,
        description: `Student feedback written naturally in ${studentLang === 'th' ? 'Thai' : 'English'}`,
      };
      schemaProps.makhrajAdviceLocalized = {
        type: Type.STRING,
        description: `Concise articulation advice written naturally in ${studentLang === 'th' ? 'Thai' : 'English'}`,
      };
      requiredFields.push('feedbackLocalized', 'makhrajAdviceLocalized');
    }

    const responseSchema = {
      type: Type.OBJECT,
      properties: schemaProps,
      required: requiredFields,
    };

    let rawJsonText = '';
    let primaryErr: any = null;

    // 1. Primary: gemini-3.1-flash-lite
    if (ai) {
      try {
        const res1 = await generateWithGeminiModel(
          ai,
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, transientRetries: 1 },
          { feature: 'pronunciation', contents: { parts }, responseSchema }
        );
        rawJsonText = res1.text || '';
      } catch (err1: any) {
        primaryErr = err1;
      }
    }

    // 2. Silent 2nd Backup: Groq Whisper (Audio -> Arabic text) + Llama 3.3 (protects iOS & free quota when Gemini hits 1,500 limit)
    if (!rawJsonText && groqAvailable) {
      const whisperTranscript = audioBase64
        ? await transcribeAudioWithGroqWhisper({
            audioBase64,
            audioMimeType: rawMime,
            promptWord: targetWord,
            feature: 'pronunciation',
          })
        : '';
      const effectiveTranscript = whisperTranscript || spokenText;
      if (effectiveTranscript) {
        const groqPrompt = `أنت معلم لغة عربية وتجويد. قيّم نطق الطالب بناءً على النص الملتقط صوتياً:
المطلوب نطقه: «${targetWord}»
التصنيف: ${category} | مستوى الصعوبة: ${difficultyLevel} | التكرار المطلوب: ${requiredRepetitions}
ما سُمع من الطالب: «${effectiveTranscript}»
${makhrajTip ? `ملاحظة المخرج: ${makhrajTip}` : ''}

أعد كائن JSON فقط بالحقول التالية:
{
  "transcript": "${effectiveTranscript.replace(/"/g, '\\"')}",
  "score": 0-100,
  "isMatch": true/false (true إذا score >= 65),
  "repetitionsDetected": عدد التكرارات الظاهرة,
  "feedback": "تعليق مشجع ومختصر بالعربية",
  "makhrajAdvice": "نصيحة مخرج صوتي مختصرة بالعربية"${
          studentLang !== 'ar'
            ? `,\n  "feedbackLocalized": "Feedback in ${studentLang === 'th' ? 'Thai' : 'English'}",\n  "makhrajAdviceLocalized": "Articulation advice in ${studentLang === 'th' ? 'Thai' : 'English'}"`
            : ''
        }
}`;
        const groqOut = await callGroqChatCompletion({
          apiModel: GROQ_CHAT_MODEL,
          monitorKey: `groq/${GROQ_CHAT_MODEL}`,
          feature: 'pronunciation',
          messages: [{ role: 'user', content: groqPrompt }],
          responseFormatJson: true,
          maxTokens: 450,
        });
        if (groqOut) {
          rawJsonText = groqOut;
        }
      }
    }

    // 3. Last AI Fallback: gemini-4-hydrogen (only if both flash-lite and Groq failed)
    if (!rawJsonText && ai && (!primaryErr || isRetryableGeminiCascadeError(primaryErr))) {
      const resLast = await generateWithGeminiModel(
        ai,
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, transientRetries: 0 },
        { feature: 'pronunciation', contents: { parts }, responseSchema }
      );
      rawJsonText = resLast.text || '';
    }

    if (!rawJsonText) {
      throw primaryErr || new Error('No AI evaluation response returned');
    }

    const rawJson = cleanJsonText(rawJsonText || '{}');
    const parsed = JSON.parse(rawJson || '{}');
    const score = Math.max(0, Math.min(100, Math.round(Number(parsed.score ?? 0))));
    const reps = Math.max(0, Math.round(Number(parsed.repetitionsDetected ?? 0)));
    const detectedWord = String(parsed.transcript || spokenText || '').trim();
    const isMatch = Boolean(parsed.isMatch ?? score >= 65);

    const feedbackAr =
      String(parsed.feedback || '').trim() ||
      (isMatch ? `نطق جيد جداً للكلمة «${targetWord}»` : `حاول نطق «${targetWord}» بوضوح أكبر`);
    const makhrajAr = String(parsed.makhrajAdvice || makhrajTip || '').trim();

    let feedbackLocalized = feedbackAr;
    let makhrajAdviceLocalized = makhrajAr;

    if (studentLang !== 'ar') {
      const rawLocFb = String(parsed.feedbackLocalized || '').trim();
      feedbackLocalized = rawLocFb || (await translateWithHttpFallbacks(feedbackAr, studentLang)) || feedbackAr;
      const rawLocAdv = String(parsed.makhrajAdviceLocalized || '').trim();
      if (rawLocAdv) {
        makhrajAdviceLocalized = rawLocAdv;
      } else if (makhrajAr) {
        makhrajAdviceLocalized = (await translateWithHttpFallbacks(makhrajAr, studentLang)) || makhrajAr;
      }
    }

    return {
      success: true,
      statusCode: 200,
      transcript: detectedWord,
      evaluation: {
        score,
        grade: getGradeLabelAr(score),
        gradeLocalized: getLocalizedGradeLabelServer(score, studentLang),
        isMatch,
        repetitionsDetected: reps,
        requiredRepetitions,
        feedback: feedbackAr,
        feedbackLocalized,
        makhrajAdvice: makhrajAr,
        makhrajAdviceLocalized,
        detectedWord,
        engineUsed: 'ai',
      },
    };
  } catch (err: any) {
    const status = extractGeminiHttpStatus(err);
    const retryable = status === 429 || status >= 500;
    console.warn('evaluatePronunciationWithGemini error:', err?.message || err);
    return {
      success: false,
      statusCode: status,
      error: formatFriendlyGeminiErrorMessage(
        err,
        studentLang,
        'تعذر تقييم التسجيل الصوتي عبر Gemini حالياً. يرجى المحاولة مرة أخرى.'
      ),
      retryable,
    };
  }
}

const ALLOWED_WRITING_MIME = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
]);

export interface WritingStepStatsPayload {
  hasSteps: boolean;
  totalSteps: number;
  completedSteps: number;
  startViolations: number;
  endViolations: number;
  stepScore: number;
}

export interface WritingTemplateStatsPayload {
  hasTemplate: boolean;
  coveragePct: number;
  precisionPct: number;
  templateScore: number;
}

export async function evaluateWritingWithGemini(params: {
  targetTitle: string;
  topic?: string;
  category?: string;
  difficulty?: string;
  repeatCount?: number;
  imageBase64?: string;
  imageMimeType?: string;
  lang?: string;
  stepStats?: WritingStepStatsPayload | null;
  templateStats?: WritingTemplateStatsPayload | null;
}): Promise<{
  success: boolean;
  statusCode: number;
  evaluation?: {
    score: number;
    aiScore?: number;
    stepScore?: number;
    templateScore?: number;
    grade: string;
    gradeLocalized: string;
    isMatch: boolean;
    feedback: string;
    feedbackLocalized: string;
    strokeAdvice: string;
    strokeAdviceLocalized: string;
    engineUsed: 'ai';
  };
  error?: string;
  retryable?: boolean;
}> {
  const targetTitle = String(params.targetTitle || '').trim();
  if (!targetTitle) {
    return { success: false, statusCode: 400, error: 'targetTitle is required' };
  }

  let imageBase64 = String(params.imageBase64 || '').trim();
  const base64CommaIdx = imageBase64.indexOf(',');
  if (base64CommaIdx !== -1) {
    imageBase64 = imageBase64.slice(base64CommaIdx + 1).trim();
  }
  if (!imageBase64) {
    return {
      success: false,
      statusCode: 400,
      error: 'يرجى الكتابة على السبورة أولاً قبل الإرسال للتقييم',
    };
  }

  let rawMime = String(params.imageMimeType || 'image/png')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (rawMime === 'image/jpg') rawMime = 'image/jpeg';
  if (!ALLOWED_WRITING_MIME.has(rawMime)) rawMime = 'image/png';

  const ai = getGeminiClient();
  const groqAvailable = Boolean(getGroqApiKey());
  if (!ai && !groqAvailable) {
    return {
      success: false,
      statusCode: 503,
      error: 'خدمة التقييم الذكي غير مهيأة حالياً على الخادم (GEMINI_API_KEY غير متوفر)',
      retryable: false,
    };
  }

  const studentLang = normalizeEvalLang(params.lang);
  const targetLangName =
    studentLang === 'th' ? 'التايلاندية (Thai)' : studentLang === 'en' ? 'الإنجليزية (English)' : '';
  const topic = String(params.topic || '').trim();
  const category = String(params.category || 'كتابة عربية').trim();
  const difficulty = String(params.difficulty || '').trim();
  const repeatCount = Math.max(1, Number(params.repeatCount || 1));

  const rawSteps = params.stepStats;
  const hasStepTracking = Boolean(rawSteps && rawSteps.hasSteps && Number(rawSteps.totalSteps) > 0);
  const cleanSteps = hasStepTracking
    ? {
        totalSteps: Math.max(1, Number(rawSteps!.totalSteps || 1)),
        completedSteps: Math.max(0, Math.min(Number(rawSteps!.totalSteps || 1), Number(rawSteps!.completedSteps || 0))),
        startViolations: Math.max(0, Number(rawSteps!.startViolations || 0)),
        endViolations: Math.max(0, Number(rawSteps!.endViolations || 0)),
        stepScore: Math.max(0, Math.min(100, Math.round(Number(rawSteps!.stepScore ?? 0)))),
      }
    : null;

  const stepPromptNote = cleanSteps
    ? `\nبيانات تتبع خطوات الرسم (نقطة البداية الخضراء والنهاية الحمراء):
- الخطوات المنجزة: ${cleanSteps.completedSteps} من ${cleanSteps.totalSteps}
- أخطاء نقطة البداية الخضراء: ${cleanSteps.startViolations}
- أخطاء نقطة النهاية الحمراء: ${cleanSteps.endViolations}
- درجة التزام الخطوات والاتجاه: ${cleanSteps.stepScore}%
أشر بلطف في النصيحة إذا كان هناك خطأ في نقطة البداية أو النهاية.`
    : '';

  const rawTpl = params.templateStats;
  const hasTplTracking = Boolean(rawTpl && rawTpl.hasTemplate);
  const cleanTemplate = hasTplTracking
    ? {
        coveragePct: Math.max(0, Math.min(100, Math.round(Number(rawTpl!.coveragePct ?? 0)))),
        precisionPct: Math.max(0, Math.min(100, Math.round(Number(rawTpl!.precisionPct ?? 0)))),
        templateScore: Math.max(0, Math.min(100, Math.round(Number(rawTpl!.templateScore ?? 0)))),
      }
    : null;

  const templatePromptNote = cleanTemplate
    ? `\nبيانات مطابقة رسم الطالب لصورة القالب المرجعي للدرس:
- نسبة تغطية مسار القالب الأصلي: ${cleanTemplate.coveragePct}%
- نسبة القرب والبقاء على المسار: ${cleanTemplate.precisionPct}%
- درجة تطابق القالب: ${cleanTemplate.templateScore}%`
    : '';

  const promptText = `أنت معلم خط عربي وإملاء خبير في تعليم رسم الحروف والكلمات العربية على السبورة الرقمية.
المطلوب من الطالب كتابته: «${targetTitle}»
${topic ? `الموضوع: ${topic}` : ''}
التصنيف: ${category}
${difficulty ? `المستوى والضوابط: ${difficulty}` : ''}
عدد التكرارات المطلوب رسمها إن وُجد: ${repeatCount}${stepPromptNote}${templatePromptNote}

انظر بدقة إلى صورة السبورة المرفقة وقيّم كتابة الطالب وفق المعايير التالية:
1. وضوح الحرف أو الكلمة المطلوبة («${targetTitle}») وصحة شكلها واتجاه رسمها وموضع نقاطها (إن كانت حروفاً منقوطة).
2. اذا كانت السبورة فارغة أو تحتوي على شخبطة عشوائية غير واضحة المعالم أو حرف/كلمة مختلفة تماماً، اجعل الدرجة منخفضة جداً (0-20) وisMatch = false.
3. امنح درجة عادلة من 0 إلى 100 (score). إذا كانت المحاولة صحيحة ومقروءة بوضوح واجتازت مستوى القبول (>= 65) فاجعل isMatch = true.
4. اكتب تعليقاً تعليمياً مشجعاً ومختصراً بالعربية الفصحى (feedback) لتظهر للمعلم.
5. اكتب نصيحة خطية عملية مختصرة بالعربية لتحسين الرسم والخط (strokeAdvice) مثل اتجاه السطر أو موضع النقطة أو تقويس الحرف.${
    studentLang !== 'ar'
      ? `\n6. مهم جداً: اكتب أيضاً نسخة مترجمة واضحة ومشجعة للطالب باللغة ${targetLangName} في حقلَي feedbackLocalized و strokeAdviceLocalized.`
      : ''
  }`;

  try {
    const schemaProps: Record<string, any> = {
      score: { type: Type.INTEGER, description: 'الدرجة من 0 إلى 100' },
      isMatch: { type: Type.BOOLEAN, description: 'هل الكتابة صحيحة ومقروءة' },
      feedback: { type: Type.STRING, description: 'تعليق تشجيعي وتصحيحي مختصر بالعربية للمعلم' },
      strokeAdvice: { type: Type.STRING, description: 'نصيحة خطية مختصرة بالعربية لتحسين رسم الحرف أو الكلمة' },
    };
    const requiredFields = ['score', 'isMatch', 'feedback', 'strokeAdvice'];

    if (studentLang !== 'ar') {
      schemaProps.feedbackLocalized = {
        type: Type.STRING,
        description: `Student handwriting feedback written naturally in ${studentLang === 'th' ? 'Thai' : 'English'}`,
      };
      schemaProps.strokeAdviceLocalized = {
        type: Type.STRING,
        description: `Practical handwriting tip written naturally in ${studentLang === 'th' ? 'Thai' : 'English'}`,
      };
      requiredFields.push('feedbackLocalized', 'strokeAdviceLocalized');
    }

    const responseSchema = {
      type: Type.OBJECT,
      properties: schemaProps,
      required: requiredFields,
    };

    const contentsPayload = {
      parts: [
        {
          inlineData: {
            mimeType: rawMime,
            data: imageBase64,
          },
        },
        { text: promptText },
      ],
    };

    let rawJsonText = '';
    let primaryErr: any = null;

    // 1. Primary: gemini-3.1-flash-lite
    if (ai) {
      try {
        const res1 = await generateWithGeminiModel(
          ai,
          { model: 'gemini-3.1-flash-lite', thinkingLevel: ThinkingLevel.MINIMAL, transientRetries: 1 },
          { feature: 'writing', contents: contentsPayload, responseSchema }
        );
        rawJsonText = res1.text || '';
      } catch (err1: any) {
        primaryErr = err1;
      }
    }

    // 2. Silent 2nd Backup: Groq Vision (only if Gemini primary failed/exhausted)
    if (!rawJsonText && groqAvailable) {
      const groqPrompt = `${promptText}\n\nأعد كائن JSON صالح فقط يحتوي على الحقول: score (رقم 0-100), isMatch (boolean), feedback (نص عربي), strokeAdvice (نص عربي)${
        studentLang !== 'ar' ? ', feedbackLocalized, strokeAdviceLocalized' : ''
      }.`;
      const groqOut = await callGroqChatCompletion({
        apiModel: GROQ_VISION_MODEL,
        monitorKey: GROQ_VISION_MONITOR_KEY,
        feature: 'writing',
        messages: [
          {
            role: 'user',
            content: [
              { type: 'text', text: groqPrompt },
              { type: 'image_url', image_url: { url: `data:${rawMime};base64,${imageBase64}` } },
            ],
          },
        ],
        responseFormatJson: true,
        maxTokens: 500,
      });
      if (groqOut) {
        rawJsonText = groqOut;
      }
    }

    // 3. Last AI Fallback: gemini-4-hydrogen
    if (!rawJsonText && ai && (!primaryErr || isRetryableGeminiCascadeError(primaryErr))) {
      const resLast = await generateWithGeminiModel(
        ai,
        { model: 'gemini-4-hydrogen', thinkingLevel: ThinkingLevel.LOW, transientRetries: 0 },
        { feature: 'writing', contents: contentsPayload, responseSchema }
      );
      rawJsonText = resLast.text || '';
    }

    if (!rawJsonText) {
      throw primaryErr || new Error('No AI writing evaluation response returned');
    }

    const rawJson = cleanJsonText(rawJsonText || '{}');
    const parsed = JSON.parse(rawJson || '{}');
    const aiScore = Math.max(0, Math.min(100, Math.round(Number(parsed.score ?? 0))));
    let score = aiScore;
    if (cleanSteps && cleanTemplate) {
      const blended = Math.round(
        cleanSteps.stepScore * 0.4 +
          cleanTemplate.templateScore * 0.35 +
          aiScore * 0.25
      );
      score =
        cleanSteps.completedSteps < cleanSteps.totalSteps
          ? Math.min(55, blended)
          : blended;
    } else if (cleanSteps) {
      const blended = Math.round(aiScore * 0.5 + cleanSteps.stepScore * 0.5);
      score =
        cleanSteps.completedSteps < cleanSteps.totalSteps
          ? Math.min(55, blended)
          : blended;
    } else if (cleanTemplate) {
      score = Math.round(cleanTemplate.templateScore * 0.55 + aiScore * 0.45);
    }

    const isMatch = Boolean(
      score >= 65 &&
        (parsed.isMatch !== false ||
          (cleanSteps && cleanSteps.completedSteps >= cleanSteps.totalSteps && aiScore >= 45) ||
          (cleanTemplate && cleanTemplate.templateScore >= 75))
    );
    const feedbackAr =
      String(parsed.feedback || '').trim() ||
      (isMatch ? `كتابة جميلة وواضحة للمطلوب «${targetTitle}»` : `حاول تحسين رسم «${targetTitle}» مع الانتباه لتفاصيل الحرف`);
    const strokeAr = String(parsed.strokeAdvice || '').trim();

    let feedbackLocalized = feedbackAr;
    let strokeAdviceLocalized = strokeAr;

    if (studentLang !== 'ar') {
      const rawLocFb = String(parsed.feedbackLocalized || '').trim();
      feedbackLocalized = rawLocFb || (await translateWithHttpFallbacks(feedbackAr, studentLang)) || feedbackAr;
      const rawLocAdv = String(parsed.strokeAdviceLocalized || '').trim();
      if (rawLocAdv) {
        strokeAdviceLocalized = rawLocAdv;
      } else if (strokeAr) {
        strokeAdviceLocalized = (await translateWithHttpFallbacks(strokeAr, studentLang)) || strokeAr;
      }
    }

    return {
      success: true,
      statusCode: 200,
      evaluation: {
        score,
        aiScore,
        ...(cleanSteps ? { stepScore: cleanSteps.stepScore } : {}),
        ...(cleanTemplate ? { templateScore: cleanTemplate.templateScore } : {}),
        grade: getGradeLabelAr(score),
        gradeLocalized: getLocalizedGradeLabelServer(score, studentLang),
        isMatch,
        feedback: feedbackAr,
        feedbackLocalized,
        strokeAdvice: strokeAr,
        strokeAdviceLocalized,
        engineUsed: 'ai',
      },
    };
  } catch (err: any) {
    const status = extractGeminiHttpStatus(err);
    const retryable = status === 429 || status >= 500;
    console.warn('evaluateWritingWithGemini error:', err?.message || err);
    return {
      success: false,
      statusCode: status,
      error: formatFriendlyGeminiErrorMessage(
        err,
        studentLang,
        'تعذر تقييم الكتابة عبر Gemini حالياً. يرجى المحاولة مرة أخرى.'
      ),
      retryable,
    };
  }
}

