import {
  Body,
  Controller,
  Inject,
  Post,
  Req,
  Res,
  UseGuards,
} from "@nestjs/common";
import { once } from "node:events";
import type { Response } from "express";
import {
  currentTenantPrincipal,
  type TenantPrincipalRequest,
} from "../../../../shared/auth/tenant-principal.js";
import { RequireTenantAccess } from "../../../integrations/presentation/http/tenant-access.decorator.js";
import { TenantAccessGuard } from "../../../integrations/presentation/http/tenant-access.guard.js";
import { TenantCredentialGuard } from "../../../integrations/presentation/http/tenant-credential.guard.js";
import { DashboardCustomers } from "../../application/dashboard-customers.js";

function cell(value: unknown) {
  const text = typeof value === "string" ? value : "";
  return (
    '"' +
    (/^[=+@-]/.test(text.trimStart()) ? "'" : "") +
    text.replaceAll('"', '""') +
    '"'
  );
}

@UseGuards(TenantCredentialGuard, TenantAccessGuard)
@RequireTenantAccess({
  humanOnly: true,
  humanRoles: ["owner", "admin", "staff"],
})
@Controller("dashboard/customers")
export class CustomerExportController {
  constructor(
    @Inject(DashboardCustomers) private readonly customers: DashboardCustomers
  ) {}
  @Post("export")
  async download(
    @Req() request: TenantPrincipalRequest,
    @Body() query: Record<string, unknown>,
    @Res() response: Response
  ) {
    let header =
      "\uFEFFNome,E-mail,Telefone,Primeira visita,Última atividade\r\n";
    try {
      await this.customers.export(
        currentTenantPrincipal(request),
        query,
        async (rows) => {
          if (response.destroyed) throw Error("customer_export_closed");
          if (header)
            response
              .status(200)
              .set({
                "Content-Type": "text/csv; charset=utf-8",
                "Cache-Control": "private, no-store",
                "Content-Disposition": 'attachment; filename="clientes.csv"',
              });
          const csv = rows
            .map(
              ({ profile, firstSeenAt, lastSeenAt }) =>
                [
                  profile.full_name,
                  profile.email,
                  profile.phone,
                  firstSeenAt,
                  lastSeenAt,
                ]
                  .map(cell)
                  .join(",") + "\r\n"
            )
            .join("");
          if (!response.write(header + csv)) {
            const abort = new AbortController();
            const cancel = () => abort.abort();
            response.once("close", cancel);
            try {
              await once(response, "drain", { signal: abort.signal });
            } finally {
              response.off("close", cancel);
            }
          }
          header = "";
        }
      );
      response.end();
    } catch (error) {
      if (!response.headersSent) throw error;
      response.destroy();
    }
  }
}
