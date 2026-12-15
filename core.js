// Time Clock rules. Pure functions over a plain `state` object; no DOM, no storage.
// Works in the browser and in Node (tests).

const MAX_TRIES = 5;
const LOCK_MS = 5 * 60 * 1000;
const ITERATIONS = 100000;

export function newDrive() {
  return { clientId: "", connected: false, lastAt: null, error: null, folderId: null };
}

export function newState() {
  return {
    version: 1,
    nextId: 1,
    people: [],
    punches: [],
    edits: [],
    settings: {
      adminHash: null, adminSalt: null, adminFailed: 0, adminLockedUntil: null,
      periodStart: "2026-01-05", periodDays: 7, lastBackupAt: null,
      drive: newDrive(),
    },
  };
}

const nextId = (state) => state.nextId++;
const b64 = (bytes) => btoa(String.fromCharCode(...bytes));
const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

// ---------- PINs ----------

export function validatePin(pin, min, max) {
  return typeof pin === "string" && new RegExp(`^[0-9]{${min},${max}}$`).test(pin);
}

export function newSalt() {
  return b64(crypto.getRandomValues(new Uint8Array(16)));
}

export async function hashPin(pin, saltB64) {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", hash: "SHA-256", salt: unb64(saltB64), iterations: ITERATIONS }, key, 256);
  return b64(new Uint8Array(bits));
}

// `rec` holds the hash and lock fields; `f` maps generic names to that record's field names.
const PERSON_F = { hash: "pinHash", salt: "pinSalt", failed: "failed", until: "lockedUntil" };
const ADMIN_F = { hash: "adminHash", salt: "adminSalt", failed: "adminFailed", until: "adminLockedUntil" };

async function setPin(rec, f, pin, min, max) {
  if (!validatePin(pin, min, max)) throw new Error(`PIN must be ${min} to ${max} digits`);
  rec[f.salt] = newSalt();
  rec[f.hash] = await hashPin(pin, rec[f.salt]);
  rec[f.failed] = 0;
  rec[f.until] = null;
}

async function checkPin(rec, f, pin, now) {
  if (!rec[f.hash]) return "no_pin";
  if (rec[f.until] && now < new Date(rec[f.until])) return "locked";
  if ((await hashPin(String(pin), rec[f.salt])) === rec[f.hash]) {
    rec[f.failed] = 0;
    rec[f.until] = null;
    return "ok";
  }
  rec[f.failed] = (rec[f.failed] || 0) + 1;
  if (rec[f.failed] >= MAX_TRIES) {
    rec[f.failed] = 0;
    rec[f.until] = new Date(now.getTime() + LOCK_MS).toISOString();
    return "locked";
  }
  return "wrong";
}

export const setPersonPin = (state, id, pin) => setPin(getPerson(state, id), PERSON_F, pin, 4, 6);
export const setAdminPin = (state, pin) => setPin(state.settings, ADMIN_F, pin, 4, 8);
export const checkPersonPin = (state, id, pin, now) => checkPin(getPerson(state, id), PERSON_F, pin, now);
export const checkAdminPin = (state, pin, now) => checkPin(state.settings, ADMIN_F, pin, now);

// ---------- People ----------

export function getPerson(state, id) {
  const p = state.people.find((x) => x.id === id);
  if (!p) throw new Error("Unknown person");
  return p;
}

const nameKey = (n) => n.trim().replace(/\s+/g, " ").toLowerCase();

function cleanName(state, name, exceptId) {
  const clean = String(name).trim().replace(/\s+/g, " ");
  if (!clean) throw new Error("Name is required");
  if (state.people.some((p) => p.id !== exceptId && nameKey(p.name) === nameKey(clean)))
    throw new Error("That name is already in use");
  return clean;
}

export function addPerson(state, name) {
  const person = {
    id: nextId(state), name: cleanName(state, name), active: true,
    pinHash: null, pinSalt: null, failed: 0, lockedUntil: null,
  };
  state.people.push(person);
  return person;
}

export function renamePerson(state, id, name) {
  const p = getPerson(state, id);
  p.name = cleanName(state, name, id);
}

export function setActive(state, id, active) {
  getPerson(state, id).active = !!active;
}

// ---------- Punches ----------

export function openPunch(state, personId) {
  return state.punches.find((p) => p.personId === personId && p.outAt === null && !p.voided);
}

