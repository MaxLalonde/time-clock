import test from "node:test";
import assert from "node:assert/strict";
import { newState, addPerson, setActive, toggle, openPunch, editPunch, addPunch } from "../core.js";

const at = (s) => new Date(s);
const NOW = at("2026-03-02T20:00:00Z");

function setup() {
  const s = newState();
  const p = addPerson(s, "Ann");
  return { s, p };
}

test("toggle twice gives one closed punch", () => {
  const { s, p } = setup();
  assert.equal(toggle(s, p.id, at("2026-03-02T13:00:00Z")).action, "in");
  assert.ok(openPunch(s, p.id));
  const out = toggle(s, p.id, at("2026-03-02T17:00:00Z"));
  assert.equal(out.action, "out");
  assert.equal(s.punches.length, 1);
  assert.equal(s.punches[0].outAt, "2026-03-02T17:00:00.000Z");
  assert.equal(s.punches[0].source, "tablet");
  assert.equal(openPunch(s, p.id), undefined);
});

test("inactive person cannot punch in but can punch out", () => {
  const { s, p } = setup();
  toggle(s, p.id, at("2026-03-02T13:00:00Z"));
  setActive(s, p.id, false);
  assert.equal(toggle(s, p.id, at("2026-03-02T17:00:00Z")).action, "out");
  assert.throws(() => toggle(s, p.id, at("2026-03-03T13:00:00Z")));
  assert.equal(s.punches.length, 1);
});

test("unknown person throws", () => {
  assert.throws(() => toggle(newState(), 99, NOW));
});

test("editPunch records old and new values and the reason", () => {
  const { s, p } = setup();
  toggle(s, p.id, at("2026-03-02T13:00:00Z"));
  const punch = toggle(s, p.id, at("2026-03-02T17:00:00Z")).punch;
  editPunch(s, punch.id, { outAt: "2026-03-02T17:30:00.000Z" }, "forgot to punch out", NOW);
  assert.equal(s.punches[0].outAt, "2026-03-02T17:30:00.000Z");
  assert.equal(s.edits.length, 1);
  const e = s.edits[0];
  assert.equal(e.oldOut, "2026-03-02T17:00:00.000Z");
  assert.equal(e.newOut, "2026-03-02T17:30:00.000Z");
  assert.equal(e.reason, "forgot to punch out");
  assert.equal(e.punchId, punch.id);
});

test("refused edits change nothing", () => {
  const { s, p } = setup();
  toggle(s, p.id, at("2026-03-02T13:00:00Z"));
  const punch = toggle(s, p.id, at("2026-03-02T17:00:00Z")).punch;
  const before = JSON.stringify(s);
  assert.throws(() => editPunch(s, punch.id, { outAt: "2026-03-02T17:30:00.000Z" }, "   ", NOW), /reason/i);
  assert.throws(() => editPunch(s, punch.id, { outAt: "2026-03-02T12:00:00.000Z" }, "typo", NOW));
  assert.throws(() => editPunch(s, punch.id, { outAt: "2026-03-02T21:00:00.000Z" }, "future", NOW));
  assert.throws(() => editPunch(s, 999, { voided: true }, "x", NOW));
  assert.equal(JSON.stringify(s), before);
});

test("void hides the punch from openPunch; un-void cannot make two open", () => {
  const { s, p } = setup();
  const first = toggle(s, p.id, at("2026-03-02T13:00:00Z")).punch;
  editPunch(s, first.id, { voided: true }, "wrong person", NOW);
  assert.equal(openPunch(s, p.id), undefined);
  toggle(s, p.id, at("2026-03-02T14:00:00Z"));
  assert.throws(() => editPunch(s, first.id, { voided: false }, "undo", NOW));
  assert.equal(s.punches[0].voided, true);
});

test("addPunch adds an admin punch and logs an edit; refuses a second open one", () => {
  const { s, p } = setup();
  const punch = addPunch(s, p.id, "2026-03-02T13:00:00.000Z", "2026-03-02T17:00:00.000Z", "was missed", NOW);
  assert.equal(punch.source, "admin");
  assert.equal(s.edits.length, 1);
  assert.equal(s.edits[0].oldIn, null);
  addPunch(s, p.id, "2026-03-02T18:00:00.000Z", null, "still in", NOW);
  assert.throws(() => addPunch(s, p.id, "2026-03-02T19:00:00.000Z", null, "again", NOW));
  assert.throws(() => addPunch(s, p.id, "2026-03-02T15:00:00.000Z", "2026-03-02T16:00:00.000Z", "", NOW));
  assert.equal(s.punches.length, 2);
});
