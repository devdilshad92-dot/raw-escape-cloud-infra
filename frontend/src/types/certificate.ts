/** Public proof that a trek completion certificate is genuine (no contact details). */
export interface CertificateVerification {
  code: string;
  travelerName: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  durationLabel: string;
  maxAltitudeM: number | null;
  issuedAt: string;
}
