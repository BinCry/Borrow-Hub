ALTER TABLE "disputes" ADD COLUMN "hidden_at" TIMESTAMP(3);

CREATE INDEX "disputes_hidden_at_idx" ON "disputes"("hidden_at");
