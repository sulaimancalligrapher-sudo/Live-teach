export interface PronunciationEvaluationResult {
  score: number;
  grade: string;
  gradeLocalized?: string;
  isMatch: boolean;
  repetitionsDetected: number;
  requiredRepetitions: number;
  feedback: string;
  feedbackLocalized?: string;
  makhrajAdvice: string;
  makhrajAdviceLocalized?: string;
  detectedWord: string;
  engineUsed: 'ai' | 'speech' | 'acoustic_fallback';
}

const ARABIC_DIACRITICS_REGEX = /[\u064B-\u065F\u0670\u0640\u0610-\u061A]/g;

export function stripArabicDiacritics(input: string): string {
  return String(input || '').replace(ARABIC_DIACRITICS_REGEX, '').trim();
}

export function normalizeArabicPhonetics(input: string): string {
  return stripArabicDiacritics(input)
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[؟?!.,،؛:"'()\[\]{}«»\-_]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

// Single-letter names and common ASR forms for الحرف exercises
export const ARABIC_LETTER_NAMES: Record<string, string[]> = {
  ا: ['ا', 'ألف', 'الف', 'اه', 'آ'],
  أ: ['أ', 'ا', 'ألف', 'الف', 'همزة'],
  ب: ['ب', 'باء', 'با'],
  ت: ['ت', 'تاء', 'تا'],
  ث: ['ث', 'ثاء', 'ثا'],
  ج: ['ج', 'جيم'],
  ح: ['ح', 'حاء', 'حا'],
  خ: ['خ', 'خاء', 'خا'],
  د: ['د', 'دال'],
  ذ: ['ذ', 'ذال'],
  ر: ['ر', 'راء', 'را'],
  ز: ['ز', 'زاي', 'زين', 'زا'],
  س: ['س', 'سين'],
  ش: ['ش', 'شين'],
  ص: ['ص', 'صاد'],
  ض: ['ض', 'ضاد'],
  ط: ['ط', 'طاء', 'طا'],
  ظ: ['ظ', 'ظاء', 'ظا'],
  ع: ['ع', 'عين'],
  غ: ['غ', 'غين'],
  ف: ['ف', 'فاء', 'فا'],
  ق: ['ق', 'قاف'],
  ك: ['ك', 'كاف'],
  ل: ['ل', 'لام'],
  م: ['م', 'ميم'],
  ن: ['ن', 'نون'],
  ه: ['ه', 'هاء', 'ها'],
  و: ['و', 'واو'],
  ي: ['ي', 'ياء', 'يا'],
  لا: ['لا', 'لام ألف', 'لام الف'],
};

const PHONETIC_COUSINS: Record<string, string[]> = {
  ت: ['ط', 'د'],
  ط: ['ت', 'د'],
  ث: ['س', 'ذ'],
  ذ: ['ز', 'ث', 'ظ'],
  س: ['ص', 'ث'],
  ص: ['س'],
  ز: ['ذ', 'ظ'],
  ض: ['د', 'ظ'],
  د: ['ض', 'ط', 'ت'],
  ظ: ['ذ', 'ز', 'ض'],
  ق: ['ك'],
  ك: ['ق'],
  ح: ['ه', 'خ'],
  ه: ['ح'],
  ع: ['ا', 'غ'],
};

export function levenshteinDistance(a: string, b: string): number {
  const m = a.length;
  const n = b.length;
  if (m === 0) return n;
  if (n === 0) return m;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(
        dp[i - 1][j] + 1,
        dp[i][j - 1] + 1,
        dp[i - 1][j - 1] + cost
      );
    }
  }
  return dp[m][n];
}

export function getPronunciationGradeLabel(score: number): string {
  if (score >= 90) return 'ممتاز';
  if (score >= 78) return 'جيد جداً';
  if (score >= 65) return 'جيد';
  if (score >= 50) return 'مقبول';
  return 'يحتاج إلى إعادة';
}

