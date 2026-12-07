CREATE TABLE "gold"."event_readings" (
	"id" text PRIMARY KEY NOT NULL,
	"symbol" text NOT NULL,
	"summary" text NOT NULL,
	"basis" text NOT NULL,
	"rejected" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"rebuilt_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "scope" text;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "bar" text;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "day_stock" double precision;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "day_reaction" double precision;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "day_z" double precision;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "week_days" integer;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "week_end" text;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "basis" text;--> statement-breakpoint
ALTER TABLE "gold"."driver_events" ADD COLUMN "moved" text;--> statement-breakpoint
CREATE INDEX "gold_event_readings_symbol" ON "gold"."event_readings" USING btree ("symbol");