export function toggle(state, personId, now) {
  const person = getPerson(state, personId);
  const open = openPunch(state, personId);
  if (open) {
    open.outAt = now.toISOString();
    return { action: "out", punch: open };
  }
  if (!person.active) throw new Error("This person is inactive");
  const punch = {
    id: nextId(state), personId, inAt: now.toISOString(), outAt: null,
    voided: false, source: "tablet", createdAt: now.toISOString(),
  };
  state.punches.push(punch);
  return { action: "in", punch };
}

// Check a would-be punch against the rules; throws before anything is changed.
function checkPunch(state, candidate, now, ignoreId) {
  const inT = Date.parse(candidate.inAt);
  if (Number.isNaN(inT)) throw new Error("In time is not a valid time");
  if (candidate.outAt !== null) {
    const outT = Date.parse(candidate.outAt);
    if (Number.isNaN(outT)) throw new Error("Out time is not a valid time");
    if (outT <= inT) throw new Error("Out time must be after in time");
    if (outT > now.getTime()) throw new Error("Out time is in the future");
  }
  if (inT > now.getTime()) throw new Error("In time is in the future");
  if (candidate.outAt === null && !candidate.voided &&
      state.punches.some((p) => p.id !== ignoreId && p.personId === candidate.personId && p.outAt === null && !p.voided))
    throw new Error("This person already has an open punch");
}

function needReason(reason) {
  if (!String(reason || "").trim()) throw new Error("A reason is required");
  return String(reason).trim();
}

export function editPunch(state, punchId, changes, reason, editedAt) {
  const punch = state.punches.find((p) => p.id === punchId);
  if (!punch) throw new Error("Unknown punch");
  const why = needReason(reason);
  const next = { ...punch, ...changes };
  checkPunch(state, next, editedAt, punchId);
  state.edits.push({
    id: nextId(state), punchId, editedAt: editedAt.toISOString(),
    oldIn: punch.inAt, oldOut: punch.outAt, oldVoided: punch.voided,
    newIn: next.inAt, newOut: next.outAt, newVoided: next.voided, reason: why,
  });
  Object.assign(punch, { inAt: next.inAt, outAt: next.outAt, voided: next.voided });
  return punch;
}

export function addPunch(state, personId, inAt, outAt, reason, now) {
  getPerson(state, personId);
  const why = needReason(reason);
  const punch = { personId, inAt, outAt, voided: false, source: "admin", createdAt: now.toISOString() };
  checkPunch(state, punch, now, null);
  punch.id = nextId(state);
  state.punches.push(punch);
  state.edits.push({
    id: nextId(state), punchId: punch.id, editedAt: now.toISOString(),
    oldIn: null, oldOut: null, oldVoided: null, newIn: inAt, newOut: outAt, newVoided: false, reason: why,
  });
  return punch;
}

// ---------- Hours, CSV, backup ----------

const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Local calendar arithmetic, not milliseconds, so a clock change never shifts midnight.
export function periodFor(settings, date) {
  const [y, m, d] = settings.periodStart.split("-").map(Number);
  const days = settings.periodDays;
  const dayNum = (x) => Math.round(Date.UTC(x.getFullYear(), x.getMonth(), x.getDate()) / 86400000);
  const offset = Math.floor((dayNum(date) - Math.round(Date.UTC(y, m - 1, d) / 86400000)) / days);
  return {
    start: new Date(y, m - 1, d + offset * days),
    end: new Date(y, m - 1, d + (offset + 1) * days),
  };
}

export function formatPeriod(period) {
  return { start: ymd(period.start), end: ymd(new Date(period.end.getFullYear(), period.end.getMonth(), period.end.getDate() - 1)) };
}

export function hoursByPerson(state, period) {
  const lo = period.start.getTime(), hi = period.end.getTime();
  const rows = [];
  for (const person of state.people) {
    const mine = state.punches.filter((p) => {
      const t = Date.parse(p.inAt);
      return p.personId === person.id && !p.voided && t >= lo && t < hi;
    });
    if (!mine.length && !person.active) continue;
    const closed = mine.filter((p) => p.outAt !== null);
    rows.push({
      personId: person.id, name: person.name,
      seconds: closed.reduce((sum, p) => sum + (Date.parse(p.outAt) - Date.parse(p.inAt)) / 1000, 0),
      punches: closed.length,
      open: mine.some((p) => p.outAt === null),
    });
  }
  return rows.sort((a, b) => a.name.localeCompare(b.name));
}

