CREATE TABLE "silver"."made_covers" (
	"id" text PRIMARY KEY NOT NULL,
	"title" text NOT NULL,
	"shelf" text NOT NULL,
	"date" text NOT NULL,
	"photo_url" text,
	"photo_credit" text,
	"photo_link" text,
	"user_id" text NOT NULL,
	"made_at" timestamp with time zone DEFAULT now() NOT NULL,
	"last_made_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sources" text[] NOT NULL,
	"bronze_ids" uuid[] NOT NULL
);
--> statement-breakpoint
CREATE INDEX "made_covers_last_made_idx" ON "silver"."made_covers" USING btree ("last_made_at");