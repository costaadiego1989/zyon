import { AsyncLocalStorage } from "node:async_hooks";
import type { Prisma } from "@prisma/client";

type Admission = {
  merchantId: string;
  check(tx: Prisma.TransactionClient): Promise<void>;
};

const turns = new AsyncLocalStorage<Admission>();

/** Carry server authority through the shared agent and its cart tools. */
export function withWhatsAppCartAdmission<T>(scope: Admission, run: () => Promise<T>): Promise<T> {
  return turns.run(scope, run);
}

export async function assertWhatsAppCartAdmission(tx: Prisma.TransactionClient, merchantId: string) {
  const turn = turns.getStore();
  if (!turn) return;
  if (turn.merchantId !== merchantId) throw new Error("whatsapp_cart_merchant_mismatch");
  await turn.check(tx);
}
