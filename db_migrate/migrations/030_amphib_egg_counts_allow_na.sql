-- =============================================================================
-- 030_amphib_egg_counts_allow_na.sql
-- =============================================================================
-- Egg-mass counts can be "not recorded" (NA), not just a number.
--
-- WHY THIS EXISTS
--   VPMon data users (K. Tolan, 2026-09-24 request #7) asked that egg-mass NAs
--   export as NAs, not 0s. Two things in the database forced every NA to 0:
--     - vpsurvey_amphib's eight count columns were NOT NULL DEFAULT 0, so a
--       blank could not be stored at all;
--     - insert_vpsurvey_subtables_from_vpsurvey_jsonb() (the trigger that
--       copies Survey123's surveyAmphibJson into vpsurvey_amphib) wrapped each
--       count in COALESCE(..., 0).
--   The raw surveyAmphibJson kept the nulls, so they are recoverable.
--
-- WHAT IT DOES
--   1. Drops NOT NULL and DEFAULT 0 from the eight count columns.
--   2. Replaces the trigger function. Only change from the live definition
--      (last written by 018): the eight egg-mass COALESCE(..., 0) wrappers are
--      gone. The macroinvertebrate counts in the same function are untouched.
--   3. Backfills: where the source JSON slot has a null count, the matching
--      vpsurvey_amphib row (same survey, same observer email) gets NULL.
--
-- WHAT IT DOES NOT DO
--   Survey123's form itself writes 0 into every count, including empty
--   observer slots, so most 0s are in the source data. The export layer
--   (api_vp/_helpers/survey_public.js) maps empty observer slots to NA; zeros
--   inside a real observer's record are indistinguishable from untouched form
--   defaults and are left as-is.
--
--   Readers that summed these columns (sumAmphib in vpSurvey.service.js and
--   vpPools.service.js) are made NULL-tolerant in the same change.
--   Idempotent: the ALTERs are no-ops on re-run, the function is replaced, the
--   backfill matches only non-NULL columns whose source is NULL.
-- =============================================================================

ALTER TABLE vpsurvey_amphib
    ALTER COLUMN "surveyAmphibEdgeWOFR" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibEdgeWOFR" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibEdgeSPSA" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibEdgeSPSA" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibEdgeJESA" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibEdgeJESA" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibEdgeBLSA" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibEdgeBLSA" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibInteriorWOFR" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibInteriorWOFR" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibInteriorSPSA" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibInteriorSPSA" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibInteriorJESA" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibInteriorJESA" DROP DEFAULT,
    ALTER COLUMN "surveyAmphibInteriorBLSA" DROP NOT NULL,
    ALTER COLUMN "surveyAmphibInteriorBLSA" DROP DEFAULT;

CREATE OR REPLACE FUNCTION public.insert_vpsurvey_subtables_from_vpsurvey_jsonb()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
DECLARE
    amphibJson    jsonb := NEW."surveyAmphibJson";
    macroJson     jsonb := NEW."surveyMacroJson";
    yearJson      jsonb := NEW."surveyYearJson";
    photoJson     jsonb := NEW."surveyPhotoJson";
    observer      text;
    phibJson      jsonb;
    cleaned_email text;
BEGIN
    RAISE NOTICE 'insert_vpsurvey_subtables_from_vpsurvey_jsonb() surveyId: %', NEW."surveyId";
    RAISE NOTICE 'surveyPhotoJson: %', photoJson;
    RAISE NOTICE 'surveyYearJson->>surveyYear: %', yearJson->>'surveyYear';
    RAISE NOTICE 'surveyMacroJson: %', macroJson;
    RAISE NOTICE 'surveyAmphibJson.1: %', amphibJson->'1';
    RAISE NOTICE 'surveyAmphibJson.2: %', amphibJson->'2';

    IF photoJson != '{}' THEN
        INSERT INTO vpsurvey_photos (
            "surveyPhotoSurveyId",
            "surveyPhotoSpecies",
            "surveyPhotoUrl",
            "surveyPhotoName"
        ) VALUES (
            NEW."surveyId",
            (photoJson->>'surveyPhotoSpecies')::TEXT,
            (photoJson->>'surveyPhotoUrl')::TEXT,
            (photoJson->>'surveyPhotoName')::TEXT
        );
    END IF;

    IF yearJson->>'surveyYear' IS NOT NULL THEN
        INSERT INTO vpsurvey_year ("surveyYearSurveyId", "surveyYear")
            VALUES (NEW."surveyId", (yearJson->>'surveyYear')::INTEGER);
    ELSE
        INSERT INTO vpsurvey_year ("surveyYearSurveyId", "surveyYear")
            VALUES (NEW."surveyId", EXTRACT(YEAR FROM NEW."surveyDate"));
    END IF;

    IF macroJson != '{}' THEN
        INSERT INTO vpsurvey_macro (
            "surveyMacroSurveyId",
            "surveyMacroNorthFASH",
            "surveyMacroEastFASH",
            "surveyMacroSouthFASH",
            "surveyMacroWestFASH",
            "surveyMacroTotalFASH",
            "surveyMacroNorthCDFY",
            "surveyMacroEastCDFY",
            "surveyMacroSouthCDFY",
            "surveyMacroWestCDFY",
            "surveyMacroTotalCDFY"
        ) VALUES (
            NEW."surveyId",
            COALESCE((macroJson->>'surveyMacroNorthFASH')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroEastFASH')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroSouthFASH')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroWestFASH')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroTotalFASH')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroNorthCDFY')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroEastCDFY')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroSouthCDFY')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroWestCDFY')::INTEGER, 0),
            COALESCE((macroJson->>'surveyMacroTotalCDFY')::INTEGER, 0)
        );
    END IF;

    FOR observer, phibJson IN
        SELECT * FROM jsonb_each(amphibJson)
    LOOP
        RAISE NOTICE 'observer:%, amphibJson:%', observer, phibJson;
        IF phibJson = '{}' THEN
            CONTINUE;
        END IF;

        -- Clean the email: JSON null surfaces as the literal text 'null'
        -- when extracted with ->>, and Survey123 also sometimes sends an
        -- empty string for an empty slot. NULLIF chained collapses both
        -- to a real SQL NULL so the guard below and the column value are
        -- consistent.
        cleaned_email := NULLIF(NULLIF(phibJson->>'surveyAmphibObsEmail', 'null'), '');

        -- Skip placeholder observer slots: no email AND no resolvable
        -- vpuser FK means no real observer was here. Drops the phantom
        -- Obs 2 row that previously landed for every single-observer
        -- s123 survey.
        IF cleaned_email IS NULL
           AND NOT EXISTS (SELECT 1 FROM vpuser WHERE email = phibJson->>'surveyAmphibObsEmail')
        THEN
            RAISE NOTICE 'skipping placeholder observer slot:% (no email, no user)', observer;
            CONTINUE;
        END IF;

        INSERT INTO vpsurvey_amphib (
            "surveyAmphibSurveyId",
            "surveyAmphibObsEmail",
            "surveyAmphibObsId",
            "surveyAmphibEdgeStart",
            "surveyAmphibEdgeStop",
            "surveyAmphibEdgeWOFR",
            "surveyAmphibEdgeSPSA",
            "surveyAmphibEdgeJESA",
            "surveyAmphibEdgeBLSA",
            "surveyAmphibInteriorStart",
            "surveyAmphibInteriorStop",
            "surveyAmphibInteriorWOFR",
            "surveyAmphibInteriorSPSA",
            "surveyAmphibInteriorJESA",
            "surveyAmphibInteriorBLSA"
        ) VALUES (
            NEW."surveyId",
            -- Use ->> (text) not -> (jsonb) so a JSON null lands as a SQL
            -- NULL rather than the four-character text 'null'.
            cleaned_email,
            (SELECT "id" FROM "vpuser" WHERE "email" = phibJson->>'surveyAmphibObsEmail'),
            (phibJson->>'surveyAmphibEdgeStart')::TIME,
            (phibJson->>'surveyAmphibEdgeStop')::TIME,
            (phibJson->>'surveyAmphibEdgeWOFR')::INTEGER,
            (phibJson->>'surveyAmphibEdgeSPSA')::INTEGER,
            (phibJson->>'surveyAmphibEdgeJESA')::INTEGER,
            (phibJson->>'surveyAmphibEdgeBLSA')::INTEGER,
            (phibJson->>'surveyAmphibInteriorStart')::TIME,
            (phibJson->>'surveyAmphibInteriorStop')::TIME,
            (phibJson->>'surveyAmphibInteriorWOFR')::INTEGER,
            (phibJson->>'surveyAmphibInteriorSPSA')::INTEGER,
            (phibJson->>'surveyAmphibInteriorJESA')::INTEGER,
            (phibJson->>'surveyAmphibInteriorBLSA')::INTEGER
        );
    END LOOP;

    RETURN NEW;
