import fs from 'fs';
import path from 'path';

export type GeminiFeatureKey = 'pronunciation' | 'writing' | 'translation' | 'tts' | 'other';

export interface GeminiModelUsageStats {
  model: string;
  requests: number;
  successCount: number;
  error429Count: number;
  errorOtherCount: number;
  promptTokens: number;
  candidatesTokens: number;
  totalTokens: number;
  lastUsedAt?: number;
  last429At?: number;
  lastErrorMessage?: string;
}

export interface GeminiFeatureUsageStats {
  feature: GeminiFeatureKey;
  requests: number;
  successCount: number;
  error429Count: number;
  totalTokens: number;
  cacheHits: number;
}

export interface GeminiRecentErrorItem {
  timestamp: number;
  model: string;
  feature: GeminiFeatureKey;
  statusCode: number;
  message: string;
}

export interface GeminiDailyUsageSnapshot {
  dateKey: string; // YYYY-MM-DD (America/Los_Angeles)
  updatedAt: number;
  totalRequests: number;
  totalSuccess: number;
  total429Errors: number;
  totalOtherErrors: number;
  totalPromptTokens: number;
  totalCandidatesTokens: number;
  totalTokens: number;
  totalCacheSaved: number;
  models: Record<string, GeminiModelUsageStats>;
  features: Record<string, GeminiFeatureUsageStats>;
  recentErrors: GeminiRecentErrorItem[];
}

export interface GeminiUsageLimitsConfig {
  planTier: 'free' | 'paid';
  dailyLimits: Record<string, number>;
  updatedAt: number;
}

export const DEFAULT_FREE_MODEL_LIMITS: Record<string, number> = {
  'gemini-3.1-flash-lite': 1500,
  'gemini-4-hydrogen': 20,
  'gemini-3.8-flash-lite-tts': 100,
  'groq/whisper-large-v3-turbo': 2000,
  'groq/llama-3.3-70b-versatile': 1000,
  'groq/llama-4-scout-vision': 1000,
};

export const DEFAULT_PAID_MODEL_LIMITS: Record<string, number> = {
  'gemini-3.1-flash-lite': 10000,
  'gemini-4-hydrogen': 10000,
  'gemini-3.8-flash-lite-tts': 5000,
  'groq/whisper-large-v3-turbo': 10000,
  'groq/llama-3.3-70b-versatile': 10000,
  'groq/llama-4-scout-vision': 10000,
};

interface FirebaseAppletCfg {
  projectId: string;
  apiKey: string;
  firestoreDatabaseId?: string;
}

let cachedFbConfig: FirebaseAppletCfg | null | undefined = undefined;

function getFirebaseAppletConfig(): FirebaseAppletCfg | null {
  if (cachedFbConfig !== undefined) return cachedFbConfig;
  try {
    const cfgPath = path.join(process.cwd(), 'firebase-applet-config.json');
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf-8'));
      if (parsed?.projectId && parsed?.apiKey) {
        cachedFbConfig = {
          projectId: String(parsed.projectId),
          apiKey: String(parsed.apiKey),
          firestoreDatabaseId: parsed.firestoreDatabaseId
            ? String(parsed.firestoreDatabaseId)
            : '(default)',
        };
        return cachedFbConfig;
      }
    }
  } catch {}
  cachedFbConfig = null;
  return null;
}

