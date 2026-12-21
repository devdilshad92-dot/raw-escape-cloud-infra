export type BrochureDownloadSource =
  | 'featured'
  | 'alternative'
  | 'expanded'
  | 'selector'
  | 'direct';

export interface BrochureEditionStat {
  edition: string;
  label: string | null;
  downloads: number;
  share: number;
}

export interface BrochureTripStat {
  tripId: string;
  title: string;
  slug: string;
  downloads: number;
}

export interface BrochureSourceStat {
  source: string;
  downloads: number;
}

export interface BrochureDailyStat {
  day: string;
  downloads: number;
}

export interface BrochureAnalyticsResponse {
  dateFrom: string;
  dateTo: string;
  total: number;
  previousTotal: number;
  byEdition: BrochureEditionStat[];
  byTrip: BrochureTripStat[];
  bySource: BrochureSourceStat[];
  daily: BrochureDailyStat[];
  measurement: string;
}

export interface BrochureAnalyticsParams {
  dateFrom?: string;
  dateTo?: string;
  tripId?: string;
  edition?: string;
}
