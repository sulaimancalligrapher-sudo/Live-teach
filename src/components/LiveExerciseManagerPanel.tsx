import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Link2,
  Play,
  Square,
  LogOut,
  Settings,
  RefreshCw,
  Users,
  UserX,
  CheckCircle2,
  Clock,
  Camera,
  FileSpreadsheet,
  Sliders,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Save,
  Loader2,
  X,
  Eye,
  BookOpen,
  Search,
} from 'lucide-react';
import {
  LiveConnectedStudent,
  LiveExerciseActiveState,
  LiveExerciseConfigState,
  LiveExerciseRosterSource,
  LiveExerciseSheetRecord,
  LiveExerciseSubmissionRecord,
  SpokeMatchingExercise,
  SpokeMatchingSubject,
  SpokeRegistrant,
  SpokeScheduleData,
  normalizeArabicText,
} from '../types';
import {
  SPOKE2_DEFAULT_WEBHOOK_URL,
  fetchLiveExerciseResultsFromSheet,
  fetchSettingsStudentsFromSheet,
  fetchSpokeMatchingApi,
  fetchSpokeRegistrantsApi,
  fetchSpokeScheduleApi,
  saveLiveExerciseResultToSheetApi,
  setSpokeWebhookUrlLocal,
  setupLiveExercisesSheetApi,
} from '../api';
import {
  closeLiveMatchingExercise,
  defaultLiveExerciseConfigState,
  exitAndResetLiveExercise,
  startLiveMatchingExercise,
  submitLiveMatchingStudentResult,
  subscribeToLiveExerciseConfig,
  subscribeToLiveExerciseSubmissions,
  updateLiveExerciseOptions,
  updateLiveExerciseRosterSource,
  updateLiveExerciseWebhookUrl,
} from '../lib/firebaseLiveService';
import { getMatchingCardPreviewText, getMatchingQuestionPlainText } from '../lib/matchingExerciseUtils';

interface LiveExerciseManagerPanelProps {
  mode?: 'admin' | 'quick';
  connectedStudents?: LiveConnectedStudent[];
  onNotice?: (text: string, type: 'success' | 'error') => void;
}

