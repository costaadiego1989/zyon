import { Inject, Injectable, Logger, Optional } from "@nestjs/common";
import { PromptPreparationReviewService } from "../prompt-preparation-review.service.js";
import {
  EXPERIMENT_REPOSITORY_PORT,
  type ExperimentRepositoryPort,
} from "../../domain/ports/experiment-repository.port.js";
import { OUTBOX_REPOSITORY, type OutboxRepository } from "../../../../shared/messaging/ports/outbox.repository.port.js";
import { PromptExperimentEntity } from "../../domain/entities/prompt-experiment.entity.js";
import { createExperimentEventEnvelope } from "../../domain/events/experiment-domain-event.js";

export interface CreateExperimentInput {
  merchant_id: string;
  name: string;
  description?: string;
  variants: Array<{
    name: string;
    system_prompt: string;
    weight: number;
    is_control: boolean;
    applied_rule_id?: string;
  }>;
}

export interface CreateExperimentOutput {
  experiment_id: string;
  status: string;
}

@Injectable()
export class CreateExperimentUseCase {
  private readonly logger = new Logger(CreateExperimentUseCase.name);

  constructor(
    @Inject(EXPERIMENT_REPOSITORY_PORT) private readonly repository: ExperimentRepositoryPort,
    @Inject(OUTBOX_REPOSITORY) private readonly outbox: OutboxRepository,
    @Optional() @Inject(PromptPreparationReviewService) private readonly reviewer?: Pick<PromptPreparationReviewService, "prepare" | "assertCurrent">,
  ) {}

  async execute(input: CreateExperimentInput): Promise<CreateExperimentOutput> {
    input = structuredClone(input);
    // Check if merchant already has a running experiment
    const running = await this.repository.findRunning(input.merchant_id);
    if (running) {
      throw new Error("MERCHANT_ALREADY_HAS_RUNNING_EXPERIMENT");
    }

    // Create entity with validations
    const experiment = PromptExperimentEntity.create({
      merchant_id: input.merchant_id,
      name: input.name,
      description: input.description,
      variants: input.variants,
    });

    if (!this.reviewer) throw new Error("EXPERIMENT_SEMANTIC_REVIEW_REQUIRED");
    const prepared = experiment.snapshot();
    const receipt = await this.reviewer.prepare(input.merchant_id, experiment.id, prepared);
    await this.reviewer.assertCurrent(receipt, input.merchant_id, experiment.id, experiment.snapshot());
    // Save
    await this.repository.save(experiment);

    // Emit event
    const event = createExperimentEventEnvelope({
      eventType: "experiment.created",
      merchantId: input.merchant_id,
      payload: {
        experiment_id: experiment.id,
        name: experiment.name,
        variant_count: experiment.variants.length,
      },
    });
    await this.outbox.appendOutbox(event);

    this.logger.debug(`Created experiment ${experiment.id} for merchant ${input.merchant_id}`);

    return {
      experiment_id: experiment.id,
      status: experiment.status,
    };
  }
}
