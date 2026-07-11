require('dotenv').config();
const mysql = require('mysql2/promise');

// A single pooled connection, used the way the project README describes as
// its "application-level" option: one shared DB account, with roles/permissions
// enforced here in the API rather than via per-person MySQL logins. Note this
// means the DB user in .env needs SELECT/INSERT/UPDATE/DELETE on every table
// (not the narrower app_student/app_teacher/app_program_head MySQL roles from
// 02_views_and_permissions.sql, which assume a real per-person DB login).
const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  port: Number(process.env.DB_PORT) || 3306,
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'classroom_booking_system',
  waitForConnections: true,
  connectionLimit: 10,
  dateStrings: true, // return DATE/TIME columns as plain strings, not JS Date objects
});

module.exports = pool;