export function getPacificQuotaDateKey(nowMs = Date.now()): string {
  try {
    const fmt = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Los_Angeles',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const out = fmt.format(new Date(nowMs));
    if (/^\d{4}-\d{2}-\d{2}$/.test(out)) return out;
  } catch {}
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function getMsUntilPacificMidnight(nowMs = Date.now()): number {
  try {
    const parts = new Intl.DateTimeFormat('en-US', {
      timeZone: 'America/Los_Angeles',
      hour12: false,
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    }).formatToParts(new Date(nowMs));
    const getNum = (t: string) => Number(parts.find((p) => p.type === t)?.value || 0);
    const h = getNum('hour') % 24;
    const m = getNum('minute');
    const s = getNum('second');
    const elapsedTodaySec = h * 3600 + m * 60 + s;
    return Math.max(1000, (86400 - elapsedTodaySec) * 1000);
  } catch {
    return 12 * 3600 * 1000;
  }
}

function createEmptyDailySnapshot(dateKey: string): GeminiDailyUsageSnapshot {
  return {
    dateKey,
    updatedAt: Date.now(),
    totalRequests: 0,
    totalSuccess: 0,
    total429Errors: 0,
    totalOtherErrors: 0,
    totalPromptTokens: 0,
    totalCandidatesTokens: 0,
    totalTokens: 0,
    totalCacheSaved: 0,
    models: {},
    features: {},
    recentErrors: [],
  };
}

let inMemoryDaily: GeminiDailyUsageSnapshot | null = null;
let inMemoryConfig: GeminiUsageLimitsConfig = {
  planTier: 'free',
  dailyLimits: { ...DEFAULT_FREE_MODEL_LIMITS },
  updatedAt: 0,
};
let loadedDateKey = '';
let configLoaded = false;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let loadPromise: Promise<void> | null = null;

function getUsageBackupPath(): string {
  return path.join(process.cwd(), '.gemini_usage_backup.json');
}

function loadLocalBackup(): {
  daily?: GeminiDailyUsageSnapshot;
  config?: GeminiUsageLimitsConfig;
} | null {
  try {
    const p = getUsageBackupPath();
    if (fs.existsSync(p)) {
      return JSON.parse(fs.readFileSync(p, 'utf-8'));
    }
  } catch {}
  return null;
}

function saveLocalBackup() {
  try {
    const p = getUsageBackupPath();
    fs.writeFileSync(
      p,
      JSON.stringify({ daily: inMemoryDaily, config: inMemoryConfig }, null, 2),
      'utf-8'
    );
  } catch {}
}

function mergeDailySnapshots(
  base: GeminiDailyUsageSnapshot,
  incoming?: Partial<GeminiDailyUsageSnapshot> | null
): GeminiDailyUsageSnapshot {
  if (!incoming || incoming.dateKey !== base.dateKey) return base;
  const out: GeminiDailyUsageSnapshot = {
    ...base,
    updatedAt: Math.max(base.updatedAt, Number(incoming.updatedAt || 0)),
    totalRequests: Math.max(base.totalRequests, Number(incoming.totalRequests || 0)),
    totalSuccess: Math.max(base.totalSuccess, Number(incoming.totalSuccess || 0)),
    total429Errors: Math.max(base.total429Errors, Number(incoming.total429Errors || 0)),
    totalOtherErrors: Math.max(base.totalOtherErrors, Number(incoming.totalOtherErrors || 0)),
    totalPromptTokens: Math.max(base.totalPromptTokens, Number(incoming.totalPromptTokens || 0)),
    totalCandidatesTokens: Math.max(
      base.totalCandidatesTokens,
      Number(incoming.totalCandidatesTokens || 0)
    ),
    totalTokens: Math.max(base.totalTokens, Number(incoming.totalTokens || 0)),
    totalCacheSaved: Math.max(base.totalCacheSaved, Number(incoming.totalCacheSaved || 0)),
    models: { ...base.models },
    features: { ...base.features },
    recentErrors: [...(base.recentErrors || [])],
  };

  if (incoming.models && typeof incoming.models === 'object') {
    for (const [mKey, mVal] of Object.entries(incoming.models)) {
      if (!mVal) continue;
      const cur = out.models[mKey];
      if (!cur) {
        out.models[mKey] = { ...mVal, model: mKey };
      } else {
        out.models[mKey] = {
          model: mKey,
          requests: Math.max(cur.requests, Number(mVal.requests || 0)),
          successCount: Math.max(cur.successCount, Number(mVal.successCount || 0)),
          error429Count: Math.max(cur.error429Count, Number(mVal.error429Count || 0)),
          errorOtherCount: Math.max(cur.errorOtherCount, Number(mVal.errorOtherCount || 0)),
          promptTokens: Math.max(cur.promptTokens, Number(mVal.promptTokens || 0)),
          candidatesTokens: Math.max(cur.candidatesTokens, Number(mVal.candidatesTokens || 0)),
          totalTokens: Math.max(cur.totalTokens, Number(mVal.totalTokens || 0)),
          lastUsedAt: Math.max(cur.lastUsedAt || 0, Number(mVal.lastUsedAt || 0)) || undefined,
          last429At: Math.max(cur.last429At || 0, Number(mVal.last429At || 0)) || undefined,
          lastErrorMessage:
            (Number(mVal.lastUsedAt || 0) >= (cur.lastUsedAt || 0)
              ? mVal.lastErrorMessage
              : cur.lastErrorMessage) ||
            cur.lastErrorMessage ||
            mVal.lastErrorMessage,
        };
      }
    }
  }

  if (incoming.features && typeof incoming.features === 'object') {
    for (const [fKey, fVal] of Object.entries(incoming.features)) {
      if (!fVal) continue;
      const cur = out.features[fKey];
      if (!cur) {
        out.features[fKey] = { ...fVal, feature: fKey as GeminiFeatureKey };
      } else {
        out.features[fKey] = {
          feature: fKey as GeminiFeatureKey,
          requests: Math.max(cur.requests, Number(fVal.requests || 0)),
          successCount: Math.max(cur.successCount, Number(fVal.successCount || 0)),
          error429Count: Math.max(cur.error429Count, Number(fVal.error429Count || 0)),
          totalTokens: Math.max(cur.totalTokens, Number(fVal.totalTokens || 0)),
          cacheHits: Math.max(cur.cacheHits, Number(fVal.cacheHits || 0)),
        };
      }
    }
  }

  if (Array.isArray(incoming.recentErrors) && out.recentErrors.length === 0) {
    out.recentErrors = incoming.recentErrors.slice(0, 10);
  }

  return out;
}

async function firestoreRestGetDoc(docId: string): Promise<Record<string, any> | null> {
  const cfg = getFirebaseAppletConfig();
  if (!cfg) return null;
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/live_sessions/${encodeURIComponent(
    docId
  )}?key=${encodeURIComponent(cfg.apiKey)}`;
  try {
    const r = await fetch(url, { method: 'GET' });
    if (!r.ok) return null;
    const json: any = await r.json().catch(() => null);
    const payloadStr = json?.fields?.payloadJson?.stringValue;
    if (payloadStr) {
      return JSON.parse(payloadStr);
    }
  } catch {}
  return null;
}

async function firestoreRestPatchDoc(docId: string, payloadObj: any, extraFields?: Record<string, any>): Promise<boolean> {
  const cfg = getFirebaseAppletConfig();
  if (!cfg) return false;
  const dbId = cfg.firestoreDatabaseId || '(default)';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    cfg.projectId
  )}/databases/${encodeURIComponent(dbId)}/documents/live_sessions/${encodeURIComponent(
    docId
  )}?key=${encodeURIComponent(cfg.apiKey)}`;

  const fields: Record<string, any> = {
    updatedAt: { integerValue: String(Date.now()) },
    payloadJson: { stringValue: JSON.stringify(payloadObj) },
  };
  if (extraFields) {
    for (const [k, v] of Object.entries(extraFields)) {
      if (typeof v === 'number') {
        fields[k] = { integerValue: String(Math.round(v)) };
      } else if (typeof v === 'string') {
        fields[k] = { stringValue: v };
      }
    }
  }

  try {
    const r = await fetch(url, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fields }),
    });
    return r.ok;
  } catch {
    return false;
  }
}

