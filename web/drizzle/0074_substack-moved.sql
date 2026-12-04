-- Thierry's Substack moved from analysisparalysis888.substack.com to dualisresearch.substack.com (2026-12; the old
-- subdomain answers « Not Found », slugs unchanged). Rows keep their ids, so each post keeps its shelf, cover photo
-- and summary judgments. A row already written under the new address (a run that read it first) gives way to the old
-- one, which carries those judgments. src/content/substack-moves.ts keeps every later read on the new address.
DELETE FROM "silver"."content_posts" n
  WHERE n."url_key" LIKE 'dualisresearch.substack.com/%'
    AND EXISTS (SELECT 1 FROM "silver"."content_posts" o WHERE o."url_key" = replace(n."url_key", 'dualisresearch.substack.com', 'analysisparalysis888.substack.com'));--> statement-breakpoint
UPDATE "silver"."content_posts" SET
  "url_key" = replace("url_key", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com'),
  "url" = replace("url", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com'),
  "publication_host" = 'dualisresearch.substack.com'
  WHERE "publication_host" = 'analysisparalysis888.substack.com' OR "url" LIKE '%analysisparalysis888.substack.com%';--> statement-breakpoint
DELETE FROM "silver"."content_publications" WHERE "host" = 'dualisresearch.substack.com'
  AND EXISTS (SELECT 1 FROM "silver"."content_publications" WHERE "host" = 'analysisparalysis888.substack.com');--> statement-breakpoint
UPDATE "silver"."content_publications" SET "host" = 'dualisresearch.substack.com' WHERE "host" = 'analysisparalysis888.substack.com';--> statement-breakpoint
DELETE FROM "gold"."content_library" n
  WHERE n."url" LIKE '%dualisresearch.substack.com/%'
    AND EXISTS (SELECT 1 FROM "gold"."content_library" o WHERE o."url" = replace(n."url", 'dualisresearch.substack.com', 'analysisparalysis888.substack.com'));--> statement-breakpoint
UPDATE "gold"."content_library" SET
  "url" = replace("url", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com'),
  "publication_host" = replace("publication_host", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com')
  WHERE "url" LIKE '%analysisparalysis888.substack.com%' OR "publication_host" = 'analysisparalysis888.substack.com';--> statement-breakpoint
DELETE FROM "gold"."content_publications" WHERE "host" = 'dualisresearch.substack.com'
  AND EXISTS (SELECT 1 FROM "gold"."content_publications" WHERE "host" = 'analysisparalysis888.substack.com');--> statement-breakpoint
UPDATE "gold"."content_publications" SET "host" = 'dualisresearch.substack.com' WHERE "host" = 'analysisparalysis888.substack.com';--> statement-breakpoint
UPDATE "gold"."content_published" SET "url" = replace("url", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com') WHERE "url" LIKE '%analysisparalysis888.substack.com%';--> statement-breakpoint
UPDATE "gold"."content_channels" SET "url" = replace("url", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com') WHERE "url" LIKE '%analysisparalysis888.substack.com%';--> statement-breakpoint
DELETE FROM "silver"."content_accounts" WHERE "id" = 'substack:dualisresearch'
  AND EXISTS (SELECT 1 FROM "silver"."content_accounts" WHERE "id" = 'substack:analysisparalysis888');--> statement-breakpoint
UPDATE "silver"."content_accounts" SET "id" = 'substack:dualisresearch', "handle" = 'dualisresearch',
  "url" = replace("url", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com')
  WHERE "id" = 'substack:analysisparalysis888';--> statement-breakpoint
DELETE FROM "gold"."content_accounts" WHERE "id" = 'substack:dualisresearch'
  AND EXISTS (SELECT 1 FROM "gold"."content_accounts" WHERE "id" = 'substack:analysisparalysis888');--> statement-breakpoint
UPDATE "gold"."content_accounts" SET "id" = 'substack:dualisresearch', "handle" = 'dualisresearch',
  "url" = replace("url", 'analysisparalysis888.substack.com', 'dualisresearch.substack.com')
  WHERE "id" = 'substack:analysisparalysis888';--> statement-breakpoint
UPDATE "silver"."content_voices" SET "account_id" = 'substack:dualisresearch' WHERE "account_id" = 'substack:analysisparalysis888';--> statement-breakpoint
UPDATE "silver"."content_drafts" SET "account_id" = 'substack:dualisresearch' WHERE "account_id" = 'substack:analysisparalysis888';--> statement-breakpoint
UPDATE "gold"."content_drafts" SET "account_id" = 'substack:dualisresearch' WHERE "account_id" = 'substack:analysisparalysis888';
