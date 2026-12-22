ALTER TABLE sales_journey_events
  ADD COLUMN ad_origin jsonb,
  ADD COLUMN ad_status text,
  ADD COLUMN ad_retry_at timestamptz(3);

CREATE INDEX sales_journey_ads_pending_idx
  ON sales_journey_events(merchant_id, stage, ad_status, ad_retry_at);
