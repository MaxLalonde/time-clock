import { h, render, pinPad } from "./ui.js";
import { store } from "./store.js";
import {
  checkAdminPin, checkPersonPin, setAdminPin, toggle, openPunch, shouldBackup,
} from "./core.js";
import { showAdmin } from "./admin.js";
import { backupToDrive } from "./drive.js";

let state;
const save = () => store.save(state);

const fmtTime = (iso) => new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
const fmtDur = (sec) => `${Math.floor(sec / 3600)}h ${String(Math.floor((sec % 3600) / 60)).padStart(2, "0")}m`;

function todaySeconds(personId, now) {
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return state.punches
    .filter((p) => p.personId === personId && !p.voided && p.outAt && Date.parse(p.inAt) >= midnight)
    .reduce((sum, p) => sum + (Date.parse(p.outAt) - Date.parse(p.inAt)) / 1000, 0);
}

let tick;
function showClock() {
  clearInterval(tick);
  const time = h("div", { class: "clock" });
  const date = h("div", { class: "date" });
  const update = () => {
    const now = new Date();
    time.textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
    date.textContent = now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric" });
  };
  update();
  tick = setInterval(update, 10000);
  const people = state.people.filter((p) => p.active || openPunch(state, p.id));
  render(
    h("div", { class: "top" }, h("div", {}, time, date),
      h("button", { class: "btn small", onclick: showAdminLogin }, "Admin")),
    people.length
      ? h("div", { class: "grid" }, people.map((p) => {
        const open = openPunch(state, p.id);
        return h("button", { class: "name-btn" + (open ? " in" : ""), onclick: () => askPin(p) },
          p.name, h("small", {}, open ? `In since ${fmtTime(open.inAt)}` : "Out"));
      }))
      : h("div", { class: "panel" }, "No one is set up yet. Tap Admin to add people."));
}

function askPin(person) {
  clearInterval(tick);
  render(pinPad({
    title: person.name, subtitle: "Enter your PIN", min: 4, max: 6,
    onCancel: showClock,
    onSubmit: async (pin) => {
      const result = await checkPersonPin(state, person.id, pin, new Date());
      await save(); // keep failed tries and locks even if the app is closed
      if (result === "no_pin") return "No PIN yet. Ask the admin to set yours.";
      if (result === "locked") return `Too many wrong tries. Try again in ${minutesLeft(person.lockedUntil)} min.`;
      if (result === "wrong") return `Wrong PIN. ${5 - person.failed} tries left.`;
      try {
        const now = new Date();
        const { action, punch } = toggle(state, person.id, now);
        await save();
        showResult(person, action, punch, now);
      } catch (e) { return e.message; }
      return null;
    },
  }));
}

const minutesLeft = (until) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60000));

function showResult(person, action, punch, now) {
  const line = action === "in" ? `In at ${fmtTime(punch.inAt)}` : `Out at ${fmtTime(punch.outAt)}`;
  const sub = action === "out" ? `${fmtDur(todaySeconds(person.id, now))} today` : "Have a good shift";
  render(h("div", { class: "big-msg" }, `${person.name}`, h("br"), line, h("small", {}, sub)));
  setTimeout(showClock, 4000);
}

function showAdminLogin() {
  clearInterval(tick);
  if (!state.settings.adminHash) return showCreateAdminPin();
  render(pinPad({
    title: "Admin", subtitle: "Enter the admin PIN", min: 4, max: 8, onCancel: showClock,
    onSubmit: async (pin) => {
      const result = await checkAdminPin(state, pin, new Date());
      await save();
      if (result === "locked") return `Too many wrong tries. Try again in ${minutesLeft(state.settings.adminLockedUntil)} min.`;
      if (result !== "ok") return `Wrong PIN. ${5 - state.settings.adminFailed} tries left.`;
      showAdmin({ state, save, goClock: showClock });
      return null;
    },
  }));
}

function showCreateAdminPin(first) {
  render(pinPad({
    title: first ? "Repeat the admin PIN" : "Create the admin PIN",
    subtitle: first ? "Enter it once more" : "4 to 8 digits. Only the admin should know it.",
    min: 4, max: 8, onCancel: showClock,
    onSubmit: async (pin) => {
      if (!first) { showCreateAdminPin(pin); return null; }
      if (pin !== first) { showCreateAdminPin(); return null; }
      await setAdminPin(state, pin);
      await save();
      showAdmin({ state, save, goClock: showClock });
      return null;
    },
  }));
}

// Nightly Drive backup: checked every 30 minutes while the app is open. A failure never blocks punching.
let driveBusy = false;
async function driveTick() {
  const d = state.settings.drive;
  if (driveBusy || !d.connected || !shouldBackup(new Date(), d.lastAt)) return;
  driveBusy = true;
  try { await backupToDrive(state, { interactive: false }); await save(); } finally { driveBusy = false; }
}

async function start() {
  state = await store.load();
  store.requestPersistence();
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("sw.js").catch(() => {});
  showClock();
  driveTick();
  setInterval(driveTick, 30 * 60 * 1000);
}
start();