export default function LiveExerciseManagerPanel({
  mode = 'admin',
  connectedStudents = [],
  onNotice,
}: LiveExerciseManagerPanelProps) {
  const [config, setConfig] = useState<LiveExerciseConfigState>(defaultLiveExerciseConfigState);
  const [submissions, setSubmissions] = useState<LiveExerciseSubmissionRecord[]>([]);
  const [schedule, setSchedule] = useState<SpokeScheduleData | null>(null);
  const [subjects, setSubjects] = useState<SpokeMatchingSubject[]>([]);

  const [webhookDraft, setWebhookDraft] = useState<string>(SPOKE2_DEFAULT_WEBHOOK_URL);
  const [isLoadingSpoke, setIsLoadingSpoke] = useState(false);
  const [spokeError, setSpokeError] = useState<string | null>(null);

  const [spokeRegistrants, setSpokeRegistrants] = useState<SpokeRegistrant[]>([]);
  const [settingsStudents, setSettingsStudents] = useState<Array<{ name: string; sheet: string }>>([]);
  const [isLoadingRoster, setIsLoadingRoster] = useState(false);

  // Hierarchy selection: Program filter -> Program -> Classroom -> Topic -> Exercise
  const [programFilterQuery, setProgramFilterQuery] = useState<string>(() => {
    try {
      return localStorage.getItem('live_ex_program_filter') || '';
    } catch {
      return '';
    }
  });
  const [selectedProgramId, setSelectedProgramId] = useState<string>('ALL');
  const [selectedClassroomId, setSelectedClassroomId] = useState<string>('ALL');
  const [selectedSubjectName, setSelectedSubjectName] = useState<string>('');
  const [selectedExerciseNumber, setSelectedExerciseNumber] = useState<number>(1);

  // Collapsible sections (clean UX matching the user's request)
  const [openSelectorSection, setOpenSelectorSection] = useState<boolean>(true);
  const [openSettingsDrawer, setOpenSettingsDrawer] = useState<boolean>(false);
  const [openResultsSection, setOpenResultsSection] = useState<boolean>(true);
  const [resultsTab, setResultsTab] = useState<'solved' | 'pending' | 'absent' | 'sheet' | null>(null);

  // Sheet history, duplicate-save guard & snapshot lightbox
  const autoSavedRoundsRef = useRef<Set<string>>(new Set());
  const [sheetHistory, setSheetHistory] = useState<LiveExerciseSheetRecord[]>([]);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNeedsUpdate, setSheetNeedsUpdate] = useState<boolean>(false);
  const [isLoadingSheet, setIsLoadingSheet] = useState(false);
  const [isSavingSheet, setIsSavingSheet] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isClosingExercise, setIsClosingExercise] = useState(false);
  const [snapshotModalUrl, setSnapshotModalUrl] = useState<string | null>(null);
  const [localBanner, setLocalBanner] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  const notify = (text: string, type: 'success' | 'error' = 'success') => {
    setLocalBanner({ text, type });
    if (onNotice) onNotice(text, type);
    setTimeout(() => {
      setLocalBanner((curr) => (curr?.text === text ? null : curr));
    }, 4500);
  };

  // Subscribe to Firestore live_sessions/live_exercise
  useEffect(() => {
    const unsub = subscribeToLiveExerciseConfig((st) => {
      setConfig(st);
      if (st.spokeWebhookUrl) {
        setWebhookDraft(st.spokeWebhookUrl);
        setSpokeWebhookUrlLocal(st.spokeWebhookUrl);
      }
    });
    return () => unsub();
  }, []);

  // Subscribe to submissions for active roundId (and clear immediately when round is idle/exited)
  useEffect(() => {
    const roundId = config.activeExercise?.roundId;
    const status = config.activeExercise?.status;
    setSubmissions([]);
    if (!roundId || status === 'idle' || status === 'exited') return;
    const unsub = subscribeToLiveExerciseSubmissions(roundId, (list) => {
      setSubmissions(list);
    });
    return () => unsub();
  }, [config.activeExercise?.roundId, config.activeExercise?.status]);

  const loadSettingsStudents = async () => {
    setIsLoadingRoster(true);
    try {
      const res = await fetchSettingsStudentsFromSheet();
      if (res.success && Array.isArray(res.students)) {
        setSettingsStudents(res.students);
      }
    } finally {
      setIsLoadingRoster(false);
    }
  };

  const loadSpokeData = async (urlOverride?: string) => {
    const targetUrl = (urlOverride || webhookDraft || SPOKE2_DEFAULT_WEBHOOK_URL).trim();
    setIsLoadingSpoke(true);
    setSpokeError(null);
    try {
      const [schedRes, matchRes, regRes] = await Promise.all([
        fetchSpokeScheduleApi(targetUrl),
        fetchSpokeMatchingApi(targetUrl),
        fetchSpokeRegistrantsApi(targetUrl),
      ]);

      if (schedRes.success && schedRes.schedule) {
        setSchedule(schedRes.schedule);
      }
      if (regRes.success && Array.isArray(regRes.registrants)) {
        setSpokeRegistrants(regRes.registrants);
      }
      if (matchRes.success && matchRes.subjects.length > 0) {
        setSubjects(matchRes.subjects);
        if (!selectedSubjectName) {
          setSelectedSubjectName(matchRes.subjects[0].subjectName);
          if (matchRes.subjects[0].exercises[0]) {
            setSelectedExerciseNumber(matchRes.subjects[0].exercises[0].exerciseNumber);
          }
        }
      } else {
        setSpokeError(matchRes.error || schedRes.error || 'تعذر جلب تمارين الوصل من spoke-2');
      }
    } catch (err: any) {
      setSpokeError(err?.message || 'حدث خطأ أثناء الاتصال بـ spoke-2');
    } finally {
      setIsLoadingSpoke(false);
    }
  };

  // Initial load of spoke-2 data once config webhook resolves
  useEffect(() => {
    loadSpokeData(config.spokeWebhookUrl);
  }, [config.spokeWebhookUrl]);

  // Load current system Settings student list on mount
  useEffect(() => {
    loadSettingsStudents();
  }, []);

  // Persist program filter keyword locally
  useEffect(() => {
    try {
      localStorage.setItem('live_ex_program_filter', programFilterQuery);
    } catch {
      // ignore storage errors
    }
  }, [programFilterQuery]);

  // Derived filtered programs, classrooms & matching subjects by Program -> Classroom
  const availablePrograms = useMemo(() => schedule?.programs || [], [schedule]);

  const filteredPrograms = useMemo(() => {
    const q = normalizeArabicText(programFilterQuery.trim());
    if (!q) return availablePrograms;
    return availablePrograms.filter((p) => {
      const nAr = normalizeArabicText(p.name || '');
      const nEn = normalizeArabicText(p.nameEn || '');
      const nTh = normalizeArabicText(p.nameTh || '');
      return nAr.includes(q) || nEn.includes(q) || nTh.includes(q);
    });
  }, [availablePrograms, programFilterQuery]);

  // Reset program selection if current selection is filtered out by search query
  useEffect(() => {
    if (selectedProgramId === 'ALL') return;
    if (!filteredPrograms.some((p) => p.id === selectedProgramId)) {
      setSelectedProgramId('ALL');
      setSelectedClassroomId('ALL');
    }
  }, [filteredPrograms, selectedProgramId]);

  const availableClassrooms = useMemo(() => {
    const all = schedule?.classrooms || [];
    if (selectedProgramId === 'ALL') return all;
    return all.filter((c) => c.programId === selectedProgramId);
  }, [schedule, selectedProgramId]);

  const filteredMatchingTopics = useMemo<SpokeMatchingSubject[]>(() => {
    if (!schedule || (selectedProgramId === 'ALL' && selectedClassroomId === 'ALL')) {
      return subjects;
    }

    const matchingGroupIds = new Set<string>();
    (schedule.days || []).forEach((d) => {
      const pMatch = selectedProgramId === 'ALL' || d.programId === selectedProgramId;
      const cMatch = selectedClassroomId === 'ALL' || d.classroomId === selectedClassroomId;
      if (pMatch && cMatch) {
        (d.groupIds || []).forEach((gid) => matchingGroupIds.add(gid));
        if (d.groupId) matchingGroupIds.add(d.groupId);
      }
    });

    const allowedTopics = new Set<string>();
    (schedule.groups || []).forEach((g) => {
      const groupProgramMatch = selectedProgramId === 'ALL' || g.programId === selectedProgramId;
      const groupInClassroom =
        selectedClassroomId === 'ALL' ? groupProgramMatch : matchingGroupIds.has(g.id);

      if (groupInClassroom || (selectedClassroomId === 'ALL' && matchingGroupIds.has(g.id))) {
        (g.lessons || []).forEach((lesson) => {
          if (lesson.exerciseType === 'matching' && lesson.topicName) {
            allowedTopics.add(lesson.topicName.trim());
          }
        });
      }
    });

    // If selected classroom/program has assigned matching topics, filter; else fall back cleanly to all
    if (allowedTopics.size === 0) {
      return subjects;
    }
    const filtered = subjects.filter((s) => allowedTopics.has(s.subjectName.trim()));
    return filtered.length > 0 ? filtered : subjects;
  }, [schedule, subjects, selectedProgramId, selectedClassroomId]);

  // Ensure selectedSubjectName stays valid when filter changes
  useEffect(() => {
    if (filteredMatchingTopics.length === 0) return;
    const stillValid = filteredMatchingTopics.some((s) => s.subjectName === selectedSubjectName);
    if (!stillValid) {
      const firstSubj = filteredMatchingTopics[0];
      setSelectedSubjectName(firstSubj.subjectName);
      if (firstSubj.exercises[0]) {
        setSelectedExerciseNumber(firstSubj.exercises[0].exerciseNumber);
      }
    }
  }, [filteredMatchingTopics, selectedSubjectName]);

  const selectedSubject = useMemo(
    () =>
      filteredMatchingTopics.find((s) => s.subjectName === selectedSubjectName) ||
      filteredMatchingTopics[0] ||
      null,
    [filteredMatchingTopics, selectedSubjectName]
  );

  const selectedExercise = useMemo<SpokeMatchingExercise | null>(() => {
    if (!selectedSubject || !selectedSubject.exercises.length) return null;
    return (
      selectedSubject.exercises.find((e) => e.exerciseNumber === selectedExerciseNumber) ||
      selectedSubject.exercises[0]
    );
  }, [selectedSubject, selectedExerciseNumber]);

  const activeEx = config.activeExercise;
  const isRoundActive = activeEx?.status === 'active';
  const rosterSource: LiveExerciseRosterSource =
    config.rosterSource === 'settings' ? 'settings' : 'spoke_registrants';

  // Real-time tracking: who solved vs who is still connected & hasn't solved
  const solvedKeysAndNames = useMemo(() => {
    const names = new Set<string>();
    const sheets = new Set<string>();
    submissions.forEach((s) => {
      if (s.studentName) names.add(normalizeArabicText(s.studentName.trim()));
      if (s.sheetNumber) sheets.add(s.sheetNumber.trim());
    });
    return { names, sheets };
  }, [submissions]);

  const notSolvedStudents = useMemo(() => {
    return (connectedStudents || []).filter((stu) => {
      const nm = normalizeArabicText(String(stu.studentName || stu.username || '').trim());
      const sh = String(stu.sheetNumber || '').trim();
      if (sh && solvedKeysAndNames.sheets.has(sh)) return false;
      if (nm && solvedKeysAndNames.names.has(nm)) return false;
      return true;
    });
  }, [connectedStudents, solvedKeysAndNames]);

  // Expected roster students according to selected verification mode (spoke_registrants vs settings)
  const expectedRosterStudents = useMemo<Array<{ id: string; name: string; sourceLabel: string }>>(() => {
    const seen = new Set<string>();
    const list: Array<{ id: string; name: string; sourceLabel: string }> = [];

    if (rosterSource === 'settings') {
      settingsStudents.forEach((s) => {
        const cleanName = String(s.name || '').trim();
        const cleanId = String(s.sheet || '').trim();
        if (!cleanName && !cleanId) return;
        const key = `${normalizeArabicText(cleanName)}__${cleanId}`;
        if (seen.has(key)) return;
        seen.add(key);
        list.push({ id: cleanId, name: cleanName || `#${cleanId}`, sourceLabel: 'ورقة Settings' });
      });
      return list;
    }

    const effProgId =
      selectedProgramId !== 'ALL' ? selectedProgramId : activeEx.programId || 'ALL';
    const effClsId =
      selectedClassroomId !== 'ALL' ? selectedClassroomId : activeEx.classroomId || 'ALL';

    const progNameRaw =
      effProgId !== 'ALL'
        ? availablePrograms.find((p) => p.id === effProgId)?.name || activeEx.programName || ''
        : '';
    const clsNameRaw =
      effClsId !== 'ALL'
        ? (schedule?.classrooms || []).find((c) => c.id === effClsId)?.name || activeEx.classroomName || ''
        : '';

    const effProgNorm = normalizeArabicText(progNameRaw);
    const effClsNorm = normalizeArabicText(clsNameRaw);

    spokeRegistrants.forEach((r) => {
      const cleanName = String(r.name || '').trim();
      const cleanId = String(r.id || '').trim();
      if (!cleanName) return;

      const statusNorm = normalizeArabicText(String(r.status || ''));
      const isEnabled =
        !statusNorm || statusNorm.includes('مفعل') || statusNorm === 'active' || statusNorm === 'enabled';
      if (!isEnabled) return;

      if (effProgId !== 'ALL') {
        const regProg = String(r.programId || '').trim();
        const regProgNorm = normalizeArabicText(regProg);
        const matchesProg =
          regProg === effProgId || (effProgNorm !== '' && regProgNorm === effProgNorm);
        if (!matchesProg) return;
      }

      if (effClsId !== 'ALL') {
        const regCls = String(r.classroomId || '').trim();
        const regClsNorm = normalizeArabicText(regCls);
        const matchesCls =
          regCls === effClsId || (effClsNorm !== '' && regClsNorm === effClsNorm);
        if (!matchesCls) return;
      }

      const key = `${normalizeArabicText(cleanName)}__${cleanId}`;
      if (seen.has(key)) return;
      seen.add(key);
      list.push({
        id: cleanId,
        name: cleanName,
        sourceLabel: [r.programId, r.classroomId].filter(Boolean).join(' • ') || 'ID registrants',
      });
    });

    return list;
  }, [
    rosterSource,
    settingsStudents,
    spokeRegistrants,
    selectedProgramId,
    selectedClassroomId,
    activeEx.programId,
    activeEx.programName,
    activeEx.classroomId,
    activeEx.classroomName,
    availablePrograms,
    schedule,
  ]);

  const connectedLookup = useMemo(() => {
    const names = new Set<string>();
    const sheets = new Set<string>();
    (connectedStudents || []).forEach((stu) => {
      const n1 = normalizeArabicText(String(stu.studentName || '').trim());
      const n2 = normalizeArabicText(String(stu.username || '').trim());
      const sh = String(stu.sheetNumber || '').trim();
      if (n1) names.add(n1);
      if (n2) names.add(n2);
      if (sh) sheets.add(sh);
    });
    submissions.forEach((s) => {
      const n = normalizeArabicText(String(s.studentName || '').trim());
      const sh = String(s.sheetNumber || '').trim();
      if (n) names.add(n);
      if (sh) sheets.add(sh);
    });
    return { names, sheets };
  }, [connectedStudents, submissions]);

  const absentStudents = useMemo(() => {
    return expectedRosterStudents.filter((stu) => {
      const nm = normalizeArabicText(stu.name);
      const id = String(stu.id || '').trim();
      if (id && connectedLookup.sheets.has(id)) return false;
      if (nm && connectedLookup.names.has(nm)) return false;
      return true;
    });
  }, [expectedRosterStudents, connectedLookup]);

  const handleSendExercise = async () => {
    if (!selectedSubject || !selectedExercise) {
      notify('يرجى اختيار موضوع وتمرين أولاً', 'error');
      return;
    }
    setIsSending(true);
    setSubmissions([]);
    try {
      const progName =
        selectedProgramId === 'ALL'
          ? 'جميع البرامج'
          : availablePrograms.find((p) => p.id === selectedProgramId)?.name || '';
      const clsName =
        selectedClassroomId === 'ALL'
          ? 'جميع الفصول'
          : availableClassrooms.find((c) => c.id === selectedClassroomId)?.name || '';

      await startLiveMatchingExercise({
        spokeWebhookUrl: webhookDraft,
        programId: selectedProgramId === 'ALL' ? '' : selectedProgramId,
        programName: progName,
        classroomId: selectedClassroomId === 'ALL' ? '' : selectedClassroomId,
        classroomName: clsName,
        subjectName: selectedSubject.subjectName,
        exerciseNumber: selectedExercise.exerciseNumber,
        questionText: selectedExercise.questionText,
        pairs: selectedExercise.pairs,
        lockOnMistake: Boolean(selectedExercise.lockOnMistake),
        showMistakeFeedback: selectedExercise.showMistakeFeedback !== false,
        allowSmartReassign: selectedExercise.allowSmartReassign !== false,
        showResultsToStudents: activeEx.showResultsToStudents,
        captureSnapshot: activeEx.captureSnapshot,
        syncToSpoke2: activeEx.syncToSpoke2,
      });
      notify(
        `تم إرسال «${selectedSubject.subjectName} — تمرين ${selectedExercise.exerciseNumber}» لجميع الطلاب المتصلين!`,
        'success'
      );
      setOpenResultsSection(true);
    } catch (err: any) {
      notify(err?.message || 'تعذر إرسال التمرين للطلاب', 'error');
    } finally {
      setIsSending(false);
    }
  };

  const buildSheetRecordFromRound = (opts?: {
    roundSnapshot?: LiveExerciseActiveState;
    submissionsList?: LiveExerciseSubmissionRecord[];
    notSolvedList?: LiveConnectedStudent[];
    absentList?: Array<{ id: string; name: string; sourceLabel?: string }>;
    autoClosed?: boolean;
  }): LiveExerciseSheetRecord => {
    const exState = opts?.roundSnapshot || activeEx;
    const subs = opts?.submissionsList || submissions;
    const pendingList = opts?.notSolvedList ?? notSolvedStudents;
    const absentList = opts?.absentList ?? absentStudents;

    const avgPct =
      subs.length > 0
        ? Math.round(subs.reduce((acc, s) => acc + (s.percentage || 0), 0) / subs.length)
        : 0;

    const voluntarySolvedCount = subs.filter(
      (s) => !String(s.formulaString || '').includes('لم يُجب قبل الإغلاق')
    ).length;
    const timedOutEntries = subs.filter((s) =>
      String(s.formulaString || '').includes('لم يُجب قبل الإغلاق')
    );

    const studentsBreakdown = subs
      .map((s) => `${s.studentName}${s.sheetNumber ? ` (${s.sheetNumber})` : ''}: ${s.percentage}%`)
      .join(' | ');

    const notSolvedSegments: string[] = [];
    if (pendingList.length > 0) {
      notSolvedSegments.push(
        `لم يُجب: ${pendingList
          .map((s) => `${s.studentName || s.username}${s.sheetNumber ? ` (${s.sheetNumber})` : ''}`)
          .join(' ، ')}`
      );
    } else if (timedOutEntries.length > 0) {
      notSolvedSegments.push(
        `لم يُجب في الوقت: ${timedOutEntries
          .map((s) => `${s.studentName}${s.sheetNumber ? ` (${s.sheetNumber})` : ''}`)
          .join(' ، ')}`
      );
    }
    if (absentList.length > 0) {
      notSolvedSegments.push(
        `غائب عن البث: ${absentList
          .map((s) => `${s.name}${s.id ? ` (${s.id})` : ''}`)
          .join(' ، ')}`
      );
    }
    const notSolvedNames = notSolvedSegments.join(' || ');

    const snapshotsLinks = subs
      .filter((s) => s.snapshotUrl)
      .map((s) => `${s.studentName}: ${s.snapshotUrl}`)
      .join(' | ');

    const notSolvedCount =
      (pendingList.length > 0 ? pendingList.length : timedOutEntries.length) + absentList.length;

    const rosterLabel =
      rosterSource === 'settings' ? 'قائمة Settings' : 'قائمة ID registrants';

    const summaryParts = [
      `أجاب ${voluntarySolvedCount} من ${connectedStudents.length} متصل`,
      `متوسط ${avgPct}%`,
    ];
    if (expectedRosterStudents.length > 0) {
      summaryParts.push(`غائب ${absentList.length} من ${expectedRosterStudents.length}`);
    }

    const noteParts = [
      exState.syncToSpoke2 ? 'متزامن مع answers 2' : 'النظام الحالي فقط',
      rosterLabel,
    ];
    if (opts?.autoClosed) {
      noteParts.push('حفظ تلقائي عند الإغلاق');
    }

    return {
      timestamp: new Date().toLocaleString('ar-SA'),
      roundId: exState.roundId,
      programName: exState.programName || '',
      classroomName: exState.classroomName || '',
      subjectName: exState.subjectName || selectedSubject?.subjectName || '',
      exerciseTitle: `ت${exState.exerciseNumber}: ${getMatchingQuestionPlainText(exState.questionText)}`,
      totalConnected: connectedStudents.length,
      totalSolved: subs.length,
      notSolvedCount,
      summaryText: summaryParts.join(' — '),
      studentsBreakdown,
      notSolvedNames,
      snapshotsLinks,
      notes: noteParts.join(' | '),
    };
  };

  const handleCloseExercise = async () => {
    if (isClosingExercise) return;
    setIsClosingExercise(true);
    try {
      const roundSnapshot = activeEx;
      const currentRoundId = roundSnapshot?.roundId;
      const totalPairs = Math.max(1, (roundSnapshot?.pairs || []).length);
      const pendingToGrade = [...notSolvedStudents];
      const absentSnapshot = [...absentStudents];

      await closeLiveMatchingExercise();

      const missedRecords: LiveExerciseSubmissionRecord[] = [];
      if (currentRoundId && pendingToGrade.length > 0) {
        const formulaString = `(${totalPairs} - 0 صحيح - ${totalPairs} خطأ = 0%) — لم يُجب قبل الإغلاق`;
        pendingToGrade.forEach((stu) => {
          const sName = String(stu.studentName || stu.username || '').trim();
          const sSheet = String(stu.sheetNumber || '').trim();
          if (!sName) return;
          missedRecords.push({
            id: `${currentRoundId}_${sSheet || normalizeArabicText(sName)}`,
            roundId: currentRoundId,
            studentKey: sSheet || normalizeArabicText(sName),
            studentName: sName,
            sheetNumber: sSheet,
            subjectName: roundSnapshot.subjectName || '',
            exerciseNumber: roundSnapshot.exerciseNumber || 1,
            totalPairs,
            correctCount: 0,
            wrongCount: totalPairs,
            percentage: 0,
            formulaString,
            spokeSynced: false,
            submittedAt: Date.now(),
          });
        });

        await Promise.allSettled(
          missedRecords.map((rec) =>
            submitLiveMatchingStudentResult({
              roundId: rec.roundId,
              studentName: rec.studentName,
              sheetNumber: rec.sheetNumber,
              subjectName: rec.subjectName,
              exerciseNumber: rec.exerciseNumber,
              totalPairs: rec.totalPairs,
              correctCount: 0,
              wrongCount: rec.wrongCount,
              percentage: 0,
              formulaString: rec.formulaString,
              spokeSynced: false,
            })
          )
        );
      }

      // Merge current submissions + newly graded 0% entries without duplicates
      const seenKeys = new Set<string>();
      const mergedSubs: LiveExerciseSubmissionRecord[] = [];
      [...submissions, ...missedRecords].forEach((s) => {
        const key = s.sheetNumber?.trim()
          ? `sh_${s.sheetNumber.trim()}`
          : `nm_${normalizeArabicText(s.studentName)}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        mergedSubs.push(s);
      });

      // Auto-save row directly to Live-Exercises-Results immediately on Close
      let autoSavedOk = false;
      let autoSaveErr = '';
      if (currentRoundId) {
        const sheetRecord = buildSheetRecordFromRound({
          roundSnapshot,
          submissionsList: mergedSubs,
          notSolvedList: [],
          absentList: absentSnapshot,
          autoClosed: true,
        });
        const saveRes = await saveLiveExerciseResultToSheetApi(sheetRecord);
        if (saveRes.success) {
          autoSavedOk = true;
          autoSavedRoundsRef.current.add(currentRoundId);
          loadSheetHistory();
        } else {
          autoSaveErr = saveRes.message || '';
        }
      }

      if (autoSavedOk) {
        notify(
          pendingToGrade.length > 0
            ? `تم إغلاق التمرين واحتساب (0%) لـ ${pendingToGrade.length} طالب، وحُفظت النتيجة تلقائياً في Live-Exercises-Results!`
            : 'تم إغلاق التمرين وحفظ النتيجة تلقائياً في ورقة Live-Exercises-Results!',
          'success'
        );
      } else {
        notify(
          pendingToGrade.length > 0
            ? `تم إغلاق التمرين واحتساب خطأ (0%) لـ ${pendingToGrade.length} طالب${autoSaveErr ? ` (تنبيه الحفظ التلقائي: ${autoSaveErr})` : ''}`
            : `تم إغلاق التمرين بنجاح${autoSaveErr ? ` (تنبيه الحفظ التلقائي: ${autoSaveErr})` : ''}`,
          autoSaveErr ? 'error' : 'success'
        );
      }
    } catch (err: any) {
      notify(err?.message || 'تعذر إغلاق التمرين', 'error');
    } finally {
      setIsClosingExercise(false);
    }
  };

  const handleSaveToSheet = async () => {
    setIsSavingSheet(true);
    try {
      const rec = buildSheetRecordFromRound();
      const res = await saveLiveExerciseResultToSheetApi(rec);
      if (res.success) {
        if (activeEx.roundId) autoSavedRoundsRef.current.add(activeEx.roundId);
        notify('تم حفظ تقرير التمرين ودرجات الطلاب في ورقة Live-Exercises-Results بنجاح!', 'success');
        loadSheetHistory();
      } else {
        notify(res.message || 'تعذر الحفظ في الشيت (تأكد من تحديث Apps Script)', 'error');
      }
    } finally {
      setIsSavingSheet(false);
    }
  };

  const handleExitAndSave = async () => {
    setIsSavingSheet(true);
    try {
      const alreadySaved = Boolean(activeEx.roundId && autoSavedRoundsRef.current.has(activeEx.roundId));
      if (
        !alreadySaved &&
        (submissions.length > 0 || activeEx.status === 'active' || activeEx.status === 'closed')
      ) {
        const rec = buildSheetRecordFromRound();
        const res = await saveLiveExerciseResultToSheetApi(rec).catch(() => ({ success: false }));
        if (res?.success && activeEx.roundId) {
          autoSavedRoundsRef.current.add(activeEx.roundId);
        }
      }
      await exitAndResetLiveExercise();
      notify(
        alreadySaved
          ? 'تم إنهاء وتصفير الجولة بنجاح (النتيجة محفوظة مسبقاً في الشيت عند الإغلاق)'
          : 'تم حفظ النتيجة وتصفير جولة التمرين مع إشعار شكر للطلاب',
        'success'
      );
    } catch (err: any) {
      notify(err?.message || 'حدث خطأ أثناء الإنهاء والتصفير', 'error');
    } finally {
      setIsSavingSheet(false);
    }
  };

  const loadSheetHistory = async () => {
    setIsLoadingSheet(true);
    setSheetError(null);
    setSheetNeedsUpdate(false);
    try {
      const res = await fetchLiveExerciseResultsFromSheet();
      if (res.success) {
        setSheetHistory(res.data || []);
      } else {
        setSheetHistory([]);
        setSheetError(res.message || 'تعذر قراءة سجل الشيت');
        setSheetNeedsUpdate(Boolean(res.needsScriptUpdate));
      }
    } finally {
      setIsLoadingSheet(false);
    }
  };

  const handleSaveWebhookUrl = async () => {
    const clean = webhookDraft.trim() || SPOKE2_DEFAULT_WEBHOOK_URL;
    setSpokeWebhookUrlLocal(clean);
    await updateLiveExerciseWebhookUrl(clean);
    notify('تم حفظ رابط سكربت spoke-2 وجاري تحديث قائمة البرامج والتمارين...', 'success');
    await loadSpokeData(clean);
  };

  return (
    <div className="space-y-4 text-right" dir="rtl">
      {localBanner && (
        <div
          className={`px-4 py-2.5 rounded-2xl text-xs font-bold border flex items-center justify-between gap-2 ${
            localBanner.type === 'success'
              ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
              : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
          }`}
        >
          <span>{localBanner.text}</span>
          <button
            type="button"
            onClick={() => setLocalBanner(null)}
            className="text-slate-400 hover:text-white cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* ==================== SECTION 1: PRIMARY CONTROLS & SETTINGS DRAWER ==================== */}
      <div className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isSending || !selectedExercise}
              onClick={handleSendExercise}
              className="px-4 py-2.5 rounded-xl bg-teal-500 hover:bg-teal-400 disabled:opacity-50 text-slate-950 font-black text-xs sm:text-sm flex items-center gap-2 shadow-lg shadow-teal-500/20 transition cursor-pointer"
            >
              {isSending ? <Loader2 className="w-4 h-4 animate-spin" /> : <Play className="w-4 h-4" />}
              <span>{isRoundActive ? 'إرسال تمرين جديد للطلاب' : 'تشغيل وإرسال التمرين للطلاب'}</span>
            </button>

            {isRoundActive && (
              <button
                type="button"
                disabled={isClosingExercise}
                onClick={handleCloseExercise}
                className="px-3.5 py-2.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 disabled:opacity-50 border border-amber-500/40 text-amber-300 font-black text-xs flex items-center gap-1.5 transition cursor-pointer"
              >
                {isClosingExercise ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Square className="w-3.5 h-3.5" />}
                <span>إغلاق التمرين</span>
              </button>
            )}

            <button
              type="button"
              disabled={isSavingSheet}
              onClick={handleExitAndSave}
              className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/35 text-rose-300 font-black text-xs flex items-center gap-1.5 transition cursor-pointer"
            >
              {isSavingSheet ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogOut className="w-3.5 h-3.5" />}
              <span>خروج وحفظ في الشيت</span>
            </button>
          </div>

          <button
            type="button"
            onClick={() => setOpenSettingsDrawer((v) => !v)}
            className={`px-3.5 py-2 rounded-xl border text-xs font-black flex items-center gap-1.5 transition cursor-pointer ${
              openSettingsDrawer
                ? 'bg-indigo-600 text-white border-indigo-400'
                : 'bg-slate-900 hover:bg-slate-800 text-slate-300 border-slate-700'
            }`}
          >
            <Settings className="w-3.5 h-3.5" />
            <span>إعدادات</span>
            {openSettingsDrawer ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
          </button>
        </div>

        {/* Collapsible Settings Drawer */}
        {openSettingsDrawer && (
          <div className="pt-3 border-t border-slate-800 space-y-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-bold text-slate-400 block">
                رابط سكربت نظام spoke-2 (Apps Script URL):
              </label>
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2">
                <input
                  type="url"
                  dir="ltr"
                  value={webhookDraft}
                  onChange={(e) => setWebhookDraft(e.target.value)}
                  placeholder="https://script.google.com/macros/s/.../exec"
                  className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs text-slate-200 font-mono focus:outline-none focus:border-teal-500"
                />
                <button
                  type="button"
                  onClick={handleSaveWebhookUrl}
                  disabled={isLoadingSpoke}
                  className="px-3.5 py-2 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-black flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {isLoadingSpoke ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                  <span>حفظ وتحديث</span>
                </button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  updateLiveExerciseOptions({
                    showResultsToStudents: !activeEx.showResultsToStudents,
                  })
                }
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  activeEx.showResultsToStudents
                    ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>إظهار الدرجة للطالب: {activeEx.showResultsToStudents ? 'نعم' : 'لا'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  updateLiveExerciseOptions({
                    captureSnapshot: !activeEx.captureSnapshot,
                  })
                }
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  activeEx.captureSnapshot
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>التقاط صورة للحل وحفظها: {activeEx.captureSnapshot ? 'نعم' : 'لا'}</span>
              </button>

              <button
                type="button"
                onClick={() =>
                  updateLiveExerciseOptions({
                    syncToSpoke2: !activeEx.syncToSpoke2,
                  })
                }
                className={`px-3 py-2 rounded-xl border text-xs font-bold flex items-center gap-1.5 cursor-pointer transition ${
                  activeEx.syncToSpoke2
                    ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                    : 'bg-slate-900 border-slate-700 text-slate-400'
                }`}
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>ترحيل نسخة لورقة answers 2 في spoke-2: {activeEx.syncToSpoke2 ? 'نعم' : 'لا'}</span>
              </button>

              <button
                type="button"
                onClick={async () => {
                  const res = await setupLiveExercisesSheetApi();
                  notify(res.message || (res.success ? 'تم التهيئة' : 'فشل التهيئة'), res.success ? 'success' : 'error');
                }}
                className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-slate-300 text-xs font-bold flex items-center gap-1.5 cursor-pointer"
              >
                <FileSpreadsheet className="w-3.5 h-3.5 text-emerald-400" />
                <span>تهيئة ورقة Live-Exercises-Results</span>
              </button>
            </div>

            {/* Dual Attendance / Roster Verification Source Selector */}
            <div className="p-3 rounded-xl bg-slate-900/75 border border-slate-800 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-[11px] font-black text-slate-300 flex items-center gap-1.5">
                  <Users className="w-3.5 h-3.5 text-teal-400" />
                  <span>نظام التحقق من الحاضر والغائب (مصدر قائمة الطلاب):</span>
                </label>
                <button
                  type="button"
                  disabled={isLoadingRoster || isLoadingSpoke}
                  onClick={() => {
                    loadSpokeData();
                    loadSettingsStudents();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RefreshCw className={`w-3 h-3 ${isLoadingRoster || isLoadingSpoke ? 'animate-spin' : ''}`} />
                  <span>تحديث القوائم</span>
                </button>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => updateLiveExerciseRosterSource('spoke_registrants')}
                  className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${
                    rosterSource === 'spoke_registrants'
                      ? 'bg-teal-500/15 border-teal-500/50 text-teal-200'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-black">
                    <span>1) طلاب spoke-2 (ID registrants)</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-900 text-[10px] font-mono">
                      {spokeRegistrants.length}
                    </span>
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    يتحقق تلقائياً من المسجلين المفعّلين حسب البرنامج والفصل المحدد
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => updateLiveExerciseRosterSource('settings')}
                  className={`p-2.5 rounded-xl border text-right transition cursor-pointer ${
                    rosterSource === 'settings'
                      ? 'bg-indigo-500/15 border-indigo-500/50 text-indigo-200'
                      : 'bg-slate-950/60 border-slate-800 text-slate-400 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs font-black">
                    <span>2) طلاب النظام الحالي (ورقة Settings)</span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-900 text-[10px] font-mono">
                      {settingsStudents.length}
                    </span>
                  </div>
                  <div className="text-[10px] opacity-80 mt-0.5">
                    يقارن المتصلين في البث بأسماء وأرقام الطلاب في ورقة Settings
                  </div>
                </button>
              </div>
            </div>
          </div>
        )}
      </div>

      {/* ==================== SECTION 2: PROGRAM -> CLASSROOM -> EXERCISE PICKER ==================== */}
      <div className="rounded-2xl bg-slate-950/70 border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setOpenSelectorSection((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-900/60 hover:bg-slate-900 transition cursor-pointer"
        >
          <div className="flex items-center gap-2 text-xs sm:text-sm font-black text-white">
            <BookOpen className="w-4 h-4 text-teal-400" />
            <span>اختيار تمرين الوصل من نظام spoke-2 (حسب البرنامج والفصل)</span>
            {subjects.length > 0 && (
              <span className="px-2 py-0.5 rounded-lg bg-teal-500/15 text-teal-300 text-[11px]">
                {filteredMatchingTopics.length} موضوع
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            {openSelectorSection ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
          </div>
        </button>

        {openSelectorSection && (
          <div className="p-4 space-y-3">
            {spokeError && (
              <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-bold flex items-center justify-between gap-2">
                <span>{spokeError}</span>
                <button
                  type="button"
                  onClick={() => loadSpokeData()}
                  className="px-2.5 py-1 rounded-lg bg-rose-600/30 hover:bg-rose-600/50 text-white cursor-pointer"
                >
                  إعادة المحاولة
                </button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {/* 1. Program search filter + Program select */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label className="text-[11px] font-bold text-slate-400 block">1. البرنامج:</label>
                  {programFilterQuery.trim() && (
                    <span className="text-[10px] font-bold text-teal-300">
                      مطابق {filteredPrograms.length} من {availablePrograms.length}
                    </span>
                  )}
                </div>
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-slate-500 absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type="text"
                    value={programFilterQuery}
                    onChange={(e) => setProgramFilterQuery(e.target.value)}
                    placeholder="بحث/تصفية البرامج (مثل: بث)..."
                    className="w-full bg-slate-900/90 border border-slate-700 rounded-xl pr-8 pl-7 py-1.5 text-[11px] font-bold text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-teal-500"
                  />
                  {programFilterQuery && (
                    <button
                      type="button"
                      onClick={() => setProgramFilterQuery('')}
                      title="مسح التصفية"
                      className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
                <select
                  value={selectedProgramId}
                  onChange={(e) => {
                    setSelectedProgramId(e.target.value);
                    setSelectedClassroomId('ALL');
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  <option value="ALL">
                    {programFilterQuery.trim()
                      ? `البرامج المطابقة (${filteredPrograms.length})`
                      : `جميع البرامج (${availablePrograms.length})`}
                  </option>
                  {filteredPrograms.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* 2. Classroom filter */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 block">2. الفصل / الشعبة:</label>
                <select
                  value={selectedClassroomId}
                  onChange={(e) => setSelectedClassroomId(e.target.value)}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  <option value="ALL">جميع الفصول ({availableClassrooms.length})</option>
                  {availableClassrooms.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              {/* 3. Matching Subject */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 block">3. موضوع الدرس (ورقة وصل):</label>
                <select
                  value={selectedSubject?.subjectName || ''}
                  onChange={(e) => {
                    const nextName = e.target.value;
                    setSelectedSubjectName(nextName);
                    const found = filteredMatchingTopics.find((s) => s.subjectName === nextName);
                    if (found?.exercises[0]) {
                      setSelectedExerciseNumber(found.exercises[0].exerciseNumber);
                    }
                  }}
                  className="w-full bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                >
                  {filteredMatchingTopics.length === 0 ? (
                    <option value="">لا توجد مواضيع محملة</option>
                  ) : (
                    filteredMatchingTopics.map((s) => (
                      <option key={s.id} value={s.subjectName}>
                        {s.subjectName} ({s.exercises.length} تمارين)
                      </option>
                    ))
                  )}
                </select>
              </div>

              {/* 4. Exercise Number */}
              <div className="space-y-1">
                <label className="text-[11px] font-bold text-slate-400 block">4. رقم التمرين:</label>
                <div className="flex items-center gap-1.5">
                  <select
                    value={selectedExercise?.exerciseNumber || 1}
                    onChange={(e) => setSelectedExerciseNumber(Number(e.target.value))}
                    className="flex-1 bg-slate-900 border border-slate-700 rounded-xl px-3 py-2 text-xs font-bold text-slate-100 focus:outline-none focus:border-teal-500"
                  >
                    {(selectedSubject?.exercises || []).map((ex) => (
                      <option key={ex.id} value={ex.exerciseNumber}>
                        تمرين {ex.exerciseNumber} — {getMatchingQuestionPlainText(ex.questionText).slice(0, 32)}
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    disabled={isLoadingSpoke}
                    onClick={() => loadSpokeData()}
                    title="تحديث قائمة التمارين من spoke-2"
                    className="p-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-teal-400 cursor-pointer shrink-0"
                  >
                    <RefreshCw className={`w-4 h-4 ${isLoadingSpoke ? 'animate-spin' : ''}`} />
                  </button>
                </div>
              </div>
            </div>

            {/* Selected Exercise Quick Preview */}
            {selectedExercise && (
              <div className="p-3 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="font-black text-amber-300">
                    السؤال: {getMatchingQuestionPlainText(selectedExercise.questionText)}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-slate-300">
                      {selectedExercise.pairs.length} أزواج
                    </span>
                    <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-teal-300">
                      {selectedExercise.lockOnMistake ? 'محاولة واحدة' : 'إتاحة المحاولة'}
                    </span>
                    {selectedExercise.allowSmartReassign && (
                      <span className="px-2 py-0.5 rounded-lg bg-slate-800 text-sky-300">تصحيح ذكي</span>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {selectedExercise.pairs.slice(0, 6).map((p, i) => (
                    <span
                      key={p.id || i}
                      className="px-2.5 py-1 rounded-lg bg-slate-950 border border-slate-800 text-[11px] text-slate-300"
                    >
                      {getMatchingCardPreviewText(p.rightText)} ⟷ {getMatchingCardPreviewText(p.leftText)}
                    </span>
                  ))}
                  {selectedExercise.pairs.length > 6 && (
                    <span className="px-2 py-1 text-[11px] text-slate-400">
                      +{selectedExercise.pairs.length - 6} أخرى
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ==================== SECTION 3: LIVE RESULTS & STUDENT TRACKING ==================== */}
      <div className="rounded-2xl bg-slate-950/70 border border-slate-800 overflow-hidden">
        <button
          type="button"
          onClick={() => setOpenResultsSection((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between gap-3 bg-slate-900/60 hover:bg-slate-900 transition cursor-pointer"
        >
          <div className="flex flex-wrap items-center gap-2 text-xs sm:text-sm font-black text-white">
            <Sliders className="w-4 h-4 text-emerald-400" />
            <span>متابعة حل الطلاب والنتائج المباشرة</span>
            <span className="px-2 py-0.5 rounded-lg bg-emerald-500/15 text-emerald-300 text-[11px]">
              حلّ {submissions.length}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-amber-500/15 text-amber-300 text-[11px]">
              متبقي {notSolvedStudents.length}
            </span>
            <span className="px-2 py-0.5 rounded-lg bg-rose-500/15 text-rose-300 text-[11px]">
              غائب {absentStudents.length}
            </span>
          </div>
          {openResultsSection ? <ChevronUp className="w-4 h-4 text-slate-400" /> : <ChevronDown className="w-4 h-4 text-slate-400" />}
        </button>

        {openResultsSection && (
          <div className="p-4 space-y-3">
            {/* Sub-tabs + Save Now */}
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setResultsTab((prev) => (prev === 'solved' ? null : 'solved'))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                    resultsTab === 'solved'
                      ? 'bg-emerald-600 text-white'
                      : 'bg-slate-900 text-slate-300 border border-slate-700'
                  }`}
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>تم الحل ({submissions.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResultsTab((prev) => (prev === 'pending' ? null : 'pending'))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                    resultsTab === 'pending'
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-slate-900 text-slate-300 border border-slate-700'
                  }`}
                >
                  <Clock className="w-3.5 h-3.5" />
                  <span>لم يحلوا بعد ({notSolvedStudents.length})</span>
                </button>
                <button
                  type="button"
                  onClick={() => setResultsTab((prev) => (prev === 'absent' ? null : 'absent'))}
                  className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                    resultsTab === 'absent'
                      ? 'bg-rose-600 text-white'
                      : 'bg-slate-900 text-slate-300 border border-slate-700'
                  }`}
                >
                  <UserX className="w-3.5 h-3.5" />
                  <span>غائبون / لم يدخلوا البث ({absentStudents.length})</span>
                </button>
                {mode === 'admin' && (
                  <button
                    type="button"
                    onClick={() => {
                      if (resultsTab === 'sheet') {
                        setResultsTab(null);
                      } else {
                        setResultsTab('sheet');
                        loadSheetHistory();
                      }
                    }}
                    className={`px-3 py-1.5 rounded-xl text-xs font-black flex items-center gap-1.5 cursor-pointer ${
                      resultsTab === 'sheet'
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 text-slate-300 border border-slate-700'
                    }`}
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>سجل الشيت</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={isSavingSheet}
                onClick={handleSaveToSheet}
                className="px-3 py-1.5 rounded-xl bg-emerald-600/20 hover:bg-emerald-600/35 border border-emerald-500/40 text-emerald-300 text-xs font-black flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingSheet ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
                <span>حفظ النتيجة بالشيت</span>
              </button>
            </div>

            {/* Tab 1: Solved Students + Snapshots */}
            {resultsTab === 'solved' && (
              <div className="space-y-2 max-h-80 overflow-y-auto custom-scrollbar">
                {submissions.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">
                    لم يسلم أي طالب حله في هذه الجولة بعد.
                  </div>
                ) : (
                  submissions.map((sub) => {
                    const imgSrc = sub.snapshotPreview || sub.snapshotUrl;
                    return (
                      <div
                        key={sub.id}
                        className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span className="text-xs sm:text-sm font-black text-white">
                              {sub.studentName}
                            </span>
                            {sub.sheetNumber && (
                              <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-400 font-mono text-[10px]">
                                #{sub.sheetNumber}
                              </span>
                            )}
                            {sub.spokeSynced && (
                              <span className="px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 text-[10px] font-bold">
                                answers 2 ✓
                              </span>
                            )}
                            {sub.formulaString.includes('لم يُجب قبل الإغلاق') && (
                              <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-bold">
                                لم يُجب (خطأ)
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            {sub.formulaString}
                          </div>
                        </div>

                        <div className="flex items-center gap-2">
                          {imgSrc && (
                            <button
                              type="button"
                              onClick={() => setSnapshotModalUrl(imgSrc)}
                              className="px-2.5 py-1.5 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 text-[11px] font-bold flex items-center gap-1 cursor-pointer"
                            >
                              <Camera className="w-3.5 h-3.5" />
                              <span>صورة الحل</span>
                            </button>
                          )}
                          <span
                            className={`px-3 py-1 rounded-xl font-mono text-xs font-black ${
                              sub.percentage >= 80
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/40'
                                : sub.percentage >= 50
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                            }`}
                          >
                            {sub.percentage}%
                          </span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {/* Tab 2: Connected Students Who Haven't Solved Yet */}
            {resultsTab === 'pending' && (
              <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                {notSolvedStudents.length === 0 ? (
                  <div className="p-6 text-center text-xs text-emerald-300 bg-emerald-500/10 rounded-xl border border-emerald-500/30 font-bold">
                    {connectedStudents.length > 0
                      ? 'جميع الطلاب المتصلين في الحصة أنهوا التمرين!'
                      : 'لا يوجد طلاب متصلون حالياً بالحصة المباشرة.'}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {notSolvedStudents.map((stu, i) => (
                      <div
                        key={`${stu.username}_${stu.sheetNumber}_${i}`}
                        className="p-2.5 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2 text-xs"
                      >
                        <div className="flex items-center gap-2 font-bold text-slate-200 truncate">
                          <Users className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                          <span className="truncate">{stu.studentName || stu.username}</span>
                        </div>
                        {stu.sheetNumber && (
                          <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-mono text-[10px]">
                            #{stu.sheetNumber}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* Tab 3: Absent Students (Not Entered Live Broadcast vs Active Roster) */}
            {resultsTab === 'absent' && (
              <div className="space-y-2.5">
                <div className="p-2.5 rounded-xl bg-slate-900/80 border border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-2 font-bold text-slate-300">
                    <span className="px-2 py-0.5 rounded bg-indigo-500/15 text-indigo-300 border border-indigo-500/30">
                      المصدر:{' '}
                      {rosterSource === 'settings'
                        ? 'ورقة Settings'
                        : 'spoke-2 (ID registrants)'}
                    </span>
                    <span>
                      المسجلون: {expectedRosterStudents.length} | الحاضرون:{' '}
                      {Math.max(0, expectedRosterStudents.length - absentStudents.length)} | الغائبون:{' '}
                      <strong className="text-rose-300">{absentStudents.length}</strong>
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={isLoadingRoster || isLoadingSpoke}
                    onClick={() => {
                      if (rosterSource === 'settings') loadSettingsStudents();
                      else loadSpokeData();
                    }}
                    className="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold flex items-center gap-1 cursor-pointer"
                  >
                    <RefreshCw
                      className={`w-3 h-3 ${isLoadingRoster || isLoadingSpoke ? 'animate-spin' : ''}`}
                    />
                    <span>تحديث القائمة</span>
                  </button>
                </div>

                <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                  {expectedRosterStudents.length === 0 ? (
                    <div className="p-6 text-center text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">
                      {rosterSource === 'spoke_registrants'
                        ? 'لا يوجد طلاب مسجلون مفعّلون مطابقون للبرنامج والفصل المحدد في ورقة ID registrants.'
                        : 'لا توجد أسماء طلاب محملة من ورقة Settings بعد.'}
                    </div>
                  ) : absentStudents.length === 0 ? (
                    <div className="p-6 text-center text-xs text-emerald-300 bg-emerald-500/10 rounded-xl border border-emerald-500/30 font-bold">
                      جميع الطلاب المسجلين في القائمة ({expectedRosterStudents.length}) حاضرون في البث حالياً!
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {absentStudents.map((stu, i) => (
                        <div
                          key={`${stu.id}_${stu.name}_${i}`}
                          className="p-2.5 rounded-xl bg-slate-900 border border-rose-500/20 flex items-center justify-between gap-2 text-xs"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-2 font-bold text-slate-200 truncate">
                              <UserX className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                              <span className="truncate">{stu.name}</span>
                            </div>
                            <div className="text-[10px] text-slate-500 truncate pr-5">
                              {stu.sourceLabel}
                            </div>
                          </div>
                          {stu.id && (
                            <span className="px-2 py-0.5 rounded bg-slate-800 text-slate-400 font-mono text-[10px] shrink-0">
                              #{stu.id}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* Tab 4: Saved Google Sheet History */}
            {resultsTab === 'sheet' && (
              <div className="space-y-2 max-h-72 overflow-y-auto custom-scrollbar">
                {isLoadingSheet ? (
                  <div className="p-6 text-center text-xs text-slate-400 flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>جاري تحميل سجل ورقة Live-Exercises-Results...</span>
                  </div>
                ) : sheetError ? (
                  <div className="p-4 rounded-xl bg-amber-950/40 border border-amber-500/40 text-amber-200 text-xs space-y-2">
                    <div className="font-black text-amber-300">
                      {sheetNeedsUpdate
                        ? '⚠️ رابط Google Apps Script الحالي يحتاج إلى إعادة نشر بإصدار جديد'
                        : '⚠️ تعذر تحميل سجل الشيت'}
                    </div>
                    <p className="leading-relaxed opacity-90">{sheetError}</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={loadSheetHistory}
                        className="px-3 py-1.5 rounded-lg bg-amber-500 hover:bg-amber-400 text-slate-950 font-black text-[11px] cursor-pointer"
                      >
                        إعادة المحاولة الآن
                      </button>
                    </div>
                  </div>
                ) : sheetHistory.length === 0 ? (
                  <div className="p-6 text-center text-xs text-slate-400 bg-slate-900/50 rounded-xl border border-slate-800">
                    لا توجد سجلات محفوظة في ورقة Live-Exercises-Results بعد.
                  </div>
                ) : (
                  sheetHistory.map((row, idx) => (
                    <div
                      key={row.roundId || idx}
                      className="p-3 rounded-xl bg-slate-900 border border-slate-800 space-y-1 text-xs"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-black text-white">
                          {row.subjectName} — {row.exerciseTitle}
                        </span>
                        <span className="text-[11px] text-slate-400 font-mono">{row.timestamp}</span>
                      </div>
                      <div className="text-emerald-300 font-bold">{row.summaryText}</div>
                      {row.notSolvedNames && (
                        <div className="text-[11px] text-amber-300">
                          لم يحلوا: {row.notSolvedNames}
                        </div>
                      )}
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Snapshot Lightbox Modal */}
      {snapshotModalUrl && (
        <div
          onClick={() => setSnapshotModalUrl(null)}
          className="fixed inset-0 z-50 bg-black/85 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="relative max-w-2xl w-full bg-slate-900 border border-slate-700 rounded-2xl p-3 space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-black text-amber-300 flex items-center gap-1.5">
                <Camera className="w-4 h-4" />
                <span>لقطة توثيق إجابة الطالب</span>
              </span>
              <button
                type="button"
                onClick={() => setSnapshotModalUrl(null)}
                className="p-1.5 rounded-xl bg-slate-800 hover:bg-rose-600 text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <img
              src={snapshotModalUrl}
              alt="لقطة إجابة الطالب"
              className="w-full max-h-[80vh] object-contain rounded-xl bg-slate-950"
            />
          </div>
        </div>
      )}
    </div>
  );
}
