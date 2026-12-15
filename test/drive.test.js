process.env.TZ = "America/Toronto";
import test from "node:test";
import assert from "node:assert/strict";
import { newState, shouldBackup, driveWarning, backupName, filesToPrune, parseBackup, exportBackup } from "../core.js";

const L = (y, m, d, h = 0, min = 0) => new Date(y, m - 1, d, h, min);

test("shouldBackup: never backed up means yes", () => {
  assert.equal(shouldBackup(L(2026, 3, 2, 9), null), true);
});

test("shouldBackup: runs once after the 11pm cutoff, not before", () => {
  const last = L(2026, 3, 1, 23, 5).toISOString();
  assert.equal(shouldBackup(L(2026, 3, 2, 22, 59), last), false);
  assert.equal(shouldBackup(L(2026, 3, 2, 23, 0), last), true);
  const done = L(2026, 3, 2, 23, 5).toISOString();
  assert.equal(shouldBackup(L(2026, 3, 2, 23, 40), done), false);
  assert.equal(shouldBackup(L(2026, 3, 3, 8, 0), done), false);
});

test("shouldBackup: catches up in the morning after a missed night", () => {
  const last = L(2026, 3, 1, 9, 0).toISOString(); // manual backup, then nothing at 11pm
  assert.equal(shouldBackup(L(2026, 3, 2, 8, 0), last), true);
});

test("driveWarning: only when connected, and for errors or 36h+ without a backup", () => {
  const now = L(2026, 3, 5, 12);
  const s = newState();
  assert.equal(driveWarning(s, now), null); // not connected
  s.settings.drive.connected = true;
  s.settings.drive.lastAt = L(2026, 3, 5, 1).toISOString();
  assert.equal(driveWarning(s, now), null);
  s.settings.drive.lastAt = L(2026, 3, 3, 23).toISOString();
  assert.match(driveWarning(s, now), /Drive/);
  s.settings.drive.lastAt = L(2026, 3, 5, 1).toISOString();
  s.settings.drive.error = "sign-in expired";
  assert.match(driveWarning(s, now), /sign-in expired/);
  s.settings.drive.error = null;
  s.settings.drive.lastAt = null;
  assert.match(driveWarning(s, now), /Drive/);
});

test("backupName uses the local date", () => {
  assert.equal(backupName(L(2026, 3, 2, 23, 30)), "timeclock-backup-2026-03-02.json");
});

test("filesToPrune keeps the newest 14 and ignores files it does not recognise", () => {
  const files = [];
  for (let d = 1; d <= 16; d++) files.push({ id: `f${d}`, name: `timeclock-backup-2026-03-${String(d).padStart(2, "0")}.json` });
  files.push({ id: "other", name: "notes.txt" });
  const gone = filesToPrune(files, 14).map((f) => f.id).sort();
  assert.deepEqual(gone, ["f1", "f2"]);
  assert.deepEqual(filesToPrune(files.slice(0, 5), 14), []);
});

test("old backups without drive settings still restore, with defaults", () => {
  const s = newState();
  const j = JSON.parse(exportBackup(s));
  delete j.settings.drive;
  assert.deepEqual(parseBackup(JSON.stringify(j)), s);
});
