/** The published waiver a signer reads. */
export interface WaiverText {
  id: string;
  version: number;
  title: string;
  body: string;
  guardianStatement: string;
}

export interface WaiverVersion extends Omit<WaiverText, 'version'> {
  version: number | null;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  publishedAt: string | null;
  signatureCount: number;
}

export interface WaiverTraveler {
  travelerId: string;
  fullName: string;
  signed: boolean;
  signedAt: string | null;
  /** They signed, then their name or age changed. */
  needsNewSignature: boolean;
  /** Null when neither the date of birth nor the age is known. */
  isMinor: boolean | null;
}

export interface BookingWaivers {
  /** Null while no waiver is published; nobody has to sign then. */
  waiver: WaiverText | null;
  canSign: boolean;
  unnamedSeats: number;
  travelers: WaiverTraveler[];
}

export interface WaiverSignInput {
  waiverId: string;
  agreed: true;
  signerName: string;
  signatureKind: 'DRAWN' | 'TYPED';
  /** Lines as flat [x, y, x, y, ...] on a 1000 x 400 canvas. */
  strokes: number[][];
  dateOfBirth: string | null;
  guardianRelationship: string | null;
  guardianPhone: string | null;
}

export interface WaiverDraftInput {
  title: string;
  body: string;
  guardianStatement: string;
}
