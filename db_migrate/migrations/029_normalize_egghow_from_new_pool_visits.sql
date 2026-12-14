-- =============================================================================
-- 029_normalize_egghow_from_new_pool_visits.sql
-- =============================================================================
-- Re-applies migration 023's EggHow rule to rows written after it.
--
-- WHY THIS EXISTS
--   023 rewrote 'Estimate' -> 'Estimated' and 'Count' -> 'Counted' across the
--   four egg-mass "how" fields, and the API now normalises on create/update.
--   Two gaps let the old spellings back in:
--     - survey/visit_create.html still submitted 'Estimate' / 'Count';
--     - POST /pools/visit/new (vpVisitNew.service.js, a visit that also
--       creates its pool) inserted without calling normalizeVisit().
--   So every new-pool visit since then stored 'Estimate'. On prod at
--   2026-12-14: visits 3151 (NEW1542) and 3155 (NEW1543), all four fields.
--   test_stack.sh's published-schema check caught it.
--
--   Both gaps are closed in the same change (form sends 'Estimated' /
--   'Counted'; vpVisitNew normalises). This cleans up what got through.
--   Idempotent: matches only the non-canonical spellings.
-- =============================================================================

UPDATE vpvisit SET "visitWoodFrogEggHow" = 'Estimated' WHERE "visitWoodFrogEggHow" = 'Estimate';
UPDATE vpvisit SET "visitWoodFrogEggHow" = 'Counted'   WHERE "visitWoodFrogEggHow" = 'Count';

UPDATE vpvisit SET "visitSpsEggHow"      = 'Estimated' WHERE "visitSpsEggHow"      = 'Estimate';
UPDATE vpvisit SET "visitSpsEggHow"      = 'Counted'   WHERE "visitSpsEggHow"      = 'Count';

UPDATE vpvisit SET "visitJesaEggHow"     = 'Estimated' WHERE "visitJesaEggHow"     = 'Estimate';
UPDATE vpvisit SET "visitJesaEggHow"     = 'Counted'   WHERE "visitJesaEggHow"     = 'Count';

UPDATE vpvisit SET "visitBssaEggHow"     = 'Estimated' WHERE "visitBssaEggHow"     = 'Estimate';
UPDATE vpvisit SET "visitBssaEggHow"     = 'Counted'   WHERE "visitBssaEggHow"     = 'Count';
