-- CreateTable
CREATE TABLE "sales_journeys" (
    "merchant_id" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "entered_at" TIMESTAMPTZ(3) NOT NULL,
    "entry_sequence" BIGINT NOT NULL,
    "entry_channel" TEXT,
    "entry_campaign_id" TEXT,
    "entry_ad_id" TEXT,
    "entry_touch_id" TEXT,
    "product_viewed_at" TIMESTAMPTZ(3),
    "cart_added_at" TIMESTAMPTZ(3),
    "checkout_started_at" TIMESTAMPTZ(3),
    "payment_selected_at" TIMESTAMPTZ(3),
    "payment_confirmed_at" TIMESTAMPTZ(3),
    "last_activity_at" TIMESTAMPTZ(3) NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sales_journeys_pkey" PRIMARY KEY ("merchant_id","id")
);

-- CreateTable
CREATE TABLE "sales_journey_bindings" (
    "merchant_id" TEXT NOT NULL,
    "session_kind" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "journey_id" TEXT NOT NULL,
    "parent_kind" TEXT,
    "parent_session_id" TEXT,
    "parent_revision" INTEGER,

    CONSTRAINT "sales_journey_bindings_pkey" PRIMARY KEY ("merchant_id","session_kind","session_id","revision")
);

-- CreateTable
CREATE TABLE "sales_journey_purchases" (
    "merchant_id" TEXT NOT NULL,
    "order_id" TEXT NOT NULL,
    "journey_id" TEXT NOT NULL,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "credited_campaign_id" TEXT,
    "credited_ad_id" TEXT,
    "entry_origin" JSONB,
    "credited_origin" JSONB,
    "attribution_rule" TEXT,
    "frozen_at" TIMESTAMPTZ(3),

    CONSTRAINT "sales_journey_purchases_pkey" PRIMARY KEY ("merchant_id","order_id")
);

-- CreateTable
CREATE TABLE "sales_journey_events" (
    "merchant_id" TEXT NOT NULL,
    "event_id" TEXT NOT NULL,
    "sequence" BIGSERIAL NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "channel" TEXT,
    "stage" TEXT NOT NULL,
    "session_kind" TEXT NOT NULL,
    "session_id" TEXT NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 0,
    "parent_kind" TEXT,
    "parent_session_id" TEXT,
    "parent_revision" INTEGER,
    "order_id" TEXT,
    "applied_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),

    CONSTRAINT "sales_journey_events_pkey" PRIMARY KEY ("merchant_id","event_id")
);

-- CreateTable
CREATE TABLE "sales_journey_progress" (
    "merchant_id" TEXT NOT NULL,
    "sequence" BIGINT NOT NULL,
    "processed_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "sales_journey_progress_pkey" PRIMARY KEY ("merchant_id")
);

-- CreateTable
CREATE TABLE "sales_journey_rejections" (
    "merchant_id" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "count" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "sales_journey_rejections_pkey" PRIMARY KEY ("merchant_id","channel","reason")
);

-- CreateTable
CREATE TABLE "sales_journey_exclusions" (
    "merchant_id" TEXT NOT NULL,
    "source_hash" TEXT NOT NULL,

    CONSTRAINT "sales_journey_exclusions_pkey" PRIMARY KEY ("merchant_id","source_hash")
);

-- CreateIndex
CREATE INDEX "sales_journeys_merchant_id_entered_at_idx" ON "sales_journeys"("merchant_id", "entered_at");

-- CreateIndex
CREATE INDEX "sales_journeys_merchant_id_entry_channel_entered_at_idx" ON "sales_journeys"("merchant_id", "entry_channel", "entered_at");

-- CreateIndex
CREATE INDEX "sales_journeys_origin_idx" ON "sales_journeys"("merchant_id", "entry_campaign_id", "entry_ad_id", "entered_at");

-- CreateIndex
CREATE INDEX "sales_journeys_merchant_id_last_activity_at_idx" ON "sales_journeys"("merchant_id", "last_activity_at");

-- CreateIndex
CREATE INDEX "sales_journey_bindings_merchant_id_journey_id_idx" ON "sales_journey_bindings"("merchant_id", "journey_id");

-- CreateIndex
CREATE INDEX "sales_journey_purchases_merchant_id_journey_id_paid_at_idx" ON "sales_journey_purchases"("merchant_id", "journey_id", "paid_at");

-- CreateIndex
CREATE INDEX "sales_journey_purchases_credit_idx" ON "sales_journey_purchases"("merchant_id", "credited_campaign_id", "credited_ad_id", "paid_at");

-- CreateIndex
CREATE INDEX "sales_journey_events_merchant_id_applied_at_sequence_idx" ON "sales_journey_events"("merchant_id", "applied_at", "sequence");

-- CreateIndex
CREATE INDEX "sales_journey_events_session_idx" ON "sales_journey_events"("merchant_id", "session_kind", "session_id", "revision");

-- CreateIndex
CREATE INDEX "sales_journey_events_parent_idx" ON "sales_journey_events"("merchant_id", "parent_kind", "parent_session_id", "parent_revision");

-- CreateIndex
CREATE INDEX "sales_journey_events_expires_at_idx" ON "sales_journey_events"("expires_at");

-- AddForeignKey
ALTER TABLE "sales_journeys" ADD CONSTRAINT "sales_journeys_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_journey_bindings" ADD CONSTRAINT "sales_journey_bindings_merchant_id_journey_id_fkey" FOREIGN KEY ("merchant_id", "journey_id") REFERENCES "sales_journeys"("merchant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_journey_purchases" ADD CONSTRAINT "sales_journey_purchases_merchant_id_journey_id_fkey" FOREIGN KEY ("merchant_id", "journey_id") REFERENCES "sales_journeys"("merchant_id", "id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_journey_events" ADD CONSTRAINT "sales_journey_events_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_journey_progress" ADD CONSTRAINT "sales_journey_progress_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_journey_rejections" ADD CONSTRAINT "sales_journey_rejections_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales_journey_exclusions" ADD CONSTRAINT "sales_journey_exclusions_merchant_id_fkey" FOREIGN KEY ("merchant_id") REFERENCES "merchants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