END;
$function$;

UPDATE vpsurvey_amphib a SET "surveyAmphibEdgeWOFR" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibEdgeWOFR' IS NULL
   AND a."surveyAmphibEdgeWOFR" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibEdgeSPSA" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibEdgeSPSA' IS NULL
   AND a."surveyAmphibEdgeSPSA" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibEdgeJESA" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibEdgeJESA' IS NULL
   AND a."surveyAmphibEdgeJESA" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibEdgeBLSA" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibEdgeBLSA' IS NULL
   AND a."surveyAmphibEdgeBLSA" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibInteriorWOFR" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibInteriorWOFR' IS NULL
   AND a."surveyAmphibInteriorWOFR" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibInteriorSPSA" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibInteriorSPSA' IS NULL
   AND a."surveyAmphibInteriorSPSA" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibInteriorJESA" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibInteriorJESA' IS NULL
   AND a."surveyAmphibInteriorJESA" IS NOT NULL;
UPDATE vpsurvey_amphib a SET "surveyAmphibInteriorBLSA" = NULL
  FROM vpsurvey s, jsonb_each(s."surveyAmphibJson") j
 WHERE a."surveyAmphibSurveyId" = s."surveyId"
   AND LOWER(a."surveyAmphibObsEmail") = LOWER(NULLIF(NULLIF(j.value->>'surveyAmphibObsEmail', 'null'), ''))
   AND j.value->>'surveyAmphibInteriorBLSA' IS NULL
   AND a."surveyAmphibInteriorBLSA" IS NOT NULL;
