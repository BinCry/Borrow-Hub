ALTER TYPE "RoleName" ADD VALUE IF NOT EXISTS 'PARTNER' AFTER 'USER';

CREATE TABLE IF NOT EXISTS "asset_passports" (
    "id" TEXT NOT NULL,
    "asset_id" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "condition_snapshot" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "asset_passports_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "asset_passports_asset_id_fkey" FOREIGN KEY ("asset_id")
        REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "asset_passports_asset_id_idx" ON "asset_passports"("asset_id");

ALTER TABLE "disputes" ADD COLUMN IF NOT EXISTS "rental_status_before_dispute" "RentalStatus";

-- Recover closed disputes that left a rental stuck before its return could be confirmed.
-- Keep the payout blocked until the return is actually confirmed.
UPDATE "rental_requests" AS rental
SET "status" = 'RETURN_PENDING', "updated_at" = CURRENT_TIMESTAMP
FROM (
    SELECT DISTINCT ON ("rental_id") "rental_id", "status", "reason"
    FROM "disputes"
    ORDER BY "rental_id", "created_at" DESC, "id" DESC
) AS dispute
WHERE rental."id" = dispute."rental_id"
  AND rental."status" = 'DISPUTED'
  AND dispute."status" IN ('RESOLVED', 'REJECTED', 'CLOSED')
  AND NOT EXISTS (
      SELECT 1 FROM "disputes" AS active
      WHERE active."rental_id" = rental."id"
        AND active."status" IN ('OPEN', 'WAITING_RESPONSE', 'UNDER_REVIEW')
  )
  AND NOT EXISTS (
      SELECT 1 FROM "handovers" AS handover
      WHERE handover."rental_id" = rental."id"
        AND handover."type" = 'RETURN' AND handover."status" = 'CONFIRMED'
  )
  AND (
      (
          dispute."reason" IN ('RETURN_ISSUE', 'LOST_ASSET')
          AND (
              EXISTS (SELECT 1 FROM "payouts" AS payout WHERE payout."rental_id" = rental."id")
              OR EXISTS (
                  SELECT 1 FROM "handovers" AS handover
                  WHERE handover."rental_id" = rental."id"
                    AND handover."type" = 'DELIVERY' AND handover."status" = 'CONFIRMED'
              )
          )
      )
      OR EXISTS (
          SELECT 1 FROM "handovers" AS handover
          WHERE handover."rental_id" = rental."id" AND handover."type" = 'RETURN'
      )
  );
