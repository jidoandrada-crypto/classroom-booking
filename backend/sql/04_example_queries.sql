-- =====================================================================
--  CLASSROOM BOOKING & SCHEDULING SYSTEM
--  File 4 of 5: Example Queries — run these to see the system in action
-- =====================================================================
USE classroom_booking_system;

-- ---------------------------------------------------------------------
-- AS A STUDENT OR TEACHER (read-only role): view the full schedule
-- ---------------------------------------------------------------------
SELECT * FROM vw_classroom_schedule
ORDER BY FIELD(day_of_week,'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'), start_time;

-- Check whether a specific room is booked right now
SELECT * FROM vw_classroom_status WHERE room_name = 'Room 301';

-- A student/teacher trying to edit will be rejected by MySQL itself,
-- regardless of what the application does — try this logged in as
-- demo_student or demo_teacher and it will fail with an access-denied error:
-- UPDATE classroom_bookings SET status = 'cancelled' WHERE booking_id = 1;

-- ---------------------------------------------------------------------
-- AS A PROGRAM HEAD: book a classroom (assigns teacher + subject + section)
-- ---------------------------------------------------------------------
INSERT INTO classroom_bookings
    (classroom_id, subject_id, teacher_id, section_id, booked_by, school_year, semester, day_of_week, start_time, end_time)
VALUES
    (1, 2, 2, 1, 1, '2025-2026', '1st Semester', 'Wednesday', '13:00:00', '14:30:00');

-- Try to double-book the SAME room at an overlapping time on the SAME day
-- This should FAIL — the trigger blocks it with a clear error message:
-- INSERT INTO classroom_bookings
--     (classroom_id, subject_id, teacher_id, section_id, booked_by, school_year, semester, day_of_week, start_time, end_time)
-- VALUES
--     (1, 1, 1, 2, 1, '2025-2026', '1st Semester', 'Monday', '08:30:00', '10:00:00');

-- Reschedule an existing booking (edit start/end time)
UPDATE classroom_bookings
SET start_time = '09:00:00', end_time = '10:30:00'
WHERE booking_id = 2;

-- Cancel a booking instead of deleting it (keeps history)
UPDATE classroom_bookings SET status = 'cancelled' WHERE booking_id = 1;

-- Permanently remove a booking record
-- DELETE FROM classroom_bookings WHERE booking_id = 1;

-- See every room that is free on Friday from 8:00–9:00 for a given term
SELECT cr.room_name, cr.building, cr.capacity
FROM classrooms cr
WHERE cr.is_active = TRUE
  AND cr.classroom_id NOT IN (
      SELECT classroom_id FROM classroom_bookings
      WHERE day_of_week = 'Friday'
        AND school_year = '2025-2026'
        AND semester = '1st Semester'
        AND status = 'active'
        AND '08:00:00' < end_time AND '09:00:00' > start_time
  );