async function ensureUsageStateLoaded() {
  const todayKey = getPacificQuotaDateKey();
  if (inMemoryDaily && loadedDateKey === todayKey && configLoaded) {
    return;
  }
  if (loadPromise) {
    await loadPromise;
    return;
  }

  loadPromise = (async () => {
    try {
      const local = loadLocalBackup();
      if (!inMemoryDaily || loadedDateKey !== todayKey) {
        const fresh = createEmptyDailySnapshot(todayKey);
        inMemoryDaily =
          local?.daily && local.daily.dateKey === todayKey
            ? mergeDailySnapshots(fresh, local.daily)
            : fresh;
        loadedDateKey = todayKey;
      }

      if (!configLoaded && local?.config) {
        inMemoryConfig = {
          planTier: local.config.planTier === 'paid' ? 'paid' : 'free',
          dailyLimits: {
            ...DEFAULT_FREE_MODEL_LIMITS,
            ...(local.config.dailyLimits || {}),
          },
          updatedAt: Number(local.config.updatedAt || 0),
        };
      }

      const [remoteDaily, remoteCfg] = await Promise.all([
        firestoreRestGetDoc(`api_usage_day_${todayKey}`),
        configLoaded ? Promise.resolve(null) : firestoreRestGetDoc('api_usage_config'),
      ]);

      if (remoteDaily && remoteDaily.dateKey === todayKey && inMemoryDaily) {
        inMemoryDaily = mergeDailySnapshots(inMemoryDaily, remoteDaily);
      }

      if (remoteCfg && typeof remoteCfg === 'object') {
        inMemoryConfig = {
          planTier: remoteCfg.planTier === 'paid' ? 'paid' : 'free',
          dailyLimits: {
            ...DEFAULT_FREE_MODEL_LIMITS,
            ...(remoteCfg.dailyLimits || {}),
          },
          updatedAt: Number(remoteCfg.updatedAt || Date.now()),
        };
      }
      configLoaded = true;
      saveLocalBackup();
    } finally {
      loadPromise = null;
    }
  })();

  await loadPromise;
}

