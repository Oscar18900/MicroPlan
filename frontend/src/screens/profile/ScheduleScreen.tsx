import { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Briefcase,
  Pencil,
  Plus,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useAppStore } from '../../store/useAppStore';
import { AddClassModal } from '../../components/AddClassModal';
import { EditLeisureModal } from '../../components/EditLeisureModal';
import {
  DAY_NAMES_FULL,
  formatLeisureDaysSummary,
  formatTime12h,
  timeToMinutes,
} from '../../services/timeService';
import { isFixedActivitySubject, type ClassBlock } from '../../types/domain';

const DAYS: Array<{ dow: 1 | 2 | 3 | 4 | 5; short: string }> = [
  { dow: 1, short: 'LUN' },
  { dow: 2, short: 'MAR' },
  { dow: 3, short: 'MIÉ' },
  { dow: 4, short: 'JUE' },
  { dow: 5, short: 'VIE' },
];

const DAY_SHORT_ES: Record<number, string> = {
  1: 'Lun',
  2: 'Mar',
  3: 'Mié',
  4: 'Jue',
  5: 'Vie',
};

const GRID_START_HOUR = 7;
const GRID_END_HOUR = 21;
const HOUR_HEIGHT_PX = 36;
const TOTAL_GRID_HEIGHT = (GRID_END_HOUR - GRID_START_HOUR) * HOUR_HEIGHT_PX;

interface ScheduleScreenProps {
  backLabel?: string;
  onBack?: () => void;
}

