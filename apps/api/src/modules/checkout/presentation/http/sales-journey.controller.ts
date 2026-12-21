import { BadRequestException, Controller, Get, Param, Query, Req, UseGuards } from "@nestjs/common";
import { currentTenantPrincipal, type TenantPrincipalRequest } from "../../../../shared/auth/tenant-principal.js";
import { AuthGuard } from "../../../auth/presentation/auth.guard.js";
import { MerchantOwnershipGuard } from "../../../auth/presentation/merchant-ownership.guard.js";
import { StaffReadable } from "../../../auth/presentation/staff-readable.decorator.js";
import { StaffReadableGuard } from "../../../auth/presentation/staff-readable.guard.js";
import { RequireTenantRoles } from "../../../auth/presentation/tenant-role.decorator.js";
import { ProductAnalyticsGuard } from "../../application/service-overview-routing.js";
import { ListActiveJourneysUseCase } from "../../application/use-cases/list-active-journeys.use-case.js";
import { GetSalesJourneyFunnelUseCase } from "../../application/use-cases/get-sales-journey-funnel.use-case.js";

function mediaAccess(request: TenantPrincipalRequest) {
  const principal = currentTenantPrincipal(request);
  return principal.kind === "human" && (principal.role === "owner" || principal.role === "admin");
}

const originKeys = ["channel", "campaignId", "adId"];
function validateQuery(query: Record<string, string>, allowed: string[]) {
  for (const [key, value] of Object.entries(query)) {
    if (!allowed.includes(key) || typeof value !== "string" || !value.trim() || value.length > 160) {
      throw new BadRequestException("journey_query");
    }
  }
}

function choice<T extends string>(value: string | undefined, options: readonly T[], fallback: T): T {
  if (value === undefined) return fallback;
  const found = options.find(item => item === value);
  if (!found) throw new BadRequestException("journey_query");
  return found;
}

function origin(query: Record<string, string>) {
  return {
    channel: choice(query.channel, ["all", "storefront", "whatsapp"], "all"),
    campaignId: query.campaignId, adId: query.adId,
  };
}

@Controller("checkout/funnel/:merchantId/journeys")
@StaffReadable()
@RequireTenantRoles("owner", "admin", "staff")
@UseGuards(AuthGuard, MerchantOwnershipGuard, StaffReadableGuard, ProductAnalyticsGuard)
export class SalesJourneyController {
  constructor(private readonly funnel: GetSalesJourneyFunnelUseCase, private readonly active: ListActiveJourneysUseCase) {}

  @Get("sessions")
  sessions(@Param("merchantId") merchantId: string, @Req() request: TenantPrincipalRequest,
    @Query() query: Record<string, string>) {
    validateQuery(query, [...originKeys, "page", "pageSize"]);
    const positive = (value?: string) => {
      if (value === undefined) return undefined;
      if (!/^[1-9]\d*$/.test(value)) throw new BadRequestException("journey_page");
      return Number(value);
    };
    return this.active.execute(merchantId, {
      ...origin(query), page: positive(query.page), pageSize: positive(query.pageSize),
    }, mediaAccess(request));
  }

  @Get()
  report(@Param("merchantId") merchantId: string, @Req() request: TenantPrincipalRequest,
    @Query() query: Record<string, string>) {
    validateQuery(query, [...originKeys, "period", "from", "to", "breakdown", "compare"]);
    return this.funnel.execute(merchantId, {
      ...origin(query),
      period: choice(query.period, ["today", "7d", "30d", "90d"] as const, "7d"),
      from: query.from, to: query.to,
      breakdown: choice(query.breakdown, ["none", "device", "buyer_type", "payment_method"] as const, "none"),
      compare: choice(query.compare, ["true", "false"], "false") === "true",
    }, mediaAccess(request));
  }
}
