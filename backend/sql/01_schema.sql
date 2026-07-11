-- =====================================================================
--  CLASSROOM BOOKING & SCHEDULING SYSTEM
--  File 1 of 5: Database, Tables, Indexes, and Conflict-Prevention Triggers
-- =====================================================================
--  WARNING: The DROP DATABASE line below deletes any existing database
--  with this name. Comment it out if you are re-running this against
--  a live database that already has data you want to keep.
-- =====================================================================

DROP DATABASE IF EXISTS classroom_booking_system;
CREATE DATABASE classroom_booking_system
    CHARACTER SET utf8mb4
    COLLATE utf8mb4_unicode_ci;

USE classroom_booking_system;

-- ---------------------------------------------------------------------
-- ROLES — application-level roles used for access control
-- ---------------------------------------------------------------------
CREATE TABLE roles (
    role_id     TINYINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    role_name   VARCHAR(20) NOT NULL UNIQUE          -- 'student' | 'teacher' | 'program_head'
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- USERS — one login account per person, regardless of role
-- ---------------------------------------------------------------------
CREATE TABLE users (
    user_id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    id_number      VARCHAR(20)  NOT NULL UNIQUE,      -- school-issued ID number
    first_name     VARCHAR(50)  NOT NULL,
    last_name      VARCHAR(50)  NOT NULL,
    email          VARCHAR(100) NOT NULL UNIQUE,
    password_hash  VARCHAR(255) NOT NULL,             -- store a bcrypt/argon2 hash only, never plain text
    role_id        TINYINT UNSIGNED NOT NULL,
    is_active      BOOLEAN NOT NULL DEFAULT TRUE,
    created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY (role_id) REFERENCES roles(role_id)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- PROGRAMS — academic programs/departments (e.g. BSIT, BSED)
-- ---------------------------------------------------------------------
CREATE TABLE programs (
    program_id    SMALLINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    program_code  VARCHAR(20)  NOT NULL UNIQUE,
    program_name  VARCHAR(100) NOT NULL
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- PROGRAM HEADS — the only role allowed to book/edit/schedule rooms
-- ---------------------------------------------------------------------
CREATE TABLE program_heads (
    program_head_id  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id          INT UNSIGNED NOT NULL UNIQUE,
    program_id       SMALLINT UNSIGNED NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (program_id) REFERENCES programs(program_id)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- TEACHERS
-- ---------------------------------------------------------------------
CREATE TABLE teachers (
    teacher_id   INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id      INT UNSIGNED NOT NULL UNIQUE,
    program_id   SMALLINT UNSIGNED,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (program_id) REFERENCES programs(program_id)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- SECTIONS — student groups, e.g. "BSIT-3A"
-- ---------------------------------------------------------------------
CREATE TABLE sections (
    section_id    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    section_name  VARCHAR(50) NOT NULL,
    program_id    SMALLINT UNSIGNED NOT NULL,
    year_level    TINYINT UNSIGNED NOT NULL,
    UNIQUE KEY uq_section (section_name, program_id),
    FOREIGN KEY (program_id) REFERENCES programs(program_id)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- STUDENTS
-- ---------------------------------------------------------------------
CREATE TABLE students (
    student_id  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id     INT UNSIGNED NOT NULL UNIQUE,
    section_id  INT UNSIGNED,
    FOREIGN KEY (user_id) REFERENCES users(user_id) ON DELETE CASCADE,
    FOREIGN KEY (section_id) REFERENCES sections(section_id)
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- SUBJECTS
-- ---------------------------------------------------------------------
CREATE TABLE subjects (
    subject_id    INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    subject_code  VARCHAR(20)  NOT NULL UNIQUE,
    subject_name  VARCHAR(100) NOT NULL,
    units         DECIMAL(3,1) NOT NULL DEFAULT 3.0
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- CLASSROOMS
-- ---------------------------------------------------------------------
CREATE TABLE classrooms (
    classroom_id  INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    room_name     VARCHAR(50) NOT NULL UNIQUE,
    building      VARCHAR(50),
    floor_level   VARCHAR(10),
    capacity      SMALLINT UNSIGNED,
    room_type     VARCHAR(50) NOT NULL DEFAULT 'Lecture',   -- Lecture, Laboratory, Computer Lab, etc.
    is_active     BOOLEAN NOT NULL DEFAULT TRUE             -- FALSE = room closed for maintenance
) ENGINE = InnoDB;

-- ---------------------------------------------------------------------
-- CLASSROOM BOOKINGS — the heart of the system.
-- A program head fills every column here: which room, what subject,
-- which teacher, which section, on what day, and for how long.
-- ---------------------------------------------------------------------
CREATE TABLE classroom_bookings (
    booking_id     INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    classroom_id   INT UNSIGNED NOT NULL,
    subject_id     INT UNSIGNED NOT NULL,
    teacher_id     INT UNSIGNED NOT NULL,
    section_id     INT UNSIGNED NOT NULL,
    booked_by      INT UNSIGNED NOT NULL,             -- program_head_id who made/owns the booking
    school_year    VARCHAR(9)  NOT NULL,               -- e.g. '2025-2026'
    semester       ENUM('1st Semester','2nd Semester','Summer') NOT NULL,
    day_of_week    ENUM('Monday','Tuesday','Wednesday','Thursday','Friday','Saturday') NOT NULL,
    start_time     TIME NOT NULL,
    end_time       TIME NOT NULL,
    status         ENUM('active','cancelled') NOT NULL DEFAULT 'active',
    created_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at     TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    FOREIGN KEY (classroom_id) REFERENCES classrooms(classroom_id),
    FOREIGN KEY (subject_id)   REFERENCES subjects(subject_id),
    FOREIGN KEY (teacher_id)   REFERENCES teachers(teacher_id),
    FOREIGN KEY (section_id)   REFERENCES sections(section_id),
    FOREIGN KEY (booked_by)    REFERENCES program_heads(program_head_id),
    CHECK (end_time > start_time)
) ENGINE = InnoDB;

CREATE INDEX idx_booking_classroom ON classroom_bookings (classroom_id, day_of_week, school_year, semester, status);
CREATE INDEX idx_booking_teacher   ON classroom_bookings (teacher_id, day_of_week, school_year, semester, status);
CREATE INDEX idx_booking_section   ON classroom_bookings (section_id, day_of_week, school_year, semester, status);

-- =====================================================================
-- TRIGGERS — prevent double-booking a room, a teacher, or a section
-- at an overlapping time. This is enforced at the database level so it
-- can never be bypassed, no matter what application sits on top of it.
-- =====================================================================
DELIMITER $$

CREATE TRIGGER trg_bookings_before_insert
BEFORE INSERT ON classroom_bookings
FOR EACH ROW
BEGIN
    DECLARE v_count INT;

    IF NEW.status = 'active' THEN

        SELECT COUNT(*) INTO v_count FROM classroom_bookings
        WHERE classroom_id = NEW.classroom_id AND day_of_week = NEW.day_of_week
          AND school_year = NEW.school_year AND semester = NEW.semester AND status = 'active'
          AND NEW.start_time < end_time AND NEW.end_time > start_time;
        IF v_count > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Conflict: this room is already booked for an overlapping time slot.';
        END IF;

        SELECT COUNT(*) INTO v_count FROM classroom_bookings
        WHERE teacher_id = NEW.teacher_id AND day_of_week = NEW.day_of_week
          AND school_year = NEW.school_year AND semester = NEW.semester AND status = 'active'
          AND NEW.start_time < end_time AND NEW.end_time > start_time;
        IF v_count > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Conflict: this teacher already has a class in an overlapping time slot.';
        END IF;

        SELECT COUNT(*) INTO v_count FROM classroom_bookings
        WHERE section_id = NEW.section_id AND day_of_week = NEW.day_of_week
          AND school_year = NEW.school_year AND semester = NEW.semester AND status = 'active'
          AND NEW.start_time < end_time AND NEW.end_time > start_time;
        IF v_count > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Conflict: this section already has a class in an overlapping time slot.';
        END IF;

    END IF;
END$$

CREATE TRIGGER trg_bookings_before_update
BEFORE UPDATE ON classroom_bookings
FOR EACH ROW
BEGIN
    DECLARE v_count INT;

    IF NEW.status = 'active' THEN

        SELECT COUNT(*) INTO v_count FROM classroom_bookings
        WHERE classroom_id = NEW.classroom_id AND day_of_week = NEW.day_of_week
          AND school_year = NEW.school_year AND semester = NEW.semester AND status = 'active'
          AND booking_id != NEW.booking_id
          AND NEW.start_time < end_time AND NEW.end_time > start_time;
        IF v_count > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Conflict: this room is already booked for an overlapping time slot.';
        END IF;

        SELECT COUNT(*) INTO v_count FROM classroom_bookings
        WHERE teacher_id = NEW.teacher_id AND day_of_week = NEW.day_of_week
          AND school_year = NEW.school_year AND semester = NEW.semester AND status = 'active'
          AND booking_id != NEW.booking_id
          AND NEW.start_time < end_time AND NEW.end_time > start_time;
        IF v_count > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Conflict: this teacher already has a class in an overlapping time slot.';
        END IF;

        SELECT COUNT(*) INTO v_count FROM classroom_bookings
        WHERE section_id = NEW.section_id AND day_of_week = NEW.day_of_week
          AND school_year = NEW.school_year AND semester = NEW.semester AND status = 'active'
          AND booking_id != NEW.booking_id
          AND NEW.start_time < end_time AND NEW.end_time > start_time;
        IF v_count > 0 THEN
            SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'Conflict: this section already has a class in an overlapping time slot.';
        END IF;

    END IF;
END$$

DELIMITER ;
