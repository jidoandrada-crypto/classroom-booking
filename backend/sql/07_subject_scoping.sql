-- =====================================================================
--  CLASSROOM BOOKING & SCHEDULING SYSTEM
--  File 7: Course/year scoping for subjects
-- =====================================================================
--  A subject can now optionally belong to one specific program + year
--  level (e.g. "only visible to BSIT, Year 2"). Leaving both NULL keeps
--  a subject global/visible everywhere, so existing rows from
--  03_sample_data.sql keep working unchanged.
-- =====================================================================
USE classroom_booking_system;

ALTER TABLE subjects
    ADD COLUMN program_id SMALLINT UNSIGNED NULL AFTER units,
    ADD COLUMN year_level TINYINT UNSIGNED NULL AFTER program_id,
    ADD CONSTRAINT fk_subjects_program FOREIGN KEY (program_id) REFERENCES programs(program_id);
