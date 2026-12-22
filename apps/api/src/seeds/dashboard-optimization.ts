import { PrismaClient, type Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
export const scenarios = [
  "holdout",
  "treatment",
  "blocked",
  "insufficient",
] as const;
export async function optimizationSeed(
  check: (tx: Prisma.TransactionClient, merchantId: string) => Promise<void>
) {
  const url = process.env.DATABASE_URL;
  if (
    !url ||
    new URL(url).hostname !== "127.0.0.1" ||
    new URL(url).pathname !== "/dashboard_optimization"
  )
    throw Error("local_dashboard_optimization_required");
  const db = new PrismaClient({ datasources: { db: { url } } });
  const merchantId = "optimization_" + randomUUID();
  const rollback = new Error("synthetic_run_finished");
  let experimentFailure: { cause: unknown } | undefined;
  try {
    await db
      .$transaction(
        async (tx) => {
          await tx.merchant.create({
            data: { id: merchantId, name: "Loja sintética" },
          });
          const at = new Date("2026-12-01T12:00:00Z");
          for (const name of scenarios) {
            const id = merchantId + "_" + name;
            await tx.checkoutSession.create({
              data: {
                merchantId,
                sessionId: id,
                globalUserId: id,
                conversationId: id,
                cart: { currency: "BRL", items: [] },
                cohort: name === "holdout" ? "holdout" : "treatment",
                createdAt: at,
                updatedAt: at,
              },
            });
          }
          const globalUserId = merchantId + "_treatment";
          await tx.buyerIntentMemoryConsent.create({
            data: {
              merchantId,
              globalUserId,
              optedIn: true,
              expiresAt: new Date("2099-01-01T00:00:00Z"),
            },
          });
          await tx.customerIntentRecord.create({
            data: {
              merchantId,
              globalUserId,
              primaryIntent: "ready_to_buy",
              urgency: "high",
              budgetTier: "mid",
              categoryFocus: ["livros"],
              painPoints: [],
              conversionLikelihoodPct: 85,
              behavioralSignalsJson: {},
              generatedAt: at,
            },
          });
          await check(tx, merchantId);
          throw rollback;
        },
        { timeout: 20000 }
      )
      .catch((e) => {
        if (e !== rollback) experimentFailure = { cause: e };
      });
    const count =
      (await db.merchant.count({ where: { id: merchantId } })) +
      (await db.checkoutSession.count({ where: { merchantId } })) +
      (await db.checkoutSetting.count({ where: { merchantId } })) +
      (await db.customerIntentRecord.count({ where: { merchantId } })) +
      (await db.buyerIntentMemoryConsent.count({ where: { merchantId } }));
    if (count !== 0) throw new Error("synthetic_cleanup_failed", experimentFailure);
    if (experimentFailure) throw experimentFailure.cause;
  } finally {
    try {
      await verifyCleanup(db, merchantId);
    } finally {
      await db.$disconnect();
    }
  }
}

async function verifyCleanup(db: PrismaClient, merchantId: string) {
  const count =
    (await db.merchant.count({ where: { id: merchantId } })) +
    (await db.checkoutSession.count({ where: { merchantId } })) +
    (await db.checkoutSetting.count({ where: { merchantId } })) +
    (await db.customerIntentRecord.count({ where: { merchantId } })) +
    (await db.buyerIntentMemoryConsent.count({ where: { merchantId } }));
  if (count !== 0) throw Error("synthetic_cleanup_failed");
}
