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
  if (!query || typeof query !== "object" || Array.isArray(query))
    throw new BadRequestException("invalid_customer_query");
  const { term = "", sort = "lastSeen", dir = "desc", period = "all" } = query;
  function boundary(value: unknown, end = false) {
    if (value === undefined || value === "") return undefined;
    if (typeof value !== "string" || !/^\d{4}-\d\d-\d\d$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0,10) !== value)
      throw new BadRequestException("invalid_customer_query");
    return new Date(Date.parse(value + "T00:00:00-03:00") + (end ? 86400000 : 0));
  }
  const from = boundary(query.from);
  const until = boundary(query.to, true);
  if (
    Object.keys(query).some(
      (k) => !["term", "sort", "dir", "period", "page", "pageSize", "from", "to"].includes(k)
    ) ||
    (from && until && from >= until) ||
    ((from || until) && period !== "all") ||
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
      ? { from, until }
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
    const { pageSize = "10" } = query;
    if (typeof pageSize !== "string" || !["10", "20", "50"].includes(pageSize))
      throw new BadRequestException("invalid_customer_query");
    const limit = Number(pageSize);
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
