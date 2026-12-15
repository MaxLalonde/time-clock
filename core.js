// Time Clock rules. Pure functions over a plain `state` object; no DOM, no storage.
// Works in the browser and in Node (tests).

const MAX_TRIES = 5;
const LOCK_MS = 5 * 60 * 1000;
const ITERATIONS = 100000;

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
