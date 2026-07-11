require('dotenv').config();
const express = require('express');
const cors = require('cors');
const bcrypt = require('bcryptjs');
const pool = require('./db');
const { signToken, requireAuth, requireRole } = require('./auth');

const app = express();
app.use(cors());
app.use(express.json());

const DAY_ORDER = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

// Roles as they actually exist in the `roles` table. The frontend used to
// invent its own labels ("Program Chair", "Professor") — we keep those as
// *display* labels only; every value that moves through the API uses these.
const ROLES = ['student', 'teacher', 'program_head', 'admin'];

function fullName(row) {
  return `${row.first_name} ${row.last_name}`;
}

// Turns a MySQL trigger's SIGNAL error (used for double-booking conflicts)
// into a clean 409 response instead of a raw 500.
function handleDbError(res, err, fallbackMessage) {
  if (err && err.sqlState === '45000') {
    return res.status(409).json({ error: err.sqlMessage });
  }
  if (err && err.errno === 1062) {
    return res.status(409).json({ error: 'That value is already in use.' });
  }
  if (err && (err.errno === 1451 || err.errno === 1216)) {
    return res.status(409).json({ error: 'That record is still referenced elsewhere (e.g. existing bookings) and cannot be removed.' });
  }
  console.error(err);
  return res.status(500).json({ error: fallbackMessage || 'Something went wrong.' });
}

/* =====================================================================
   AUTH
   ===================================================================== */

// Looks up the role-specific id (program_head_id / teacher_id / section_id
// for a student) so it can be embedded in the JWT and used later for
// ownership checks and schedule filtering, without a DB hit on every request.
async function loadRoleContext(userId, roleName) {
  if (roleName === 'program_head') {
    const [rows] = await pool.query('SELECT program_head_id, program_id FROM program_heads WHERE user_id=?', [userId]);
    return rows[0] ? { program_head_id: rows[0].program_head_id, program_id: rows[0].program_id } : {};
  }
  if (roleName === 'teacher') {
    const [rows] = await pool.query('SELECT teacher_id, program_id FROM teachers WHERE user_id=?', [userId]);
    return rows[0] ? { teacher_id: rows[0].teacher_id, program_id: rows[0].program_id } : {};
  }
  if (roleName === 'student') {
    const [rows] = await pool.query('SELECT student_id, section_id FROM students WHERE user_id=?', [userId]);
    return rows[0] ? { student_id: rows[0].student_id, section_id: rows[0].section_id } : {};
  }
  return {};
}