export function getLocalizedEvaluationGrade(
  gradeOrScore: string | number | null | undefined,
  lang: 'ar' | 'th' | 'en' = 'ar'
): string {
  const arGrade =
    typeof gradeOrScore === 'number'
      ? getPronunciationGradeLabel(gradeOrScore)
      : String(gradeOrScore || '').trim() || 'مقبول';

  if (lang === 'ar') return arGrade;

  const thMap: Record<string, string> = {
    'ممتاز': 'ดีเยี่ยม',
    'جيد جداً': 'ดีมาก',
    'جيد جدا': 'ดีมาก',
    'جيد': 'ดี',
    'مقبول': 'พอใช้',
    'يحتاج إلى إعادة': 'ต้องลองอีกครั้ง',
    'لم يُجب': 'ไม่ได้ตอบ',
    'تم التقييم': 'ประเมินแล้ว',
  };

  const enMap: Record<string, string> = {
    'ممتاز': 'Excellent',
    'جيد جداً': 'Very Good',
    'جيد جدا': 'Very Good',
    'جيد': 'Good',
    'مقبول': 'Fair',
    'يحتاج إلى إعادة': 'Needs Retry',
    'لم يُجب': 'Not Answered',
    'تم التقييم': 'Evaluated',
  };

  if (lang === 'th') return thMap[arGrade] || arGrade;
  return enMap[arGrade] || arGrade;
}

export function formatPronunciationDifficultyLabel(
  level?: string,
  lang: 'ar' | 'th' | 'en' = 'ar'
): string {
  const clean = String(level || '').toLowerCase().trim();
  if (clean === 'easy' || clean === 'سهل') {
    return lang === 'th' ? 'ง่าย' : lang === 'en' ? 'Easy' : 'سهل';
  }
  if (clean === 'hard' || clean === 'صعب' || clean === 'متقدم') {
    return lang === 'th' ? 'ขั้นสูง' : lang === 'en' ? 'Advanced' : 'متقدم';
  }
  return lang === 'th' ? 'ปานกลาง' : lang === 'en' ? 'Medium' : 'متوسط';
}

function getLetterFormsForTarget(targetBare: string): string[] {
  const clean = targetBare.replace(/\s+/g, '');
  const forms = new Set<string>([clean]);
  if (ARABIC_LETTER_NAMES[clean]) {
    ARABIC_LETTER_NAMES[clean].forEach((alias) => forms.add(normalizeArabicPhonetics(alias)));
  }
  return Array.from(forms).filter(Boolean);
}

function isTokenMatchingTarget(token: string, targetNorm: string, isSingleLetter: boolean): { match: boolean; similarity: number } {
  if (!token || !targetNorm) return { match: false, similarity: 0 };
  if (token === targetNorm) return { match: true, similarity: 1 };

  if (isSingleLetter) {
    const aliases = getLetterFormsForTarget(targetNorm);
    if (aliases.includes(token)) return { match: true, similarity: 1 };
    for (const a of aliases) {
      if (a.length >= 2 && token.includes(a)) return { match: true, similarity: 0.92 };
    }
    const maxLen = Math.max(token.length, targetNorm.length);
    const bestSim = aliases.reduce((best, alias) => {
      const dist = levenshteinDistance(token, alias);
      return Math.max(best, 1 - dist / Math.max(token.length, alias.length, 1));
    }, 0);
    return { match: bestSim >= 0.72, similarity: Math.max(bestSim, maxLen === 1 && token === targetNorm ? 1 : 0) };
  }

  const dist = levenshteinDistance(token, targetNorm);
  const maxLen = Math.max(token.length, targetNorm.length, 1);
  const sim = 1 - dist / maxLen;
  if (sim >= 0.75) return { match: true, similarity: sim };

  // Phonetic cousin check for single-letter confusion
  if (dist === 1 && token.length === targetNorm.length) {
    for (let i = 0; i < token.length; i++) {
      if (token[i] !== targetNorm[i]) {
        const cousins = PHONETIC_COUSINS[targetNorm[i]] || [];
        if (cousins.includes(token[i])) {
          return { match: false, similarity: Math.max(sim, 0.7) };
        }
      }
    }
  }

  return { match: false, similarity: sim };
}