function csvField(v) {
  let s = String(v);
  if (/^[=+\-@]/.test(s)) s = "'" + s;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(rows, period) {
  const { start, end } = formatPeriod(period);
  const lines = [["person", "period_start", "period_end", "total_hours", "punches"]];
  for (const r of rows) lines.push([r.name, start, end, (r.seconds / 3600).toFixed(2), r.punches]);
  return lines.map((l) => l.map(csvField).join(",")).join("\r\n") + "\r\n";
}

export function exportBackup(state) {
  return JSON.stringify(state, null, 2);
}

const isStr = (v) => typeof v === "string";
const isIso = (v) => isStr(v) && !Number.isNaN(Date.parse(v));
const isIsoOrNull = (v) => v === null || isIso(v);

export function parseBackup(text) {
  let s;
  try { s = JSON.parse(text); } catch { throw new Error("That file is not a Time Clock backup (not valid JSON)"); }
  const fail = (why) => { throw new Error(`Not a valid Time Clock backup: ${why}`); };
  if (!s || typeof s !== "object" || Array.isArray(s)) fail("wrong shape");
  if (s.version !== 1) fail("unknown version");
  for (const k of ["people", "punches", "edits"]) if (!Array.isArray(s[k])) fail(`${k} missing`);
  if (!s.settings || typeof s.settings !== "object") fail("settings missing");
  if (!Number.isInteger(s.nextId)) fail("nextId missing");
  const st = s.settings;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(st.periodStart) || Number.isNaN(Date.parse(st.periodStart))) fail("period start");
  if (!Number.isInteger(st.periodDays) || st.periodDays < 1 || st.periodDays > 31) fail("period length");
  const ids = new Set();
  const take = (id) => { if (!Number.isInteger(id) || ids.has(id)) fail("bad or repeated id"); ids.add(id); };
  for (const p of s.people) {
    take(p.id);
    if (!isStr(p.name) || !p.name.trim() || typeof p.active !== "boolean") fail("a person is malformed");
  }
  const people = new Set(s.people.map((p) => p.id));
  const punches = new Set();
  for (const p of s.punches) {
    take(p.id); punches.add(p.id);
    if (!people.has(p.personId)) fail("a punch points at a missing person");
    if (!isIso(p.inAt) || !isIsoOrNull(p.outAt) || typeof p.voided !== "boolean") fail("a punch is malformed");
  }
  for (const e of s.edits) {
    take(e.id);
    if (!punches.has(e.punchId)) fail("an edit points at a missing punch");
    if (!isStr(e.reason) || !e.reason.trim()) fail("an edit has no reason");
  }
  if (s.nextId <= Math.max(0, ...ids)) fail("nextId too small");
  s.settings.drive = { ...newDrive(), ...(s.settings.drive || {}) };
  return structuredClone(s);
}

// ---------- Drive backup rules (the Google calls themselves live in drive.js) ----------

const KEEP_DAYS = 14;
const NAME_RE = /^timeclock-backup-\d{4}-\d{2}-\d{2}\.json$/;

// The most recent local 23:00 at or before `now`.
function lastCutoff(now) {
  const c = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 23, 0);
  return c > now ? new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1, 23, 0) : c;
}

// One backup per night after 11pm, and a catch-up the next time the app is open after a missed night.
export function shouldBackup(now, lastISO) {
  return !lastISO || new Date(lastISO) < lastCutoff(now);
}

export function driveWarning(state, now) {
  const d = state.settings.drive;
  if (!d.connected) return null;
  if (d.error) return `Drive backup problem: ${d.error}`;
  if (!d.lastAt || now - new Date(d.lastAt) > 36 * 3600 * 1000) return "No Drive backup in the last 36 hours.";
  return null;
}

export function backupName(date) {
  return `timeclock-backup-${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}.json`;
}

// Files to delete so only the newest `keep` dated backups remain; other files are never touched.
export function filesToPrune(files, keep = KEEP_DAYS) {
  return files.filter((f) => NAME_RE.test(f.name)).sort((a, b) => b.name.localeCompare(a.name)).slice(keep);
}
