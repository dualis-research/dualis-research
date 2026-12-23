ALTER TABLE "app"."substack_posts" ADD COLUMN "picture_name" text;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD COLUMN "on_substack" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "app"."substack_posts" ADD CONSTRAINT "substack_posts_picture_name_unique" UNIQUE("picture_name");