export function evaluateArabicPronunciationDeterministic(params: {
  targetWord: string;
  spokenText: string;
  category?: string;
  repeatCount?: number;
  difficultyLevel?: string;
  makhrajTip?: string;
  engineUsed?: 'ai' | 'speech' | 'acoustic_fallback';
  lang?: 'ar' | 'th' | 'en';
}): PronunciationEvaluationResult {
  const lang: 'ar' | 'th' | 'en' =
    params.lang === 'th' || params.lang === 'en' ? params.lang : 'ar';
  const targetClean = stripArabicDiacritics(params.targetWord);
  const targetNorm = normalizeArabicPhonetics(params.targetWord);
  const spokenRaw = String(params.spokenText || '').trim();
  const spokenNorm = normalizeArabicPhonetics(spokenRaw);
  const requiredRepetitions = Math.max(1, Number(params.repeatCount || 1));
  const isSingleLetter =
    params.category === 'الحرف' ||
    targetNorm.replace(/\s+/g, '').length <= 2;

  if (!spokenNorm) {
    const arFb = 'لم يتم التقاط نطق واضح، تأكد من الاقتراب من الميكروفون ونطق الكلمة بوضوح.';
    const locFb =
      lang === 'th'
        ? 'ไม่พบเสียงพูดที่ชัดเจน กรุณาขยับเข้าใกล้ไมโครโฟนและออกเสียงให้ชัดเจนอีกครั้ง'
        : lang === 'en'
        ? 'No clear speech was detected. Please move closer to the microphone and pronounce the word clearly.'
        : arFb;
    return {
      score: 0,
      grade: 'يحتاج إلى إعادة',
      gradeLocalized: getLocalizedEvaluationGrade('يحتاج إلى إعادة', lang),
      isMatch: false,
      repetitionsDetected: 0,
      requiredRepetitions,
      feedback: arFb,
      feedbackLocalized: locFb,
      makhrajAdvice: params.makhrajTip || '',
      makhrajAdviceLocalized: params.makhrajTip || '',
      detectedWord: '',
      engineUsed: params.engineUsed || 'speech',
    };
  }

  const targetWordsCount = Math.max(1, targetNorm.split(' ').filter(Boolean).length);
  const spokenTokens = spokenNorm.split(' ').filter(Boolean);

  // Slide window across spoken tokens to count accurate repetitions
  let repetitionsDetected = 0;
  let bestSimilarity = 0;

  if (targetWordsCount === 1) {
    for (const tok of spokenTokens) {
      const check = isTokenMatchingTarget(tok, targetNorm, isSingleLetter);
      bestSimilarity = Math.max(bestSimilarity, check.similarity);
      if (check.match) {
        repetitionsDetected += 1;
      }
    }
    if (repetitionsDetected === 0 && spokenNorm.includes(targetNorm)) {
      const parts = spokenNorm.split(targetNorm).length - 1;
      repetitionsDetected = Math.max(1, parts);
      bestSimilarity = Math.max(bestSimilarity, 0.9);
    }
  } else {
    for (let i = 0; i <= Math.max(0, spokenTokens.length - targetWordsCount); i++) {
      const phrase = spokenTokens.slice(i, i + targetWordsCount).join(' ');
      const check = isTokenMatchingTarget(phrase, targetNorm, false);
      bestSimilarity = Math.max(bestSimilarity, check.similarity);
      if (check.match) {
        repetitionsDetected += 1;
        i += targetWordsCount - 1;
      }
    }
    if (bestSimilarity < 0.75) {
      const wholeCheck = isTokenMatchingTarget(spokenNorm, targetNorm, false);
      bestSimilarity = Math.max(bestSimilarity, wholeCheck.similarity);
      if (wholeCheck.match) repetitionsDetected = Math.max(1, repetitionsDetected);
    }
  }

  // Overall base accuracy score (0..100)
  let phoneticPct = Math.round(bestSimilarity * 100);
  if (repetitionsDetected > 0) {
    phoneticPct = Math.max(phoneticPct, 85);
  }

  // Factor repetition requirement
  let finalScore = phoneticPct;
  if (requiredRepetitions > 1) {
    const repRatio = Math.min(1, repetitionsDetected / requiredRepetitions);
    if (repetitionsDetected > 0) {
      finalScore = Math.round(phoneticPct * 0.75 + repRatio * 100 * 0.25);
    }
  }

  finalScore = Math.max(0, Math.min(100, finalScore));
  const passThreshold = params.difficultyLevel === 'hard' ? 75 : params.difficultyLevel === 'easy' ? 55 : 65;
  const isMatch = finalScore >= passThreshold && (repetitionsDetected > 0 || bestSimilarity >= 0.75);
  const grade = getPronunciationGradeLabel(finalScore);
  const gradeLocalized = getLocalizedEvaluationGrade(grade, lang);

  let feedback = '';
  let feedbackLocalized = '';
  if (finalScore >= 90) {
    feedback =
      requiredRepetitions > 1 && repetitionsDetected >= requiredRepetitions
        ? `نطق ممتاز وتكرار دقيق (${repetitionsDetected}/${requiredRepetitions}) للكلمة «${targetClean}»!`
        : `نطق ممتاز وواضح للكلمة «${targetClean}»!`;
    feedbackLocalized =
      lang === 'th'
        ? requiredRepetitions > 1 && repetitionsDetected >= requiredRepetitions
          ? `ออกเสียงคำว่า "${targetClean}" ได้ดีเยี่ยมและครบจำนวนครั้ง (${repetitionsDetected}/${requiredRepetitions})!`
          : `ออกเสียงคำว่า "${targetClean}" ได้ชัดเจนและดีเยี่ยม!`
        : lang === 'en'
        ? requiredRepetitions > 1 && repetitionsDetected >= requiredRepetitions
          ? `Excellent pronunciation and accurate repetition (${repetitionsDetected}/${requiredRepetitions}) for "${targetClean}"!`
          : `Excellent and clear pronunciation for "${targetClean}"!`
        : feedback;
  } else if (finalScore >= passThreshold) {
    feedback =
      requiredRepetitions > 1 && repetitionsDetected < requiredRepetitions
        ? `نطق صحيح، يُستحسن إتمام التكرار المطلوب (${repetitionsDetected}/${requiredRepetitions}).`
        : `نطق جيد جداً، استمر في التدريب على مخارج الحروف.`;
    feedbackLocalized =
      lang === 'th'
        ? requiredRepetitions > 1 && repetitionsDetected < requiredRepetitions
          ? `ออกเสียงถูกต้องแล้ว แนะนำให้ฝึกซ้ำให้ครบ (${repetitionsDetected}/${requiredRepetitions}) ครั้ง`
          : `ออกเสียงได้ดีมาก ฝึกฝนฐานเสียงของตัวอักษรต่อไปนะ`
        : lang === 'en'
        ? requiredRepetitions > 1 && repetitionsDetected < requiredRepetitions
          ? `Correct pronunciation! Try completing the required repetitions (${repetitionsDetected}/${requiredRepetitions}).`
          : `Very good pronunciation! Keep practicing letter articulation.`
        : feedback;
  } else {
    feedback = `المسموع «${spokenRaw}» يختلف قليلاً عن المطلوب «${targetClean}»، حاول مرة أخرى مع مراعاة المخرج.`;
    feedbackLocalized =
      lang === 'th'
        ? `เสียงที่ได้ยิน "${spokenRaw}" ต่างจากคำเป้าหมาย "${targetClean}" เล็กน้อย ลองใหม่อีกครั้งโดยเน้นฐานเสียงให้ชัด`
        : lang === 'en'
        ? `Heard "${spokenRaw}" which differs slightly from "${targetClean}". Please try again focusing on articulation.`
        : feedback;
  }

  return {
    score: finalScore,
    grade,
    gradeLocalized,
    isMatch,
    repetitionsDetected,
    requiredRepetitions,
    feedback,
    feedbackLocalized,
    makhrajAdvice: params.makhrajTip || '',
    makhrajAdviceLocalized: params.makhrajTip || '',
    detectedWord: spokenRaw,
    engineUsed: params.engineUsed || 'speech',
  };
}
