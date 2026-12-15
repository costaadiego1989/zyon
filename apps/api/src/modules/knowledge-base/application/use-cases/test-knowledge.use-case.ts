import {
  BadRequestException,
  ServiceUnavailableException,
  Logger,
} from "@nestjs/common";
import type { QueryKnowledgeUseCase } from "./query-knowledge.use-case.js";
import type { TestQuotaPort } from "../../domain/ports/test-quota.port.js";
export interface TestAnswerPort {
  select(
    merchantId: string,
    requestId: string,
    question: string,
    passages: string[],
    start: () => Promise<void>
  ): Promise<number[]>;
}
export class TestKnowledgeUseCase {
  private readonly logger = new Logger(TestKnowledgeUseCase.name);
  constructor(
    private readonly quota: TestQuotaPort,
    private readonly query: Pick<QueryKnowledgeUseCase, "execute">,
    private readonly model: TestAnswerPort
  ) {}
  status(merchantId: string) {
    return this.quota.status(merchantId);
  }
  async execute(
    merchantId: string,
    input: { question: string; requestId: string }
  ) {
    const question =
      typeof input?.question === "string" ? input.question.trim() : "";
    if (
      !question ||
      question.length > 500 ||
      typeof input?.requestId !== "string" ||
      !/^[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i.test(
        input.requestId
      )
    )
      throw new BadRequestException("knowledge_question_invalid");
    const admission = await this.quota.reserve(merchantId, input.requestId);
    if (admission.status !== "reserved")
      return {
        status: admission.status,
        quota: admission.quota,
        sources: [],
        answer: null,
      };
    const { slot } = admission;
    let started = false;
    const before = Date.now();
    try {
      const result = await this.query.execute({
        merchantId,
        queryText: question,
        limit: 5,
      });
      if (result.status === "unavailable") throw Error("knowledge_unavailable");
      const passages =
        result.status === "ready"
          ? (result.evidence ?? [])
              .filter(
                (e) =>
                  e.provenance.merchantId === merchantId &&
                  e.provenance.publicationState === "published" &&
                  e.content.trim()
              )
              .slice(0, 5)
          : [];
      if (!passages.length) {
        await this.quota.transition(slot, "released");
        return {
          status: "insufficient",
          answer: null,
          sources: [],
          quota: await this.quota.status(merchantId),
        };
      }
      const texts = passages.map((e) => e.content.slice(0, 1200));
      const indexes = await this.model.select(
        merchantId,
        input.requestId,
        question,
        texts,
        async () => {
          await this.quota.transition(slot, "started");
          started = true;
        }
      );
      if (!started) throw Error("knowledge_admission_required");
      const selected = [...new Set(indexes)]
        .filter((i) => Number.isInteger(i) && i >= 0 && i < texts.length)
        .slice(0, 3);
      const sources = selected.map((i) => ({
        type: passages[i].provenance.sourceType,
        id: passages[i].provenance.sourceId,
      }));
      const answer = selected.map((i) => texts[i]).join("\n\n");
      await this.quota.transition(slot, "completed");
      this.logger.log({
        event: "knowledge_test",
        outcome: answer ? "answered" : "insufficient",
        durationMs: Date.now() - before,
      });
      return {
        status: answer ? "answered" : "insufficient",
        answer: answer || null,
        sources,
        quota: await this.quota.status(merchantId),
      };
    } catch {
      await this.quota
        .transition(slot, started ? "unknown" : "released")
        .catch(() => this.logger.error("knowledge_test_transition_failed"));
      this.logger.warn({
        event: "knowledge_test",
        outcome: started ? "unknown" : "released",
        durationMs: Date.now() - before,
      });
      throw new ServiceUnavailableException(
        started ? "knowledge_result_unknown" : "knowledge_unavailable"
      );
    }
  }
}
