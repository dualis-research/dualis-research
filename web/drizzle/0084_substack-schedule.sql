ALTER TABLE "app"."substack_posts" ALTER COLUMN "file" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ALTER COLUMN "mime" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "kind" text DEFAULT 'chart' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "theme" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "link" text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "buffer_id" text;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "buffer_for" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "buffer_claimed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "buffer_error" text;