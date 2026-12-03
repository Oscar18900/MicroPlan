import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Check, Plus, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { ModalDialog } from './ModalDialog';
import {
  DAY_NAMES_FULL,
  findClassOverlap,
  formatTime12h,
  timeToMinutes,
} from '../services/timeService';
import { isFixedActivitySubject, type ClassBlock } from '../types/domain';

const DAYS: Array<{ dow: 1 | 2 | 3 | 4 | 5; letter: string; name: string }> = [
  { dow: 1, letter: 'L', name: 'Lunes' },
  { dow: 2, letter: 'M', name: 'Martes' },
  { dow: 3, letter: 'X', name: 'Miércoles' },
  { dow: 4, letter: 'J', name: 'Jueves' },
  { dow: 5, letter: 'V', name: 'Viernes' },
];

const SUBJECT_COLORS = ['#2563EB', '#7C3AED', '#0D9488', '#D97706', '#E11D48'];

interface AddClassModalProps {
  open: boolean;
  onClose: () => void;
  initialEntryKind?: 'class' | 'work';
  initialMode?: 'existing' | 'new';
  initialSubjectId?: string;
  editingBlock?: ClassBlock | null;
  onSaved?: (subjectId: string) => void;
}

/**
 * Shared modal to create/edit subjects, weekly class blocks (including irregular schedules),
 * or fixed work/activity blocks without time overlaps.
 */
