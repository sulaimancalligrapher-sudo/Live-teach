import { parseMatchingQuestionBlocks } from './matchingExerciseUtils';
import {
  getLocalizedEvaluationGrade,
  getPronunciationGradeLabel,
  stripArabicDiacritics,
} from './pronunciationUtils';

export type DictationMode = 'letter_order' | 'word_order' | 'fill_blank' | 'typing';

export interface ParsedDictationBlankParts {
  before: string;
  targetRaw: string;
  after: string;
  isWordJoined: boolean;
}

export interface ParsedDictationExercise {
  mode: DictationMode;
  promptText: string;
  imageUrls: string[];
  audioUrls: string[];
  poolTokens: string[];
  fullCorrectText: string;
  blankTargetText: string;
  blankTargetRaw: string;
  blankParts: ParsedDictationBlankParts | null;
  blankTemplateDisplay: string;
  isFillInBlank: boolean;
  isAudioOnly: boolean;
  noReview: boolean;
  ttsText: string;
}

export interface DictationDiffToken {
  expectedChar: string;
  actualChar: string;
  status: 'correct' | 'wrong' | 'missing' | 'extra';
}

export interface DictationWordDiffToken {
  expectedWord: string;
  actualWord: string;
  status: 'correct' | 'wrong' | 'missing' | 'extra';
}

export interface DictationEvaluationResult {
  mode: DictationMode;
  score: number;
  correctCount: number;
  wrongCount: number;
  totalUnits: number;
  isMatch: boolean;
  grade: string;
  gradeLocalized: string;
  feedback: string;
  feedbackLocalized: string;
  expectedText: string;
  studentText: string;
  diffTokens: DictationDiffToken[];
  wordDiffTokens?: DictationWordDiffToken[];
}

export function normalizeDictationText(
  raw: string,
  strictness: 'flexible' | 'strict' = 'flexible'
): string {
  const cleaned = stripArabicDiacritics(String(raw || ''))
    .replace(/ـ/g, '')
    .replace(/[؟?!.,،؛:"'()\[\]{}«»\-_|]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (strictness === 'strict') {
    return cleaned;
  }

  return cleaned
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي');
}

function hashSeed(seed: string): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function getDeterministicShuffledPool(
  tokens: string[],
  seedStr: string,
  avoidSolvedTarget?: string
): string[] {
  if (!tokens || tokens.length <= 1) return [...(tokens || [])];
  const arr = [...tokens];
  let state = hashSeed(seedStr || 'dict_seed') || 123456789;
  const rand = () => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0;
    return state / 4294967296;
  };

  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }

  // Avoid accidentally leaving the shuffled tiles in the exact solved sequence
  if (avoidSolvedTarget) {
    const solvedClean = normalizeDictationText(avoidSolvedTarget, 'flexible').replace(/\s+/g, '');
    const currClean = normalizeDictationText(arr.join(''), 'flexible').replace(/\s+/g, '');
    if (currClean === solvedClean) {
      const diffIdx = arr.findIndex((tok) => tok !== arr[0]);
      if (diffIdx > 0) {
        const tmp = arr[0];
        arr[0] = arr[diffIdx];
        arr[diffIdx] = tmp;
      }
    }
  }

  return arr;
}

function detectDictationMode(params: {
  promptText: string;
  isFillInBlank: boolean;
  poolTokens: string[];
  fullCorrectText: string;
}): DictationMode {
  if (params.isFillInBlank) return 'fill_blank';
  if (params.poolTokens.length === 0) return 'typing';

  const prompt = params.promptText || '';
  if (prompt.includes('كلمات') || prompt.includes('الكلمات')) {
    return 'word_order';
  }

  const cleanNoTatweel = params.poolTokens.map((t) => t.replace(/ـ/g, ''));
  const singleOrLigatureCount = cleanNoTatweel.filter((t) => {
    const len = Array.from(t).length;
    return len <= 1 || t === 'لا' || t === 'لآ' || t === 'لأ' || t === 'لإ';
  }).length;

  // If the vast majority of pool tokens are individual letters/ligatures -> letter ordering
  if (singleOrLigatureCount >= Math.ceil(cleanNoTatweel.length * 0.7)) {
    return 'letter_order';
  }

  // Otherwise if answer has multiple space-separated words matching multi-letter tokens -> word ordering
  if (params.fullCorrectText.includes(' ') || cleanNoTatweel.some((t) => Array.from(t).length >= 3)) {
    return 'word_order';
  }

  return 'letter_order';
}

