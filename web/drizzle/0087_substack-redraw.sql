ALTER TABLE "app"."substack_posts" ADD COLUMN "redraw" text;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "redraw_note" text;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "redrawn_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "original_file" "bytea";--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "original_mime" text;