app.post('/api/auth/signup', async (req, res) => {
  const { first_name, last_name, username, email, password, role } = req.body;
  // Admin accounts are never created through public signup — only seeded
  // (see seed-admin.js) or created by an existing admin via POST /api/users.
  const allowedSelfSignupRoles = ['student', 'teacher', 'program_head'];
  if (!first_name || !last_name || !username || !email || !password || !role) {
    return res.status(400).json({ error: 'All fields are required.' });
  }
  if (!allowedSelfSignupRoles.includes(role)) {
    return res.status(400).json({ error: 'Invalid role.' });
  }

  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();

    const [existing] = await conn.query('SELECT user_id FROM users WHERE username=? OR email=?', [username, email]);
    if (existing.length) {
      await conn.rollback();
      return res.status(409).json({ error: 'That username or email is already taken.' });
    }

    const [[roleRow]] = await conn.query('SELECT role_id FROM roles WHERE role_name=?', [role]);
    if (!roleRow) throw new Error('Role not found — did you run 05_app_extensions.sql?');

    const passwordHash = await bcrypt.hash(password, 10);
    const idNumber = `${role.toUpperCase().slice(0, 2)}-${Date.now()}`;

    const [userResult] = await conn.query(
      `INSERT INTO users (id_number, first_name, last_name, email, username, password_hash, role_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [idNumber, first_name, last_name, email, username, passwordHash, roleRow.role_id]
    );
    const userId = userResult.insertId;

    if (role === 'program_head') {
      const [[program]] = await conn.query('SELECT program_id FROM programs ORDER BY program_id LIMIT 1');
      if (!program) throw new Error('No programs exist yet — an admin needs to create one first.');
      await conn.query('INSERT INTO program_heads (user_id, program_id) VALUES (?, ?)', [userId, program.program_id]);
    } else if (role === 'teacher') {
      const [[program]] = await conn.query('SELECT program_id FROM programs ORDER BY program_id LIMIT 1');
      await conn.query('INSERT INTO teachers (user_id, program_id) VALUES (?, ?)', [userId, program ? program.program_id : null]);
    } else if (role === 'student') {
      await conn.query('INSERT INTO students (user_id, section_id) VALUES (?, NULL)', [userId]);
    }

    await conn.commit();

    const roleContext = await loadRoleContext(userId, role);
    const token = signToken({ user_id: userId, role, name: `${first_name} ${last_name}`, ...roleContext });
    res.status(201).json({ token, user: { user_id: userId, role, name: `${first_name} ${last_name}`, email, username, ...roleContext } });
  } catch (err) {
    await conn.rollback();
    handleDbError(res, err, 'Could not create account.');
  } finally {
    conn.release();
  }
});

app.post('/api/auth/login', async (req, res) => {
  const { username, password } = req.body;
  if (!username || !password) return res.status(400).json({ error: 'Username and password are required.' });

  try {
    const [rows] = await pool.query(
      `SELECT u.user_id, u.first_name, u.last_name, u.email, u.username, u.password_hash, u.is_active, r.role_name
       FROM users u JOIN roles r ON u.role_id = r.role_id
       WHERE u.username = ? OR u.email = ?`,
      [username, username]
    );
    const user = rows[0];
    if (!user || !user.is_active) return res.status(401).json({ error: 'Incorrect username or password.' });

    const ok = await bcrypt.compare(password, user.password_hash);
    if (!ok) return res.status(401).json({ error: 'Incorrect username or password.' });

    const roleContext = await loadRoleContext(user.user_id, user.role_name);
    const token = signToken({ user_id: user.user_id, role: user.role_name, name: fullName(user), ...roleContext });
    res.json({
      token,
      user: { user_id: user.user_id, role: user.role_name, name: fullName(user), email: user.email, username: user.username, ...roleContext },
    });
  } catch (err) {
    handleDbError(res, err, 'Could not log in.');
  }
});

app.get('/api/me', requireAuth, (req, res) => res.json({ user: req.user }));

/* =====================================================================
   SCHEDULE (read-only — everyone logged in can see the full schedule,
   matching the READ column in the README's access table)
   ===================================================================== */

app.get('/api/schedule', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT * FROM vw_classroom_schedule WHERE status='active'
       ORDER BY FIELD(day_of_week,'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'), start_time`
    );
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load the schedule.');
  }
});

// A role-scoped slice of the schedule: a teacher's own classes, a
// student's own section's classes, or (for admin/program_head) everything.
app.get('/api/my-schedule', requireAuth, async (req, res) => {
  try {
    let where = "cb.status='active'";
    const params = [];
    if (req.user.role === 'teacher') {
      where += ' AND cb.teacher_id=?';
      params.push(req.user.teacher_id);
    } else if (req.user.role === 'student') {
      if (!req.user.section_id) return res.json([]); // not assigned to a section yet
      where += ' AND cb.section_id=?';
      params.push(req.user.section_id);
    }
    const [rows] = await pool.query(
      `SELECT cb.booking_id, cr.room_name, cr.building, sub.subject_code, sub.subject_name,
              CONCAT(tu.first_name,' ',tu.last_name) AS teacher_name, sec.section_name,
              cb.day_of_week, cb.start_time, cb.end_time, cb.school_year, cb.semester, cb.status
       FROM classroom_bookings cb
       JOIN classrooms cr ON cb.classroom_id=cr.classroom_id
       JOIN subjects sub ON cb.subject_id=sub.subject_id
       JOIN teachers t ON cb.teacher_id=t.teacher_id
       JOIN users tu ON t.user_id=tu.user_id
       JOIN sections sec ON cb.section_id=sec.section_id
       WHERE ${where}
       ORDER BY FIELD(cb.day_of_week,'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'), cb.start_time`,
      params
    );
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load your schedule.');
  }
});

/* =====================================================================
   BOOKINGS (create/edit/delete — admin & program_head only, per README)
   ===================================================================== */

