import { BedDouble, Bus, Copy, Pencil, Plus, Trash2, X } from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  createBatchRoom,
  createBatchVehicle,
  deleteBatchRoom,
  deleteBatchVehicle,
  saveBulkAssignments,
  updateBatchRoom,
  updateBatchVehicle,
} from '../../../services/fieldOpsApi';
import type { DepartureDetailResponse } from '../../../types/departures';
import type { BatchRoom, BatchVehicle } from '../../../types/fieldOps';
import { buildVehiclePassengerListText, type FlatTraveler } from '../../../utils/fieldOps';

interface TransportAndRoomsProps {
  departure: DepartureDetailResponse;
  canManageResources: boolean;
  canAssign: boolean;
  getToken: () => Promise<string | null>;
  onMutated: () => Promise<void>;
}

export function TransportAndRooms({
  departure,
  canManageResources,
  canAssign,
  getToken,
  onMutated,
}: TransportAndRoomsProps) {
  const vehicles = departure.vehicles ?? [];
  const rooms = departure.rooms ?? [];

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copiedVehicleId, setCopiedVehicleId] = useState<string | null>(null);

  // Vehicle form state (string capacity per form rule).
  const [vehicleFormOpen, setVehicleFormOpen] = useState(false);
  const [editingVehicle, setEditingVehicle] = useState<BatchVehicle | null>(null);
  const [vLabel, setVLabel] = useState('');
  const [vReg, setVReg] = useState('');
  const [vDriver, setVDriver] = useState('');
  const [vPhone, setVPhone] = useState('');
  const [vCapacity, setVCapacity] = useState('');

  // Room form state.
  const [roomFormOpen, setRoomFormOpen] = useState(false);
  const [editingRoom, setEditingRoom] = useState<BatchRoom | null>(null);
  const [rLabel, setRLabel] = useState('');
  const [rCapacity, setRCapacity] = useState('2');
  const [rNotes, setRNotes] = useState('');

  const [selectedForVehicle, setSelectedForVehicle] = useState<Record<string, string>>({});
  const [selectedForRoom, setSelectedForRoom] = useState<Record<string, string>>({});

  const assignmentMap = useMemo(() => {
    const map = new Map<string, { vehicleId: string | null; roomId: string | null }>();
    for (const a of departure.assignments ?? []) {
      map.set(a.travelerId, { vehicleId: a.vehicleId, roomId: a.roomId });
    }
    return map;
  }, [departure.assignments]);

  const flatTravelers = useMemo<FlatTraveler[]>(() => {
    const list: FlatTraveler[] = [];
    for (const group of departure.pickupGroups) {
      for (const booking of group.bookings) {
        if (booking.status === 'REFUND_PENDING') continue;
        for (const t of booking.travelers) {
          const fromMap = assignmentMap.get(t.id);
          list.push({
            traveler: t,
            bookingRef: booking.publicReference,
            leadName: booking.leadName,
            leadPhone: booking.leadPhone,
            pickupPoint: booking.pickupPoint || group.pickupPoint,
            vehicleId: fromMap ? fromMap.vehicleId : (t.vehicleId ?? null),
            roomId: fromMap ? fromMap.roomId : (t.roomId ?? null),
          });
        }
      }
    }
    return list;
  }, [departure.pickupGroups, assignmentMap]);

  const unassignedVehicles = useMemo(
    () => flatTravelers.filter((t) => !t.vehicleId),
    [flatTravelers],
  );
  const unassignedRooms = useMemo(
    () => flatTravelers.filter((t) => !t.roomId),
    [flatTravelers],
  );

  const resetVehicleForm = () => {
    setVehicleFormOpen(false);
    setEditingVehicle(null);
    setVLabel('');
    setVReg('');
    setVDriver('');
    setVPhone('');
    setVCapacity('');
  };

  const openEditVehicle = (vehicle: BatchVehicle) => {
    setEditingVehicle(vehicle);
    setVLabel(vehicle.label);
    setVReg(vehicle.registration ?? '');
    setVDriver(vehicle.driverName ?? '');
    setVPhone(vehicle.driverPhone ?? '');
    setVCapacity(vehicle.capacity != null ? String(vehicle.capacity) : '');
    setVehicleFormOpen(true);
    setError(null);
  };

  const resetRoomForm = () => {
    setRoomFormOpen(false);
    setEditingRoom(null);
    setRLabel('');
    setRCapacity('2');
    setRNotes('');
  };

  const openEditRoom = (room: BatchRoom) => {
    setEditingRoom(room);
    setRLabel(room.label);
    setRCapacity(String(room.capacity));
    setRNotes(room.notes ?? '');
    setRoomFormOpen(true);
    setError(null);
  };

  const runAction = async (key: string, fn: (token: string) => Promise<void>) => {
    if (busyKey) return;
    setBusyKey(key);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      await fn(token);
      await onMutated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save changes.');
    } finally {
      setBusyKey(null);
    }
  };

  const handleSaveVehicle = (e: React.FormEvent) => {
    e.preventDefault();
    const label = vLabel.trim();
    if (!label) {
      setError('Enter a vehicle label.');
      return;
    }
    const parsedCap = vCapacity.trim() ? Number(vCapacity.trim()) : null;
    if (parsedCap !== null && (!Number.isInteger(parsedCap) || parsedCap <= 0)) {
      setError('Vehicle capacity must be a positive whole number.');
      return;
    }
    const payload = {
      label,
      registration: vReg.trim() || null,
      driverName: vDriver.trim() || null,
      driverPhone: vPhone.trim() || null,
      capacity: parsedCap,
    };
    void runAction('save-vehicle', async (token) => {
      if (editingVehicle) {
        await updateBatchVehicle(token, departure.batchId, editingVehicle.id, payload);
      } else {
        await createBatchVehicle(token, departure.batchId, payload);
      }
      resetVehicleForm();
    });
  };

  const handleDeleteVehicle = (vehicle: BatchVehicle) => {
    if (!window.confirm(`Remove vehicle "${vehicle.label}"? Assigned travellers become unassigned.`)) {
      return;
    }
    void runAction(`del-vehicle:${vehicle.id}`, async (token) => {
      await deleteBatchVehicle(token, departure.batchId, vehicle.id);
    });
  };

  const handleSaveRoom = (e: React.FormEvent) => {
    e.preventDefault();
    const label = rLabel.trim();
    const parsedCap = Number(rCapacity.trim());
    if (!label) {
      setError('Enter a room label.');
      return;
    }
    if (!Number.isInteger(parsedCap) || parsedCap < 1 || parsedCap > 20) {
      setError('Room capacity must be between 1 and 20.');
      return;
    }
    const payload = {
      label,
      capacity: parsedCap,
      notes: rNotes.trim() || null,
    };
    void runAction('save-room', async (token) => {
      if (editingRoom) {
        await updateBatchRoom(token, departure.batchId, editingRoom.id, payload);
      } else {
        await createBatchRoom(token, departure.batchId, payload);
      }
      resetRoomForm();
    });
  };

  const handleDeleteRoom = (room: BatchRoom) => {
    if (!window.confirm(`Remove room "${room.label}"? Assigned travellers become unassigned.`)) {
      return;
    }
    void runAction(`del-room:${room.id}`, async (token) => {
      await deleteBatchRoom(token, departure.batchId, room.id);
    });
  };

  const handleAssignVehicle = (travelerId: string, vehicleId: string | null) => {
    void runAction(`assign-v:${travelerId}`, async (token) => {
      await saveBulkAssignments(token, departure.batchId, [{ travelerId, vehicleId }]);
      if (vehicleId) {
        setSelectedForVehicle((prev) => ({ ...prev, [vehicleId]: '' }));
      }
    });
  };

  const handleAssignRoom = (travelerId: string, roomId: string | null) => {
    void runAction(`assign-r:${travelerId}`, async (token) => {
      await saveBulkAssignments(token, departure.batchId, [{ travelerId, roomId }]);
      if (roomId) {
        setSelectedForRoom((prev) => ({ ...prev, [roomId]: '' }));
      }
    });
  };

  const handleCopyPassengerList = async (vehicle: BatchVehicle, passengers: FlatTraveler[]) => {
    const text = buildVehiclePassengerListText(vehicle, passengers, departure);
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        setCopiedVehicleId(vehicle.id);
        window.setTimeout(() => setCopiedVehicleId((cur) => (cur === vehicle.id ? null : cur)), 2000);
      } else {
        setError('Clipboard copy is not available in this browser.');
      }
    } catch {
      setError('Unable to copy passenger list.');
    }
  };

  return (
    <div className="flex flex-col gap-6">
      {error && (
        <p
          role="alert"
          className="rounded-xl border border-error-container bg-error-container/40 px-4 py-3 text-sm text-danger-ink"
        >
          {error}
        </p>
      )}

      {/* Vehicles section */}
      <section aria-labelledby="vehicles-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Bus className="h-5 w-5 text-admin-green-700" aria-hidden="true" />
            <h3 id="vehicles-heading" className="font-admin-sans text-lg font-bold text-admin-gray-900">
              Transport
            </h3>
            <span className="font-mono text-xs text-admin-gray-500 tabular-nums">
              {unassignedVehicles.length} unassigned
            </span>
          </div>
          {canManageResources && !vehicleFormOpen && (
            <button
              type="button"
              onClick={() => {
                resetVehicleForm();
                setVehicleFormOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add vehicle</span>
            </button>
          )}
        </div>

        {canManageResources && vehicleFormOpen && (
          <form onSubmit={handleSaveVehicle} className="studio-card flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold text-admin-gray-900">
                {editingVehicle ? 'Edit vehicle' : 'New vehicle'}
              </h4>
              <button
                type="button"
                aria-label="Close vehicle form"
                onClick={resetVehicleForm}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-admin-gray-200 text-admin-gray-600"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Vehicle label</span>
                <input
                  type="text"
                  required
                  maxLength={80}
                  value={vLabel}
                  onChange={(e) => setVLabel(e.target.value)}
                  placeholder="e.g. Tempo Traveller 1"
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Registration</span>
                <input
                  type="text"
                  maxLength={30}
                  value={vReg}
                  onChange={(e) => setVReg(e.target.value)}
                  placeholder="KL-11-AA-1234"
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 font-mono text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Driver name</span>
                <input
                  type="text"
                  maxLength={150}
                  value={vDriver}
                  onChange={(e) => setVDriver(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Driver phone</span>
                <input
                  type="tel"
                  inputMode="tel"
                  maxLength={20}
                  value={vPhone}
                  onChange={(e) => setVPhone(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Seat capacity (optional)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  value={vCapacity}
                  onChange={(e) => setVCapacity(e.target.value)}
                  placeholder="e.g. 12"
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 tabular-nums"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={busyKey === 'save-vehicle'}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
              >
                {busyKey === 'save-vehicle' ? 'Saving…' : editingVehicle ? 'Save vehicle' : 'Add vehicle'}
              </button>
              <button
                type="button"
                onClick={resetVehicleForm}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-700"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {vehicles.length === 0 ? (
          <div className="studio-card py-6 text-center text-sm text-admin-gray-600">
            No vehicles added for this departure yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {vehicles.map((vehicle) => {
              const passengers = flatTravelers.filter((t) => t.vehicleId === vehicle.id);
              const full = vehicle.capacity != null && passengers.length >= vehicle.capacity;
              const pickedId = selectedForVehicle[vehicle.id] ?? '';
              return (
                <article
                  key={vehicle.id}
                  className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="break-words font-semibold text-admin-gray-900">{vehicle.label}</h4>
                      <p className="font-mono text-xs text-admin-gray-500">
                        {[vehicle.registration, vehicle.driverName, vehicle.driverPhone]
                          .filter(Boolean)
                          .join(' · ') || 'No driver details'}
                      </p>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                        full
                          ? 'bg-warning-container text-warning'
                          : 'bg-admin-gray-100 text-admin-gray-700'
                      }`}
                    >
                      {passengers.length}
                      {vehicle.capacity != null ? `/${vehicle.capacity}` : ''} seats
                    </span>
                  </div>

                  {passengers.length === 0 ? (
                    <p className="text-xs text-admin-gray-500">No travellers assigned yet.</p>
                  ) : (
                    <ul className="flex flex-col gap-1.5 border-t border-admin-gray-100 pt-2">
                      {passengers.map((p) => (
                        <li
                          key={p.traveler.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-admin-gray-50 px-3 py-2 text-sm"
                        >
                          <div className="min-w-0">
                            <p className="break-words font-medium text-admin-gray-900">
                              {p.traveler.fullName}
                            </p>
                            <p className="text-xs text-admin-gray-500">{p.pickupPoint}</p>
                          </div>
                          {canAssign && (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => handleAssignVehicle(p.traveler.id, null)}
                              className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-admin-gray-200 bg-white px-2.5 text-xs font-semibold text-admin-gray-700 hover:border-admin-gray-400 disabled:opacity-50"
                            >
                              Remove
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {canAssign && unassignedVehicles.length > 0 && !full && (
                    <div className="flex flex-col gap-2 border-t border-admin-gray-100 pt-2 sm:flex-row">
                      <select
                        aria-label={`Assign traveller to ${vehicle.label}`}
                        value={pickedId}
                        onChange={(e) =>
                          setSelectedForVehicle((prev) => ({ ...prev, [vehicle.id]: e.target.value }))
                        }
                        className="min-h-[44px] flex-1 rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                      >
                        <option value="">Select unassigned traveller…</option>
                        {unassignedVehicles.map((u) => (
                          <option key={u.traveler.id} value={u.traveler.id}>
                            {u.traveler.fullName} ({u.pickupPoint})
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!pickedId || busyKey !== null}
                        onClick={() => handleAssignVehicle(pickedId, vehicle.id)}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                      >
                        Assign
                      </button>
                    </div>
                  )}

                  <div className="flex flex-wrap items-center gap-2 border-t border-admin-gray-100 pt-2">
                    <button
                      type="button"
                      onClick={() => void handleCopyPassengerList(vehicle, passengers)}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800"
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {copiedVehicleId === vehicle.id ? 'Copied!' : 'Copy passenger list'}
                      </span>
                    </button>
                    {canManageResources && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditVehicle(vehicle)}
                          aria-label={`Edit ${vehicle.label}`}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-700"
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Edit</span>
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() => handleDeleteVehicle(vehicle)}
                          aria-label={`Delete ${vehicle.label}`}
                          className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-error-container bg-white px-3 text-xs font-semibold text-danger-ink disabled:opacity-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          <span>Delete</span>
                        </button>
                      </>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* Rooms section */}
      <section aria-labelledby="rooms-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BedDouble className="h-5 w-5 text-admin-green-700" aria-hidden="true" />
            <h3 id="rooms-heading" className="font-admin-sans text-lg font-bold text-admin-gray-900">
              Rooms
            </h3>
            <span className="font-mono text-xs text-admin-gray-500 tabular-nums">
              {unassignedRooms.length} unassigned
            </span>
          </div>
          {canManageResources && !roomFormOpen && (
            <button
              type="button"
              onClick={() => {
                resetRoomForm();
                setRoomFormOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Add room</span>
            </button>
          )}
        </div>

        {canManageResources && roomFormOpen && (
          <form onSubmit={handleSaveRoom} className="studio-card flex flex-col gap-3">
            <div className="flex items-center justify-between gap-2">
              <h4 className="font-semibold text-admin-gray-900">
                {editingRoom ? 'Edit room' : 'New room'}
              </h4>
              <button
                type="button"
                aria-label="Close room form"
                onClick={resetRoomForm}
                className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-admin-gray-200 text-admin-gray-600"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Room label</span>
                <input
                  type="text"
                  required
                  maxLength={60}
                  value={rLabel}
                  onChange={(e) => setRLabel(e.target.value)}
                  placeholder="e.g. Cottage 1"
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                <span>Capacity (1–20)</span>
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  value={rCapacity}
                  onChange={(e) => setRCapacity(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900 tabular-nums"
                />
              </label>
              <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800 sm:col-span-2">
                <span>Notes (optional)</span>
                <input
                  type="text"
                  maxLength={500}
                  value={rNotes}
                  onChange={(e) => setRNotes(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>
            </div>
            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="submit"
                disabled={busyKey === 'save-room'}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
              >
                {busyKey === 'save-room' ? 'Saving…' : editingRoom ? 'Save room' : 'Add room'}
              </button>
              <button
                type="button"
                onClick={resetRoomForm}
                className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-700"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {rooms.length === 0 ? (
          <div className="studio-card py-6 text-center text-sm text-admin-gray-600">
            No rooms added for this departure yet.
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            {rooms.map((room) => {
              const occupants = flatTravelers.filter((t) => t.roomId === room.id);
              const full = occupants.length >= room.capacity;
              const pickedId = selectedForRoom[room.id] ?? '';
              return (
                <article
                  key={room.id}
                  className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 shadow-sm"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="break-words font-semibold text-admin-gray-900">{room.label}</h4>
                      {room.notes && <p className="text-xs text-admin-gray-500">{room.notes}</p>}
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2.5 py-0.5 font-mono text-xs font-semibold tabular-nums ${
                        full
                          ? 'bg-warning-container text-warning'
                          : 'bg-admin-gray-100 text-admin-gray-700'
                      }`}
                    >
                      {occupants.length}/{room.capacity} beds
                    </span>
                  </div>

                  {occupants.length === 0 ? (
                    <p className="text-xs text-admin-gray-500">No travellers assigned yet.</p>
                  ) : (
                    <ul className="flex flex-col gap-1.5 border-t border-admin-gray-100 pt-2">
                      {occupants.map((p) => (
                        <li
                          key={p.traveler.id}
                          className="flex items-center justify-between gap-2 rounded-lg bg-admin-gray-50 px-3 py-2 text-sm"
                        >
                          <span className="break-words font-medium text-admin-gray-900">
                            {p.traveler.fullName}
                          </span>
                          {canAssign && (
                            <button
                              type="button"
                              disabled={busyKey !== null}
                              onClick={() => handleAssignRoom(p.traveler.id, null)}
                              className="inline-flex min-h-[44px] shrink-0 items-center rounded-lg border border-admin-gray-200 bg-white px-2.5 text-xs font-semibold text-admin-gray-700 hover:border-admin-gray-400 disabled:opacity-50"
                            >
                              Remove
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}

                  {canAssign && unassignedRooms.length > 0 && !full && (
                    <div className="flex flex-col gap-2 border-t border-admin-gray-100 pt-2 sm:flex-row">
                      <select
                        aria-label={`Assign traveller to ${room.label}`}
                        value={pickedId}
                        onChange={(e) =>
                          setSelectedForRoom((prev) => ({ ...prev, [room.id]: e.target.value }))
                        }
                        className="min-h-[44px] flex-1 rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                      >
                        <option value="">Select unassigned traveller…</option>
                        {unassignedRooms.map((u) => (
                          <option key={u.traveler.id} value={u.traveler.id}>
                            {u.traveler.fullName}
                          </option>
                        ))}
                      </select>
                      <button
                        type="button"
                        disabled={!pickedId || busyKey !== null}
                        onClick={() => handleAssignRoom(pickedId, room.id)}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                      >
                        Assign
                      </button>
                    </div>
                  )}

                  {canManageResources && (
                    <div className="flex flex-wrap items-center gap-2 border-t border-admin-gray-100 pt-2">
                      <button
                        type="button"
                        onClick={() => openEditRoom(room)}
                        aria-label={`Edit ${room.label}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-700"
                      >
                        <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Edit</span>
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleDeleteRoom(room)}
                        aria-label={`Delete ${room.label}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-xl border border-error-container bg-white px-3 text-xs font-semibold text-danger-ink disabled:opacity-50"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Delete</span>
                      </button>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
