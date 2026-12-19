import type { DepartureDetailResponse, DepartureTravelerRow } from '../types/departures';
import type { BatchVehicle } from '../types/fieldOps';

export interface FlatTraveler {
  traveler: DepartureTravelerRow;
  bookingRef: string;
  leadName: string;
  leadPhone: string;
  pickupPoint: string;
  vehicleId: string | null;
  roomId: string | null;
}

export function buildVehiclePassengerListText(
  vehicle: BatchVehicle,
  passengers: FlatTraveler[],
  departure: DepartureDetailResponse,
): string {
  const lines: string[] = [];
  lines.push(`${departure.tripTitle} · ${departure.batchCode}`);
  lines.push(
    `Vehicle: ${vehicle.label}${vehicle.registration ? ` (${vehicle.registration})` : ''}`,
  );
  if (vehicle.driverName || vehicle.driverPhone) {
    lines.push(
      `Driver: ${[vehicle.driverName, vehicle.driverPhone].filter(Boolean).join(' · ')}`,
    );
  }
  lines.push(
    `Passengers: ${passengers.length}${vehicle.capacity != null ? `/${vehicle.capacity}` : ''}`,
  );
  lines.push('');
  if (passengers.length === 0) {
    lines.push('No passengers assigned yet.');
  } else {
    passengers.forEach((p, idx) => {
      const phone = p.traveler.phone || p.leadPhone;
      lines.push(
        `${idx + 1}. ${p.traveler.fullName} — ${p.pickupPoint}${phone ? ` (${phone})` : ''}`,
      );
    });
  }
  return lines.join('\n');
}

/**
 * Extract a booking reference from a scanned QR payload.
 * BookingPassCard encodes JSON `{ ref, batch, seats, status }`, while typed input
 * or links may be a bare reference or a booking-pass URL.
 */
export function normalizeScannedCode(raw: string): string {
  const trimmed = raw.trim();
  if (trimmed.startsWith('{')) {
    try {
      const parsed = JSON.parse(trimmed) as { ref?: unknown };
      if (typeof parsed.ref === 'string' && parsed.ref.trim()) {
        return parsed.ref.trim();
      }
    } catch {
      // Fall through to raw string so the backend validates it.
    }
  }
  return trimmed;
}
