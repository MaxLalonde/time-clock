import test from "node:test";
import assert from "node:assert/strict";
import {
  newState, validatePin, hashPin, newSalt, addPerson, renamePerson, setActive,
  setPersonPin, setAdminPin, checkPersonPin, checkAdminPin,
} from "../core.js";

const T0 = new Date("2026-03-02T12:00:00Z");
const minutes = (d, m) => new Date(d.getTime() + m * 60000);

test("validatePin accepts digits in range only", () => {
  assert.equal(validatePin("1234", 4, 6), true);
  for (const bad of ["123", "1234567", "12a4", "", " 1234"]) assert.equal(validatePin(bad, 4, 6), false, bad);
});

test("addPerson trims and refuses empty or duplicate names", () => {
  const s = newState();
  const p = addPerson(s, "  Maria Test ");
  assert.equal(p.name, "Maria Test");
  assert.equal(p.active, true);
  assert.throws(() => addPerson(s, "maria  test"));
  assert.throws(() => addPerson(s, "   "));
  assert.equal(s.people.length, 1);
});

test("rename refuses a duplicate and setActive toggles", () => {
  const s = newState();
  const a = addPerson(s, "Ann"), b = addPerson(s, "Bo");
  assert.throws(() => renamePerson(s, b.id, "ANN"));
  renamePerson(s, b.id, "Bob");
  setActive(s, a.id, false);
  assert.equal(s.people[0].active, false);
  assert.equal(s.people[1].name, "Bob");
});

test("person PIN: ok, wrong, no_pin", async () => {
  const s = newState();
  const p = addPerson(s, "Ann");
  assert.equal(await checkPersonPin(s, p.id, "1234", T0), "no_pin");
  await setPersonPin(s, p.id, "1234");
  assert.equal(await checkPersonPin(s, p.id, "1234", T0), "ok");
  assert.equal(await checkPersonPin(s, p.id, "9999", T0), "wrong");
});

test("five wrong tries lock for five minutes, success resets", async () => {
  const s = newState();
  const p = addPerson(s, "Ann");
  await setPersonPin(s, p.id, "1234");
  for (let i = 0; i < 4; i++) assert.equal(await checkPersonPin(s, p.id, "0000", T0), "wrong");
  assert.equal(await checkPersonPin(s, p.id, "0000", T0), "locked");
  assert.equal(await checkPersonPin(s, p.id, "1234", minutes(T0, 4)), "locked");
  assert.equal(await checkPersonPin(s, p.id, "1234", minutes(T0, 5)), "ok");
  assert.equal(s.people[0].failed, 0);
  assert.equal(s.people[0].lockedUntil, null);
});

test("admin PIN uses the same lockout", async () => {
  const s = newState();
  assert.equal(await checkAdminPin(s, "1234", T0), "no_pin");
  await setAdminPin(s, "12345678");
  assert.equal(await checkAdminPin(s, "12345678", T0), "ok");
  for (let i = 0; i < 4; i++) await checkAdminPin(s, "0000", T0);
  assert.equal(await checkAdminPin(s, "0000", T0), "locked");
  assert.equal(await checkAdminPin(s, "12345678", minutes(T0, 5)), "ok");
});

test("invalid PINs are refused when setting", async () => {
  const s = newState();
  const p = addPerson(s, "Ann");
  await assert.rejects(() => setPersonPin(s, p.id, "12"));
  await assert.rejects(() => setPersonPin(s, p.id, "1234567"));
  await assert.rejects(() => setAdminPin(s, "123"));
});

test("state never holds the raw PIN and salts differ", async () => {
  const s = newState();
  const p = addPerson(s, "Ann");
  await setPersonPin(s, p.id, "482913");
  assert.ok(!JSON.stringify(s).includes("482913"));
  const a = await hashPin("1234", newSalt()), b = await hashPin("1234", newSalt());
  assert.notEqual(a, b);
});