app.get('/api/bookings', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  try {
    let where = "cb.status='active'";
    const params = [];
    // A program head only manages their own bookings; admin sees everything.
    if (req.user.role === 'program_head') {
      where += ' AND cb.booked_by=?';
      params.push(req.user.program_head_id);
    }
    const [rows] = await pool.query(
      `SELECT cb.booking_id, cb.classroom_id, cb.subject_id, cb.teacher_id, cb.section_id, cb.booked_by,
              cb.school_year, cb.semester, cb.day_of_week, cb.start_time, cb.end_time, cb.status,
              cr.room_name, cr.building, cr.capacity,
              sub.subject_code, sub.subject_name,
              CONCAT(tu.first_name,' ',tu.last_name) AS teacher_name,
              sec.section_name,
              CONCAT(pu.first_name,' ',pu.last_name) AS booked_by_name
       FROM classroom_bookings cb
       JOIN classrooms cr ON cb.classroom_id=cr.classroom_id
       JOIN subjects sub ON cb.subject_id=sub.subject_id
       JOIN teachers t ON cb.teacher_id=t.teacher_id
       JOIN users tu ON t.user_id=tu.user_id
       JOIN sections sec ON cb.section_id=sec.section_id
       JOIN program_heads ph ON cb.booked_by=ph.program_head_id
       JOIN users pu ON ph.user_id=pu.user_id
       WHERE ${where}
       ORDER BY cb.created_at DESC`,
      params
    );
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load bookings.');
  }
});

