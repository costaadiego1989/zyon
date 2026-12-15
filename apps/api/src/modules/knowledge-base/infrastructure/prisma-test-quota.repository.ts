import type { Prisma, PrismaClient } from "@prisma/client";
import type {
  TestQuotaPort,
  TestSlot,
  Admission,
} from "../domain/ports/test-quota.port.js";

const limit = 20;
export class PrismaTestQuotaRepository implements TestQuotaPort {
  constructor(
    private readonly db: PrismaClient,
    private readonly clock = () => new Date()
  ) {}
  private async read(db: Prisma.TransactionClient, merchantId: string) {
    const day = new Intl.DateTimeFormat("sv-SE", {
      timeZone: "America/Sao_Paulo",
    }).format(this.clock());
    const cycle = day.slice(0, 7) + "-01";
    const [year, month] = cycle.split("-").map(Number);
    const rows = await db.$queryRaw<
      { slot: number; id: string }[]
    >`SELECT slot,request_id::text AS id FROM knowledge_test_questions WHERE merchant_id=${merchantId} AND cycle=${cycle}::date`;
    return {
      rows,
      cycle,
      quota: {
        limit,
        remaining: limit - rows.length,
        renewsAt: new Date(Date.UTC(year, month, 1, 3)).toISOString(),
      },
    };
  }
  async status(merchantId: string) {
    return (await this.read(this.db, merchantId)).quota;
  }
  async reserve(merchantId: string, requestId: string): Promise<Admission> {
    return this.db.$transaction(
      async (tx) => {
        const key = "knowledge-test:" + merchantId;
        await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtextextended(${key},0))::text`;
        const { rows, cycle, quota } = await this.read(tx, merchantId);
        if (rows.some((r) => r.id === requestId.toLowerCase()))
          return { status: "duplicate", quota };
        if (!quota.remaining) return { status: "exhausted", quota };
        const slot = Array.from({ length: limit }, (_, i) => i + 1).find(
          (n) => !rows.some((r) => r.slot === n)
        )!;
        await tx.$executeRaw`INSERT INTO knowledge_test_questions(merchant_id,cycle,request_id,slot,status) VALUES(${merchantId},${cycle}::date,${requestId}::uuid,${slot},'reserved')`;
        return {
          status: "reserved",
          slot: { merchantId, cycle, requestId },
          quota: { ...quota, remaining: quota.remaining - 1 },
        };
      },
      { isolationLevel: "ReadCommitted" }
    );
  }
  async transition(
    { merchantId, cycle, requestId }: TestSlot,
    status: "released" | "started" | "completed" | "unknown"
  ) {
    const previous = status === "started" ? "reserved" : "started";
    const affected =
      status === "released"
        ? await this.db
            .$executeRaw`DELETE FROM knowledge_test_questions WHERE merchant_id=${merchantId} AND cycle=${cycle}::date AND request_id=${requestId}::uuid AND status='reserved'`
        : await this.db
            .$executeRaw`UPDATE knowledge_test_questions SET status=${status},updated_at=now() WHERE merchant_id=${merchantId} AND cycle=${cycle}::date AND request_id=${requestId}::uuid AND status=${previous}`;
    if (affected !== 1) throw Error("knowledge_slot_transition_conflict");
  }
}
