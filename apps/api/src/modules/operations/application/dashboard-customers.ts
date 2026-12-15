import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from "@nestjs/common";
import type { TenantPrincipal } from "../../../shared/auth/tenant-principal.js";
import type {
  OperationsReadRepository,
  CustomerSummary,
} from "../domain/ports/operations-read.repository.port.js";
import type {
  CustomerDirectory,
  CustomerFilter,
  DirectoryRow,
} from "../domain/ports/customer-directory.js";

type Query = Record<string, unknown>;
function filter(user: TenantPrincipal, query: Query): CustomerFilter {
  if (
    user.kind !== "human" ||
    !user.tenantId ||
    !["owner", "admin", "staff"].includes(user.role)
  )
    throw new ForbiddenException("human_session_required");
  const { term = "", sort = "lastSeen", dir = "desc", period = "all" } = query;
  if (
    Object.keys(query).some(
      (k) => !["term", "sort", "dir", "period", "page"].includes(k)
    ) ||
    typeof term !== "string" ||
    term.length > 160 ||
    (sort !== "lastSeen" && sort !== "name" && sort !== "email") ||
    (dir !== "asc" && dir !== "desc") ||
    (period !== "all" && period !== "7d" && period !== "30d")
  )
    throw new BadRequestException("invalid_customer_query");
  return {
    merchantId: user.tenantId,
    allowPhone: true,
    term: term.trim(),
    sort,
    dir,
    ...(period === "all"
      ? {}
      : { from: new Date(Date.now() - (period === "7d" ? 7 : 30) * 86400000) }),
  };
}

function summary({
  id,
  profile,
  firstSeenAt,
  lastSeenAt,
}: DirectoryRow): CustomerSummary {
  return { id, profile, firstSeenAt, lastSeenAt };
}

export class DashboardCustomers {
  constructor(
    private readonly directory: CustomerDirectory,
    private readonly orders: Pick<OperationsReadRepository, "getCustomer">
  ) {}
  async list(user: TenantPrincipal, query: Query) {
    const scope = filter(user, query);
    const { page = "1" } = query;
    if (typeof page !== "string" || !/^[1-9]\d{0,7}$/.test(page))
      throw new BadRequestException("invalid_customer_query");
    const limit = 10;
    const result = await this.directory.page({
      ...scope,
      limit,
      offset: (Number(page) - 1) * limit,
    });
    return { data: result.rows.map(summary), total: result.total };
  }
  async detail(user: TenantPrincipal, id: string) {
    const scope = filter(user, {});
    if (!/^[a-f0-9]{64}$/.test(id))
      throw new NotFoundException("customer_not_found");
    const {
      rows: [row],
    } = await this.directory.page({ ...scope, id, limit: 1, offset: 0 });
    if (!row) throw new NotFoundException("customer_not_found");
    const buyer = row.buyerId
      ? await this.orders.getCustomer(scope.merchantId, row.buyerId)
      : null;
    return { ...summary(row), purchaseHistory: buyer?.purchaseHistory ?? [] };
  }
  async export(
    user: TenantPrincipal,
    query: Query,
    write: (rows: CustomerSummary[]) => Promise<void>
  ) {
    return this.directory.exportRows(filter(user, query), (rows) =>
      write(rows.map(summary))
    );
  }
}