export function ScheduleScreen({
  backLabel = 'Perfil',
  onBack,
}: ScheduleScreenProps) {
  const subjects = useAppStore((s) => s.subjects);
  const classBlocks = useAppStore((s) => s.classBlocks);
  const deliveries = useAppStore((s) => s.deliveries);
  const config = useAppStore((s) => s.config);
  const setProfileSubView = useAppStore((s) => s.setProfileSubView);
  const deleteClassBlock = useAppStore((s) => s.deleteClassBlock);
  const deleteSubject = useAppStore((s) => s.deleteSubject);

  const [selectedBlock, setSelectedBlock] = useState<ClassBlock | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);
  const [modalEntryKind, setModalEntryKind] = useState<'class' | 'work'>('class');
  const [modalMode, setModalMode] = useState<'existing' | 'new'>('existing');
  const [modalSubjectId, setModalSubjectId] = useState<string | undefined>(undefined);
  const [editingBlock, setEditingBlock] = useState<ClassBlock | null>(null);
  const [showLeisureModal, setShowLeisureModal] = useState(false);
  const [confirmDeleteSubjectId, setConfirmDeleteSubjectId] = useState<string | null>(null);

  const subjectMap = useMemo(() => new Map(subjects.map((s) => [s.id, s])), [subjects]);
  const academicSubjects = useMemo(
    () => subjects.filter((s) => !isFixedActivitySubject(s)),
    [subjects]
  );
  const workBlocks = useMemo(
    () =>
      classBlocks
        .filter((b) => isFixedActivitySubject({ id: b.subjectId }))
        .sort((a, b) =>
          a.dayOfWeek === b.dayOfWeek
            ? a.startTime.localeCompare(b.startTime)
            : a.dayOfWeek - b.dayOfWeek
        ),
    [classBlocks]
  );

  const handleBack = () => {
    if (onBack) {
      onBack();
    } else {
      setProfileSubView('main');
    }
  };

  const openAddNew = () => {
    setEditingBlock(null);
    setModalEntryKind('class');
    setModalMode(academicSubjects.length > 0 ? 'existing' : 'new');
    setModalSubjectId(academicSubjects[0]?.id);
    setShowAddModal(true);
  };

  const openAddForSubject = (subjectId: string) => {
    setEditingBlock(null);
    setModalEntryKind('class');
    setModalMode('existing');
    setModalSubjectId(subjectId);
    setShowAddModal(true);
  };

  const openEditBlock = (block: ClassBlock) => {
    setEditingBlock(block);
    setShowAddModal(true);
  };

  const handleRequestDeleteSubject = async (subjectId: string) => {
    const hasDeliveries = deliveries.some((d) => d.subjectId === subjectId);
    if (hasDeliveries && confirmDeleteSubjectId !== subjectId) {
      setConfirmDeleteSubjectId(subjectId);
      return;
    }
    setConfirmDeleteSubjectId(null);
    await deleteSubject(subjectId);
  };

  const weeklyHours = useMemo(
    () =>
      classBlocks.reduce(
        (sum, b) => sum + Math.max(0, timeToMinutes(b.endTime) - timeToMinutes(b.startTime)) / 60,
        0
      ),
    [classBlocks]
  );

  // Leisure band vertical metrics on grid
  const leisureTopPx = config
    ? Math.max(0, ((timeToMinutes(config.leisureStart) - GRID_START_HOUR * 60) / 60) * HOUR_HEIGHT_PX)
    : 0;
  const leisureHeightPx = config
    ? Math.max(
        18,
        ((timeToMinutes(config.leisureEnd) - timeToMinutes(config.leisureStart)) / 60) *
          HOUR_HEIGHT_PX
      )
    : 0;

  return (
    <div className="space-y-4 px-4 py-5">
      {/* Header (single primary + Agregar trigger) */}
      <div className="flex items-center justify-between">
        <button
          type="button"
          onClick={handleBack}
          className="inline-flex items-center gap-1 rounded-xl px-2 py-1.5 text-xs font-bold text-[#434655] hover:bg-[#EAEDFF]"
        >
          <ArrowLeft className="h-4 w-4" />
          {backLabel}
        </button>
        <h1 className="text-base font-extrabold text-[#131B2E]">Horario Semanal</h1>
        <button
          type="button"
          onClick={openAddNew}
          className="inline-flex items-center gap-1 rounded-full bg-[#2563EB] px-3 py-1.5 text-xs font-bold text-white shadow-2xs hover:bg-[#004AC6]"
        >
          <Plus className="h-3.5 w-3.5" />
          Agregar
        </button>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12 lg:items-start">
        {/* Proportional Hourly Timetable (07:00 - 21:00) */}
        <section className="rounded-3xl border border-[#E5E7F3] bg-white p-3 space-y-2.5 shadow-2xs lg:col-span-7">
        <div className="flex items-center justify-between px-1">
          <span className="text-[11px] font-bold text-[#434655]">
            {weeklyHours.toFixed(1)} hrs ocupadas/semana · Sin empalmes
          </span>
          <span className="text-[10px] font-semibold text-[#737686]">Toca un bloque para editar</span>
        </div>

        {/* Day header row */}
        <div className="grid grid-cols-[36px_repeat(5,1fr)] gap-1">
          <div />
          {DAYS.map((d) => (
            <div
              key={d.dow}
              className="rounded-lg bg-[#F2F3FF] py-1 text-center text-[10px] font-extrabold text-[#434655]"
            >
              {d.short}
            </div>
          ))}
        </div>

        {/* Hourly grid body */}
        <div
          className="relative grid grid-cols-[36px_repeat(5,1fr)] gap-1 overflow-hidden"
          style={{ height: `${TOTAL_GRID_HEIGHT}px` }}
        >
          {/* Left time axis */}
          <div className="relative">
            {Array.from(
              { length: GRID_END_HOUR - GRID_START_HOUR + 1 },
              (_, i) => GRID_START_HOUR + i
            ).map((hr) => (
              <div
                key={hr}
                className={`absolute right-1 text-[9px] font-semibold text-[#737686] ${
                  hr === GRID_START_HOUR ? 'translate-y-0.5' : '-translate-y-1/2'
                }`}
                style={{ top: `${(hr - GRID_START_HOUR) * HOUR_HEIGHT_PX}px` }}
              >
                {hr < GRID_END_HOUR ? `${String(hr).padStart(2, '0')}:00` : ''}
              </div>
            ))}
          </div>

          {/* 5 Day Columns */}
          {DAYS.map((d) => {
            const dayBlocks = classBlocks.filter((b) => b.dayOfWeek === d.dow);
            const hasLeisure = config?.leisureDays.includes(d.dow);

            return (
              <div
                key={d.dow}
                className="relative rounded-xl bg-[#FAF8FF] border border-[#E5E7F3]/70"
              >
                {/* Hourly grid lines */}
                {Array.from({ length: GRID_END_HOUR - GRID_START_HOUR }, (_, i) => i).map(
                  (i) => (
                    <div
                      key={i}
                      className="pointer-events-none absolute inset-x-0 border-t border-[#E5E7F3]/60"
                      style={{ top: `${i * HOUR_HEIGHT_PX}px` }}
                    />
                  )
                )}

                {/* Interactive Protected Leisure Band */}
                {hasLeisure &&
                config &&
                timeToMinutes(config.leisureEnd) > GRID_START_HOUR * 60 &&
                timeToMinutes(config.leisureStart) < GRID_END_HOUR * 60 ? (
                  <button
                    type="button"
                    onClick={() => setShowLeisureModal(true)}
                    className="absolute inset-x-0.5 flex items-center justify-center rounded-lg border border-[#006A63]/30 bg-[#E2F7F5]/85 px-1 transition hover:bg-[#D1F2EE]"
                    style={{
                      top: `${leisureTopPx}px`,
                      height: `${leisureHeightPx}px`,
                    }}
                    title="Toca para editar tu Ocio Blindado"
                  >
                    <span className="truncate text-[8px] font-extrabold text-[#006A63]">
                      Ocio
                    </span>
                  </button>
                ) : null}

                {/* Class / Work Blocks positioned proportionally */}
                {dayBlocks.map((b) => {
                  const sub = subjectMap.get(b.subjectId);
                  const startMins = Math.max(
                    GRID_START_HOUR * 60,
                    timeToMinutes(b.startTime)
                  );
                  const endMins = Math.min(GRID_END_HOUR * 60, timeToMinutes(b.endTime));
                  const topPx = ((startMins - GRID_START_HOUR * 60) / 60) * HOUR_HEIGHT_PX;
                  const heightPx = Math.max(
                    22,
                    ((endMins - startMins) / 60) * HOUR_HEIGHT_PX - 2
                  );
                  const isSelected = selectedBlock?.id === b.id;

                  return (
                    <button
                      key={b.id}
                      type="button"
                      onClick={() => setSelectedBlock(isSelected ? null : b)}
                      className={`absolute inset-x-0.5 rounded-lg px-1 py-0.5 text-left text-white shadow-2xs transition overflow-hidden ${
                        isSelected ? 'ring-2 ring-[#131B2E] z-10' : ''
                      }`}
                      style={{
                        top: `${topPx + 1}px`,
                        height: `${heightPx}px`,
                        backgroundColor: sub?.colorHex ?? '#2563EB',
                      }}
                      title={`${b.label} (${b.startTime}–${b.endTime})`}
                    >
                      <p className="truncate text-[9px] font-extrabold leading-tight">
                        {b.label}
                      </p>
                      {heightPx >= 30 ? (
                        <p className="truncate text-[8px] opacity-90">
                          {b.startTime}–{b.endTime}
                        </p>
                      ) : null}
                    </button>
                  );
                })}
              </div>
            );
          })}
        </div>

        {/* Selected Block Action Bar */}
        {selectedBlock ? (
          <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#E5E7F3] bg-[#F2F3FF] px-3 py-2.5 text-xs">
            <div className="min-w-0">
              <p className="truncate font-extrabold text-[#131B2E]">{selectedBlock.label}</p>
              <p className="text-[11px] text-[#434655]">
                {DAY_NAMES_FULL[selectedBlock.dayOfWeek]} · {selectedBlock.startTime} –{' '}
                {selectedBlock.endTime}
              </p>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  openEditBlock(selectedBlock);
                  setSelectedBlock(null);
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#2563EB] border border-[#E5E7F3]"
              >
                <Pencil className="h-3 w-3" />
                Editar
              </button>
              <button
                type="button"
                onClick={async () => {
                  await deleteClassBlock(selectedBlock.id);
                  setSelectedBlock(null);
                }}
                className="inline-flex items-center gap-1 rounded-xl bg-[#FFDAD6] px-2.5 py-1.5 text-[11px] font-bold text-[#BA1A1A]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Eliminar
              </button>
              <button
                type="button"
                onClick={() => setSelectedBlock(null)}
                className="rounded-lg p-1 text-[#737686]"
                aria-label="Cerrar selección"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        ) : null}

        {/* Interactive Leisure Legend / Edit Bar */}
        {config ? (
          <button
            type="button"
            onClick={() => setShowLeisureModal(true)}
            className="flex w-full items-center justify-between rounded-2xl bg-[#E2F7F5] px-3 py-2.5 text-xs font-bold text-[#006A63] transition hover:bg-[#D1F2EE]"
          >
            <span className="flex items-center gap-1.5">
              <ShieldCheck className="h-4 w-4 shrink-0" />
              <span>
                Ocio Protegido {formatLeisureDaysSummary(config.leisureDays)} ·{' '}
                {formatTime12h(config.leisureStart)} – {formatTime12h(config.leisureEnd)}
              </span>
            </span>
            <span className="shrink-0 text-[11px] underline">Editar ocio →</span>
          </button>
        ) : null}
      </section>

      {/* Registered Subjects & Fixed Activities */}
      <section className="rounded-3xl border border-[#E5E7F3] bg-white p-4 space-y-3 shadow-2xs lg:col-span-5">
        <div className="flex items-center justify-between">
          <h2 className="text-xs font-extrabold text-[#131B2E]">
            Materias y actividades registradas
          </h2>
          <span className="text-[11px] font-semibold text-[#737686]">
            {academicSubjects.length} materias
          </span>
        </div>

        {academicSubjects.length === 0 && workBlocks.length === 0 ? (
          <p className="text-xs text-[#737686]">
            Aún no registras materias ni horarios fijos. Usa <strong>+ Agregar</strong> arriba para
            comenzar.
          </p>
        ) : (
          <div className="space-y-2">
            {academicSubjects.map((sub) => {
              const count = classBlocks.filter((b) => b.subjectId === sub.id).length;
              const confirming = confirmDeleteSubjectId === sub.id;

              return (
                <div
                  key={sub.id}
                  className="rounded-2xl bg-[#FAF8FF] border border-[#E5E7F3] px-3 py-2.5 space-y-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-3 w-3 shrink-0 rounded-full"
                        style={{ backgroundColor: sub.colorHex }}
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-extrabold text-[#131B2E]">{sub.name}</p>
                        <p className="text-[10px] text-[#737686]">
                          {count > 0 ? `${count} bloque(s) por semana` : 'Sin horario fijo'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => openAddForSubject(sub.id)}
                        className="rounded-xl bg-[#E5EEFF] px-2.5 py-1 text-[11px] font-bold text-[#004AC6]"
                      >
                        + Horario
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleRequestDeleteSubject(sub.id)}
                        className="rounded-lg p-1.5 text-[#737686] hover:text-[#BA1A1A]"
                        aria-label={`Eliminar materia ${sub.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {confirming ? (
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-[#FFDAD6]/60 px-2.5 py-1.5 text-[11px] font-semibold text-[#BA1A1A]">
                      <span>¿Eliminar materia y sus entregas?</span>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteSubjectId(null)}
                          className="rounded-lg bg-white px-2 py-0.5 text-[#434655]"
                        >
                          Cancelar
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRequestDeleteSubject(sub.id)}
                          className="rounded-lg bg-[#BA1A1A] px-2 py-0.5 text-white"
                        >
                          Sí, eliminar
                        </button>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })}

            {workBlocks.length > 0 ? (
              <div className="rounded-2xl bg-[#F2F3FF]/70 p-3 space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-extrabold text-[#475569]">
                  <Briefcase className="h-3.5 w-3.5" />
                  Horarios fijos / trabajo ({workBlocks.length})
                </span>
                <div className="space-y-1.5">
                  {workBlocks.map((b) => (
                    <div
                      key={b.id}
                      className="flex items-center justify-between rounded-xl bg-white px-2.5 py-1.5 text-[11px]"
                    >
                      <span className="truncate font-semibold text-[#131B2E]">
                        {b.label} · {DAY_SHORT_ES[b.dayOfWeek]} {b.startTime}–{b.endTime}
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => openEditBlock(b)}
                          className="rounded-lg p-1 text-[#2563EB] hover:bg-[#E5EEFF]"
                          aria-label={`Editar ${b.label}`}
                        >
                          <Pencil className="h-3 w-3" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteClassBlock(b.id)}
                          className="rounded-lg p-1 text-[#737686] hover:text-[#BA1A1A]"
                          aria-label={`Eliminar ${b.label}`}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        )}
      </section>
      </div>

      <AddClassModal
        open={showAddModal}
        onClose={() => {
          setShowAddModal(false);
          setEditingBlock(null);
        }}
        initialEntryKind={modalEntryKind}
        initialMode={modalMode}
        initialSubjectId={modalSubjectId}
        editingBlock={editingBlock}
      />

      <EditLeisureModal
        open={showLeisureModal}
        onClose={() => setShowLeisureModal(false)}
      />
    </div>
  );
}