export function parseDictationExerciseData(params: {
  questionText?: string;
  correctAnswer?: string;
  settingsString?: string;
  scrambledPool?: string;
}): ParsedDictationExercise {
  const blocks = parseMatchingQuestionBlocks(params.questionText || '');
  const textParts = blocks.filter((b) => b.type === 'text').map((b) => b.value);
  const imageUrls = blocks.filter((b) => b.type === 'image').map((b) => b.value);
  const audioUrls = blocks.filter((b) => b.type === 'audio').map((b) => b.value);

  const poolTokens = String(params.scrambledPool || '')
    .trim()
    .split(/\s+/)
    .map((t) => t.trim())
    .filter(Boolean);

  const rawAnswer = String(params.correctAnswer || '').trim();
  const hasPipe = rawAnswer.includes('|');

  let fullCorrectText = rawAnswer;
  let blankTargetText = rawAnswer;
  let blankTargetRaw = rawAnswer;
  let blankTemplateDisplay = '';
  let blankParts: ParsedDictationBlankParts | null = null;
  let isFillInBlank = false;

  if (hasPipe) {
    const rawSegs = rawAnswer.split('|').map((s) => s.trim()).filter(Boolean);
    isFillInBlank = rawSegs.length >= 2;
    const isWordJoined =
      rawSegs.some((s) => s.includes('ـ')) ||
      rawSegs.every((s) => !s.includes(' ') && s.length <= 5);

    if (isWordJoined) {
      fullCorrectText = rawSegs.join('').replace(/ـ/g, '').trim();
    } else {
      fullCorrectText = rawSegs.join(' ').replace(/\s+/g, ' ').trim();
    }

    const midIdx = rawSegs.length >= 3 ? Math.floor(rawSegs.length / 2) : rawSegs.length - 1;
    blankTargetRaw = (rawSegs[midIdx] || fullCorrectText).trim();
    blankTargetText = blankTargetRaw.replace(/ـ/g, '').trim();

    const before = rawSegs.slice(0, midIdx).join(isWordJoined ? '' : ' ').trim();
    const after = rawSegs.slice(midIdx + 1).join(isWordJoined ? '' : ' ').trim();
    blankParts = {
      before,
      targetRaw: blankTargetRaw,
      after,
      isWordJoined,
    };

    blankTemplateDisplay = rawSegs
      .map((s, idx) => (idx === midIdx ? ' [ ..... ] ' : s))
      .join(isWordJoined ? '' : ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  const promptText =
    textParts.join(' — ') ||
    (imageUrls.length > 0 && audioUrls.length > 0
      ? 'اكتب ما تسمعه وتشاهد صورته'
      : audioUrls.length > 0
      ? 'استمع جيداً واكتب الكلمة أو الجملة الصحيحة'
      : 'أكمل تمرين الإملاء');

  const mode = detectDictationMode({
    promptText,
    isFillInBlank,
    poolTokens,
    fullCorrectText,
  });

  const settingsLower = String(params.settingsString || '').trim();
  const isAudioOnly = settingsLower.includes('صوت فقط');
  const noReview = settingsLower.includes('لا تراجع');

  return {
    mode,
    promptText,
    imageUrls,
    audioUrls,
    poolTokens,
    fullCorrectText,
    blankTargetText,
    blankTargetRaw,
    blankParts,
    blankTemplateDisplay,
    isFillInBlank,
    isAudioOnly,
    noReview,
    ttsText: fullCorrectText,
  };
}

function alignCharsForSpokeStyleDiff(
  expectedRaw: string,
  actualRaw: string,
  strictness: 'flexible' | 'strict'
): {
  tokens: DictationDiffToken[];
  correctCount: number;
  wrongCount: number;
  totalUnits: number;
} {
  const expDisplay = Array.from(expectedRaw.replace(/\s+/g, ' ').trim());
  const actDisplay = Array.from(actualRaw.replace(/\s+/g, ' ').trim());

  const charsMatch = (a: string, b: string) =>
    normalizeDictationText(a, strictness) === normalizeDictationText(b, strictness);

  const m = expDisplay.length;
  const n = actDisplay.length;

  if (m === 0 && n === 0) {
    return { tokens: [], correctCount: 0, wrongCount: 0, totalUnits: 1 };
  }

  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (charsMatch(expDisplay[i - 1], actDisplay[j - 1])) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] =
          1 +
          Math.min(
            dp[i - 1][j - 1],
            dp[i - 1][j],
            dp[i][j - 1]
          );
      }
    }
  }

  const tokens: DictationDiffToken[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && charsMatch(expDisplay[i - 1], actDisplay[j - 1])) {
      tokens.push({
        expectedChar: expDisplay[i - 1],
        actualChar: actDisplay[j - 1],
        status: 'correct',
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      tokens.push({
        expectedChar: expDisplay[i - 1],
        actualChar: actDisplay[j - 1],
        status: 'wrong',
      });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || dp[i][j] === dp[i - 1][j] + 1)) {
      tokens.push({
        expectedChar: expDisplay[i - 1],
        actualChar: '',
        status: 'missing',
      });
      i -= 1;
    } else {
      tokens.push({
        expectedChar: '',
        actualChar: actDisplay[j - 1],
        status: 'extra',
      });
      j -= 1;
    }
  }

  tokens.reverse();

  const correctCount = tokens.filter((t) => t.status === 'correct').length;
  const wrongCount = tokens.filter((t) => t.status !== 'correct').length;
  const totalUnits = Math.max(1, expDisplay.length, tokens.length);

  return { tokens, correctCount, wrongCount, totalUnits };
}

