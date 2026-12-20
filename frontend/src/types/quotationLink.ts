/** Frozen, customer-safe content of an issued quotation (`app/schemas/quotation_document.py`). */
export interface QuotationDocItem {
  label: string;
  quantity: number;
  unitAmountInr: number;
  amountInr: number;
}

export interface QuotationDocInstalment {
  label: string;
  percent: number;
  amountInr: number;
  dueDate: string | null;
}

export interface QuotationDocOption {
  key: string;
  name: string;
  description: string;
  recommended: boolean;
  items: QuotationDocItem[];
  subtotalInr: number;
  discountInr: number;
  totalInr: number;
  schedule: QuotationDocInstalment[];
}

export interface QuotationDoc {
  reference: string;
  revision: number;
  customerName: string;
  issuedOn: string;
  validUntil: string;
  tripTitle: string;
  tripLocation: string;
  tripDuration: string;
  tripSummary: string;
  coverImageUrl: string | null;
  startDate: string | null;
  endDate: string | null;
  seatCount: number;
  options: QuotationDocOption[];
  note: string;
  itinerary: { day: number; title: string; description: string }[];
  stays: { city: string; nights: number; name: string; category: string; similar: boolean }[];
  similarPropertyNote: string;
  inclusions: string[];
  exclusions: string[];
  pickupPoints: { name: string; time: string; location: string | null }[];
  terms: string[];
  cancellation: { intro: string; paragraphs: string[]; items: string[] } | null;
  company: { name: string; email: string | null; phones: string[]; whatsappUrl: string | null };
}

export type QuotationLinkState = 'OPEN' | 'EXPIRED' | 'ACCEPTED' | 'DECLINED' | 'UPDATING';

export interface QuotationLinkResponse {
  state: QuotationLinkState;
  document: QuotationDoc;
  acceptedOptionKey: string | null;
  acceptedAt: string | null;
  changeRequestedAt: string | null;
}
