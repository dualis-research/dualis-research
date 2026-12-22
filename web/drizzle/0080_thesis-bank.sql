CREATE TABLE "app"."thesis_versions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"symbol" text NOT NULL,
	"text" text NOT NULL,
	"saved_by" text NOT NULL,
	"saved_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "silver"."daily_item_verdicts" ADD COLUMN "thesis_dot" text;--> statement-breakpoint
ALTER TABLE "silver"."daily_item_verdicts" ADD COLUMN "thesis_why" text;--> statement-breakpoint
ALTER TABLE "silver"."daily_item_verdicts" ADD COLUMN "thesis_version" uuid;--> statement-breakpoint
CREATE INDEX "thesis_versions_symbol" ON "app"."thesis_versions" USING btree ("symbol","saved_at");