app.post('/api/bookings', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { classroom_id, subject_id, teacher_id, section_id, school_year, semester, day_of_week, start_time, end_time } = req.body;
  let { booked_by } = req.body;

  if (!classroom_id || !subject_id || !teacher_id || !section_id || !school_year || !semester || !day_of_week || !start_time || !end_time) {
    return res.status(400).json({ error: 'All booking fields are required.' });
  }

  if (req.user.role === 'program_head') {
    booked_by = req.user.program_head_id; // program heads can only book under their own name
  } else if (req.user.role === 'admin') {
    if (!booked_by) return res.status(400).json({ error: 'Select which program head this booking is under.' });
  }

  try {
    const [result] = await pool.query(
      `INSERT INTO classroom_bookings
        (classroom_id, subject_id, teacher_id, section_id, booked_by, school_year, semester, day_of_week, start_time, end_time)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [classroom_id, subject_id, teacher_id, section_id, booked_by, school_year, semester, day_of_week, start_time, end_time]
    );
    res.status(201).json({ booking_id: result.insertId });
  } catch (err) {
    // This is where the double-booking trigger from 01_schema.sql fires
    handleDbError(res, err, 'Could not create the booking.');
  }
});

app.put('/api/bookings/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { id } = req.params;
  try {
    const [[existing]] = await pool.query('SELECT booked_by FROM classroom_bookings WHERE booking_id=?', [id]);
    if (!existing) return res.status(404).json({ error: 'Booking not found.' });
    if (req.user.role === 'program_head' && existing.booked_by !== req.user.program_head_id) {
      return res.status(403).json({ error: 'You can only edit your own bookings.' });
    }

    const fields = ['classroom_id', 'subject_id', 'teacher_id', 'section_id', 'school_year', 'semester', 'day_of_week', 'start_time', 'end_time', 'status'];
    const updates = [];
    const params = [];
    for (const f of fields) {
      if (req.body[f] !== undefined) {
        updates.push(`${f} = ?`);
        params.push(req.body[f]);
      }
    }
    if (!updates.length) return res.status(400).json({ error: 'Nothing to update.' });
    params.push(id);

    await pool.query(`UPDATE classroom_bookings SET ${updates.join(', ')} WHERE booking_id = ?`, params);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not update the booking.');
  }
});

app.delete('/api/bookings/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { id } = req.params;
  try {
    const [[existing]] = await pool.query('SELECT booked_by FROM classroom_bookings WHERE booking_id=?', [id]);
    if (!existing) return res.status(404).json({ error: 'Booking not found.' });
    if (req.user.role === 'program_head' && existing.booked_by !== req.user.program_head_id) {
      return res.status(403).json({ error: 'You can only delete your own bookings.' });
    }
    await pool.query('DELETE FROM classroom_bookings WHERE booking_id=?', [id]);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not delete the booking.');
  }
});

/* =====================================================================
   CLASSROOMS
   ===================================================================== */

app.get('/api/classrooms', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM classrooms ORDER BY room_name');
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load classrooms.');
  }
});

app.post('/api/classrooms', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { room_name, building, floor_level, capacity, room_type } = req.body;
  if (!room_name) return res.status(400).json({ error: 'Room name is required.' });
  try {
    const [result] = await pool.query(
      'INSERT INTO classrooms (room_name, building, floor_level, capacity, room_type) VALUES (?, ?, ?, ?, ?)',
      [room_name, building || null, floor_level || null, capacity || null, room_type || 'Lecture']
    );
    res.status(201).json({ classroom_id: result.insertId });
  } catch (err) {
    handleDbError(res, err, 'Could not create the classroom.');
  }
});

app.put('/api/classrooms/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { id } = req.params;
  const fields = ['room_name', 'building', 'floor_level', 'capacity', 'room_type', 'is_active'];
  const updates = [];
  const params = [];
  for (const f of fields) {
    if (req.body[f] !== undefined) {
      updates.push(`${f} = ?`);
      params.push(req.body[f]);
    }
  }
  if (!updates.length) return res.status(400).json({ error: 'Nothing to update.' });
  params.push(id);
  try {
    await pool.query(`UPDATE classrooms SET ${updates.join(', ')} WHERE classroom_id = ?`, params);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not update the classroom.');
  }
});

// "Delete" = mark inactive (closed for maintenance / retired), matching the
// is_active flag the schema already defines, rather than a hard DELETE that
// would just fail once any booking references the room.
app.delete('/api/classrooms/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  try {
    await pool.query('UPDATE classrooms SET is_active = FALSE WHERE classroom_id = ?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not remove the classroom.');
  }
});

/* =====================================================================
   LOOKUP DATA for booking/user forms
   ===================================================================== */

// program_id/year_level are nullable — NULL means "visible to every
// course and year" (a global subject). Set means "only relevant to this
// specific program + year level," which the frontend uses to filter the
// subject list shown when booking a class for a given section.
app.get('/api/subjects', requireAuth, async (req, res) => {
  const [rows] = await pool.query(
    `SELECT s.*, p.program_code, p.program_name
     FROM subjects s LEFT JOIN programs p ON s.program_id = p.program_id
     ORDER BY s.subject_code`
  );
  res.json(rows);
});

app.post('/api/subjects', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { subject_code, subject_name, units, program_id, year_level } = req.body;
  if (!subject_code || !subject_name) return res.status(400).json({ error: 'Subject code and name are required.' });
  try {
    const [result] = await pool.query(
      'INSERT INTO subjects (subject_code, subject_name, units, program_id, year_level) VALUES (?, ?, ?, ?, ?)',
      [subject_code, subject_name, units || 3.0, program_id || null, year_level || null]
    );
    res.status(201).json({ subject_id: result.insertId });
  } catch (err) {
    handleDbError(res, err, 'Could not create the subject.');
  }
});

app.put('/api/subjects/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { subject_code, subject_name, units, program_id, year_level } = req.body;
  try {
    await pool.query(
      `UPDATE subjects SET subject_code=?, subject_name=?, units=?, program_id=?, year_level=? WHERE subject_id=?`,
      [subject_code, subject_name, units || 3.0, program_id || null, year_level || null, req.params.id]
    );
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not update the subject.');
  }
});

app.delete('/api/subjects/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  try {
    await pool.query('DELETE FROM subjects WHERE subject_id=?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not delete the subject.');
  }
});

app.get('/api/sections', requireAuth, async (req, res) => {
  const [rows] = await pool.query(
    `SELECT sec.*, p.program_code, p.program_name
     FROM sections sec JOIN programs p ON sec.program_id = p.program_id
     ORDER BY p.program_code, sec.year_level, sec.section_name`
  );
  res.json(rows);
});

app.post('/api/sections', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { section_name, program_id, year_level } = req.body;
  if (!section_name || !program_id || !year_level) return res.status(400).json({ error: 'Section name, course, and year level are required.' });
  try {
    const [result] = await pool.query(
      'INSERT INTO sections (section_name, program_id, year_level) VALUES (?, ?, ?)',
      [section_name, program_id, year_level]
    );
    res.status(201).json({ section_id: result.insertId });
  } catch (err) {
    handleDbError(res, err, 'Could not create the section.');
  }
});

app.get('/api/teachers', requireAuth, async (req, res) => {
  const [rows] = await pool.query(
    `SELECT t.teacher_id, CONCAT(u.first_name,' ',u.last_name) AS name
     FROM teachers t JOIN users u ON t.user_id = u.user_id ORDER BY name`
  );
  res.json(rows);
});

app.get('/api/program-heads', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT ph.program_head_id, CONCAT(u.first_name,' ',u.last_name) AS name
     FROM program_heads ph JOIN users u ON ph.user_id = u.user_id ORDER BY name`
  );
  res.json(rows);
});

