'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');
const config = require('./config');

let db = null;

function open(file = config.dbPath) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const d = new Database(file);
  d.pragma('journal_mode = WAL');
  d.pragma('foreign_keys = ON');
  d.pragma('busy_timeout = 5000');
  d.pragma('synchronous = NORMAL');
  return d;
}

function get() {
  if (!db) db = open();
  return db;
}

function close() {
  if (db) { db.close(); db = null; }
}

/**
 * Run fn inside BEGIN IMMEDIATE so the write lock is taken before any read.
 * This is what makes check-then-insert safe across processes.
 * Nested calls reuse the outer transaction.
 */
function immediate(fn) {
  const d = get();
  if (d.inTransaction) return fn(d);
  return d.transaction(fn).immediate(d);
}

const now = () => Math.floor(Date.now() / 1000);

module.exports = { open, get, close, immediate, now };
