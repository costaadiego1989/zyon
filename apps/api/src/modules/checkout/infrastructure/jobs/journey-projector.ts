import { Inject, Injectable, type OnModuleInit } from "@nestjs/common";
import type { PrismaClient } from "@prisma/client";
import { DOMAIN_EVENT_BUS, type DomainEventBus } from "../../../../shared/events/domain-event-bus.port.js";
import { PRISMA_CLIENT } from "../../../../shared/persistence/persistence.module.js";
import { projectJourneyBatch } from "../../application/services/project-journey-batch.js";

@Injectable()
export class JourneyProjector implements OnModuleInit {
  constructor(
    @Inject(PRISMA_CLIENT) private readonly db: PrismaClient,
    @Inject(DOMAIN_EVENT_BUS) private readonly bus: DomainEventBus
  ) {}

  onModuleInit(): void {
    this.bus.subscribe("checkout.journey.recorded", event => this.apply(event.merchantId), "checkout.JourneyProjector");
  }

  async apply(merchantId: string): Promise<void> {
    await this.db.$transaction(tx => projectJourneyBatch(tx, merchantId));
  }
}