function scheduleFlushToFirestore(immediate = false) {
  saveLocalBackup();
  if (immediate) {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (inMemoryDaily) {
      void firestoreRestPatchDoc(`api_usage_day_${inMemoryDaily.dateKey}`, inMemoryDaily, {
        dateKey: inMemoryDaily.dateKey,
        totalRequests: inMemoryDaily.totalRequests,
        total429Errors: inMemoryDaily.total429Errors,
        totalTokens: inMemoryDaily.totalTokens,
      });
    }
    return;
  }

  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    if (inMemoryDaily) {
      void firestoreRestPatchDoc(`api_usage_day_${inMemoryDaily.dateKey}`, inMemoryDaily, {
        dateKey: inMemoryDaily.dateKey,
        totalRequests: inMemoryDaily.totalRequests,
        total429Errors: inMemoryDaily.total429Errors,
        totalTokens: inMemoryDaily.totalTokens,
      });
    }
  }, 2500);
}

function ensureDailyBucketSync(): GeminiDailyUsageSnapshot {
  const todayKey = getPacificQuotaDateKey();
  if (!inMemoryDaily || inMemoryDaily.dateKey !== todayKey) {
    inMemoryDaily = createEmptyDailySnapshot(todayKey);
    loadedDateKey = todayKey;
    void ensureUsageStateLoaded();
  }
  return inMemoryDaily;
}

export function recordGeminiApiCall(params: {
  model: string;
  feature: GeminiFeatureKey;
  success: boolean;
  statusCode?: number;
  errorMessage?: string;
  usageMetadata?: {
    promptTokenCount?: number;
    candidatesTokenCount?: number;
    totalTokenCount?: number;
  } | null;
}) {
  const daily = ensureDailyBucketSync();
  const now = Date.now();
  const modelKey = String(params.model || 'unknown').trim();
  const featureKey = params.feature || 'other';

  const promptTokens = Math.max(0, Number(params.usageMetadata?.promptTokenCount || 0));
  const candidatesTokens = Math.max(0, Number(params.usageMetadata?.candidatesTokenCount || 0));
  const totalTokens = Math.max(
    promptTokens + candidatesTokens,
    Number(params.usageMetadata?.totalTokenCount || 0)
  );

  const is429 = Number(params.statusCode) === 429;
  const isError = !params.success;

  daily.updatedAt = now;
  daily.totalRequests += 1;
  if (params.success) {
    daily.totalSuccess += 1;
  } else if (is429) {
    daily.total429Errors += 1;
  } else {
    daily.totalOtherErrors += 1;
  }
  daily.totalPromptTokens += promptTokens;
  daily.totalCandidatesTokens += candidatesTokens;
  daily.totalTokens += totalTokens;

  if (!daily.models[modelKey]) {
    daily.models[modelKey] = {
      model: modelKey,
      requests: 0,
      successCount: 0,
      error429Count: 0,
      errorOtherCount: 0,
      promptTokens: 0,
      candidatesTokens: 0,
      totalTokens: 0,
    };
  }
  const m = daily.models[modelKey];
  m.requests += 1;
  m.lastUsedAt = now;
  m.promptTokens += promptTokens;
  m.candidatesTokens += candidatesTokens;
  m.totalTokens += totalTokens;
  if (params.success) {
    m.successCount += 1;
  } else if (is429) {
    m.error429Count += 1;
    m.last429At = now;
    m.lastErrorMessage = String(params.errorMessage || '429 Quota Exceeded').slice(0, 220);
  } else {
    m.errorOtherCount += 1;
    m.lastErrorMessage = String(params.errorMessage || 'API Error').slice(0, 220);
  }

  if (!daily.features[featureKey]) {
    daily.features[featureKey] = {
      feature: featureKey,
      requests: 0,
      successCount: 0,
      error429Count: 0,
      totalTokens: 0,
      cacheHits: 0,
    };
  }
  const f = daily.features[featureKey];
  f.requests += 1;
  if (params.success) f.successCount += 1;
  if (is429) f.error429Count += 1;
  f.totalTokens += totalTokens;

  if (isError) {
    daily.recentErrors = [
      {
        timestamp: now,
        model: modelKey,
        feature: featureKey,
        statusCode: Number(params.statusCode || 500),
        message: String(params.errorMessage || 'Unknown Gemini error').slice(0, 220),
      },
      ...(daily.recentErrors || []),
    ].slice(0, 10);
  }

  scheduleFlushToFirestore(is429);
}