app.get('/api/programs', requireAuth, async (req, res) => {
  const [rows] = await pool.query('SELECT * FROM programs ORDER BY program_name');
  res.json(rows);
});

/* =====================================================================
   STUDENTS — course (program) + year-level assignment
   (admin and program_head can both manage this)
   ===================================================================== */

app.get('/api/students', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT st.student_id, u.user_id, u.first_name, u.last_name, u.email, u.username,
            sec.section_id, sec.section_name, sec.year_level, p.program_id, p.program_code, p.program_name
     FROM students st
     JOIN users u ON st.user_id = u.user_id
     LEFT JOIN sections sec ON st.section_id = sec.section_id
     LEFT JOIN programs p ON sec.program_id = p.program_id
     ORDER BY u.last_name, u.first_name`
  );
  res.json(rows);
});

// Assign (or re-assign) a student's course + year level, expressed as a section.
app.put('/api/students/:studentId/section', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { section_id } = req.body;
  try {
    await pool.query('UPDATE students SET section_id=? WHERE student_id=?', [section_id || null, req.params.studentId]);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not update the student\u2019s section.');
  }
});

/* =====================================================================
   USERS (admin only)
   ===================================================================== */

app.get('/api/users', requireAuth, requireRole('admin'), async (req, res) => {
  const [rows] = await pool.query(
    `SELECT u.user_id, u.first_name, u.last_name, u.email, u.username, u.is_active, r.role_name
     FROM users u JOIN roles r ON u.role_id = r.role_id
     ORDER BY u.last_name, u.first_name`
  );
  res.json(rows);
});

app.post('/api/users', requireAuth, requireRole('admin'), async (req, res) => {
  const { first_name, last_name, username, email, password, role, section_id } = req.body;
  if (!first_name || !last_name || !username || !email || !password || !role || !ROLES.includes(role)) {
    return res.status(400).json({ error: 'All fields are required and role must be valid.' });
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[roleRow]] = await conn.query('SELECT role_id FROM roles WHERE role_name=?', [role]);
    const passwordHash = await bcrypt.hash(password, 10);
    const idNumber = `${role.toUpperCase().slice(0, 2)}-${Date.now()}`;
    const [result] = await conn.query(
      `INSERT INTO users (id_number, first_name, last_name, email, username, password_hash, role_id)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [idNumber, first_name, last_name, email, username, passwordHash, roleRow.role_id]
    );
    const userId = result.insertId;
    if (role === 'program_head') {
      const [[program]] = await conn.query('SELECT program_id FROM programs ORDER BY program_id LIMIT 1');
      if (program) await conn.query('INSERT INTO program_heads (user_id, program_id) VALUES (?, ?)', [userId, program.program_id]);
    } else if (role === 'teacher') {
      const [[program]] = await conn.query('SELECT program_id FROM programs ORDER BY program_id LIMIT 1');
      await conn.query('INSERT INTO teachers (user_id, program_id) VALUES (?, ?)', [userId, program ? program.program_id : null]);
    } else if (role === 'student') {
      await conn.query('INSERT INTO students (user_id, section_id) VALUES (?, ?)', [userId, section_id || null]);
    }
    await conn.commit();
    res.status(201).json({ user_id: userId });
  } catch (err) {
    await conn.rollback();
    handleDbError(res, err, 'Could not create the user.');
  } finally {
    conn.release();
  }
});

app.put('/api/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
  const { id } = req.params;
  const { first_name, last_name, email, username, password } = req.body;
  const fields = [];
  const params = [];
  if (first_name) { fields.push('first_name=?'); params.push(first_name); }
  if (last_name) { fields.push('last_name=?'); params.push(last_name); }
  if (email) { fields.push('email=?'); params.push(email); }
  if (username) { fields.push('username=?'); params.push(username); }
  if (password) { fields.push('password_hash=?'); params.push(await bcrypt.hash(password, 10)); }
  if (!fields.length) return res.status(400).json({ error: 'Nothing to update.' });
  params.push(id);
  try {
    await pool.query(`UPDATE users SET ${fields.join(', ')} WHERE user_id=?`, params);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not update the user.');
  }
});

