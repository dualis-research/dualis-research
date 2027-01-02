CREATE TABLE "app"."substack_post_copies" (
	"post_id" uuid NOT NULL,
	"channel" text NOT NULL,
	"buffer_id" text,
	"buffer_for" timestamp with time zone,
	"buffer_claimed_at" timestamp with time zone,
	"buffer_error" text,
	"posted_at" timestamp with time zone,
	CONSTRAINT "substack_post_copies_post_id_channel_pk" PRIMARY KEY("post_id","channel")
);
--> statement-breakpoint
ALTER TABLE "app"."substack_post_copies" ADD CONSTRAINT "substack_post_copies_post_id_substack_posts_id_fk" FOREIGN KEY ("post_id") REFERENCES "app"."substack_posts"("id") ON DELETE cascade ON UPDATE no action;