export function recordGeminiCacheHit(feature: GeminiFeatureKey) {
  const daily = ensureDailyBucketSync();
  daily.updatedAt = Date.now();
  daily.totalCacheSaved += 1;
  if (!daily.features[feature]) {
    daily.features[feature] = {
      feature,
      requests: 0,
      successCount: 0,
      error429Count: 0,
      totalTokens: 0,
      cacheHits: 0,
    };
  }
  daily.features[feature].cacheHits += 1;
  scheduleFlushToFirestore(false);
}

export async function getGeminiUsageReport(): Promise<{
  success: boolean;
  daily: GeminiDailyUsageSnapshot;
  config: GeminiUsageLimitsConfig;
  msUntilReset: number;
  hasApiKeyConfigured: boolean;
  hasGroqKeyConfigured: boolean;
}> {
  await ensureUsageStateLoaded();
  const daily = ensureDailyBucketSync();
  const env = (globalThis as any).process?.env || {};
  const hasKey = Boolean(String(env.GEMINI_API_KEY || env.VITE_GEMINI_API_KEY || '').trim());
  const hasGroqKey = Boolean(String(env.GROQ_API_KEY || '').trim());

  // Ensure known core models always exist in the returned model map for clear UI display
  const mergedModels: Record<string, GeminiModelUsageStats> = { ...daily.models };
  for (const modelName of Object.keys({
    ...DEFAULT_FREE_MODEL_LIMITS,
    ...inMemoryConfig.dailyLimits,
  })) {
    if (!mergedModels[modelName]) {
      mergedModels[modelName] = {
        model: modelName,
        requests: 0,
        successCount: 0,
        error429Count: 0,
        errorOtherCount: 0,
        promptTokens: 0,
        candidatesTokens: 0,
        totalTokens: 0,
      };
    }
  }

  return {
    success: true,
    daily: {
      ...daily,
      models: mergedModels,
    },
    config: inMemoryConfig,
    msUntilReset: getMsUntilPacificMidnight(),
    hasApiKeyConfigured: hasKey,
    hasGroqKeyConfigured: hasGroqKey,
  };
}

export async function updateGeminiUsageSettings(params: {
  planTier?: 'free' | 'paid';
  dailyLimits?: Record<string, number>;
  resetToday?: boolean;
}): Promise<{
  success: boolean;
  daily: GeminiDailyUsageSnapshot;
  config: GeminiUsageLimitsConfig;
}> {
  await ensureUsageStateLoaded();

  if (params.planTier === 'free' || params.planTier === 'paid') {
    inMemoryConfig.planTier = params.planTier;
  }

  if (params.dailyLimits && typeof params.dailyLimits === 'object') {
    const cleanLimits: Record<string, number> = { ...inMemoryConfig.dailyLimits };
    for (const [k, v] of Object.entries(params.dailyLimits)) {
      const n = Number(v);
      if (Number.isFinite(n) && n >= 0) {
        cleanLimits[k] = Math.round(n);
      }
    }
    inMemoryConfig.dailyLimits = cleanLimits;
  }
  inMemoryConfig.updatedAt = Date.now();

  if (params.resetToday) {
    const todayKey = getPacificQuotaDateKey();
    inMemoryDaily = createEmptyDailySnapshot(todayKey);
    loadedDateKey = todayKey;
    scheduleFlushToFirestore(true);
  } else {
    saveLocalBackup();
  }

  await firestoreRestPatchDoc('api_usage_config', inMemoryConfig, {
    planTier: inMemoryConfig.planTier,
  });

  return {
    success: true,
    daily: ensureDailyBucketSync(),
    config: inMemoryConfig,
  };
}