function alignWordsForDiff(
  expectedSentence: string,
  actualSentence: string,
  strictness: 'flexible' | 'strict'
): {
  wordTokens: DictationWordDiffToken[];
  correctCount: number;
  wrongCount: number;
  totalUnits: number;
} {
  const expWords = expectedSentence.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
  const actWords = actualSentence.replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);

  const wordsMatch = (a: string, b: string) =>
    normalizeDictationText(a, strictness) === normalizeDictationText(b, strictness);

  const m = expWords.length;
  const n = actWords.length;
  const dp: number[][] = Array.from({ length: m + 1 }, () => Array(n + 1).fill(0));
  for (let i = 0; i <= m; i++) dp[i][0] = i;
  for (let j = 0; j <= n; j++) dp[0][j] = j;

  for (let i = 1; i <= m; i++) {
    for (let j = 1; j <= n; j++) {
      if (wordsMatch(expWords[i - 1], actWords[j - 1])) {
        dp[i][j] = dp[i - 1][j - 1];
      } else {
        dp[i][j] = 1 + Math.min(dp[i - 1][j - 1], dp[i - 1][j], dp[i][j - 1]);
      }
    }
  }

  const wordTokens: DictationWordDiffToken[] = [];
  let i = m;
  let j = n;
  while (i > 0 || j > 0) {
    if (i > 0 && j > 0 && wordsMatch(expWords[i - 1], actWords[j - 1])) {
      wordTokens.push({ expectedWord: expWords[i - 1], actualWord: actWords[j - 1], status: 'correct' });
      i -= 1;
      j -= 1;
    } else if (i > 0 && j > 0 && dp[i][j] === dp[i - 1][j - 1] + 1) {
      wordTokens.push({ expectedWord: expWords[i - 1], actualWord: actWords[j - 1], status: 'wrong' });
      i -= 1;
      j -= 1;
    } else if (i > 0 && (j === 0 || dp[i][j] === dp[i - 1][j] + 1)) {
      wordTokens.push({ expectedWord: expWords[i - 1], actualWord: '', status: 'missing' });
      i -= 1;
    } else {
      wordTokens.push({ expectedWord: '', actualWord: actWords[j - 1], status: 'extra' });
      j -= 1;
    }
  }
  wordTokens.reverse();

  const correctCount = wordTokens.filter((t) => t.status === 'correct').length;
  const wrongCount = wordTokens.filter((t) => t.status !== 'correct').length;
  const totalUnits = Math.max(1, expWords.length, wordTokens.length);
  return { wordTokens, correctCount, wrongCount, totalUnits };
}

