-- Emit actual per-row values with explicit SQL NULLs. Raise on any mismatch.
SELECT id, "reviewAskCount", "reviewAskedAt", "reviewClickedAt", "reviewOptOutAt", "reviewBannerClosedAt" FROM "User" ORDER BY id;
SELECT id, "mediaId", source FROM "Credits" ORDER BY id;
SELECT id, "publishedAt" FROM "Post" ORDER BY id;
DO $$
BEGIN
  IF (SELECT count(*) FROM "User") <> 3 OR (SELECT count(*) FROM "Credits") <> 3
    OR (SELECT count(*) FROM "Post") <> 14 THEN RAISE EXCEPTION 'legacy cohort size differs from seeded fixture'; END IF;
  IF EXISTS (SELECT FROM "User" WHERE "reviewAskCount" IS DISTINCT FROM 0 OR "reviewAskedAt" IS NOT NULL
      OR "reviewClickedAt" IS NOT NULL OR "reviewOptOutAt" IS NOT NULL OR "reviewBannerClosedAt" IS NOT NULL)
    OR EXISTS (SELECT FROM "Credits" WHERE "mediaId" IS NOT NULL OR source IS NOT NULL)
    OR EXISTS (SELECT FROM "Post" WHERE "publishedAt" IS NOT NULL) THEN RAISE EXCEPTION 'legacy defaults changed'; END IF;
END $$;
