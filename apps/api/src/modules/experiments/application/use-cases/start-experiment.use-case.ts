import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { PromptPreparationReviewService } from "../prompt-preparation-review.service.js";
import { digest } from "../../domain/services/measurement-plan.js";
import {
  EXPERIMENT_REPOSITORY_PORT,
  type ExperimentRepositoryPort,
} from "../../domain/ports/experiment-repository.port.js";
import { OUTBOX_REPOSITORY, type OutboxRepository } from "../../../../shared/messaging/ports/outbox.repository.port.js";
import { createExperimentEventEnvelope } from "../../domain/events/experiment-domain-event.js";

export interface StartExperimentInput {
  merchant_id: string;
  experiment_id: string;
}

@Injectable()
export class StartExperimentUseCase {
  private readonly logger = new Logger(StartExperimentUseCase.name);

  constructor(
    @Inject(EXPERIMENT_REPOSITORY_PORT) private readonly repository: ExperimentRepositoryPort,
    @Inject(OUTBOX_REPOSITORY) private readonly outbox: OutboxRepository,
    @Optional() @Inject(PromptPreparationReviewService) private readonly reviewer?: Pick<PromptPreparationReviewService, "prepare" | "assertCurrent">,
  ) {}

  async execute(input: StartExperimentInput): Promise<void> {
    input = structuredClone(input);
    const experiment = await this.repository.findById(input.experiment_id, input.merchant_id);
    if (!experiment) {
      throw new Error("EXPERIMENT_NOT_FOUND");
    }

    const updated = experiment.start();
    if (!this.reviewer) throw new Error("EXPERIMENT_SEMANTIC_REVIEW_REQUIRED");
    const receipt = await this.reviewer.prepare(input.merchant_id, experiment.id, experiment.snapshot());
    const current = await this.repository.findById(input.experiment_id, input.merchant_id);
    if (!current || digest(current.snapshot()) !== digest(experiment.snapshot())) throw new Error("EXPERIMENT_REVIEW_STALE");
    await this.reviewer.assertCurrent(receipt, input.merchant_id, experiment.id, experiment.snapshot());
    await this.repository.save(updated);

    // Emit event
    const event = createExperimentEventEnvelope({
      eventType: "experiment.started",
      merchantId: input.merchant_id,
      payload: {
        experiment_id: experiment.id,
        name: experiment.name,
        variant_count: experiment.variants.length,
      },
    });
    await this.outbox.appendOutbox(event);

    this.logger.debug(`Started experiment ${input.experiment_id}`);
  }
}
