-- =====================================================================
--  CLASSROOM BOOKING & SCHEDULING SYSTEM
--  File 5 of 5: App-layer additions needed to wire up the Node.js API
-- =====================================================================
--  Run this AFTER 01-04. It does two small, additive things:
--
--  1. Adds a `username` column to `users`. The original schema logs
--     people in by email/id_number; the frontend's login form asks for
--     a "username" specifically, so this gives it a real column to
--     check against instead of overloading email.
--
--  2. Adds an 'admin' role. The frontend has a 4th role ("Admin") that
--     isn't in the original 3-role design (student/teacher/program_head).
--     Admins are a superuser who can manage users and classrooms across
--     every program — there's no admin-specific table because an admin
--     doesn't need any of the extra columns program_heads/teachers/
--     students have; the users+roles row is enough.
-- =====================================================================
USE classroom_booking_system;

ALTER TABLE users
    ADD COLUMN username VARCHAR(50) NULL UNIQUE AFTER email;

-- Backfill existing sample-data users with a username so they can log in
UPDATE users SET username = LOWER(SUBSTRING_INDEX(email, '@', 1))
WHERE username IS NULL;

INSERT INTO roles (role_name)
SELECT 'admin' WHERE NOT EXISTS (SELECT 1 FROM roles WHERE role_name = 'admin');
