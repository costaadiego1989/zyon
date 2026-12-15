-- AlterEnum
ALTER TYPE "MerchantRole" ADD VALUE 'SELLER';

-- CreateTable
CREATE TABLE "sales_rotation_configs" (
    "merchant_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "effective_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "enabled" BOOLEAN NOT NULL DEFAULT false,
    "mode" TEXT NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "members" JSONB NOT NULL,
    "actor_id" TEXT,

    CONSTRAINT "sales_rotation_configs_pkey" PRIMARY KEY ("merchant_id","version")
);

-- CreateTable
CREATE TABLE "sales_rotation_states" (
    "merchant_id" TEXT NOT NULL,
    "last_seller_id" TEXT,

    CONSTRAINT "sales_rotation_states_pkey" PRIMARY KEY ("merchant_id")
);

-- CreateTable
CREATE TABLE "sales_participations" (
    "merchant_id" TEXT NOT NULL,
    "message_id" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "accepted_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sales_participations_pkey" PRIMARY KEY ("merchant_id","message_id")
);

-- CreateTable
CREATE TABLE "sales_attributions" (
    "merchant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "session_id" TEXT,
    "seller_id" TEXT,
    "assistant_id" TEXT,
    "origin" TEXT NOT NULL,
    "version" INTEGER NOT NULL,
    "base_cents" INTEGER NOT NULL,
    "rate_bps" INTEGER NOT NULL,
    "credit_cents" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "disputed" BOOLEAN NOT NULL DEFAULT false,

    CONSTRAINT "sales_attributions_pkey" PRIMARY KEY ("merchant_id","order_id")
);

-- CreateTable
CREATE TABLE "sales_commission_entries" (
    "merchant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "movement" TEXT NOT NULL,
    "seller_id" TEXT NOT NULL,
    "amount_cents" INTEGER NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sales_commission_entries_pkey" PRIMARY KEY ("merchant_id","order_id","movement")
);

-- CreateIndex
CREATE INDEX "sales_rotation_configs_merchant_id_effective_at_idx" ON "sales_rotation_configs"("merchant_id", "effective_at");

-- CreateIndex
CREATE INDEX "sales_participations_merchant_id_session_id_accepted_at_idx" ON "sales_participations"("merchant_id", "session_id", "accepted_at");

-- CreateIndex
CREATE INDEX "sales_attributions_merchant_id_seller_id_created_at_idx" ON "sales_attributions"("merchant_id", "seller_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_attributions_merchant_id_created_at_idx" ON "sales_attributions"("merchant_id", "created_at");

-- CreateIndex
CREATE INDEX "sales_commission_entries_merchant_id_seller_id_occurred_at_idx" ON "sales_commission_entries"("merchant_id", "seller_id", "occurred_at");

-- CreateIndex
CREATE INDEX "sales_commission_entries_merchant_id_occurred_at_idx" ON "sales_commission_entries"("merchant_id", "occurred_at");

