# Classroom Booking System — Full Stack (MySQL + Node/Express + HTML frontend)

This connects your SQL project to your HTML UI with a real Node.js/Express
API in between. Below is exactly what to run, in order.

## What's in here

```
classroom-booking-app/
├── backend/
│   ├── server.js            ← the API (Express)
│   ├── db.js                 ← MySQL connection pool
│   ├── auth.js                ← login token handling
│   ├── seed-admin.js           ← one-time script to create the first admin login
│   ├── package.json
│   ├── .env.example           ← copy to .env and fill in
│   └── sql/
│       └── 05_app_extensions.sql   ← small additive migration (see below)
└── frontend/
    └── index.html             ← the UI, now calling the API instead of fake data
```

Your original `01_schema.sql`, `02_views_and_permissions.sql`,
`03_sample_data.sql`, and `04_example_queries.sql` are unchanged — run them
exactly as your README already describes. `05_app_extensions.sql` (in
`backend/sql/`) is new; run it last, after `03_sample_data.sql`.

## 1. Set up the database

On Windows PowerShell, use `Get-Content file.sql | mysql -u root -p` instead of `<` redirection (PowerShell reserves `<` and will error with "RedirectionNotSupported").

```bash
mysql -u root -p < 01_schema.sql
mysql -u root -p < 02_views_and_permissions.sql
mysql -u root -p < 03_sample_data.sql
mysql -u root -p < backend/sql/05_app_extensions.sql
mysql -u root -p < backend/sql/06_school_closures.sql
mysql -u root -p < backend/sql/07_subject_scoping.sql
```

## 2. Set up and run the backend

```bash
cd backend
npm install
cp .env.example .env
```

Open `.env` and set your real MySQL password (`DB_PASSWORD`) and a random
`JWT_SECRET`. Then create the first admin login:

```bash
npm run seed
```

That uses `ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env` (defaults to
`admin` / `ChangeMe_123!` — change these). Now start the API:

```bash
npm start
```

You should see `Classroom Booking API listening on http://localhost:4000`.
Leave this running.

## 3. Open the frontend

`frontend/index.html` is a plain static file — just open it directly in a
browser (double-click it, or `open frontend/index.html` / drag it into a
browser tab). It calls the API at `http://<same host>:4000/api`, so as long
as the backend from step 2 is running, it'll work.