export function AddClassModal({
  open,
  onClose,
  initialEntryKind = 'class',
  initialMode,
  initialSubjectId,
  editingBlock = null,
  onSaved,
}: AddClassModalProps) {
  const subjects = useAppStore((s) => s.subjects);
  const classBlocks = useAppStore((s) => s.classBlocks);
  const config = useAppStore((s) => s.config);
  const addSubject = useAppStore((s) => s.addSubject);
  const ensureFixedActivitySubject = useAppStore((s) => s.ensureFixedActivitySubject);
  const addClassBlocks = useAppStore((s) => s.addClassBlocks);
  const updateClassBlock = useAppStore((s) => s.updateClassBlock);

  const academicSubjects = useMemo(
    () => subjects.filter((s) => !isFixedActivitySubject(s)),
    [subjects]
  );
  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);

  const [entryKind, setEntryKind] = useState<'class' | 'work'>(initialEntryKind);
  const [subjectMode, setSubjectMode] = useState<'existing' | 'new'>(
    initialMode ?? (academicSubjects.length > 0 ? 'existing' : 'new')
  );
  const [hasSchedule, setHasSchedule] = useState(true);
  const [subjectId, setSubjectId] = useState(
    initialSubjectId || academicSubjects[0]?.id || ''
  );
  const [inlineSubName, setInlineSubName] = useState('');
  const [inlineSubColor, setInlineSubColor] = useState(SUBJECT_COLORS[0]);
  const [workLabel, setWorkLabel] = useState('');
  const [selectedDays, setSelectedDays] = useState<Array<1 | 2 | 3 | 4 | 5>>([1, 3]);
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('11:00');
  const [label, setLabel] = useState('');
  const [submitErr, setSubmitErr] = useState<string | null>(null);
  const [inlineStatus, setInlineStatus] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      setSubmitErr(null);
      setInlineStatus(null);
      setInlineSubName('');
      setInlineSubColor(SUBJECT_COLORS[academicSubjects.length % SUBJECT_COLORS.length]);

      if (editingBlock) {
        const blockSub = subjectMap.get(editingBlock.subjectId);
        const isWork = isFixedActivitySubject(blockSub);
        setEntryKind(isWork ? 'work' : 'class');
        setSubjectMode('existing');
        setHasSchedule(true);
        setSubjectId(editingBlock.subjectId);
        setSelectedDays([editingBlock.dayOfWeek]);
        setStartTime(editingBlock.startTime);
        setEndTime(editingBlock.endTime);
        if (isWork) {
          setWorkLabel(editingBlock.label);
          setLabel('');
        } else {
          setWorkLabel('');
          setLabel(editingBlock.label === blockSub?.name ? '' : editingBlock.label);
        }
      } else {
        setEntryKind(initialEntryKind);
        setHasSchedule(true);
        setWorkLabel('');
        setLabel('');
        setSelectedDays(initialEntryKind === 'work' ? [1, 2, 3, 4, 5] : [1, 3]);
        setStartTime(initialEntryKind === 'work' ? '14:00' : '09:00');
        setEndTime(initialEntryKind === 'work' ? '18:00' : '11:00');
        const mode =
          academicSubjects.length === 0 ? 'new' : (initialMode ?? 'existing');
        setSubjectMode(mode);
        if (initialSubjectId) {
          setSubjectId(initialSubjectId);
        } else if (academicSubjects[0]?.id) {
          setSubjectId(academicSubjects[0].id);
        } else {
          setSubjectId('');
        }
      }
    }
    wasOpenRef.current = open;
  }, [
    open,
    editingBlock,
    initialEntryKind,
    initialMode,
    initialSubjectId,
    academicSubjects,
    subjectMap,
  ]);

  const toggleDay = (dow: 1 | 2 | 3 | 4 | 5) => {
    setSubmitErr(null);
    setInlineStatus(null);
    if (editingBlock) {
      setSelectedDays([dow]);
      return;
    }
    setSelectedDays((prev) =>
      prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow].sort()
    );
  };

  const needsSchedule = editingBlock !== null || entryKind === 'work' || hasSchedule;

  const liveValidationError = useMemo(() => {
    if (!needsSchedule) return null;
    const sMins = timeToMinutes(startTime);
    const eMins = timeToMinutes(endTime);
    if (eMins <= sMins) {
      return 'La hora de fin debe ser posterior a la hora de inicio.';
    }
    if (eMins - sMins < 30) {
      return 'Cada bloque debe durar al menos 30 minutos.';
    }
    for (const day of selectedDays) {
      const overlap = findClassOverlap(
        { dayOfWeek: day, startTime, endTime },
        classBlocks,
        editingBlock?.id
      );
      if (overlap) {
        return `Empalme el ${DAY_NAMES_FULL[day]}: choca con "${overlap.label}" (${overlap.startTime}–${overlap.endTime}).`;
      }
    }
    return null;
  }, [needsSchedule, selectedDays, startTime, endTime, classBlocks, editingBlock]);

  const leisureOverlapWarning = useMemo(() => {
    if (!config || !needsSchedule) return null;
    const sMins = timeToMinutes(startTime);
    const eMins = timeToMinutes(endTime);
    const lStart = timeToMinutes(config.leisureStart);
    const lEnd = timeToMinutes(config.leisureEnd);
    const hitsDay = selectedDays.some((d) => config.leisureDays.includes(d));
    if (hitsDay && sMins < lEnd && eMins > lStart) {
      return `Nota: este horario cruza con tu Ocio Blindado (${formatTime12h(config.leisureStart)}–${formatTime12h(config.leisureEnd)}). Puedes mover tu ocio en Horario Semanal, Wellness o Perfil.`;
    }
    return null;
  }, [config, needsSchedule, selectedDays, startTime, endTime]);

  const executeSave = async (keepOpenForMore: boolean) => {
    setSubmitErr(null);
    setInlineStatus(null);

    if (liveValidationError) {
      setSubmitErr(liveValidationError);
      return;
    }

    if (needsSchedule && selectedDays.length === 0) {
      setSubmitErr('Selecciona al menos un día de la semana.');
      return;
    }

    if (entryKind === 'work') {
      const trimmedWork = workLabel.trim();
      if (!trimmedWork) {
        setSubmitErr('Escribe el nombre de tu trabajo o actividad fija.');
        return;
      }
      const fixedSub = await ensureFixedActivitySubject();
      if (!fixedSub) return;

      if (editingBlock) {
        const res = await updateClassBlock(editingBlock.id, {
          subjectId: fixedSub.id,
          dayOfWeek: selectedDays[0],
          startTime,
          endTime,
          label: trimmedWork,
        });
        if (!res.ok) {
          setSubmitErr(res.error ?? 'No se pudo actualizar el bloque.');
          return;
        }
        onSaved?.(fixedSub.id);
        onClose();
        return;
      }

      const payload = selectedDays.map((dayOfWeek) => ({
        subjectId: fixedSub.id,
        dayOfWeek,
        startTime,
        endTime,
        label: trimmedWork,
      }));
      const res = await addClassBlocks(payload);
      if (!res.ok) {
        setSubmitErr(res.error ?? 'No se pudo guardar el horario.');
        return;
      }
      onSaved?.(fixedSub.id);
      if (keepOpenForMore) {
        setSelectedDays([]);
        setInlineStatus('Horario guardado. Elige otro día u hora para esta actividad.');
      } else {
        onClose();
      }
      return;
    }

    // Class / Subject flow
    let resolvedSubjectId = subjectId;
    let resolvedSubjectName = subjectMap.get(subjectId)?.name ?? 'Clase';

    if (!editingBlock && (subjectMode === 'new' || academicSubjects.length === 0)) {
      if (!inlineSubName.trim()) {
        setSubmitErr('Escribe el nombre de la nueva materia.');
        return;
      }
      const created = await addSubject(inlineSubName.trim(), inlineSubColor);
      if (!created) return;
      resolvedSubjectId = created.id;
      resolvedSubjectName = created.name;
      setSubjectId(created.id);
      setInlineSubName('');
      setSubjectMode('existing');
    } else if (!resolvedSubjectId || isFixedActivitySubject(subjectMap.get(resolvedSubjectId))) {
      resolvedSubjectId = academicSubjects[0]?.id ?? '';
      resolvedSubjectName = academicSubjects[0]?.name ?? 'Clase';
    }

    if (!resolvedSubjectId) {
      setSubmitErr('Selecciona o crea una materia primero.');
      return;
    }

    if (!needsSchedule) {
      onSaved?.(resolvedSubjectId);
      onClose();
      return;
    }

    if (editingBlock) {
      const res = await updateClassBlock(editingBlock.id, {
        subjectId: resolvedSubjectId,
        dayOfWeek: selectedDays[0],
        startTime,
        endTime,
        label: label.trim() || resolvedSubjectName,
      });
      if (!res.ok) {
        setSubmitErr(res.error ?? 'No se pudo actualizar el horario.');
        return;
      }
      onSaved?.(resolvedSubjectId);
      onClose();
      return;
    }

    const payload = selectedDays.map((dayOfWeek) => ({
      subjectId: resolvedSubjectId,
      dayOfWeek,
      startTime,
      endTime,
      label: label.trim() || resolvedSubjectName,
    }));

    const res = await addClassBlocks(payload);
    if (!res.ok) {
      setSubmitErr(res.error ?? 'No se pudo guardar el horario.');
      return;
    }

    onSaved?.(resolvedSubjectId);
    if (keepOpenForMore) {
      setSelectedDays([]);
      setLabel('');
      setInlineStatus(
        'Horario guardado. Elige el siguiente día y hora para esta materia.'
      );
    } else {
      setLabel('');
      onClose();
    }
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await executeSave(false);
  };

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      labelledBy="add-class-title"
      closedBy="any"
    >
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="rounded-3xl border border-[#E5E7F3] bg-white p-5 shadow-xl space-y-3.5 text-[#131B2E]"
      >
        <div className="flex items-center justify-between">
          <h1 id="add-class-title" className="text-base font-extrabold">
            {editingBlock
              ? entryKind === 'work'
                ? 'Editar horario fijo'
                : 'Editar bloque de clase'
              : entryKind === 'work'
                ? 'Agregar trabajo u horario fijo'
                : 'Agregar materia y horario'}
          </h1>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1 text-[#737686] hover:bg-[#F2F3FF]"
            aria-label="Cerrar modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Kind toggle when creating */}
        {!editingBlock ? (
          <div className="grid grid-cols-2 gap-1.5 rounded-2xl bg-[#EAEDFF] p-1">
            <button
              type="button"
              onClick={() => {
                setEntryKind('class');
                setSubmitErr(null);
                setInlineStatus(null);
              }}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                entryKind === 'class' ? 'bg-white text-[#2563EB] shadow-2xs' : 'text-[#434655]'
              }`}
            >
              Clase / Materia
            </button>
            <button
              type="button"
              onClick={() => {
                setEntryKind('work');
                setHasSchedule(true);
                setSubmitErr(null);
                setInlineStatus(null);
              }}
              className={`rounded-xl py-2 text-xs font-bold transition ${
                entryKind === 'work' ? 'bg-white text-[#131B2E] shadow-2xs' : 'text-[#434655]'
              }`}
            >
              Trabajo / Horario fijo
            </button>
          </div>
        ) : null}

        {entryKind === 'work' ? (
          <div className="space-y-1.5">
            <label htmlFor="work-label" className="block text-xs font-bold text-[#434655]">
              Actividad u ocupación fija
            </label>
            <input
              id="work-label"
              type="text"
              value={workLabel}
              onChange={(e) => {
                setSubmitErr(null);
                setInlineStatus(null);
                setWorkLabel(e.target.value);
              }}
              placeholder="Ej. Trabajo medio tiempo, Servicio social, Inglés..."
              className="mp-input text-xs"
            />
          </div>
        ) : (
          /* Subject selector OR inline creation */
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-[#434655]">Materia</span>
              {!editingBlock && academicSubjects.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setSubmitErr(null);
                    setInlineStatus(null);
                    setSubjectMode((m) => (m === 'existing' ? 'new' : 'existing'));
                  }}
                  className="text-[11px] font-bold text-[#2563EB] hover:underline"
                >
                  {subjectMode === 'existing' ? '+ Crear materia nueva' : 'Elegir existente'}
                </button>
              ) : null}
            </div>

            {subjectMode === 'existing' && academicSubjects.length > 0 ? (
              <select
                aria-label="Materia"
                value={subjectId || academicSubjects[0]?.id}
                onChange={(e) => {
                  setSubmitErr(null);
                  setInlineStatus(null);
                  setSubjectId(e.target.value);
                }}
                className="mp-input text-xs font-semibold"
              >
                {academicSubjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            ) : (
              <div className="space-y-2 rounded-2xl bg-[#FAF8FF] border border-[#E5E7F3] p-3">
                <input
                  type="text"
                  value={inlineSubName}
                  onChange={(e) => {
                    setSubmitErr(null);
                    setInlineStatus(null);
                    setInlineSubName(e.target.value);
                  }}
                  placeholder="Nombre de nueva materia..."
                  className="mp-input text-xs"
                />
                <div className="flex items-center gap-2">
                  <span className="text-[11px] text-[#737686]">Color:</span>
                  {SUBJECT_COLORS.map((c) => (
                    <button
                      key={c}
                      type="button"
                      onClick={() => setInlineSubColor(c)}
                      className={`h-5 w-5 rounded-full transition ${
                        inlineSubColor === c ? 'ring-2 ring-offset-1 ring-[#131B2E]' : ''
                      }`}
                      style={{ backgroundColor: c }}
                      aria-label={`Color materia ${c}`}
                    />
                  ))}
                </div>
              </div>
            )}

            {/* Toggle for subjects without fixed class hours */}
            {!editingBlock && subjectMode === 'new' ? (
              <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[#F2F3FF] p-1">
                <button
                  type="button"
                  onClick={() => setHasSchedule(true)}
                  className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                    hasSchedule ? 'bg-white text-[#131B2E] shadow-2xs' : 'text-[#737686]'
                  }`}
                >
                  Con horario semanal
                </button>
                <button
                  type="button"
                  onClick={() => setHasSchedule(false)}
                  className={`rounded-lg py-1.5 text-[11px] font-bold transition ${
                    !hasSchedule ? 'bg-white text-[#131B2E] shadow-2xs' : 'text-[#737686]'
                  }`}
                >
                  Sin horario fijo
                </button>
              </div>
            ) : null}
          </div>
        )}

        {needsSchedule ? (
          <>
            {/* Day selection */}
            <div className="space-y-1.5">
              <span className="block text-xs font-bold text-[#434655]">
                {editingBlock
                  ? 'Día del bloque'
                  : 'Días con esta misma hora (elige uno o varios)'}
              </span>
              <div className="grid grid-cols-5 gap-1.5">
                {DAYS.map((d) => {
                  const active = selectedDays.includes(d.dow);
                  return (
                    <button
                      key={d.dow}
                      type="button"
                      onClick={() => toggleDay(d.dow)}
                      className={`rounded-xl py-2 text-xs font-extrabold transition ${
                        active
                          ? 'bg-[#2563EB] text-white'
                          : 'bg-[#F2F3FF] text-[#434655] hover:bg-[#EAEDFF]'
                      }`}
                    >
                      {d.letter}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Start / End Time */}
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label htmlFor="cls-start" className="mb-1 block text-xs font-bold text-[#434655]">
                  Inicio
                </label>
                <input
                  id="cls-start"
                  type="time"
                  value={startTime}
                  onChange={(e) => {
                    setSubmitErr(null);
                    setInlineStatus(null);
                    setStartTime(e.target.value);
                  }}
                  className="mp-input text-xs font-semibold"
                />
              </div>
              <div>
                <label htmlFor="cls-end" className="mb-1 block text-xs font-bold text-[#434655]">
                  Fin
                </label>
                <input
                  id="cls-end"
                  type="time"
                  value={endTime}
                  onChange={(e) => {
                    setSubmitErr(null);
                    setInlineStatus(null);
                    setEndTime(e.target.value);
                  }}
                  className="mp-input text-xs font-semibold"
                />
              </div>
            </div>

            {entryKind === 'class' ? (
              <div>
                <label htmlFor="cls-label" className="mb-1 block text-xs font-bold text-[#434655]">
                  Aula o nota corta (opcional)
                </label>
                <input
                  id="cls-label"
                  type="text"
                  value={label}
                  onChange={(e) => setLabel(e.target.value)}
                  placeholder="Ej. Lab Sistemas / Aula 104"
                  className="mp-input text-xs"
                />
              </div>
            ) : null}
          </>
        ) : (
          <p className="rounded-2xl bg-[#F2F3FF] px-3 py-2.5 text-[11px] text-[#434655]">
            Ideal para materias en línea, tesis o asesorías. Podrás crear entregas de esta materia
            y agregar bloques de clase después si lo necesitas.
          </p>
        )}

        {inlineStatus ? (
          <div className="flex items-start gap-2 rounded-2xl border border-[#117E3B]/25 bg-[#E6F7EC] px-3 py-2 text-xs font-semibold text-[#117E3B]">
            <Check className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{inlineStatus}</span>
          </div>
        ) : null}

        {/* Real-time Overlap / Validation Error */}
        {submitErr || liveValidationError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-2xl border border-[#BA1A1A]/25 bg-[#FFDAD6]/60 px-3 py-2 text-xs font-semibold text-[#BA1A1A]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitErr || liveValidationError}</span>
          </div>
        ) : null}

        {!liveValidationError && leisureOverlapWarning ? (
          <div className="flex items-start gap-2 rounded-2xl border border-[#B15106]/25 bg-[#FFFBEB] px-3 py-2 text-[11px] font-medium text-[#B15106]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{leisureOverlapWarning}</span>
          </div>
        ) : null}

        <div className="space-y-2 pt-1">
          {!editingBlock && needsSchedule ? (
            <button
              type="button"
              onClick={() => void executeSave(true)}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-[#2563EB]/30 bg-[#E5EEFF] py-2.5 text-xs font-bold text-[#004AC6] hover:bg-[#DCE7FF]"
            >
              <Plus className="h-3.5 w-3.5" />
              Guardar y añadir otro horario (mixto/irregular)
            </button>
          ) : null}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-[#E5E7F3] py-2.5 text-xs font-bold text-[#434655]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="rounded-xl bg-[#2563EB] py-2.5 text-xs font-bold text-white hover:bg-[#004AC6]"
            >
              {editingBlock
                ? 'Guardar cambios'
                : !needsSchedule
                  ? 'Guardar materia'
                  : 'Guardar'}
            </button>
          </div>
        </div>
      </form>
    </ModalDialog>
  );
}
