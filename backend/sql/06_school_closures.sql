-- =====================================================================
--  CLASSROOM BOOKING & SCHEDULING SYSTEM
--  File 6: School closures (no-class days), e.g. holidays, typhoons, etc.
-- =====================================================================
--  Bookings are recurring WEEKLY slots (see 01_schema.sql) — there's no
--  single-date column on classroom_bookings. Closures are the exception
--  layer on top: a specific calendar date that overrides the normal
--  weekly pattern for display purposes ("this Monday is cancelled").
--  They don't change the underlying recurring bookings.
-- =====================================================================
USE classroom_booking_system;

CREATE TABLE IF NOT EXISTS school_closures (
    closure_id    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    closure_date  DATE NOT NULL UNIQUE,
    reason        VARCHAR(150) NOT NULL,
    created_by    INT UNSIGNED NOT NULL,
    created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (created_by) REFERENCES users(user_id)
) ENGINE = InnoDB;