(If you'd rather serve it through Express instead of opening the file
directly, add `app.use(express.static('../frontend'))` near the top of
`server.js` and visit `http://localhost:4000/index.html` — just remember to
also change `BASE` near the top of `index.html`'s `<script>` to `/api`.)

## 4. Log in

- Admin: whatever you set in `.env` and ran through `npm run seed`.
- Everyone else: click **"New here? Create your own account"** on the login
  screen and sign up as Program Chair, Professor, or Student. (Admin
  accounts are deliberately not self-service — only an existing admin, or
  the seed script, can create one.)

The sample data from `03_sample_data.sql` (Maria Santos, Juan Dela Cruz,
etc.) exists in the database but has placeholder password hashes, so those
specific accounts can't log in until you either sign up fresh accounts or
set real passwords for them.

## What was adapted, and why

Your HTML file was a self-contained mockup: fake in-memory arrays for
users/bookings/classrooms, and even called a `renderAdmin()` function that
was never defined anywhere in the file (the admin dashboard would have
crashed). Wiring it to your real schema meant a few real changes, not just
a find-and-replace:

- **Roles**: the mock invented "Admin / Program Chair / Professor /
  Student". Your schema has `student / teacher / program_head`. I kept the
  four *labels* (an "Admin" superuser is genuinely useful for user
  management) but the values that move through the API are your schema's
  real role names — `program_head` and `teacher`, not `chair`/`professor`.
- **Bookings are recurring weekly slots**, per your schema/README (room +
  subject + teacher + section + day-of-week + start/end time + school
  year + semester) — not one-off calendar dates. The old "pick a date"
  field is gone; the booking form now matches your actual columns, and the
  double-booking trigger error message from `01_schema.sql` is surfaced
  directly in the UI (as a toast) when it fires.
- **Classroom "amenities"** wasn't a column in your schema — replaced with
  the real `room_type` field. Classroom "status" wasn't `Available`/
  `Occupied` free text — it's the real `is_active` flag, and "delete" now
  sets a room inactive rather than a hard `DELETE` (which would just fail
  the moment any booking referenced that room).
- **Login** uses a real `username` column I added in
  `05_app_extensions.sql` (your schema logs in by email/ID number; the
  mock UI's form specifically asked for a username), with bcrypt-hashed
  passwords and JWTs — nothing is stored or compared in plaintext.
- **Auth model**: the backend connects to MySQL with one shared account and
  enforces roles in the API layer (checking the `users`/`roles` tables),
  which is the "Application-level" option your own README already
  describes as the realistic path for a web app — the native
  `app_student`/`app_teacher`/`app_program_head` MySQL roles from
  `02_views_and_permissions.sql` are for direct per-person DB logins and
  aren't used by this API.
- **`renderAdmin()` was missing** — implemented it (dashboard stats +
  full schedule table).

## New: Students, Subjects, and a real Faculty view

- **Students** (sidebar, admin & program chair): every student, their
  course (program), year level, and section in one table. The edit
  button opens a modal to assign or change a student's course + year —
  pick a Program and Year Level, pick an existing Section, or create a
  new one on the spot (e.g. "BSIT, Year 2" → new section "2B"). This
  writes to the real `sections`/`students` tables — a student's course
  and year *is* their section, so assigning one sets both at once.
- **Subjects** (sidebar, admin & program chair): subjects can now be
  either global (visible when booking for any course/year — the
  default, matches all your existing sample subjects) or scoped to one
  specific course + year level. When a program chair books a room, the
  Subject dropdown automatically filters down to only the subjects
  visible for whichever Section they've selected.
- **Faculty** (sidebar) now actually works: every teacher, with their
  full list of currently scheduled classes (room, subject, section, day,
  time) pulled live from the database — not just a name-and-email list
  like before.


Permissions, My Subjects, and Announcements were already just static
placeholder screens in your original file — I left them as-is rather than
inventing scope you didn't ask for. Happy to build any of them out if you
want them next.

## New: Settings, Reports, Calendar, and free-form duration

- **Settings → Color Scheme**: pick from six accent-color presets. It
  restyles buttons, links, and highlights across the whole app instantly,
  and remembers your choice (stored in the browser, per person).
- **Settings → School Closures**: admins and program chairs can mark a
  specific calendar date as "no classes" with a reason (holiday, weather,
  etc.) — see `backend/sql/06_school_closures.sql`. This sits *on top of*
  the recurring weekly schedule rather than replacing it: your existing
  bookings still say "every Monday," and a closure just tells the calendar
  "skip this one specific Monday." It doesn't delete or edit any bookings.
- **Reports**: a real audit table — who booked which room, for what
  subject/section, and the exact timestamp it was booked and last
  changed (using the `created_at`/`updated_at` columns already in
  `classroom_bookings`). Program chairs see their own bookings; admins see
  everyone's.
- **Dashboard calendar**: the admin and program-chair dashboards now have
  a Week/Calendar toggle. Week view shows the *actual current week's
  dates* (not just generic weekday columns) with Prev/Next navigation.
  Calendar view is a real month grid — click any date to see that day's
  classes, or see "School is closed" if it falls on a closure date.
- **Free-form booking duration**: the start/end time pickers already
  allowed any length — now there's a live "Duration: Xh Ym" readout as you
  type, one-click presets (1h/2h/3h/4h/6h/8h/10h) for convenience, and the
  calendar/week view blocks are now sized to the class's actual duration
  (a 1-hour class and a 10-hour class visually look different) instead of
  every booking rendering as the same fixed-size box.

