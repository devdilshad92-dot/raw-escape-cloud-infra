import { CalendarOff, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  createMyTimeOff,
  createStaffTimeOff,
  deleteMyTimeOff,
  deleteStaffTimeOff,
  fetchAvailabilityBoard,
  fetchMyTimeOff,
} from '../../services/staffOpsApi';
import type { AvailabilityBoardResponse, StaffTimeOff } from '../../types/staffOps';
import { formatIsoDate, todayIst } from '../../utils/batchLifecycle';
import { ReimbursementsPanel } from './finance/ReimbursementsPanel';

interface AdminAvailabilitySectionProps {
  getToken: () => Promise<string | null>;
  currentAdminId: string;
  isSuperAdmin: boolean;
  canManageTeam: boolean;
  showOwnReimbursements: boolean;
}

function addDaysIso(iso: string, delta: number): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + delta));
  return dt.toISOString().slice(0, 10);
}

function shortDayLabel(iso: string): string {
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', timeZone: 'UTC' });
}

function buildDateList(fromIso: string, days: number): string[] {
  return Array.from({ length: days }, (_, i) => addDaysIso(fromIso, i));
}

export function AdminAvailabilitySection({
  getToken,
  currentAdminId,
  isSuperAdmin,
  canManageTeam,
  showOwnReimbursements,
}: AdminAvailabilitySectionProps) {
  const myHeadingId = useId();
  const teamHeadingId = useId();

  const [myEntries, setMyEntries] = useState<StaffTimeOff[]>([]);
  const [myLoading, setMyLoading] = useState(true);
  const [myError, setMyError] = useState<string | null>(null);
  const [myNotice, setMyNotice] = useState<string | null>(null);

  const [startDate, setStartDate] = useState(todayIst);
  const [endDate, setEndDate] = useState(todayIst);
  const [note, setNote] = useState('');
  const [savingMine, setSavingMine] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const [boardFrom, setBoardFrom] = useState(todayIst);
  const boardTo = useMemo(() => addDaysIso(boardFrom, 13), [boardFrom]);
  const boardDays = useMemo(() => buildDateList(boardFrom, 14), [boardFrom]);
  const [board, setBoard] = useState<AvailabilityBoardResponse | null>(null);
  const [boardLoading, setBoardLoading] = useState(false);
  const [boardError, setBoardError] = useState<string | null>(null);
  const boardSeq = useRef(0);

  const [mgrStaffId, setMgrStaffId] = useState('');
  const [mgrStart, setMgrStart] = useState(todayIst);
  const [mgrEnd, setMgrEnd] = useState(todayIst);
  const [mgrNote, setMgrNote] = useState('');
  const [savingMgr, setSavingMgr] = useState(false);
  const [boardNotice, setBoardNotice] = useState<string | null>(null);

  const loadMine = useCallback(
    async (signal?: AbortSignal) => {
      setMyLoading(true);
      setMyError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted) return;
        const rows = await fetchMyTimeOff(token, todayIst(), signal);
        if (!signal?.aborted) setMyEntries(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setMyError(err instanceof Error ? err.message : 'Unable to load your time off.');
      } finally {
        if (!signal?.aborted) setMyLoading(false);
      }
    },
    [getToken],
  );

  const loadBoard = useCallback(
    async (fromIso: string, toIso: string, signal?: AbortSignal) => {
      if (!canManageTeam) return;
      const seq = ++boardSeq.current;
      setBoardLoading(true);
      setBoardError(null);
      try {
        const token = await getToken();
        if (!token || signal?.aborted || seq !== boardSeq.current) return;
        const result = await fetchAvailabilityBoard(token, fromIso, toIso, signal);
        if (signal?.aborted || seq !== boardSeq.current) return;
        setBoard(result);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (seq !== boardSeq.current) return;
        setBoardError(err instanceof Error ? err.message : 'Unable to load team availability.');
      } finally {
        if (!signal?.aborted && seq === boardSeq.current) setBoardLoading(false);
      }
    },
    [canManageTeam, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadMine(controller.signal);
    return () => controller.abort();
  }, [loadMine]);

  useEffect(() => {
    if (!canManageTeam) return;
    const controller = new AbortController();
    void loadBoard(boardFrom, boardTo, controller.signal);
    return () => controller.abort();
  }, [canManageTeam, boardFrom, boardTo, loadBoard]);

  const handleAddMine = async (e: FormEvent) => {
    e.preventDefault();
    if (savingMine) return;
    setSavingMine(true);
    setMyError(null);
    setMyNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await createMyTimeOff(token, {
        startDate,
        endDate,
        note: note.trim() || null,
      });
      setNote('');
      setMyNotice('Time off saved.');
      await loadMine();
      if (canManageTeam) await loadBoard(boardFrom, boardTo);
    } catch (err) {
      setMyError(err instanceof Error ? err.message : 'Unable to save time off.');
    } finally {
      setSavingMine(false);
    }
  };

  const handleDeleteMine = async (entry: StaffTimeOff) => {
    if (
      !window.confirm(
        `Remove your time off from ${formatIsoDate(entry.startDate)} to ${formatIsoDate(entry.endDate)}?`,
      )
    ) {
      return;
    }
    setDeletingId(entry.id);
    setMyError(null);
    setMyNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await deleteMyTimeOff(token, entry.id);
      setMyNotice('Time off removed.');
      await loadMine();
      if (canManageTeam) await loadBoard(boardFrom, boardTo);
    } catch (err) {
      setMyError(err instanceof Error ? err.message : 'Unable to remove time off.');
    } finally {
      setDeletingId(null);
    }
  };

  const handleAddForStaff = async (e: FormEvent) => {
    e.preventDefault();
    if (savingMgr || !mgrStaffId) return;
    setSavingMgr(true);
    setBoardError(null);
    setBoardNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await createStaffTimeOff(token, {
        adminUserId: mgrStaffId,
        startDate: mgrStart,
        endDate: mgrEnd,
        note: mgrNote.trim() || null,
      });
      setMgrNote('');
      setBoardNotice('Time off added.');
      await loadBoard(boardFrom, boardTo);
      if (mgrStaffId === currentAdminId) await loadMine();
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Unable to add time off.');
    } finally {
      setSavingMgr(false);
    }
  };

  const handleDeleteStaffEntry = async (entry: StaffTimeOff) => {
    if (
      !window.confirm(
        `Remove time off for ${entry.adminName ?? 'staff'} (${formatIsoDate(entry.startDate)} – ${formatIsoDate(entry.endDate)})?`,
      )
    ) {
      return;
    }
    setDeletingId(entry.id);
    setBoardError(null);
    setBoardNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await deleteStaffTimeOff(token, entry.id);
      setBoardNotice('Time off removed.');
      await loadBoard(boardFrom, boardTo);
      if (entry.adminUserId === currentAdminId) await loadMine();
    } catch (err) {
      setBoardError(err instanceof Error ? err.message : 'Unable to remove time off.');
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <section aria-labelledby={myHeadingId} className="studio-card flex flex-col gap-4">
        <div className="flex items-center gap-2">
          <CalendarOff className="h-4 w-4 text-admin-green-700" aria-hidden="true" />
          <h2 id={myHeadingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
            My time off
          </h2>
        </div>
        <p className="text-sm text-admin-gray-600">
          Mark days you are unavailable. Up to 60 days at a time, within the next year.
        </p>

        <form onSubmit={(e) => void handleAddMine(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            From
            <input
              type="date"
              required
              value={startDate}
              onChange={(e) => {
                setStartDate(e.target.value);
                if (e.target.value > endDate) setEndDate(e.target.value);
              }}
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            To
            <input
              type="date"
              required
              min={startDate}
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
            />
          </label>
          <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
            Note (optional)
            <input
              type="text"
              maxLength={160}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Private note for managers"
              className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
            />
          </label>
          <div className="flex items-end">
            <button
              type="submit"
              disabled={savingMine}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>{savingMine ? 'Saving…' : 'Add time off'}</span>
            </button>
          </div>
        </form>

        {myNotice && (
          <p role="status" className="rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 text-sm text-admin-green-800">
            {myNotice}
          </p>
        )}
        {myError && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink">
            <span>{myError}</span>
            <button
              type="button"
              onClick={() => void loadMine()}
              className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 text-xs font-semibold"
            >
              Retry
            </button>
          </div>
        )}

        {myLoading ? (
          <div aria-busy="true" className="h-16 rounded-xl bg-admin-gray-100 animate-pulse" />
        ) : myError && myEntries.length === 0 ? null : myEntries.length === 0 ? (
          <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-3 text-sm text-admin-gray-600">
            You have no upcoming time off marked.
          </p>
        ) : (
          <ul className="space-y-2">
            {myEntries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-white p-3"
              >
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-admin-gray-900">
                    {formatIsoDate(entry.startDate)} – {formatIsoDate(entry.endDate)}
                  </p>
                  {entry.note && <p className="text-xs text-admin-gray-600">{entry.note}</p>}
                </div>
                <button
                  type="button"
                  disabled={deletingId === entry.id}
                  onClick={() => void handleDeleteMine(entry)}
                  aria-label={`Remove time off ${formatIsoDate(entry.startDate)} to ${formatIsoDate(entry.endDate)}`}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-200 px-3 text-xs font-semibold text-danger-ink hover:bg-rose-50 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Remove</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {canManageTeam && (
        <section aria-labelledby={teamHeadingId} className="studio-card flex flex-col gap-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 id={teamHeadingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
                Team availability (14 days)
              </h2>
              <p className="text-sm text-admin-gray-600">
                Text marks show time off (OFF) and assigned departures (TRIP).
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setBoardFrom((prev) => addDaysIso(prev, -7))}
                className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:bg-admin-gray-100"
              >
                Prev week
              </button>
              <button
                type="button"
                onClick={() => setBoardFrom(todayIst())}
                className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:bg-admin-gray-100"
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setBoardFrom((prev) => addDaysIso(prev, 7))}
                className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:bg-admin-gray-100"
              >
                Next week
              </button>
            </div>
          </div>

          {boardNotice && (
            <p role="status" className="rounded-xl border border-admin-green-200 bg-admin-green-50 p-3 text-sm text-admin-green-800">
              {boardNotice}
            </p>
          )}
          {boardError && (
            <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error-container bg-error-container/30 p-3 text-sm text-danger-ink">
              <span>{boardError}</span>
              <button
                type="button"
                onClick={() => void loadBoard(boardFrom, boardTo)}
                className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 text-xs font-semibold"
              >
                Retry
              </button>
            </div>
          )}

          {board && board.staff.length > 0 && (
            <form
              onSubmit={(e) => void handleAddForStaff(e)}
              className="grid grid-cols-1 gap-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:grid-cols-2 lg:grid-cols-5"
            >
              <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                Staff member
                <select
                  required
                  value={mgrStaffId}
                  onChange={(e) => setMgrStaffId(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                >
                  <option value="">Choose…</option>
                  {board.staff.map((person) => (
                    <option key={person.adminUserId} value={person.adminUserId}>
                      {person.fullName}
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                From
                <input
                  type="date"
                  required
                  value={mgrStart}
                  onChange={(e) => {
                    setMgrStart(e.target.value);
                    if (e.target.value > mgrEnd) setMgrEnd(e.target.value);
                  }}
                  className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                To
                <input
                  type="date"
                  required
                  min={mgrStart}
                  value={mgrEnd}
                  onChange={(e) => setMgrEnd(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-xs font-semibold text-admin-gray-700">
                Note (optional)
                <input
                  type="text"
                  maxLength={160}
                  value={mgrNote}
                  onChange={(e) => setMgrNote(e.target.value)}
                  className="min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <div className="flex items-end">
                <button
                  type="submit"
                  disabled={savingMgr}
                  className="min-h-[44px] w-full rounded-xl bg-admin-green-700 px-3 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                >
                  {savingMgr ? 'Adding…' : 'Add for staff'}
                </button>
              </div>
            </form>
          )}

          {boardLoading ? (
            <div aria-busy="true" className="h-32 rounded-xl bg-admin-gray-100 animate-pulse" />
          ) : !board ? null : board.staff.length === 0 ? (
            <p className="text-sm text-admin-gray-600">No active staff found.</p>
          ) : (
            <>
              {/* Phone layout: list per person */}
              <ul className="space-y-3 md:hidden">
                {board.staff.map((person) => (
                  <li key={person.adminUserId} className="rounded-xl border border-admin-gray-200 bg-white p-3.5 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-semibold text-admin-gray-900">{person.fullName}</p>
                      <span className="text-xs text-admin-gray-500 capitalize">
                        {person.role.replace(/_/g, ' ')}
                      </span>
                    </div>
                    {person.timeOff.length === 0 && person.departures.length === 0 && (
                      <p className="text-xs text-admin-gray-500">Available for these 14 days.</p>
                    )}
                    {person.timeOff.map((leave) => (
                      <div key={leave.id} className="flex items-center justify-between gap-2 rounded-lg bg-amber-50 px-2.5 py-2 text-xs text-amber-900">
                        <div>
                          <span className="font-bold">OFF:</span> {formatIsoDate(leave.startDate)} – {formatIsoDate(leave.endDate)}
                          {leave.note && <span className="block text-admin-gray-700">{leave.note}</span>}
                        </div>
                        <button
                          type="button"
                          disabled={deletingId === leave.id}
                          onClick={() => void handleDeleteStaffEntry(leave)}
                          className="min-h-[44px] px-2 text-xs font-semibold text-danger-ink"
                        >
                          Remove
                        </button>
                      </div>
                    ))}
                    {person.departures.map((dep) => (
                      <div key={dep.batchId} className="rounded-lg bg-sky-50 px-2.5 py-2 text-xs text-sky-900">
                        <span className="font-bold">TRIP:</span> {dep.tripTitle} · {dep.batchCode} ({formatIsoDate(dep.startDate)} – {formatIsoDate(dep.endDate)})
                      </div>
                    ))}
                  </li>
                ))}
              </ul>

              {/* Desktop layout: 14-day grid with text marks */}
              <div className="hidden overflow-x-auto rounded-xl border border-admin-gray-200 md:block">
                <table className="w-full min-w-[820px] border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-admin-gray-200 bg-admin-gray-50">
                      <th className="p-2.5 font-semibold text-admin-gray-700">Staff</th>
                      {boardDays.map((day) => (
                        <th key={day} className="p-1.5 text-center font-mono text-[10px] font-semibold text-admin-gray-600">
                          {shortDayLabel(day)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-admin-gray-100">
                    {board.staff.map((person) => (
                      <tr key={person.adminUserId} className="bg-white">
                        <td className="p-2.5 font-semibold text-admin-gray-900 whitespace-nowrap">
                          {person.fullName}
                        </td>
                        {boardDays.map((day) => {
                          const isOff = person.timeOff.some(
                            (l) => l.startDate <= day && l.endDate >= day,
                          );
                          const tripsOnDay = person.departures.filter(
                            (d) => d.startDate <= day && d.endDate >= day,
                          );
                          const hasTrip = tripsOnDay.length > 0;
                          const label = isOff && hasTrip ? 'OFF/TRIP' : isOff ? 'OFF' : hasTrip ? 'TRIP' : '·';
                          const cellClass =
                            isOff && hasTrip
                              ? 'bg-rose-100 text-rose-900 font-bold'
                              : isOff
                                ? 'bg-amber-100 text-amber-900 font-semibold'
                                : hasTrip
                                  ? 'bg-sky-100 text-sky-900 font-semibold'
                                  : 'text-admin-gray-400';
                          const title = [
                            isOff ? 'Time off' : '',
                            ...tripsOnDay.map((d) => `${d.tripTitle} (${d.batchCode})`),
                          ]
                            .filter(Boolean)
                            .join(' · ');
                          return (
                            <td
                              key={day}
                              title={title || 'Available'}
                              className={`border-l border-admin-gray-100 p-1.5 text-center font-mono text-[10px] ${cellClass}`}
                            >
                              {label}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {board.staff.some((person) => person.timeOff.length > 0) && (
                <ul aria-label="Time off in these 14 days" className="hidden gap-2 md:grid lg:grid-cols-2">
                  {board.staff.flatMap((person) =>
                    person.timeOff.map((leave) => (
                      <li
                        key={leave.id}
                        className="flex items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-white px-3 py-1 text-sm"
                      >
                        <span className="min-w-0 text-admin-gray-900">
                          <strong>{person.fullName}</strong> · {formatIsoDate(leave.startDate)} –{' '}
                          {formatIsoDate(leave.endDate)}
                          {leave.note && <span className="block text-xs text-admin-gray-600">{leave.note}</span>}
                        </span>
                        <button
                          type="button"
                          disabled={deletingId === leave.id}
                          onClick={() => void handleDeleteStaffEntry(leave)}
                          aria-label={`Remove time off for ${person.fullName}`}
                          className="min-h-[44px] px-2 text-xs font-semibold text-danger-ink"
                        >
                          Remove
                        </button>
                      </li>
                    )),
                  )}
                </ul>
              )}
            </>
          )}
        </section>
      )}

      {showOwnReimbursements && (
        <ReimbursementsPanel
          getToken={getToken}
          currentAdminId={currentAdminId}
          isSuperAdmin={isSuperAdmin}
          canManageAll={false}
        />
      )}
    </div>
  );
}
