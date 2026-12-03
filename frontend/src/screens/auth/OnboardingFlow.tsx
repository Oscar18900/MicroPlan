import { useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Briefcase,
  Check,
  FileText,
  FileUp,
  Loader2,
  Moon,
  Paperclip,
  Plus,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Sun,
  Trash2,
} from 'lucide-react';
import { AddClassModal } from '../../components/AddClassModal';
import { aiPlannerAdapter } from '../../services/adapter';
import {
  addDaysYYYYMMDD,
  DAY_NAMES_FULL,
  getTodayKey,
  timeToMinutes,
  validateLeisureWindow,
  validateSleepTimes,
} from '../../services/timeService';
import { useAppStore } from '../../store/useAppStore';
import {
  isFixedActivitySubject,
  type AiBreakdownResponse,
  type AiProposalMicroTask,
  type AttachmentMeta,
  type ClassBlock,
} from '../../types/domain';

const LEISURE_TAG_OPTIONS = ['Paseo', 'Gym', 'Videojuegos', 'Música', 'Series', 'Lectura'];
const ALL_DAYS: Array<{ dow: number; letter: string }> = [
  { dow: 1, letter: 'L' },
  { dow: 2, letter: 'M' },
  { dow: 3, letter: 'X' },
  { dow: 4, letter: 'J' },
  { dow: 5, letter: 'V' },
  { dow: 6, letter: 'S' },
  { dow: 7, letter: 'D' },
];
const DAY_SHORT: Record<number, string> = {
  1: 'Lun',
  2: 'Mar',
  3: 'Mié',
  4: 'Jue',
  5: 'Vie',
};

