import test from "node:test";
import assert from "node:assert/strict";
import { PromptExperimentEntity } from "./domain/entities/prompt-experiment.entity.js";
import { PrismaExperimentRepository } from "./infrastructure/repositories/prisma-experiment.repository.js";

test("ZQA19 edit loses to concurrent activation and cannot reset running results", async () => {
  const draft = PromptExperimentEntity.create({ merchant_id: "m", name: "Test", variants: [
    { name: "A", system_prompt: "A", weight: 50, is_control: true },
    { name: "B", system_prompt: "B", weight: 50, is_control: false },
  ] });
  const edited = draft.update({ name: "Edited" });
  assert.equal(edited.snapshot().name, "Edited");
  const repo = new PrismaExperimentRepository({
    $transaction: (work: (tx: unknown) => Promise<void>) => work({
      $queryRaw: async () => [{ id: draft.id, merchant_id: "m", status: "running" }],
    }),
  } as never);
  await assert.rejects(repo.save(edited), /EXPERIMENT_STATE_CHANGED/);
});
