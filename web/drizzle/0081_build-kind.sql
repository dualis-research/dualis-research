DROP INDEX "app"."build_requests_one_open";--> statement-breakpoint
ALTER TABLE "app"."build_requests" ADD COLUMN "kind" text DEFAULT 'build' NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "build_requests_one_open" ON "app"."build_requests" USING btree ("symbol","kind") WHERE status in ('queued', 'building');