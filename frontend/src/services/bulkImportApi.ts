import { adminRequest } from './adminCmsApi';

export interface BulkImportRowPayload {
  rowNumber: number;
  leadName: string;
  phone: string;
  email: string;
  seats: number;
  pickupPoint: string;
  amountPaidInr: number;
  paymentMethod: 'UPI_DIRECT' | 'BANK_TRANSFER' | 'CASH';
  notes: string;
  travellerNames: string[];
}

export interface BulkImportRowError {
  field: string;
  message: string;
}

export interface BulkImportPreviewRow {
  rowNumber: number;
  leadName: string;
  phone: string;
  email: string;
  seats: number;
  pickupPoint: string;
  amountPaidInr: number;
  paymentMethod: string;
  notes: string;
  travellerNames: string[];
  errors: BulkImportRowError[];
  warnings: string[];
}

export interface BulkImportPreview {
  batchId: string;
  batchCode: string;
  batchStatus: string;
  batchOpen: boolean;
  totalRows: number;
  validRows: number;
  errorRows: number;
  totalSeats: number;
  seatsLeft: number;
  fitsCapacity: boolean;
  hasWarnings: boolean;
  contentHash: string;
  rows: BulkImportPreviewRow[];
}

export interface BulkImportCommitBody {
  batchId: string;
  contentHash: string;
  rows: BulkImportRowPayload[];
  confirmDuplicates: boolean;
}

export interface BulkImportCreatedItem {
  rowNumber: number;
  bookingId: string;
  publicReference: string;
  seatCount: number;
}

export interface BulkImportResult {
  replayed: boolean;
  created: BulkImportCreatedItem[];
  totalSeats: number;
}

export interface RosterParseError {
  rowNumber: number;
  message: string;
}

export interface RosterParseResponse {
  names: string[];
  errors: RosterParseError[];
}

export async function previewImport(
  token: string,
  batchId: string,
  file: File,
): Promise<BulkImportPreview> {
  const form = new FormData();
  form.append('batch_id', batchId);
  form.append('file', file);
  const res = await adminRequest(
    '/api/admin/bookings/import/preview',
    token,
    { method: 'POST', body: form },
    'Could not preview this file.',
  );
  return (await res.json()) as BulkImportPreview;
}

export async function commitImport(
  token: string,
  body: BulkImportCommitBody,
): Promise<BulkImportResult> {
  const res = await adminRequest(
    '/api/admin/bookings/import/commit',
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not create bookings from this file.',
  );
  return (await res.json()) as BulkImportResult;
}

export async function parseRosterFile(
  token: string,
  file: File,
): Promise<RosterParseResponse> {
  const form = new FormData();
  form.append('file', file);
  const res = await adminRequest(
    '/api/admin/imports/roster-parse',
    token,
    { method: 'POST', body: form },
    'Could not read this roster file.',
  );
  return (await res.json()) as RosterParseResponse;
}
