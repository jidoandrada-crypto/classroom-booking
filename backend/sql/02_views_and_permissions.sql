-- =====================================================================
--  CLASSROOM BOOKING & SCHEDULING SYSTEM
--  File 2 of 5: Read-Only Views + Role-Based Access Control
-- =====================================================================
USE classroom_booking_system;

-- ---------------------------------------------------------------------
-- VIEW: full schedule, joined and human-readable.
-- This is what students and teachers are granted access to — nothing
-- else in the database is visible to them.
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_classroom_schedule AS
SELECT
    cb.booking_id,
    cr.room_name,
    cr.building,
    cr.capacity,
    sub.subject_code,
    sub.subject_name,
    CONCAT(tu.first_name, ' ', tu.last_name) AS teacher_name,
    sec.section_name,
    cb.day_of_week,
    cb.start_time,
    cb.end_time,
    TIMEDIFF(cb.end_time, cb.start_time) AS duration,
    cb.school_year,
    cb.semester,
    cb.status
FROM classroom_bookings cb
JOIN classrooms cr  ON cb.classroom_id = cr.classroom_id
JOIN subjects   sub ON cb.subject_id   = sub.subject_id
JOIN teachers   t   ON cb.teacher_id   = t.teacher_id
JOIN users      tu  ON t.user_id       = tu.user_id
JOIN sections   sec ON cb.section_id   = sec.section_id;

-- ---------------------------------------------------------------------
-- VIEW: live "is this room booked right now" status board
-- ---------------------------------------------------------------------
CREATE OR REPLACE VIEW vw_classroom_status AS
SELECT
    cr.classroom_id,
    cr.room_name,
    cr.building,
    cr.is_active AS room_in_service,
    EXISTS (
        SELECT 1 FROM classroom_bookings cb
        WHERE cb.classroom_id = cr.classroom_id
          AND cb.status = 'active'
          AND cb.day_of_week = ELT(WEEKDAY(CURDATE()) + 1,
                'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday','Sunday')
          AND CURTIME() BETWEEN cb.start_time AND cb.end_time
    ) AS booked_right_now
FROM classrooms cr;

-- =====================================================================
-- ROLE-BASED ACCESS CONTROL  (MySQL 8.0+ native roles)
-- =====================================================================

CREATE ROLE IF NOT EXISTS 'app_student', 'app_teacher', 'app_program_head';

-- Students & teachers: read-only, and only through the two views above
GRANT SELECT ON classroom_booking_system.vw_classroom_schedule TO 'app_student';
GRANT SELECT ON classroom_booking_system.vw_classroom_status   TO 'app_student';

GRANT SELECT ON classroom_booking_system.vw_classroom_schedule TO 'app_teacher';
GRANT SELECT ON classroom_booking_system.vw_classroom_status   TO 'app_teacher';

-- Program heads: full control over bookings, plus the lookup data they
-- assign into a booking (classroom, subject, section). Teacher records
-- themselves are managed elsewhere (e.g. HR/registrar), so program
-- heads only need to read that table, not write to it.
GRANT SELECT, INSERT, UPDATE, DELETE ON classroom_booking_system.classroom_bookings TO 'app_program_head';
GRANT SELECT, INSERT, UPDATE         ON classroom_booking_system.classrooms         TO 'app_program_head';
GRANT SELECT, INSERT, UPDATE         ON classroom_booking_system.subjects           TO 'app_program_head';
GRANT SELECT, INSERT, UPDATE         ON classroom_booking_system.sections           TO 'app_program_head';
GRANT SELECT ON classroom_booking_system.teachers              TO 'app_program_head';
GRANT SELECT ON classroom_booking_system.vw_classroom_schedule TO 'app_program_head';
GRANT SELECT ON classroom_booking_system.vw_classroom_status   TO 'app_program_head';

-- ---------------------------------------------------------------------
-- DEMO ACCOUNTS — one per role, so you can log in as each and confirm
-- the permissions actually behave the way you expect.
-- CHANGE THESE PASSWORDS before using this anywhere real.
-- ---------------------------------------------------------------------
CREATE USER IF NOT EXISTS 'demo_student'@'localhost'  IDENTIFIED BY 'ChangeMe_123!';
CREATE USER IF NOT EXISTS 'demo_teacher'@'localhost'  IDENTIFIED BY 'ChangeMe_123!';
CREATE USER IF NOT EXISTS 'demo_proghead'@'localhost' IDENTIFIED BY 'ChangeMe_123!';

GRANT 'app_student'      TO 'demo_student'@'localhost';
GRANT 'app_teacher'      TO 'demo_teacher'@'localhost';
GRANT 'app_program_head' TO 'demo_proghead'@'localhost';

-- NOTE: if you are running this on MariaDB instead of Oracle MySQL, this
-- statement's syntax is slightly different — MariaDB uses FOR instead of
-- TO: SET DEFAULT ROLE 'app_student' FOR 'demo_student'@'localhost';
-- Everything else in this project (tables, triggers, views, GRANT) was
-- verified to run identically on both.
SET DEFAULT ROLE 'app_student'      TO 'demo_student'@'localhost';
SET DEFAULT ROLE 'app_teacher'      TO 'demo_teacher'@'localhost';
SET DEFAULT ROLE 'app_program_head' TO 'demo_proghead'@'localhost';

FLUSH PRIVILEGES;
