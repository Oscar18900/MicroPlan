import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AlertTriangle, Plus, ShieldCheck, X } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';
import { ModalDialog } from './ModalDialog';
import {
  DAY_NAMES_FULL,
  timeToMinutes,
  validateLeisureWindow,
} from '../services/timeService';

const ALL_DAYS: Array<{ dow: number; letter: string }> = [
  { dow: 1, letter: 'L' },
  { dow: 2, letter: 'M' },
  { dow: 3, letter: 'X' },
  { dow: 4, letter: 'J' },
  { dow: 5, letter: 'V' },
  { dow: 6, letter: 'S' },
  { dow: 7, letter: 'D' },
];

const PRESET_TAGS = [
  'Paseo',
  'Gym',
  'Videojuegos',
  'Música',
  'Series',
  'Lectura',
  'Descanso',
  'Amigos',
];

interface EditLeisureModalProps {
  open: boolean;
  onClose: () => void;
}

/**
 * Modal for editing Protected Daytime Leisure days, time window, and activity tags
 * from Schedule, Wellness, or Profile screens.
 */
export function EditLeisureModal({ open, onClose }: EditLeisureModalProps) {
  const config = useAppStore((s) => s.config);
  const classBlocks = useAppStore((s) => s.classBlocks);
  const updateWellnessConfig = useAppStore((s) => s.updateWellnessConfig);

  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [start, setStart] = useState('17:00');
  const [end, setEnd] = useState('18:00');
  const [tags, setTags] = useState<string[]>(['Paseo', 'Gym', 'Videojuegos']);
  const [customTag, setCustomTag] = useState('');
  const [submitErr, setSubmitErr] = useState<string | null>(null);

  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open && !wasOpenRef.current && config) {
      setDays(config.leisureDays.length > 0 ? [...config.leisureDays] : [1, 2, 3, 4, 5]);
      setStart(config.leisureStart);
      setEnd(config.leisureEnd);
      setTags([...config.leisureTags]);
      setCustomTag('');
      setSubmitErr(null);
    }
    wasOpenRef.current = open;
  }, [open, config]);

  const validationError = useMemo(
    () => validateLeisureWindow(start, end, days),
    [start, end, days]
  );

  const classOverlapWarning = useMemo(() => {
    if (validationError) return null;
    const lStart = timeToMinutes(start);
    const lEnd = timeToMinutes(end);
    for (const b of classBlocks) {
      if (!days.includes(b.dayOfWeek)) continue;
      const bStart = timeToMinutes(b.startTime);
      const bEnd = timeToMinutes(b.endTime);
      if (lStart < bEnd && lEnd > bStart) {
        return `Aviso: tu ocio cruza el ${DAY_NAMES_FULL[b.dayOfWeek]} con "${b.label}" (${b.startTime}–${b.endTime}).`;
      }
    }
    return null;
  }, [validationError, start, end, days, classBlocks]);

  const toggleDay = (dow: number) => {
    setSubmitErr(null);
    setDays((prev) =>
      prev.includes(dow) ? prev.filter((d) => d !== dow) : [...prev, dow].sort((a, b) => a - b)
    );
  };

  const toggleTag = (tag: string) => {
    setTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));
  };

  const handleAddCustomTag = () => {
    const clean = customTag.trim();
    if (!clean) return;
    if (!tags.includes(clean)) {
      setTags((prev) => [...prev, clean]);
    }
    setCustomTag('');
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (validationError) {
      setSubmitErr(validationError);
      return;
    }
    await updateWellnessConfig({
      leisureDays: days,
      leisureStart: start,
      leisureEnd: end,
      leisureTags: tags,
    });
    onClose();
  };

  const allTagOptions = useMemo(() => {
    const set = new Set([...PRESET_TAGS, ...tags]);
    return Array.from(set);
  }, [tags]);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      labelledBy="edit-leisure-title"
      closedBy="any"
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        className="rounded-3xl border border-[#006A63]/25 bg-white p-5 shadow-xl space-y-4 text-[#131B2E]"
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#E2F7F5] text-[#006A63]">
              <ShieldCheck className="h-4 w-4" />
            </span>
            <h1 id="edit-leisure-title" className="text-base font-extrabold">
              Editar Ocio Blindado
            </h1>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl p-1 text-[#737686] hover:bg-[#F2F3FF]"
            aria-label="Cerrar modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-[#434655]">
          La IA y tu horario protegen esta franja como tiempo libre sin culpa para evitar desvelos.
        </p>

        {/* Days */}
        <div className="space-y-1.5">
          <span className="block text-xs font-bold text-[#434655]">Días protegidos</span>
          <div className="grid grid-cols-7 gap-1">
            {ALL_DAYS.map((d) => {
              const active = days.includes(d.dow);
              return (
                <button
                  key={d.dow}
                  type="button"
                  onClick={() => toggleDay(d.dow)}
                  className={`rounded-xl py-2 text-xs font-extrabold transition ${
                    active
                      ? 'bg-[#006A63] text-white'
                      : 'bg-[#F2F3FF] text-[#434655] hover:bg-[#EAEDFF]'
                  }`}
                >
                  {d.letter}
                </button>
              );
            })}
          </div>
        </div>

        {/* Time range */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label htmlFor="leis-start" className="mb-1 block text-xs font-bold text-[#434655]">
              Inicio
            </label>
            <input
              id="leis-start"
              type="time"
              value={start}
              onChange={(e) => {
                setSubmitErr(null);
                setStart(e.target.value);
              }}
              className="mp-input text-xs font-bold"
            />
          </div>
          <div>
            <label htmlFor="leis-end" className="mb-1 block text-xs font-bold text-[#434655]">
              Fin
            </label>
            <input
              id="leis-end"
              type="time"
              value={end}
              onChange={(e) => {
                setSubmitErr(null);
                setEnd(e.target.value);
              }}
              className="mp-input text-xs font-bold"
            />
          </div>
        </div>

        {/* Tags */}
        <div className="space-y-2">
          <span className="block text-xs font-bold text-[#434655]">
            Actividades de descanso
          </span>
          <div className="flex flex-wrap gap-1.5">
            {allTagOptions.map((tag) => {
              const active = tags.includes(tag);
              return (
                <button
                  key={tag}
                  type="button"
                  onClick={() => toggleTag(tag)}
                  className={`rounded-full px-3 py-1 text-[11px] font-semibold transition ${
                    active
                      ? 'bg-[#006A63] text-white'
                      : 'border border-[#E5E7F3] bg-[#FAF8FF] text-[#434655]'
                  }`}
                >
                  {tag}
                </button>
              );
            })}
          </div>
          <div className="flex gap-1.5">
            <input
              type="text"
              value={customTag}
              onChange={(e) => setCustomTag(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddCustomTag();
                }
              }}
              placeholder="Otra actividad..."
              className="mp-input flex-1 text-xs"
            />
            <button
              type="button"
              onClick={handleAddCustomTag}
              className="inline-flex items-center gap-1 rounded-xl bg-[#E2F7F5] px-3 text-xs font-bold text-[#006A63]"
            >
              <Plus className="h-3.5 w-3.5" />
              Añadir
            </button>
          </div>
        </div>

        {submitErr || validationError ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-2xl border border-[#BA1A1A]/25 bg-[#FFDAD6]/60 px-3 py-2 text-xs font-semibold text-[#BA1A1A]"
          >
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{submitErr || validationError}</span>
          </div>
        ) : null}

        {!validationError && classOverlapWarning ? (
          <div className="flex items-start gap-2 rounded-2xl border border-[#B15106]/25 bg-[#FFFBEB] px-3 py-2 text-[11px] font-medium text-[#B15106]">
            <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{classOverlapWarning}</span>
          </div>
        ) : null}

        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-[#E5E7F3] py-2.5 text-xs font-bold text-[#434655]"
          >
            Cancelar
          </button>
          <button
            type="submit"
            className="rounded-xl bg-[#006A63] py-2.5 text-xs font-bold text-white hover:bg-[#00554F]"
          >
            Guardar ocio
          </button>
        </div>
      </form>
    </ModalDialog>
  );
}
