process.env.TZ = "America/Toronto";
import test from "node:test";
import assert from "node:assert/strict";
import {
  newState, addPerson, addPunch, toggle, editPunch, periodFor, hoursByPerson, formatPeriod,
  toCsv, exportBackup, parseBackup,
} from "../core.js";

const S = { periodStart: "2026-01-05", periodDays: 7 };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const NOW = new Date("2026-12-01T12:00:00Z");

test("periodFor finds the weekly period, including dates before the anchor", () => {
  const p = periodFor(S, new Date(2026, 0, 11, 15, 0));
  assert.deepEqual([ymd(p.start), ymd(p.end)], ["2026-01-05", "2026-01-12"]);
  const q = periodFor(S, new Date(2026, 0, 12, 0, 0));
  assert.equal(ymd(q.start), "2026-01-12");
  const r = periodFor(S, new Date(2025, 11, 30, 9, 0));
  assert.deepEqual([ymd(r.start), ymd(r.end)], ["2025-12-29", "2026-01-05"]);
  assert.deepEqual(formatPeriod(p), { start: "2026-01-05", end: "2026-01-11" });
});

test("period boundaries stay at local midnight across the autumn change", () => {
  const p = periodFor(S, new Date(2026, 10, 1, 12, 0)); // week of Oct 26 to Nov 1
  assert.deepEqual([ymd(p.start), ymd(p.end)], ["2026-10-26", "2026-11-02"]);
  assert.equal(p.end.getHours(), 0);
});

function crew() {
  const s = newState();
  const a = addPerson(s, "Ann"), b = addPerson(s, "Bob");
  return { s, a, b };
}

test("autumn clock change counts elapsed hours", () => {
  const { s, a } = crew();
  // 00:30 EDT to 03:30 EST on 2026-11-01 is 4 elapsed hours
  addPunch(s, a.id, new Date(2026, 10, 1, 0, 30).toISOString(), new Date(2026, 10, 1, 3, 30).toISOString(), "t", NOW);
  const rows = hoursByPerson(s, periodFor(S, new Date(2026, 10, 1, 12)));
  assert.equal(rows.find((r) => r.name === "Ann").seconds, 4 * 3600);
});

test("voided and open punches are left out; open is flagged", () => {
  const { s, a, b } = crew();
  const p1 = addPunch(s, a.id, "2026-03-03T13:00:00.000Z", "2026-03-03T17:00:00.000Z", "t", NOW);
  editPunch(s, p1.id, { voided: true }, "oops", NOW);
  addPunch(s, a.id, "2026-03-04T13:00:00.000Z", null, "still in", NOW);
  addPunch(s, b.id, "2026-03-04T13:00:00.000Z", "2026-03-04T14:30:00.000Z", "t", NOW);
  const rows = hoursByPerson(s, periodFor(S, new Date("2026-03-04T12:00:00Z")));
  const ann = rows.find((r) => r.name === "Ann"), bob = rows.find((r) => r.name === "Bob");
  assert.equal(ann.seconds, 0);
  assert.equal(ann.open, true);
  assert.equal(bob.seconds, 5400);
  assert.equal(bob.punches, 1);
  assert.equal(bob.open, false);
});

test("a punch belongs to the period of its in-time", () => {
  const { s, a } = crew();
  // in Sunday 23:00 local, out Monday 01:00 local: counted in the earlier week
  addPunch(s, a.id, new Date(2026, 2, 8, 23, 0).toISOString(), new Date(2026, 2, 9, 1, 0).toISOString(), "t", NOW);
  const early = hoursByPerson(s, periodFor(S, new Date(2026, 2, 8, 12))).find((r) => r.name === "Ann");
  const later = hoursByPerson(s, periodFor(S, new Date(2026, 2, 9, 12))).find((r) => r.name === "Ann");
  assert.equal(early.seconds, 7200);
  assert.equal(later.seconds, 0);
});

test("CSV has a header, formats hours, quotes fields, and defuses formulas", () => {
  const period = periodFor(S, new Date(2026, 0, 6));
  const rows = [
    { name: "=SUM(A1)", seconds: 30600, punches: 3 },
    { name: 'Lee, "Jo"', seconds: 3600, punches: 1 },
    { name: "Plain", seconds: 0, punches: 0 },
  ];
  const lines = toCsv(rows, period).split("\r\n");
  assert.equal(lines[0], "person,period_start,period_end,total_hours,punches");
  assert.equal(lines[1], "'=SUM(A1),2026-01-05,2026-01-11,8.50,3");
  assert.equal(lines[2], '"Lee, ""Jo""",2026-01-05,2026-01-11,1.00,1');
  assert.equal(lines[3], "Plain,2026-01-05,2026-01-11,0.00,0");
});

test("backup round trips and does not mutate input", () => {
  const { s, a } = crew();
  addPunch(s, a.id, "2026-03-03T13:00:00.000Z", "2026-03-03T17:00:00.000Z", "t", NOW);
  const text = exportBackup(s);
  const copy = parseBackup(text);
  assert.deepEqual(copy, s);
  assert.notEqual(copy, s);
});

test("parseBackup refuses bad files", () => {
  const { s, a } = crew();
  addPunch(s, a.id, "2026-03-03T13:00:00.000Z", "2026-03-03T17:00:00.000Z", "t", NOW);
  const good = JSON.parse(exportBackup(s));
  const bad = (mutate) => { const c = structuredClone(good); mutate(c); return JSON.stringify(c); };
  assert.throws(() => parseBackup("not json"));
  assert.throws(() => parseBackup("[]"));
  assert.throws(() => parseBackup(bad((c) => { delete c.punches; })));
  assert.throws(() => parseBackup(bad((c) => { c.version = 2; })));
  assert.throws(() => parseBackup(bad((c) => { c.punches[0].personId = 999; })));
  assert.throws(() => parseBackup(bad((c) => { c.edits[0].punchId = 999; })));
  assert.throws(() => parseBackup(bad((c) => { c.nextId = 1; })));
  assert.throws(() => parseBackup(bad((c) => { c.people[0].name = 5; })));
  assert.throws(() => parseBackup(bad((c) => { c.settings.periodDays = 0; })));
});
