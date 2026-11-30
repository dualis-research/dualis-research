ALTER TABLE "gold"."thierry_inputs" ADD COLUMN "author" text DEFAULT 'thierry' NOT NULL;--> statement-breakpoint
ALTER TABLE "gold"."thierry_inputs" ADD COLUMN "project" text;--> statement-breakpoint
ALTER TABLE "gold"."thierry_inputs" ADD COLUMN "conversation" text;--> statement-breakpoint
ALTER TABLE "silver"."thierry_inputs" ADD COLUMN "author" text DEFAULT 'thierry' NOT NULL;--> statement-breakpoint
ALTER TABLE "silver"."thierry_inputs" ADD COLUMN "project" text;--> statement-breakpoint
ALTER TABLE "silver"."thierry_inputs" ADD COLUMN "conversation" text;