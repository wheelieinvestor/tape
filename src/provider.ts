export type Scalar = string | number | boolean | null;
export type Row = Record<string, Scalar>;
export type ProviderRequest = {
  resource: string;
  params: Record<string, string>;
  limit: number;
  run: boolean;
  maxCost?: number;
  maxPages?: number;
  signal?: AbortSignal;
};
export type DataTable = {
  title: string;
  source: string;
  rows: Row[];
  x?: string;
  y?: string[];
  chart?: string;
  units?: Record<string, string>;
  notes?: string[];
  meta?: Row;
};
export type DataEntry = {
  id: string;
  title: string;
  group: string;
  description: string;
  keywords?: string;
  example: string;
  fields?: string[];
  chart?: string;
};
