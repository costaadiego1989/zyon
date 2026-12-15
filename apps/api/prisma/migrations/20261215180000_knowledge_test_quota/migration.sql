CREATE TABLE "knowledge_test_questions" (
  "merchant_id" TEXT NOT NULL,
  "cycle" DATE NOT NULL,
  "request_id" UUID NOT NULL,
  "slot" SMALLINT NOT NULL CHECK ("slot" BETWEEN 1 AND 20),
  "status" TEXT NOT NULL CHECK ("status" IN ('reserved','started','completed','unknown')),
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("merchant_id","cycle","request_id"),
  UNIQUE ("merchant_id","cycle","slot")
);
