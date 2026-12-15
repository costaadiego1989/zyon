import type { PrismaClient } from "@prisma/client";
import type {
  CustomerDirectory,
  CustomerPageRequest,
  CustomerFilter,
  DirectoryRow,
} from "../domain/ports/customer-directory.js";
import { customerPage } from "./customer-page.js";

export class PrismaCustomerDirectory implements CustomerDirectory {
  constructor(private readonly db: PrismaClient) {}
  page(input: CustomerPageRequest) {
    return customerPage(this.db, input);
  }

  exportRows(
    input: CustomerFilter,
    write: (rows: DirectoryRow[]) => Promise<void>
  ) {
    return this.db.$transaction(
      async (tx) => {
        const limit = 500;
        for (let offset = 0; ; offset += limit) {
          const { rows, total } = await customerPage(tx, {
            ...input,
            limit,
            offset,
          });
          await write(rows);
          if (offset + rows.length >= total) break;
        }
      },
      { isolationLevel: "RepeatableRead", timeout: 60000 }
    );
  }
}