export function evaluateArabicDictation(params: {
  studentInput: string;
  questionText?: string;
  correctAnswer: string;
  settingsString?: string;
  scrambledPool?: string;
  strictness?: 'flexible' | 'strict';
  lang?: 'ar' | 'th' | 'en';
}): DictationEvaluationResult {
  const strictness = params.strictness === 'strict' ? 'strict' : 'flexible';
  const lang: 'ar' | 'th' | 'en' =
    params.lang === 'th' || params.lang === 'en' ? params.lang : 'ar';

  const parsed = parseDictationExerciseData({
    questionText: params.questionText,
    correctAnswer: params.correctAnswer,
    settingsString: params.settingsString,
    scrambledPool: params.scrambledPool,
  });

  const rawTrimmedInput = String(params.studentInput || '').replace(/\s+/g, ' ').trim();
  const cleanStudent = stripArabicDiacritics(rawTrimmedInput)
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanFullTarget = stripArabicDiacritics(parsed.fullCorrectText)
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  const cleanBlankTarget = stripArabicDiacritics(parsed.blankTargetText)
    .replace(/ـ/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!rawTrimmedInput) {
    const arFb = 'لم يتم إدخال نص إملائي بعد. رتب البطاقات أو اكتب الإجابة ثم أعد الإرسال.';
    const locFb =
      lang === 'th'
        ? 'ยังไม่ได้เลือกหรือพิมพ์คำตอบ กรุณาเรียงตัวอักษรหรือพิมพ์คำตอบแล้วส่งอีกครั้ง'
        : lang === 'en'
        ? 'No answer entered yet. Please arrange the tiles or type your answer first.'
        : arFb;
    return {
      mode: parsed.mode,
      score: 0,
      correctCount: 0,
      wrongCount: Math.max(1, Array.from(cleanFullTarget).length),
      totalUnits: Math.max(1, Array.from(cleanFullTarget).length),
      isMatch: false,
      grade: 'يحتاج إلى إعادة',
      gradeLocalized: getLocalizedEvaluationGrade('يحتاج إلى إعادة', lang),
      feedback: arFb,
      feedbackLocalized: locFb,
      expectedText: cleanFullTarget,
      studentText: '',
      diffTokens: Array.from(cleanFullTarget).map((ch) => ({
        expectedChar: ch,
        actualChar: '',
        status: 'missing',
      })),
    };
  }

  // SPECIAL CASE 1: Fill-in-the-blank with positional letter forms (e.g. 'ـسـ' vs 'سـ' vs 'س')
  const expectsPositionalShape =
    parsed.mode === 'fill_blank' &&
    parsed.blankTargetRaw.includes('ـ') &&
    parsed.poolTokens.some((t) => t.includes('ـ'));

  if (expectsPositionalShape) {
    const stripHarakatKeepTatweel = (s: string) =>
      String(s || '').replace(/[\u064B-\u065F\u0670\u0610-\u061A\s]/g, '').trim();
    const rawWithTatweelInput = stripHarakatKeepTatweel(rawTrimmedInput);
    const rawWithTatweelExpected = stripHarakatKeepTatweel(parsed.blankTargetRaw);
    const normLetterInput = normalizeDictationText(cleanStudent, strictness);
    const normLetterExpected = normalizeDictationText(cleanBlankTarget, strictness);

    if (rawWithTatweelInput === rawWithTatweelExpected) {
      return {
        mode: 'fill_blank',
        score: 100,
        correctCount: Math.max(1, Array.from(cleanBlankTarget).length),
        wrongCount: 0,
        totalUnits: Math.max(1, Array.from(cleanBlankTarget).length),
        isMatch: true,
        grade: getPronunciationGradeLabel(100),
        gradeLocalized: getLocalizedEvaluationGrade(getPronunciationGradeLabel(100), lang),
        feedback: `أحسنت! أكملت الفراغ بالشكل الصحيح «${parsed.blankTargetRaw}» في كلمة «${cleanFullTarget}».`,
        feedbackLocalized:
          lang === 'th'
            ? `เก่งมาก! คุณเติมรูปอักษรที่ถูกต้อง "${parsed.blankTargetRaw}" ในคำว่า "${cleanFullTarget}" ได้ 100%`
            : lang === 'en'
            ? `Great job! You chose the exact letter form "${parsed.blankTargetRaw}" for "${cleanFullTarget}".`
            : `أحسنت! أكملت الفراغ بالشكل الصحيح «${parsed.blankTargetRaw}» في كلمة «${cleanFullTarget}».`,
        expectedText: parsed.blankTargetRaw,
        studentText: rawTrimmedInput,
        diffTokens: Array.from(cleanBlankTarget).map((ch) => ({
          expectedChar: ch,
          actualChar: ch,
          status: 'correct',
        })),
      };
    }

    // Check if student typed the complete word correctly via keyboard
    if (normalizeDictationText(cleanStudent, strictness) === normalizeDictationText(cleanFullTarget, strictness)) {
      return {
        mode: 'fill_blank',
        score: 100,
        correctCount: Math.max(1, Array.from(cleanFullTarget).length),
        wrongCount: 0,
        totalUnits: Math.max(1, Array.from(cleanFullTarget).length),
        isMatch: true,
        grade: getPronunciationGradeLabel(100),
        gradeLocalized: getLocalizedEvaluationGrade(getPronunciationGradeLabel(100), lang),
        feedback: `إجابة صحيحة 100%! الكلمة الكاملة «${cleanFullTarget}».`,
        feedbackLocalized:
          lang === 'th'
            ? `ถูกต้อง 100%! คำเต็มคือ "${cleanFullTarget}"`
            : lang === 'en'
            ? `100% correct! Complete word: "${cleanFullTarget}".`
            : `إجابة صحيحة 100%! الكلمة الكاملة «${cleanFullTarget}».`,
        expectedText: cleanFullTarget,
        studentText: rawTrimmedInput,
        diffTokens: Array.from(cleanFullTarget).map((ch) => ({
          expectedChar: ch,
          actualChar: ch,
          status: 'correct',
        })),
      };
    }

    // Check if student chose the right base letter (e.g. 'سـ' or 'س') but wrong positional form vs 'ـسـ'
    if (normLetterInput && normLetterInput === normLetterExpected) {
      const fbAr = `اخترت الحرف الصحيح «${cleanBlankTarget}» لكن موضع الاتصال مختلف: اخترت «${rawTrimmedInput}» بينما الشكل المطلوب في وسط الكلمة هو «${parsed.blankTargetRaw}».`;
      const fbLoc =
        lang === 'th'
          ? `คุณเลือกตัวอักษรถูกต้องแล้ว แต่รูปการเชื่อมตำแหน่งต่างกัน: คุณเลือก "${rawTrimmedInput}" แต่รูปที่ถูกต้องคือ "${parsed.blankTargetRaw}"`
          : lang === 'en'
          ? `Right letter, different positional form: you selected "${rawTrimmedInput}", whereas the connected form needed here is "${parsed.blankTargetRaw}".`
          : fbAr;
      return {
        mode: 'fill_blank',
        score: 50,
        correctCount: 1,
        wrongCount: 1,
        totalUnits: 2,
        isMatch: false,
        grade: getPronunciationGradeLabel(50),
        gradeLocalized: getLocalizedEvaluationGrade(getPronunciationGradeLabel(50), lang),
        feedback: fbAr,
        feedbackLocalized: fbLoc,
        expectedText: parsed.blankTargetRaw,
        studentText: rawTrimmedInput,
        diffTokens: [
          {
            expectedChar: parsed.blankTargetRaw,
            actualChar: rawTrimmedInput,
            status: 'wrong',
          },
        ],
      };
    }

    const alignPos = alignCharsForSpokeStyleDiff(cleanBlankTarget, cleanStudent, strictness);
    const scorePos = Math.round((alignPos.correctCount / alignPos.totalUnits) * 100);
    const gradePos = getPronunciationGradeLabel(scorePos);
    const fbWrongAr = `اخترت «${rawTrimmedInput}»، والصحيح لإكمال الكلمة «${cleanFullTarget}» هو «${parsed.blankTargetRaw}».`;
    return {
      mode: 'fill_blank',
      score: Math.max(0, Math.min(100, scorePos)),
      correctCount: alignPos.correctCount,
      wrongCount: alignPos.wrongCount,
      totalUnits: alignPos.totalUnits,
      isMatch: scorePos >= 80,
      grade: gradePos,
      gradeLocalized: getLocalizedEvaluationGrade(gradePos, lang),
      feedback: fbWrongAr,
      feedbackLocalized:
        lang === 'th'
          ? `คุณเลือก "${rawTrimmedInput}" แต่คำตอบที่ถูกต้องสำหรับคำว่า "${cleanFullTarget}" คือ "${parsed.blankTargetRaw}"`
          : lang === 'en'
          ? `You selected "${rawTrimmedInput}", whereas the correct piece for "${cleanFullTarget}" is "${parsed.blankTargetRaw}".`
          : fbWrongAr,
      expectedText: parsed.blankTargetRaw,
      studentText: rawTrimmedInput,
      diffTokens: alignPos.tokens,
    };
  }

  // SPECIAL CASE 2: Word ordering ('word_order')
  if (parsed.mode === 'word_order') {
    const wordDiff = alignWordsForDiff(cleanFullTarget, cleanStudent, strictness);
    const charDiff = alignCharsForSpokeStyleDiff(cleanFullTarget, cleanStudent, strictness);
    const normStudent = normalizeDictationText(cleanStudent, strictness);
    const normExpected = normalizeDictationText(cleanFullTarget, strictness);
    const score =
      normStudent === normExpected
        ? 100
        : Math.max(
            0,
            Math.min(100, Math.round((wordDiff.correctCount / wordDiff.totalUnits) * 100))
          );
    const grade = getPronunciationGradeLabel(score);
    const feedback =
      score === 100
        ? `ترتيب جملة صحيح 100%! «${cleanStudent}»`
        : score >= 80
        ? `ترتيب قريب جداً (${score}%)! تحقق من مواضع الكلمات.`
        : `ترتيب الجملة يحتاج إلى تعديل. الترتيب الصحيح: «${cleanFullTarget}».`;

    const feedbackLocalized =
      lang === 'th'
        ? score === 100
          ? `เรียงประโยคถูกต้อง 100%! "${cleanStudent}"`
          : `การเรียงคำยังไม่ตรงทั้งหมด (${score}%) ประโยคที่ถูกต้องคือ "${cleanFullTarget}"`
        : lang === 'en'
        ? score === 100
          ? `100% accurate sentence order! "${cleanStudent}"`
          : `Sentence order needs adjustment (${score}%). Correct sentence: "${cleanFullTarget}".`
        : feedback;

    return {
      mode: 'word_order',
      score,
      correctCount: wordDiff.correctCount,
      wrongCount: wordDiff.wrongCount,
      totalUnits: wordDiff.totalUnits,
      isMatch: score >= 80,
      grade,
      gradeLocalized: getLocalizedEvaluationGrade(grade, lang),
      feedback,
      feedbackLocalized,
      expectedText: cleanFullTarget,
      studentText: cleanStudent,
      diffTokens: charDiff.tokens,
      wordDiffTokens: wordDiff.wordTokens,
    };
  }

  // SPECIAL CASE 3: Letter ordering ('letter_order') or Fill-in-blank whole word or Typing
  // Note: For letter_order from scrambledPool (e.g. 'ا ل س لا م ع ل ي ك م' -> 'السلام عليكم'),
  // the pool has no space token, so allow matching when spaces are omitted cleanly.
  const noSpaceStudent = cleanStudent.replace(/\s+/g, '');
  const noSpaceTarget = cleanFullTarget.replace(/\s+/g, '');
  const alignTarget =
    parsed.mode === 'letter_order' && !cleanStudent.includes(' ') && cleanFullTarget.includes(' ')
      ? noSpaceTarget
      : cleanFullTarget;
  const alignActual =
    parsed.mode === 'letter_order' && !cleanStudent.includes(' ') && cleanFullTarget.includes(' ')
      ? noSpaceStudent
      : cleanStudent;

  const fullAlign = alignCharsForSpokeStyleDiff(alignTarget, alignActual, strictness);
  let chosenTarget = alignTarget;
  let chosenAlign = fullAlign;

  if (parsed.isFillInBlank && cleanBlankTarget && cleanBlankTarget !== cleanFullTarget) {
    const blankAlign = alignCharsForSpokeStyleDiff(cleanBlankTarget, cleanStudent, strictness);
    const fullPct = Math.round((fullAlign.correctCount / fullAlign.totalUnits) * 100);
    const blankPct = Math.round((blankAlign.correctCount / blankAlign.totalUnits) * 100);
    if (blankPct > fullPct) {
      chosenTarget = cleanBlankTarget;
      chosenAlign = blankAlign;
    }
  }

  const normStudent = normalizeDictationText(alignActual, strictness);
  const normExpected = normalizeDictationText(chosenTarget, strictness);

  let score =
    normStudent === normExpected
      ? 100
      : Math.round((chosenAlign.correctCount / chosenAlign.totalUnits) * 100);
  score = Math.max(0, Math.min(100, score));

  const isMatch = score >= 80;
  const grade = getPronunciationGradeLabel(score);
  const gradeLocalized = getLocalizedEvaluationGrade(grade, lang);

  let feedback = '';
  let feedbackLocalized = '';

  if (score === 100) {
    feedback = `إجابة صحيحة 100%! «${cleanFullTarget}».`;
    feedbackLocalized =
      lang === 'th'
        ? `ถูกต้อง 100%! "${cleanFullTarget}"`
        : lang === 'en'
        ? `100% accurate! "${cleanFullTarget}".`
        : feedback;
  } else if (score >= 80) {
    feedback = `إملاء جيد جداً (${score}%)! راجع الحروف المظللة بالأحمر بدقة.`;
    feedbackLocalized =
      lang === 'th'
        ? `ทำได้ดีมาก (${score}%)! ตรวจสอบตัวอักษรที่ไฮไลต์สีแดงอีกครั้ง`
        : lang === 'en'
        ? `Very good (${score}%)! Review the highlighted letters carefully.`
        : feedback;
  } else {
    feedback = `يوجد اختلاف في بعض الحروف عن الإجابة الصحيحة «${chosenTarget}».`;
    feedbackLocalized =
      lang === 'th'
        ? `มีตัวอักษรบางส่วนต่างจากคำตอบที่ถูกต้อง "${chosenTarget}" ลองทบทวนดูอีกครั้ง`
        : lang === 'en'
        ? `Some letters differ from the correct answer "${chosenTarget}". Review and try again.`
        : feedback;
  }

  return {
    mode: parsed.mode,
    score,
    correctCount: chosenAlign.correctCount,
    wrongCount: chosenAlign.wrongCount,
    totalUnits: chosenAlign.totalUnits,
    isMatch,
    grade,
    gradeLocalized,
    feedback,
    feedbackLocalized,
    expectedText: parsed.isFillInBlank && chosenTarget === cleanBlankTarget ? cleanBlankTarget : cleanFullTarget,
    studentText: cleanStudent,
    diffTokens: chosenAlign.tokens,
  };
}