export function OnboardingFlow() {
  const user = useAppStore((s) => s.user);
  const config = useAppStore((s) => s.config);
  const subjects = useAppStore((s) => s.subjects);
  const classBlocks = useAppStore((s) => s.classBlocks);
  const microTasks = useAppStore((s) => s.microTasks);
  const updateOnboardingProfile = useAppStore((s) => s.updateOnboardingProfile);
  const saveOnboardingLeisure = useAppStore((s) => s.saveOnboardingLeisure);
  const completeOnboarding = useAppStore((s) => s.completeOnboarding);
  const addSubject = useAppStore((s) => s.addSubject);
  const deleteSubject = useAppStore((s) => s.deleteSubject);
  const deleteClassBlock = useAppStore((s) => s.deleteClassBlock);
  const confirmAiDelivery = useAppStore((s) => s.confirmAiDelivery);
  const syncWithBackend = useAppStore((s) => s.syncWithBackend);

  const [step, setStep] = useState<1 | 2 | 3 | 4>(1);

  // Step 1: Profile & Sleep
  const [career, setCareer] = useState(user?.career || 'Ing. en Ciencias de la Computación');
  const [semester, setSemester] = useState(user?.semester || '7°+');
  const [sleepGoal, setSleepGoal] = useState<7.0 | 7.5 | 8.0>(config?.sleepGoalHours ?? 7.5);
  const [curfewTime, setCurfewTime] = useState(config?.curfewAlertTime ?? '22:30');
  const [bedtimeLimit, setBedtimeLimit] = useState(config?.bedtimeLimitTime ?? '23:00');
  const [step1Err, setStep1Err] = useState<string | null>(null);

  // Step 2 & Shared Class Modal State
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [modalEntryKind, setModalEntryKind] = useState<'class' | 'work'>('class');
  const [modalMode, setModalMode] = useState<'existing' | 'new'>('new');
  const [modalSubjectId, setModalSubjectId] = useState<string | undefined>(undefined);
  const [editingBlock, setEditingBlock] = useState<ClassBlock | null>(null);

  // Step 3: Protected Leisure
  const [leisureDays, setLeisureDays] = useState<number[]>(
    config?.leisureDays?.length ? config.leisureDays : [1, 2, 3, 4, 5]
  );
  const [leisureStart, setLeisureStart] = useState(config?.leisureStart ?? '17:00');
  const [leisureEnd, setLeisureEnd] = useState(config?.leisureEnd ?? '18:00');
  const [leisureTags, setLeisureTags] = useState<string[]>(
    config?.leisureTags ?? ['Paseo', 'Gym', 'Videojuegos']
  );
  const [step3Err, setStep3Err] = useState<string | null>(null);

  // Step 4: Interactive AI Breakdown Demo
  const academicSubjects = useMemo(
    () => subjects.filter((s) => !isFixedActivitySubject(s)),
    [subjects]
  );
  const workBlocks = useMemo(
    () => classBlocks.filter((b) => isFixedActivitySubject({ id: b.subjectId })),
    [classBlocks]
  );

  const [demoPhase, setDemoPhase] = useState<'form' | 'analyzing' | 'review'>('form');
  const [demoSubjectId, setDemoSubjectId] = useState<string>(academicSubjects[0]?.id ?? '');
  const [demoQuickSubName, setDemoQuickSubName] = useState('');
  const [demoTitle, setDemoTitle] = useState('');
  const [demoDueDate, setDemoDueDate] = useState(() => addDaysYYYYMMDD(getTodayKey(), 3));
  const [demoInstructions, setDemoInstructions] = useState('');
  const [demoAttachmentMeta, setDemoAttachmentMeta] = useState<AttachmentMeta | undefined>(
    undefined
  );
  const [demoAttachmentFile, setDemoAttachmentFile] = useState<File | undefined>(undefined);
  const [demoFormErr, setDemoFormErr] = useState<string | null>(null);
  const [analyzeStage, setAnalyzeStage] = useState(1);
  const [demoProposal, setDemoProposal] = useState<AiBreakdownResponse | null>(null);
  const [demoItems, setDemoItems] = useState<AiProposalMicroTask[]>([]);
  const [demoResolvedSub, setDemoResolvedSub] = useState<{ id: string; name: string } | null>(
    null
  );
  const [savingFinal, setSavingFinal] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (academicSubjects.length > 0 && !academicSubjects.some((s) => s.id === demoSubjectId)) {
      setDemoSubjectId(academicSubjects[0].id);
    }
  }, [academicSubjects, demoSubjectId]);

  const sleepValidationErr = useMemo(
    () => validateSleepTimes(curfewTime, bedtimeLimit),
    [curfewTime, bedtimeLimit]
  );

  const leisureValidationErr = useMemo(
    () => validateLeisureWindow(leisureStart, leisureEnd, leisureDays),
    [leisureStart, leisureEnd, leisureDays]
  );

  const leisureScheduleWarning = useMemo(() => {
    if (leisureValidationErr) return null;
    const lStart = timeToMinutes(leisureStart);
    const lEnd = timeToMinutes(leisureEnd);
    for (const b of classBlocks) {
      if (!leisureDays.includes(b.dayOfWeek)) continue;
      const bStart = timeToMinutes(b.startTime);
      const bEnd = timeToMinutes(b.endTime);
      if (lStart < bEnd && lEnd > bStart) {
        return `Nota: este bloque cruza el ${DAY_NAMES_FULL[b.dayOfWeek]} con "${b.label}" (${b.startTime}–${b.endTime}).`;
      }
    }
    return null;
  }, [leisureValidationErr, leisureStart, leisureEnd, leisureDays, classBlocks]);

  const handleNextStep1 = async () => {
    if (sleepValidationErr) {
      setStep1Err(sleepValidationErr);
      return;
    }
    setStep1Err(null);
    await updateOnboardingProfile({
      career: career.trim() || 'Universitario BUAP',
      semester,
      sleepGoalHours: sleepGoal,
      curfewAlertTime: curfewTime,
      bedtimeLimitTime: bedtimeLimit,
    });
    setStep(2);
  };

  const openModalForNewSubject = () => {
    setEditingBlock(null);
    setModalEntryKind('class');
    setModalMode('new');
    setModalSubjectId(undefined);
    setClassModalOpen(true);
  };

  const openModalForSubjectSchedule = (subjectId: string) => {
    setEditingBlock(null);
    setModalEntryKind('class');
    setModalMode('existing');
    setModalSubjectId(subjectId);
    setClassModalOpen(true);
  };

  const openModalForWork = () => {
    setEditingBlock(null);
    setModalEntryKind('work');
    setModalMode('new');
    setModalSubjectId(undefined);
    setClassModalOpen(true);
  };

  const openModalToEditBlock = (block: ClassBlock) => {
    setEditingBlock(block);
    setClassModalOpen(true);
  };

  const handleNextStep2 = () => {
    void syncWithBackend();
    setStep(3);
  };

  const toggleLeisureDay = (dow: number) => {
    setStep3Err(null);
    setLeisureDays((prev) =>
      prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow].sort((a, b) => a - b)
    );
  };

  const toggleTag = (tag: string) => {
    setLeisureTags((prev) =>
      prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]
    );
  };

  const handleNextStep3 = async () => {
    if (leisureValidationErr) {
      setStep3Err(leisureValidationErr);
      return;
    }
    setStep3Err(null);
    await saveOnboardingLeisure({
      leisureStart,
      leisureEnd,
      leisureDays,
      leisureTags,
    });
    setStep(4);
  };

  const handleDemoFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    let extractedExcerpt: string | undefined;
    if (file.type.startsWith('text/') || /\.(txt|md|csv)$/i.test(file.name)) {
      try {
        const text = await file.text();
        extractedExcerpt = text.slice(0, 500);
        if (!demoInstructions.trim()) {
          setDemoInstructions(text.slice(0, 1200));
        }
      } catch {
        // Ignore read error
      }
    }
    setDemoAttachmentMeta({
      fileName: file.name,
      fileType: file.type || 'application/octet-stream',
      fileSizeBytes: file.size,
      extractedExcerpt,
    });
    setDemoAttachmentFile(file);
    e.target.value = '';
  };

  const handleRunDemoAi = async (e: FormEvent) => {
    e.preventDefault();
    setDemoFormErr(null);

    if (!demoTitle.trim()) {
      setDemoFormErr('Escribe el título de la entrega para probar el desglose.');
      return;
    }

    let resolvedId = demoSubjectId;
    let resolvedName = academicSubjects.find((s) => s.id === demoSubjectId)?.name ?? '';

    if (academicSubjects.length === 0) {
      if (!demoQuickSubName.trim()) {
        setDemoFormErr('Escribe o agrega el nombre de una materia primero.');
        return;
      }
      const created = await addSubject(demoQuickSubName.trim(), '#2563EB');
      if (!created) return;
      resolvedId = created.id;
      resolvedName = created.name;
      setDemoSubjectId(created.id);
    } else if (!resolvedId || !resolvedName) {
      resolvedId = academicSubjects[0].id;
      resolvedName = academicSubjects[0].name;
    }

    setDemoResolvedSub({ id: resolvedId, name: resolvedName });
    setDemoPhase('analyzing');
    setAnalyzeStage(1);

    const t1 = window.setTimeout(() => setAnalyzeStage(2), 350);
    const t2 = window.setTimeout(() => setAnalyzeStage(3), 750);

    try {
      await syncWithBackend();
      const currentConfig = useAppStore.getState().config ?? config;
      const currentBlocks = useAppStore.getState().classBlocks;
      if (!currentConfig) {
        setDemoPhase('form');
        return;
      }

      const [proposal] = await Promise.all([
        aiPlannerAdapter.breakdownDelivery({
          subjectName: resolvedName,
          title: demoTitle.trim(),
          dueDate: demoDueDate,
          instructionsText: demoInstructions.trim(),
          attachmentMeta: demoAttachmentMeta,
          attachmentFile: demoAttachmentFile,
          config: currentConfig,
          classBlocks: currentBlocks,
          existingMicroTasks: microTasks,
        }),
        new Promise((resolve) => window.setTimeout(resolve, 950)),
      ]);

      setDemoProposal(proposal);
      setDemoItems(proposal.microTasks);
      setDemoPhase('review');
    } catch {
      setDemoFormErr('No se pudo generar el desglose. Intenta de nuevo.');
      setDemoPhase('form');
    } finally {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    }
  };

  const updateDemoItem = (tempId: string, patch: Partial<AiProposalMicroTask>) => {
    setDemoItems((prev) => prev.map((it) => (it.tempId === tempId ? { ...it, ...patch } : it)));
  };

  const removeDemoItem = (tempId: string) => {
    setDemoItems((prev) => prev.filter((it) => it.tempId !== tempId));
  };

  const addDemoCustomStep = () => {
    setDemoItems((prev) => [
      ...prev,
      {
        tempId: `custom_${Date.now().toString(36)}`,
        title: 'Nuevo paso personalizado',
        dayDate: demoDueDate,
        suggestedTimeSlot: '16:00',
        estimatedMinutes: 25,
        blocksCount: 1,
        rationale: 'Agregado manualmente por ti.',
      },
    ]);
  };

  const handleSaveDemoAndFinish = async () => {
    if (!demoProposal || !demoResolvedSub || demoItems.length === 0 || savingFinal) return;
    setSavingFinal(true);
    try {
      await confirmAiDelivery({
        subjectId: demoResolvedSub.id,
        subjectName: demoResolvedSub.name,
        title: demoTitle.trim(),
        dueDate: demoDueDate,
        instructionsText: demoInstructions.trim(),
        attachmentMeta: demoAttachmentMeta,
        attachmentFile: demoAttachmentFile,
        proposal: { ...demoProposal, microTasks: demoItems },
      });
      await completeOnboarding();
    } finally {
      setSavingFinal(false);
    }
  };

  return (
    <div className="min-h-dvh w-full bg-[#EAEDFF]/60 flex justify-center md:items-center md:p-6">
      <div className="flex min-h-dvh w-full max-w-[430px] flex-col bg-[#FAF8FF] px-5 pt-[calc(24px+env(safe-area-inset-top,0px))] pb-6 shadow-[0_0_40px_rgba(19,27,46,0.08)] md:min-h-0 md:max-w-2xl md:rounded-3xl md:border md:border-[#E5E7F3] md:bg-white md:p-8">
        {/* Top Onboarding Header (01.3 - 01.6) */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#434655]">
            <div className="flex items-center gap-2">
              {step > 1 ? (
                <button
                  type="button"
                  onClick={() => setStep((s) => (s > 1 ? ((s - 1) as 1 | 2 | 3 | 4) : s))}
                  className="inline-flex items-center gap-1 rounded-lg px-1.5 py-1 hover:bg-[#EAEDFF]"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Atrás
                </button>
              ) : (
                <span>Configuración inicial</span>
              )}
            </div>
            <span className="text-[#737686]">Paso {step} de 4</span>
            <button
              type="button"
              onClick={() => void completeOnboarding()}
              className="rounded-lg px-2 py-1 text-[#2563EB] hover:bg-[#E5EEFF]"
            >
              Omitir
            </button>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#EAEDFF]">
            <div
              className="h-full rounded-full bg-[#2563EB] transition-all duration-300"
              style={{ width: `${step * 25}%` }}
            />
          </div>
        </div>

        {/* Step 1: 01.3 Perfil y Sueño */}
        {step === 1 ? (
          <div className="mt-6 flex flex-1 flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <h1 className="text-xl font-extrabold text-[#131B2E]">Cuéntanos sobre tu semestre</h1>
                <p className="mt-1 text-xs text-[#434655]">
                  Ajustaremos tu carga académica diaria para proteger al menos 7 horas de sueño.
                </p>
              </div>

              <div className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-4">
                <div>
                  <label htmlFor="onb-career" className="mb-1.5 block text-xs font-semibold text-[#434655]">
                    Carrera / Facultad
                  </label>
                  <input
                    id="onb-career"
                    type="text"
                    value={career}
                    onChange={(e) => setCareer(e.target.value)}
                    className="mp-input"
                  />
                </div>
                <div>
                  <span className="mb-2 block text-xs font-semibold text-[#434655]">
                    Semestre actual
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {['1°–3°', '4°–6°', '7°+', 'Posgrado'].map((item) => (
                      <button
                        key={item}
                        type="button"
                        onClick={() => setSemester(item)}
                        className={`rounded-xl px-3 py-2 text-xs font-semibold transition ${
                          semester === item
                            ? 'bg-[#2563EB] text-white'
                            : 'bg-[#F2F3FF] text-[#434655] hover:bg-[#EAEDFF]'
                        }`}
                      >
                        {item}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#131B2E] flex items-center gap-1.5">
                    <Moon className="h-4 w-4 text-[#006A63]" />
                    Meta diaria de sueño
                  </span>
                  <span className="rounded-full bg-[#E2F7F5] px-2.5 py-0.5 text-[11px] font-bold text-[#006A63]">
                    Mínimo 7h
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {([7.0, 7.5, 8.0] as const).map((hrs) => (
                    <button
                      key={hrs}
                      type="button"
                      onClick={() => setSleepGoal(hrs)}
                      className={`rounded-xl py-2.5 text-xs font-bold transition ${
                        sleepGoal === hrs
                          ? 'bg-[#006A63] text-white'
                          : 'bg-[#F2F3FF] text-[#434655]'
                      }`}
                    >
                      {sleepGoal === hrs ? `✓ ${hrs.toFixed(1)} hrs` : `${hrs.toFixed(1)} hrs`}
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="onb-curfew" className="mb-1 block text-[11px] font-semibold text-[#737686]">
                      Alerta nocturna
                    </label>
                    <input
                      id="onb-curfew"
                      type="time"
                      value={curfewTime}
                      onChange={(e) => {
                        setStep1Err(null);
                        setCurfewTime(e.target.value);
                      }}
                      className="mp-input text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label htmlFor="onb-bedtime" className="mb-1 block text-[11px] font-semibold text-[#737686]">
                      Límite dormir
                    </label>
                    <input
                      id="onb-bedtime"
                      type="time"
                      value={bedtimeLimit}
                      onChange={(e) => {
                        setStep1Err(null);
                        setBedtimeLimit(e.target.value);
                      }}
                      className="mp-input text-sm font-bold"
                    />
                  </div>
                </div>
                {step1Err || sleepValidationErr ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-[#BA1A1A]/25 bg-[#FFDAD6]/60 px-3 py-2 text-xs font-semibold text-[#BA1A1A]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{step1Err || sleepValidationErr}</span>
                  </div>
                ) : null}
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleNextStep1()}
              className="w-full rounded-2xl bg-[#2563EB] py-3.5 text-sm font-bold text-white shadow-sm hover:bg-[#004AC6]"
            >
              Continuar a Materias →
            </button>
          </div>
        ) : null}

        {/* Step 2: 01.4 Materias y Horario (sin datos prellenados ni selector de turno redundante) */}
        {step === 2 ? (
          <div className="mt-6 flex flex-1 flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <h1 className="text-xl font-extrabold text-[#131B2E]">Tus materias y horario</h1>
                <p className="mt-1 text-xs text-[#434655]">
                  Registra tus materias con sus días y horas reales (incluso horarios mixtos o
                  irregulares) o agrega tu horario de trabajo para que la IA respete tus huecos.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={openModalForNewSubject}
                  className="flex items-center justify-center gap-1.5 rounded-2xl bg-[#2563EB] px-3 py-3 text-xs font-bold text-white shadow-2xs hover:bg-[#004AC6]"
                >
                  <Plus className="h-4 w-4 shrink-0" />
                  Materia o clase
                </button>
                <button
                  type="button"
                  onClick={openModalForWork}
                  className="flex items-center justify-center gap-1.5 rounded-2xl border border-[#E5E7F3] bg-white px-3 py-3 text-xs font-bold text-[#131B2E] hover:bg-[#F2F3FF]"
                >
                  <Briefcase className="h-3.5 w-3.5 shrink-0 text-[#475569]" />
                  Trabajo / fijo
                </button>
              </div>

              {/* Live summary of registered subjects & schedule blocks */}
              <div className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-[#434655]">
                    Materias ({academicSubjects.length}) · Bloques ({classBlocks.length})
                  </span>
                  <span className="text-[10px] font-semibold text-[#737686]">
                    Opcional en este paso
                  </span>
                </div>

                {academicSubjects.length === 0 && workBlocks.length === 0 ? (
                  <div className="rounded-2xl bg-[#FAF8FF] border border-dashed border-[#E5E7F3] p-4 text-center space-y-1.5">
                    <p className="text-xs font-bold text-[#131B2E]">
                      Aún no agregas materias ni horarios
                    </p>
                    <p className="text-[11px] leading-relaxed text-[#737686]">
                      Usa <strong>+ Materia o clase</strong> para registrar tus clases con horario
                      fijo o irregular, o <strong>+ Trabajo / fijo</strong> si trabajas o tienes otra
                      ocupación.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    {academicSubjects.map((sub) => {
                      const subBlocks = classBlocks
                        .filter((b) => b.subjectId === sub.id)
                        .sort((a, b) =>
                          a.dayOfWeek === b.dayOfWeek
                            ? a.startTime.localeCompare(b.startTime)
                            : a.dayOfWeek - b.dayOfWeek
                        );

                      return (
                        <div
                          key={sub.id}
                          className="rounded-2xl bg-[#F2F3FF]/80 p-3 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className="h-3 w-3 shrink-0 rounded-full"
                                style={{ backgroundColor: sub.colorHex }}
                              />
                              <span className="truncate text-xs font-extrabold text-[#131B2E]">
                                {sub.name}
                              </span>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                onClick={() => openModalForSubjectSchedule(sub.id)}
                                className="rounded-lg bg-white px-2 py-1 text-[10px] font-bold text-[#2563EB] hover:bg-[#E5EEFF]"
                              >
                                + Horario
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteSubject(sub.id)}
                                className="rounded-lg p-1 text-[#737686] hover:text-[#BA1A1A]"
                                aria-label={`Eliminar materia ${sub.name}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>

                          {subBlocks.length > 0 ? (
                            <div className="flex flex-wrap gap-1.5">
                              {subBlocks.map((blk) => (
                                <div
                                  key={blk.id}
                                  className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-[10px] font-semibold text-[#434655] border border-[#E5E7F3]"
                                >
                                  <button
                                    type="button"
                                    onClick={() => openModalToEditBlock(blk)}
                                    className="hover:text-[#2563EB]"
                                    title="Toca para editar este horario"
                                  >
                                    {DAY_SHORT[blk.dayOfWeek]} {blk.startTime}–{blk.endTime}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void deleteClassBlock(blk.id)}
                                    className="ml-0.5 text-[#737686] hover:text-[#BA1A1A]"
                                    aria-label={`Quitar bloque ${DAY_SHORT[blk.dayOfWeek]}`}
                                  >
                                    ×
                                  </button>
                                </div>
                              ))}
                            </div>
                          ) : (
                            <p className="text-[11px] text-[#737686]">Sin horario fijo</p>
                          )}
                        </div>
                      );
                    })}

                    {workBlocks.length > 0 ? (
                      <div className="rounded-2xl border border-[#E5E7F3] bg-[#FAF8FF] p-3 space-y-2">
                        <span className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#475569]">
                          <Briefcase className="h-3.5 w-3.5" />
                          Trabajo y horarios fijos ({workBlocks.length})
                        </span>
                        <div className="flex flex-wrap gap-1.5">
                          {workBlocks.map((blk) => (
                            <div
                              key={blk.id}
                              className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1 text-[10px] font-semibold text-[#131B2E] border border-[#E5E7F3]"
                            >
                              <button
                                type="button"
                                onClick={() => openModalToEditBlock(blk)}
                                className="hover:text-[#2563EB]"
                                title="Toca para editar este bloque"
                              >
                                {blk.label} · {DAY_SHORT[blk.dayOfWeek]} {blk.startTime}–
                                {blk.endTime}
                              </button>
                              <button
                                type="button"
                                onClick={() => void deleteClassBlock(blk.id)}
                                className="ml-0.5 text-[#737686] hover:text-[#BA1A1A]"
                                aria-label={`Quitar ${blk.label}`}
                              >
                                ×
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={handleNextStep2}
              className="w-full rounded-2xl bg-[#2563EB] py-3.5 text-sm font-bold text-white shadow-sm hover:bg-[#004AC6]"
            >
              Continuar a Ocio Protegido →
            </button>
          </div>
        ) : null}

        {/* Step 3: 01.5 Ocio Protegido */}
        {step === 3 ? (
          <div className="mt-6 flex flex-1 flex-col justify-between space-y-5">
            <div className="space-y-4">
              <div>
                <h1 className="text-xl font-extrabold text-[#131B2E]">Blinda tu tiempo libre de día</h1>
                <p className="mt-1 text-xs text-[#434655]">
                  Si descansas de día con culpa cero, evitas desvelarte de madrugada buscando tiempo libre.
                </p>
              </div>

              <div className="rounded-3xl border border-[#006A63]/20 bg-[#E2F7F5]/65 p-4 space-y-3.5">
                <div className="flex items-center gap-2 text-xs font-bold text-[#006A63]">
                  <ShieldCheck className="h-4 w-4" />
                  Bloque Inmune a Tareas
                </div>
                <p className="text-base font-extrabold text-[#131B2E]">
                  Ocio Diurno Protegido
                </p>

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-semibold text-[#434655]">
                    Días protegidos
                  </span>
                  <div className="grid grid-cols-7 gap-1">
                    {ALL_DAYS.map((d) => {
                      const active = leisureDays.includes(d.dow);
                      return (
                        <button
                          key={d.dow}
                          type="button"
                          onClick={() => toggleLeisureDay(d.dow)}
                          className={`rounded-xl py-2 text-xs font-extrabold transition ${
                            active
                              ? 'bg-[#006A63] text-white'
                              : 'bg-white text-[#434655] border border-[#E5E7F3]'
                          }`}
                        >
                          {d.letter}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="onb-lstart" className="mb-1 block text-[11px] font-semibold text-[#434655]">
                      Inicio
                    </label>
                    <input
                      id="onb-lstart"
                      type="time"
                      value={leisureStart}
                      onChange={(e) => {
                        setStep3Err(null);
                        setLeisureStart(e.target.value);
                      }}
                      className="mp-input text-sm font-bold"
                    />
                  </div>
                  <div>
                    <label htmlFor="onb-lend" className="mb-1 block text-[11px] font-semibold text-[#434655]">
                      Fin
                    </label>
                    <input
                      id="onb-lend"
                      type="time"
                      value={leisureEnd}
                      onChange={(e) => {
                        setStep3Err(null);
                        setLeisureEnd(e.target.value);
                      }}
                      className="mp-input text-sm font-bold"
                    />
                  </div>
                </div>

                {step3Err || leisureValidationErr ? (
                  <div
                    role="alert"
                    className="flex items-start gap-2 rounded-2xl border border-[#BA1A1A]/25 bg-[#FFDAD6]/70 px-3 py-2 text-xs font-semibold text-[#BA1A1A]"
                  >
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{step3Err || leisureValidationErr}</span>
                  </div>
                ) : null}

                {!leisureValidationErr && leisureScheduleWarning ? (
                  <div className="flex items-start gap-2 rounded-2xl border border-[#B15106]/25 bg-[#FFFBEB] px-3 py-2 text-[11px] font-medium text-[#B15106]">
                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                    <span>{leisureScheduleWarning}</span>
                  </div>
                ) : null}

                <div>
                  <span className="mb-2 block text-xs font-semibold text-[#434655]">
                    ¿Qué disfrutas hacer en ese bloque?
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {LEISURE_TAG_OPTIONS.map((tag) => {
                      const active = leisureTags.includes(tag);
                      return (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => toggleTag(tag)}
                          className={`rounded-full px-3 py-1.5 text-xs font-semibold transition ${
                            active
                              ? 'bg-[#006A63] text-white'
                              : 'bg-white text-[#434655] border border-[#E5E7F3]'
                          }`}
                        >
                          {tag}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={() => void handleNextStep3()}
              className="w-full rounded-2xl bg-[#2563EB] py-3.5 text-sm font-bold text-white shadow-sm hover:bg-[#004AC6]"
            >
              Probar desglose con IA →
            </button>
          </div>
        ) : null}

        {/* Step 4: 01.6 Interactive AI Breakdown Demo */}
        {step === 4 ? (
          <div className="mt-6 flex flex-1 flex-col justify-between space-y-5">
            {demoPhase === 'form' ? (
              <form
                onSubmit={(e) => void handleRunDemoAi(e)}
                className="flex flex-1 flex-col justify-between space-y-4"
              >
                <div className="space-y-3.5">
                  <div>
                    <h1 className="text-xl font-extrabold text-[#131B2E]">
                      Tu primer desglose con IA
                    </h1>
                    <p className="mt-1 text-xs text-[#434655]">
                      Registra aquí tu primera entrega real (o adjunta la rúbrica en PDF/foto) y mira
                      cómo la IA la divide en tus huecos libres.
                    </p>
                  </div>

                  {/* Subject picker */}
                  <div className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-extrabold tracking-wide text-[#737686] uppercase">
                        Materia
                      </span>
                      <button
                        type="button"
                        onClick={openModalForNewSubject}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Nueva materia
                      </button>
                    </div>

                    {academicSubjects.length > 0 ? (
                      <div className="flex flex-wrap gap-1.5">
                        {academicSubjects.map((sub) => (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => {
                              setDemoFormErr(null);
                              setDemoSubjectId(sub.id);
                            }}
                            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-bold transition ${
                              demoSubjectId === sub.id
                                ? 'bg-[#131B2E] text-white'
                                : 'bg-[#F2F3FF] text-[#434655]'
                            }`}
                          >
                            <span
                              className="h-2.5 w-2.5 rounded-full"
                              style={{ backgroundColor: sub.colorHex }}
                            />
                            {sub.name}
                          </button>
                        ))}
                      </div>
                    ) : (
                      <input
                        type="text"
                        value={demoQuickSubName}
                        onChange={(e) => {
                          setDemoFormErr(null);
                          setDemoQuickSubName(e.target.value);
                        }}
                        placeholder="Escribe tu materia (ej. Arquitectura de Software)"
                        className="mp-input text-xs"
                      />
                    )}
                  </div>

                  {/* Delivery details & PDF/image attachment */}
                  <div className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-3">
                    <div>
                      <label htmlFor="onb-del-title" className="mb-1 block text-xs font-semibold text-[#434655]">
                        Título de la entrega
                      </label>
                      <input
                        id="onb-del-title"
                        type="text"
                        value={demoTitle}
                        onChange={(e) => {
                          setDemoFormErr(null);
                          setDemoTitle(e.target.value);
                        }}
                        placeholder="Ej. Práctica 2 REST API o Ensayo de ética"
                        className="mp-input text-xs"
                      />
                    </div>

                    <div>
                      <label htmlFor="onb-del-due" className="mb-1 block text-xs font-semibold text-[#434655]">
                        Fecha límite
                      </label>
                      <input
                        id="onb-del-due"
                        type="date"
                        min={getTodayKey()}
                        value={demoDueDate}
                        onChange={(e) => setDemoDueDate(e.target.value)}
                        className="mp-input text-xs font-semibold"
                      />
                    </div>

                    <div>
                      <label htmlFor="onb-del-inst" className="mb-1 block text-xs font-semibold text-[#434655]">
                        Instrucciones o rúbrica (opcional)
                      </label>
                      <textarea
                        id="onb-del-inst"
                        rows={2}
                        value={demoInstructions}
                        onChange={(e) => setDemoInstructions(e.target.value)}
                        placeholder="Pega indicaciones aquí o adjunta tu PDF/foto..."
                        className="mp-input resize-none text-xs leading-relaxed"
                      />
                    </div>

                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".pdf,.png,.jpg,.jpeg,.txt,.md"
                      onChange={(e) => void handleDemoFileChange(e)}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-[#2563EB]/40 bg-[#F2F3FF] px-3 py-2.5 text-xs font-bold text-[#004AC6] hover:bg-[#E5EEFF] transition"
                    >
                      <FileUp className="h-4 w-4" />
                      <span>Adjuntar PDF, foto de rúbrica o .txt</span>
                    </button>

                    {demoAttachmentMeta ? (
                      <div className="flex items-center justify-between rounded-xl bg-[#E6F7EC] px-3 py-2 text-xs font-semibold text-[#117E3B]">
                        <span className="flex items-center gap-1.5 truncate">
                          <Paperclip className="h-3.5 w-3.5 shrink-0" />
                          {demoAttachmentMeta.fileName} (
                          {Math.max(1, Math.round(demoAttachmentMeta.fileSizeBytes / 1024))} KB)
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setDemoAttachmentMeta(undefined);
                            setDemoAttachmentFile(undefined);
                          }}
                          className="ml-2 text-[11px] underline"
                        >
                          Quitar
                        </button>
                      </div>
                    ) : null}

                    <div className="flex items-start gap-2 rounded-2xl bg-[#FAF8FF] p-2.5 text-[11px] text-[#434655]">
                      <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#006A63]" />
                      <span>
                        <strong>Uso ético:</strong> la IA divide en bloques de 25/50 min dentro de
                        tus huecos libres; nunca resuelve la tarea.
                      </span>
                    </div>
                  </div>

                  {demoFormErr ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2 rounded-2xl border border-[#BA1A1A]/25 bg-[#FFDAD6]/60 px-3 py-2 text-xs font-semibold text-[#BA1A1A]"
                    >
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{demoFormErr}</span>
                    </div>
                  ) : null}
                </div>

                <div className="space-y-2">
                  <button
                    type="submit"
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-[#2563EB] py-3.5 text-sm font-bold text-white shadow-sm hover:bg-[#004AC6]"
                  >
                    <Sparkles className="h-4 w-4" />
                    Analizar y desglosar con IA
                  </button>
                  <button
                    type="button"
                    onClick={() => void completeOnboarding()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-2xl border border-[#E5E7F3] bg-white py-3 text-xs font-bold text-[#434655] hover:bg-[#F2F3FF]"
                  >
                    <Sun className="h-3.5 w-3.5 text-[#006A63]" />
                    Empezar sin entregas por ahora →
                  </button>
                </div>
              </form>
            ) : null}

            {demoPhase === 'analyzing' ? (
              <div className="flex flex-1 flex-col justify-center">
                <section className="rounded-3xl border border-[#E5E7F3] bg-white p-6 text-center space-y-5 shadow-xs">
                  <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-3xl bg-[#E5EEFF] text-[#2563EB]">
                    <Sparkles className="h-8 w-8 animate-pulse" />
                  </div>
                  <div>
                    <h1 className="text-lg font-extrabold text-[#131B2E]">
                      Desglosando tu entrega
                    </h1>
                    <p className="mt-1 text-xs text-[#434655]">
                      {demoAttachmentMeta
                        ? `Leyendo ${demoAttachmentMeta.fileName} para armar pasos accionables...`
                        : 'Calculando micro-metas realistas dentro de tus huecos libres.'}
                    </p>
                  </div>

                  <div className="space-y-2.5 text-left">
                    {[
                      { id: 1, label: 'Extrayendo entregables de tus indicaciones' },
                      { id: 2, label: 'Dividiendo en micro-bloques de 25–50 min' },
                      {
                        id: 3,
                        label: `Acomodando fuera de clases, ocio y antes de ${curfewTime}`,
                      },
                    ].map((item) => {
                      const done = analyzeStage > item.id;
                      const active = analyzeStage === item.id;
                      return (
                        <div
                          key={item.id}
                          className={`flex items-center gap-2.5 rounded-2xl px-3.5 py-2.5 text-xs font-semibold ${
                            done
                              ? 'bg-[#E6F7EC] text-[#117E3B]'
                              : active
                                ? 'bg-[#E5EEFF] text-[#004AC6]'
                                : 'bg-[#F2F3FF] text-[#737686]'
                          }`}
                        >
                          {done ? (
                            <Check className="h-4 w-4 shrink-0" />
                          ) : active ? (
                            <Loader2 className="h-4 w-4 shrink-0 animate-spin" />
                          ) : (
                            <span className="h-4 w-4 shrink-0 rounded-full border border-current opacity-40" />
                          )}
                          <span>{item.label}</span>
                        </div>
                      );
                    })}
                  </div>
                </section>
              </div>
            ) : null}

            {demoPhase === 'review' && demoProposal ? (
              <div className="flex flex-1 flex-col justify-between space-y-4">
                <div className="space-y-3.5">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={() => setDemoPhase('form')}
                      className="inline-flex items-center gap-1 rounded-xl px-2 py-1 text-xs font-bold text-[#434655] hover:bg-[#EAEDFF]"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Probar otra entrega
                    </button>
                    <span
                      className={`rounded-full px-2.5 py-0.5 text-[10px] font-bold ${
                        demoProposal.provider === 'groq'
                          ? 'bg-[#E5EEFF] text-[#004AC6]'
                          : 'bg-[#F2F3FF] text-[#434655]'
                      }`}
                    >
                      {demoProposal.provider === 'groq'
                        ? `Groq IA · ${demoProposal.modelUsed ?? 'cloud'}`
                        : 'Modo Local Offline'}
                    </span>
                  </div>

                  <section className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-2.5">
                    <h2 className="text-sm font-extrabold text-[#131B2E]">{demoTitle}</h2>
                    <p className="text-xs text-[#434655]">
                      {demoResolvedSub?.name} · Límite {demoDueDate}
                    </p>
                    <div className="flex items-center gap-2 rounded-2xl bg-[#F2F3FF] px-3 py-2 text-[11px] font-semibold text-[#131B2E]">
                      <FileText className="h-3.5 w-3.5 shrink-0 text-[#2563EB]" />
                      <span>{demoProposal.traceabilitySummary}</span>
                    </div>
                    <div className="flex items-center gap-2 rounded-2xl bg-[#E6F7EC] px-3 py-2 text-[11px] font-semibold text-[#117E3B]">
                      <ShieldCheck className="h-3.5 w-3.5 shrink-0" />
                      <span>
                        Respeta tus clases, Ocio Protegido ({leisureStart}–{leisureEnd}) y descanso
                        antes de {curfewTime}.
                      </span>
                    </div>
                    {demoProposal.warnings.map((w) => (
                      <div
                        key={w}
                        className="flex items-start gap-2 rounded-2xl bg-[#FFFBEB] px-3 py-2 text-[11px] font-semibold text-[#B15106]"
                      >
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </section>

                  <section className="space-y-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-extrabold tracking-wide text-[#737686] uppercase">
                        Pasos generados ({demoItems.length})
                      </span>
                      <button
                        type="button"
                        onClick={addDemoCustomStep}
                        className="inline-flex items-center gap-1 text-xs font-bold text-[#2563EB]"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Añadir paso
                      </button>
                    </div>

                    {demoItems.map((item) => (
                      <div
                        key={item.tempId}
                        className="rounded-2xl border border-[#E5E7F3] bg-white p-3 space-y-2"
                      >
                        <div className="flex items-start gap-2">
                          <input
                            type="text"
                            value={item.title}
                            onChange={(e) => updateDemoItem(item.tempId, { title: e.target.value })}
                            aria-label="Título de micro-meta"
                            className="flex-1 rounded-xl border border-[#E5E7F3] bg-[#FAF8FF] px-2.5 py-1.5 text-xs font-bold text-[#131B2E]"
                          />
                          <button
                            type="button"
                            onClick={() => removeDemoItem(item.tempId)}
                            className="rounded-lg p-1.5 text-[#737686] hover:text-[#BA1A1A]"
                            aria-label="Eliminar paso"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5">
                            <input
                              type="date"
                              value={item.dayDate}
                              onChange={(e) =>
                                updateDemoItem(item.tempId, { dayDate: e.target.value })
                              }
                              aria-label="Fecha sugerida"
                              className="rounded-lg border border-[#E5E7F3] px-2 py-1 text-[11px] font-semibold text-[#434655]"
                            />
                            <input
                              type="time"
                              value={item.suggestedTimeSlot}
                              onChange={(e) =>
                                updateDemoItem(item.tempId, { suggestedTimeSlot: e.target.value })
                              }
                              aria-label="Hora sugerida"
                              className="rounded-lg border border-[#E5E7F3] px-2 py-1 text-[11px] font-semibold text-[#434655]"
                            />
                          </div>
                          <div className="flex gap-1">
                            {([25, 50] as const).map((m) => (
                              <button
                                key={m}
                                type="button"
                                onClick={() => updateDemoItem(item.tempId, { estimatedMinutes: m })}
                                className={`rounded-lg px-2.5 py-1 text-[11px] font-bold ${
                                  item.estimatedMinutes === m
                                    ? 'bg-[#2563EB] text-white'
                                    : 'bg-[#F2F3FF] text-[#434655]'
                                }`}
                              >
                                {m}m
                              </button>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </section>
                </div>

                <div className="space-y-2">
                  <button
                    type="button"
                    disabled={demoItems.length === 0 || savingFinal}
                    onClick={() => void handleSaveDemoAndFinish()}
                    className="flex w-full items-center justify-center gap-1.5 rounded-2xl bg-[#2563EB] py-3.5 text-sm font-bold text-white shadow-sm hover:bg-[#004AC6] disabled:opacity-50"
                  >
                    <Check className="h-4 w-4" />
                    {savingFinal ? 'Guardando...' : 'Guardar en mi Plan y comenzar →'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void completeOnboarding()}
                    className="w-full rounded-2xl border border-[#E5E7F3] bg-white py-2.5 text-xs font-bold text-[#434655] hover:bg-[#F2F3FF]"
                  >
                    No guardar y empezar con agenda limpia
                  </button>
                </div>
              </div>
            ) : null}
          </div>
        ) : null}

        <AddClassModal
          open={classModalOpen}
          onClose={() => {
            setClassModalOpen(false);
            setEditingBlock(null);
          }}
          initialEntryKind={modalEntryKind}
          initialMode={modalMode}
          initialSubjectId={modalSubjectId}
          editingBlock={editingBlock}
          onSaved={(savedId) => {
            if (step === 4 && !isFixedActivitySubject({ id: savedId })) {
              setDemoSubjectId(savedId);
            }
          }}
        />
      </div>
    </div>
  );
}
