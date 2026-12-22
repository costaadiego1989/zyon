import "reflect-metadata";
import { Logger } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import type { PrismaClient } from "@prisma/client";
import { assertRequiredSecretsInProduction, resolveProductionRequiredSecrets } from "./shared/config/secret-config.js";
import { PRISMA_CLIENT } from "./shared/persistence/persistence.module.js";
import { startRecoveryJobs } from "./shared/recovery/recovery-runtime.js";

const logger = new Logger("RecoveryRuntime");

export async function bootstrapRecoveryWorker() {
  assertRequiredSecretsInProduction(resolveProductionRequiredSecrets());
  const { AppModule } = await import("./app.module.js");
  // Resolve the same adapters and policies without initializing HTTP, unrelated
  // lifecycle jobs or subscribers. Only the four recovery providers are started.
  const app = await NestFactory.create(AppModule, { logger: ["error","warn"], abortOnError: false });
  try {
    const db = app.get<PrismaClient>(PRISMA_CLIENT);
    await db.$queryRaw`SELECT 'recovery_take(text,timestamp,text)'::regprocedure::text FROM recovery_schedule LIMIT 0`;
    const drain = startRecoveryJobs(app);
    logger.warn("recovery_worker_ready");
    return async () => { await drain(); await app.close(); };
  } catch (error) {
    await app.close();
    throw error;
  }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  void bootstrapRecoveryWorker().then(close => {
    let stopping = false;
    const stop = () => {
      if (stopping) return;
      stopping = true;
      void close().then(() => process.exit(0), () => process.exit(1));
    };
    process.once("SIGTERM", stop);
    process.once("SIGINT", stop);
  }).catch(() => {
    logger.error("recovery_worker_start_failed");
    process.exit(1);
  });
}
