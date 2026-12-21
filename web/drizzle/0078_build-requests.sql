CREATE TABLE "app"."build_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"requested_by" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"note" text,
	"model_url" text,
	"report_url" text,
	"finished_at" timestamp with time zone
);
--> statement-breakpoint
CREATE INDEX "build_requests_symbol" ON "app"."build_requests" USING btree ("symbol","requested_at");--> statement-breakpoint
CREATE UNIQUE INDEX "build_requests_one_open" ON "app"."build_requests" USING btree ("symbol") WHERE status in ('queued', 'building');