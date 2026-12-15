import type { CustomerSummary } from "./operations-read.repository.port.js";

export interface CustomerFilter {
  merchantId: string;
  allowPhone: boolean;
  sort: "name" | "email" | "lastSeen";
  dir: "asc" | "desc";
  term: string;
  from?: Date;
  until?: Date;
  id?: string;
}
export type CustomerPageRequest = CustomerFilter & {
  offset: number;
  limit: number;
};
export type DirectoryRow = CustomerSummary & { buyerId: string | null };
export type DirectoryPage = { total: number; rows: DirectoryRow[] };
export interface CustomerDirectory {
  page(input: CustomerPageRequest): Promise<DirectoryPage>;
  exportRows(
    input: CustomerFilter,
    write: (rows: DirectoryRow[]) => Promise<void>
  ): Promise<void>;
}