app.delete('/api/users/:id', requireAuth, requireRole('admin'), async (req, res) => {
  try {
    await pool.query('DELETE FROM users WHERE user_id=?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not remove the user — they likely still have bookings on record.');
  }
});

/* =====================================================================
   SCHOOL CLOSURES (no-class days — a calendar-date exception layered on
   top of the recurring weekly schedule; see 06_school_closures.sql)
   ===================================================================== */

app.get('/api/closures', requireAuth, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM school_closures ORDER BY closure_date');
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load school closures.');
  }
});

app.post('/api/closures', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  const { closure_date, reason } = req.body;
  if (!closure_date || !reason) return res.status(400).json({ error: 'A date and reason are required.' });
  try {
    const [result] = await pool.query(
      'INSERT INTO school_closures (closure_date, reason, created_by) VALUES (?, ?, ?)',
      [closure_date, reason, req.user.user_id]
    );
    res.status(201).json({ closure_id: result.insertId });
  } catch (err) {
    handleDbError(res, err, 'Could not add that closure.');
  }
});

app.delete('/api/closures/:id', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  try {
    await pool.query('DELETE FROM school_closures WHERE closure_id=?', [req.params.id]);
    res.json({ ok: true });
  } catch (err) {
    handleDbError(res, err, 'Could not remove that closure.');
  }
});

/* =====================================================================
   FACULTY — every teacher, with their scheduled classes
   ===================================================================== */

app.get('/api/faculty-schedule', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT t.teacher_id, CONCAT(u.first_name,' ',u.last_name) AS teacher_name, u.email,
              cb.booking_id, cr.room_name, sub.subject_code, sub.subject_name,
              sec.section_name, cb.day_of_week, cb.start_time, cb.end_time, cb.status
       FROM teachers t
       JOIN users u ON t.user_id = u.user_id
       LEFT JOIN classroom_bookings cb ON cb.teacher_id = t.teacher_id AND cb.status = 'active'
       LEFT JOIN classrooms cr ON cb.classroom_id = cr.classroom_id
       LEFT JOIN subjects sub ON cb.subject_id = sub.subject_id
       LEFT JOIN sections sec ON cb.section_id = sec.section_id
       ORDER BY teacher_name, FIELD(cb.day_of_week,'Monday','Tuesday','Wednesday','Thursday','Friday','Saturday'), cb.start_time`
    );
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load faculty schedules.');
  }
});

/* =====================================================================
   REPORTS — who booked what room, and when they booked it
   ===================================================================== */

app.get('/api/reports/bookings-audit', requireAuth, requireRole('admin', 'program_head'), async (req, res) => {
  try {
    let where = '1=1';
    const params = [];
    if (req.user.role === 'program_head') {
      where += ' AND cb.booked_by=?';
      params.push(req.user.program_head_id);
    }
    const [rows] = await pool.query(
      `SELECT cb.booking_id, cr.room_name, cr.building,
              sub.subject_code, sub.subject_name,
              CONCAT(tu.first_name,' ',tu.last_name) AS teacher_name,
              sec.section_name,
              CONCAT(pu.first_name,' ',pu.last_name) AS booked_by_name,
              cb.day_of_week, cb.start_time, cb.end_time, cb.school_year, cb.semester,
              cb.status, cb.created_at, cb.updated_at
       FROM classroom_bookings cb
       JOIN classrooms cr ON cb.classroom_id=cr.classroom_id
       JOIN subjects sub ON cb.subject_id=sub.subject_id
       JOIN teachers t ON cb.teacher_id=t.teacher_id
       JOIN users tu ON t.user_id=tu.user_id
       JOIN sections sec ON cb.section_id=sec.section_id
       JOIN program_heads ph ON cb.booked_by=ph.program_head_id
       JOIN users pu ON ph.user_id=pu.user_id
       WHERE ${where}
       ORDER BY cb.created_at DESC`,
      params
    );
    res.json(rows);
  } catch (err) {
    handleDbError(res, err, 'Could not load the report.');
  }
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => console.log(`Classroom Booking API listening on http://localhost:${PORT}`));

