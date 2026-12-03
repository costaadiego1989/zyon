import { CHAT_COMPLETION_PORT } from "../support/domain/ports/chat-completion.port.js";
import { OpenAIChatAdapter } from "../support/infrastructure/openai-chat.adapter.js";
import { Module } from "@nestjs/common";
import { ExperimentMeasurementService } from "./application/experiment-measurement.service.js";
import { ExperimentMeasurementController } from "./presentation/http/experiment-measurement.controller.js";
import { ExperimentActivationService } from "./application/experiment-activation.service.js";
import { PromptPreparationReviewService } from "./application/prompt-preparation-review.service.js";
import { ExperimentActivationController } from "./presentation/http/experiment-activation.controller.js";
import type { PrismaClient } from "@prisma/client";
import { PersistenceModule, PRISMA_CLIENT } from "../../shared/persistence/persistence.module.js";
import { RedisModule } from "../../shared/cache/redis.module.js";
import { MessagingModule } from "../../shared/messaging/messaging.module.js";
import { IntegrationsModule } from "../integrations/integrations.module.js";
import { EXPERIMENT_REPOSITORY_PORT } from "./domain/ports/experiment-repository.port.js";
import { PrismaExperimentRepository } from "./infrastructure/repositories/prisma-experiment.repository.js";
import { ExperimentRouterService } from "./domain/services/experiment-router.service.js";
import { SignificanceCalculator } from "./domain/services/significance-calculator.service.js";
import { ExperimentsController } from "./presentation/http/experiments.controller.js";
import { ExperimentsDashboardController } from "./presentation/http/experiments-dashboard.controller.js";
import { CreateExperimentUseCase } from "./application/use-cases/create-experiment.use-case.js";
import { GetExperimentUseCase } from "./application/use-cases/get-experiment.use-case.js";
import { ListExperimentsUseCase } from "./application/use-cases/list-experiments.use-case.js";
import { UpdateExperimentUseCase } from "./application/use-cases/update-experiment.use-case.js";
import { StartExperimentUseCase } from "./application/use-cases/start-experiment.use-case.js";
import { StopExperimentUseCase } from "./application/use-cases/stop-experiment.use-case.js";
import { ArchiveExperimentUseCase } from "./application/use-cases/archive-experiment.use-case.js";
import { AssignVariantToSessionUseCase } from "./application/use-cases/assign-variant-to-session.use-case.js";
import { RecordExperimentResultUseCase } from "./application/use-cases/record-experiment-result.use-case.js";
import { RecordFunnelEventUseCase } from "./application/use-cases/record-funnel-event.use-case.js";
import { GetExperimentResultsUseCase } from "./application/use-cases/get-experiment-results.use-case.js";
import { PromoteWinnerUseCase } from "./application/use-cases/promote-winner.use-case.js";
import { ExpireSessionsScheduler, ExpireSessionsWorker } from "./infrastructure/jobs/expire-sessions.job.js";
import { AutoPromoteScheduler, AutoPromoteWorker } from "./infrastructure/jobs/auto-promote.job.js";
import { BillingPlanMeteringService, PlanLimitGuard } from "../payment/domain/billing-plan-guard.js";

@Module({
  imports: [PersistenceModule, RedisModule, MessagingModule, IntegrationsModule],
  controllers: [ExperimentsController, ExperimentsDashboardController, ExperimentMeasurementController, ExperimentActivationController],
  providers: [
    ExperimentMeasurementService,
    ExperimentActivationService,
    PromptPreparationReviewService,
    { provide: CHAT_COMPLETION_PORT, useClass: OpenAIChatAdapter },
    SignificanceCalculator,
    ExperimentRouterService,
    BillingPlanMeteringService,
    PlanLimitGuard,
    {
      provide: EXPERIMENT_REPOSITORY_PORT,
      useFactory: (prisma: PrismaClient) => new PrismaExperimentRepository(prisma),
      inject: [PRISMA_CLIENT],
    },
    CreateExperimentUseCase,
    GetExperimentUseCase,
    ListExperimentsUseCase,
    UpdateExperimentUseCase,
    StartExperimentUseCase,
    StopExperimentUseCase,
    ArchiveExperimentUseCase,
    AssignVariantToSessionUseCase,
    RecordExperimentResultUseCase,
    RecordFunnelEventUseCase,
    GetExperimentResultsUseCase,
    PromoteWinnerUseCase,
    // Background jobs: expire sessions (1h) + auto-promote (6h)
    ExpireSessionsScheduler,
    ExpireSessionsWorker,
    AutoPromoteScheduler,
    AutoPromoteWorker,
  ],
  exports: [
    ExperimentMeasurementService,
    EXPERIMENT_REPOSITORY_PORT,
    ExperimentRouterService,
    SignificanceCalculator,
    CreateExperimentUseCase,
    GetExperimentUseCase,
    ListExperimentsUseCase,
    UpdateExperimentUseCase,
    StartExperimentUseCase,
    StopExperimentUseCase,
    ArchiveExperimentUseCase,
    AssignVariantToSessionUseCase,
    RecordExperimentResultUseCase,
    RecordFunnelEventUseCase,
    GetExperimentResultsUseCase,
    PromoteWinnerUseCase,
  ],
})
export class ExperimentsModule {}
