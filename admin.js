import { h, render, pinPad } from "./ui.js";
import {
  addPerson, renamePerson, setActive, setPersonPin, setAdminPin, checkAdminPin, editPunch, addPunch,
  periodFor, formatPeriod, hoursByPerson, toCsv, exportBackup, parseBackup, driveWarning,
} from "./core.js";
import { backupToDrive } from "./drive.js";

const IDLE_MS = 2 * 60 * 1000;
const LONG_OPEN_MS = 16 * 3600 * 1000;
const BACKUP_STALE_MS = 7 * 86400 * 1000;

const pad = (n) => String(n).padStart(2, "0");
const fmt = (iso) => (iso ? new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : "open");
const toLocalInput = (iso) => {
  if (!iso) return "";
  const d = new Date(iso);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
};
const fromLocalInput = (v) => (v ? new Date(v).toISOString() : null);
const dur = (sec) => `${Math.floor(sec / 3600)}h ${pad(Math.floor((sec % 3600) / 60))}m`;

function download(name, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = h("a", { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function showAdmin({ state, save, goClock }) {
  const view = { tab: "People", date: new Date(), personId: "" };
  let idle;
  const resetIdle = () => { clearTimeout(idle); idle = setTimeout(leave, IDLE_MS); };
  const leave = () => { clearTimeout(idle); document.removeEventListener("pointerdown", resetIdle); goClock(); };
  document.addEventListener("pointerdown", resetIdle);
  resetIdle();

  // Run a core action, save, and report; show the error text if the rules refuse it.
  async function act(fn, errBox) {
    try { await fn(); await save(); return true; }
    catch (e) { if (errBox) errBox.textContent = e.message; return false; }
  }

  const tabs = () => h("div", { class: "tabs" },
    ["People", "Punches", "Hours", "Settings"].map((t) =>
      h("button", { class: "tab" + (view.tab === t ? " on" : ""), onclick: () => { view.tab = t; draw(); } }, t)),
    h("button", { class: "tab", onclick: leave }, "Done"));

  function backupBanner() {
    const last = state.settings.lastBackupAt;
    const drive = driveWarning(state, new Date());
    const manual = last && Date.now() - Date.parse(last) < BACKUP_STALE_MS || state.settings.drive.connected ? null
      : h("div", { class: "banner" }, last
        ? `Last backup was ${fmt(last)}. Download a new one in Settings.`
        : "No backup yet. Download one in Settings so the hours are safe.");
    return [manual, drive ? h("div", { class: "banner" }, drive, ". Open Settings to reconnect.") : null];
  }

  function periodBar() {
    const period = periodFor(state.settings, view.date);
    const f = formatPeriod(period);
    return { period, bar: h("div", { class: "row" },
      h("button", { class: "btn small", onclick: () => { view.date = new Date(period.start.getTime() - 3600000); draw(); } }, "◀ Earlier"),
      h("strong", {}, `${f.start} to ${f.end}`),
      h("button", { class: "btn small", onclick: () => { view.date = new Date(period.end.getTime() + 3600000); draw(); } }, "Later ▶"),
      h("button", { class: "btn small", onclick: () => { view.date = new Date(); draw(); } }, "This period")) };
  }

  // ----- People -----
  function people() {
    const err = h("div", { class: "msg" });
    const name = h("input", { placeholder: "New person's name", "aria-label": "New person's name" });
    return [
      h("div", { class: "panel" }, h("div", { class: "row" }, name,
        h("button", { class: "btn primary", onclick: async () => { if (await act(() => addPerson(state, name.value), err)) draw(); } }, "Add person")), err),
      h("div", { class: "panel" }, h("table", {},
        h("tr", {}, h("th", {}, "Name"), h("th", {}, "PIN"), h("th", {}, "")),
        state.people.map((p) => h("tr", {},
          h("td", {}, p.name, p.active ? "" : h("span", { class: "muted" }, " (inactive)")),
          h("td", {}, p.pinHash ? "set" : h("strong", {}, "none")),
          h("td", { class: "num" },
            h("button", { class: "btn small", onclick: () => pinFlow(p) }, p.pinHash ? "Reset PIN" : "Set PIN"), " ",
            h("button", { class: "btn small", onclick: () => renameFlow(p) }, "Rename"), " ",
            h("button", { class: "btn small", onclick: async () => { await act(() => setActive(state, p.id, !p.active)); draw(); } },
              p.active ? "Deactivate" : "Activate"))))))];
  }

  function renameFlow(p) {
    const err = h("div", { class: "msg" });
    const input = h("input", { value: p.name, "aria-label": "Name" });
    render(h("div", { class: "panel" }, h("h2", {}, "Rename"), input, err,
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn primary", onclick: async () => { if (await act(() => renamePerson(state, p.id, input.value), err)) draw(); } }, "Save"),
        h("button", { class: "btn", onclick: draw }, "Cancel"))));
  }

  function pinFlow(p, first) {
    render(pinPad({
      title: first ? `Repeat ${p.name}'s PIN` : `PIN for ${p.name}`, subtitle: first ? "Enter it once more" : "4 to 6 digits",
      min: 4, max: 6, onCancel: draw,
      onSubmit: async (pin) => {
        if (!first) { pinFlow(p, pin); return null; }
        if (pin !== first) { pinFlow(p); return null; }
        await act(() => setPersonPin(state, p.id, pin));
        draw();
        return null;
      },
    }));
  }

  // ----- Punches -----
  function punches() {
    const { period, bar } = periodBar();
    const lo = period.start.getTime(), hi = period.end.getTime();
    const nameOf = (id) => state.people.find((p) => p.id === id)?.name || "?";
    const rows = state.punches
      .filter((p) => Date.parse(p.inAt) >= lo && Date.parse(p.inAt) < hi && (!view.personId || p.personId === Number(view.personId)))
      .sort((a, b) => Date.parse(a.inAt) - Date.parse(b.inAt));
    const select = h("select", { "aria-label": "Person", onchange: (e) => { view.personId = e.target.value; draw(); } },
      h("option", { value: "" }, "Everyone"),
      state.people.map((p) => h("option", { value: p.id, selected: String(p.id) === String(view.personId) }, p.name)));
    return [
      h("div", { class: "row" }, bar, select, h("button", { class: "btn small primary", onclick: () => punchForm(null) }, "Add missing punch")),
      h("div", { class: "panel" }, rows.length ? h("table", {},
        h("tr", {}, h("th", {}, "Person"), h("th", {}, "In"), h("th", {}, "Out"), h("th", { class: "num" }, "Length"), h("th", {}, "Source"), h("th", {}, "")),
        rows.map((p) => {
          const long = p.outAt === null && !p.voided && Date.now() - Date.parse(p.inAt) > LONG_OPEN_MS;
          return h("tr", { class: (p.voided ? "void " : "") + (long ? "long" : "") },
            h("td", {}, nameOf(p.personId)), h("td", {}, fmt(p.inAt)),
            h("td", {}, p.outAt ? fmt(p.outAt) : long ? "open 16h+" : "open"),
            h("td", { class: "num" }, p.outAt ? dur((Date.parse(p.outAt) - Date.parse(p.inAt)) / 1000) : ""),
            h("td", {}, p.voided ? "voided" : p.source),
            h("td", { class: "num" }, h("button", { class: "btn small", onclick: () => punchForm(p) }, "Edit")));
        })) : h("div", { class: "muted" }, "No punches in this period."))];
  }

  function punchForm(p) {
    const err = h("div", { class: "msg" });
    const who = h("select", { "aria-label": "Person", disabled: !!p },
      state.people.map((x) => h("option", { value: x.id, selected: p && x.id === p.personId }, x.name)));
    const inEl = h("input", { type: "datetime-local", value: toLocalInput(p?.inAt) });
    const outEl = h("input", { type: "datetime-local", value: toLocalInput(p?.outAt) });
    const voided = h("input", { type: "checkbox" });
    voided.checked = !!p?.voided;
    const reason = h("textarea", { rows: 2, placeholder: "Why is this being changed?" });
    const submit = async () => {
      const inAt = fromLocalInput(inEl.value), outAt = fromLocalInput(outEl.value);
      if (!inAt) { err.textContent = "In time is required"; return; }
      const ok = await act(() => p
        ? editPunch(state, p.id, { inAt, outAt, voided: voided.checked }, reason.value, new Date())
        : addPunch(state, Number(who.value), inAt, outAt, reason.value, new Date()), err);
      if (ok) draw();
    };
    render(h("div", { class: "panel" }, h("h2", {}, p ? "Edit punch" : "Add missing punch"),
      h("label", {}, "Person"), who, h("label", {}, "In"), inEl,
      h("label", {}, "Out (leave empty if still in)"), outEl,
      p ? h("label", {}, voided, " Void this punch (leaves it out of the hours)") : null,
      h("label", {}, "Reason (required)"), reason, err,
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn primary", onclick: submit }, "Save"), h("button", { class: "btn", onclick: draw }, "Cancel")),
      p ? editHistory(p) : null));
  }

  function editHistory(p) {
    const list = state.edits.filter((e) => e.punchId === p.id);
    if (!list.length) return null;
    return h("div", { style: "margin-top:16px" }, h("h2", {}, "History"),
      list.map((e) => h("div", { class: "muted" },
        `${fmt(e.editedAt)}: ${e.oldIn ? `${fmt(e.oldIn)} → ${fmt(e.oldOut)}` : "added"} became ${fmt(e.newIn)} → ${fmt(e.newOut)}${e.newVoided ? " (voided)" : ""}. ${e.reason}`)));
  }

  // ----- Hours -----
  function hours() {
    const { period, bar } = periodBar();
    const rows = hoursByPerson(state, period);
    const f = formatPeriod(period);
    const open = rows.filter((r) => r.open).map((r) => r.name);
    return [
      bar,
      open.length ? h("div", { class: "banner" }, `Still clocked in, not in the totals: ${open.join(", ")}. Fix those punches first.`) : null,
      h("div", { class: "panel" }, h("table", {},
        h("tr", {}, h("th", {}, "Person"), h("th", { class: "num" }, "Hours"), h("th", { class: "num" }, "Punches")),
        rows.map((r) => h("tr", {}, h("td", {}, r.name), h("td", { class: "num" }, `${(r.seconds / 3600).toFixed(2)} (${dur(r.seconds)})`), h("td", { class: "num" }, r.punches))))),
      h("button", { class: "btn primary", onclick: () => download(`hours_${f.start}_${f.end}.csv`, toCsv(rows, period), "text/csv") }, "Download CSV")];
  }

  // ----- Settings -----
  function settings() {
    const st = state.settings;
    const err = h("div", { class: "msg" });
    const start = h("input", { type: "date", value: st.periodStart });
    const days = h("input", { type: "number", min: 1, max: 31, value: st.periodDays });
    const file = h("input", { type: "file", accept: ".json,application/json" });
    const restoreErr = h("div", { class: "msg" });
    return [
      h("div", { class: "panel" }, h("h2", {}, "Pay period"),
        h("label", {}, "Start date of any one period"), start, h("label", {}, "Length in days"), days, err,
        h("div", { class: "row", style: "margin-top:12px" }, h("button", { class: "btn primary", onclick: async () => {
          const n = Number(days.value);
          if (!start.value || !Number.isInteger(n) || n < 1 || n > 31) { err.textContent = "Enter a start date and 1 to 31 days"; return; }
          await act(() => { st.periodStart = start.value; st.periodDays = n; });
          err.textContent = "Saved"; err.className = "msg ok";
        } }, "Save"))),
      h("div", { class: "panel" }, h("h2", {}, "Admin PIN"),
        h("button", { class: "btn", onclick: () => changeAdminPin() }, "Change admin PIN")),
      h("div", { class: "panel" }, h("h2", {}, "Google Drive backup"), drivePanel()),
      h("div", { class: "panel" }, h("h2", {}, "Backup"),
        h("div", { class: "muted" }, st.lastBackupAt ? `Last backup: ${fmt(st.lastBackupAt)}` : "No backup yet."),
        h("p", { class: "muted" }, "The file holds names, hours and PIN hashes. Keep it private."),
        h("button", { class: "btn primary", onclick: async () => {
          st.lastBackupAt = new Date().toISOString();
          await save();
          const d = new Date();
          download(`timeclock-backup-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}.json`, exportBackup(state), "application/json");
          draw();
        } }, "Download backup"),
        h("label", {}, "Restore from a backup file (replaces everything here)"), file, restoreErr,
        h("button", { class: "btn danger", style: "margin-top:10px", onclick: async () => {
          restoreErr.textContent = "";
          if (!file.files[0]) { restoreErr.textContent = "Choose a backup file first"; return; }
          let parsed;
          try { parsed = parseBackup(await file.files[0].text()); } catch (e) { restoreErr.textContent = e.message; return; }
          if (!confirm(`Replace everything with this backup?\n${parsed.people.length} people, ${parsed.punches.length} punches, ${parsed.edits.length} edits.`)) return;
          for (const k of Object.keys(state)) delete state[k];
          Object.assign(state, parsed);
          await save();
          draw();
        } }, "Restore"))];
  }

  function drivePanel() {
    const d = state.settings.drive;
    const err = h("div", { class: "msg" });
    const client = h("input", { value: d.clientId, placeholder: "Google client ID", "aria-label": "Google client ID", style: "width:100%" });
    const run = async (interactive) => {
      d.clientId = client.value.trim();
      err.className = "msg"; err.textContent = "Working...";
      const ok = await backupToDrive(state, { interactive });
      await save();
      if (ok) draw(); else err.textContent = d.error;
    };
    return [
      h("div", { class: "muted" }, d.connected
        ? `Connected. Last backup to Drive: ${d.lastAt ? fmt(d.lastAt) : "none yet"}. Runs nightly after 11 pm while the app is open.`
        : "Not connected. Backs up once a night after 11 pm while the app is open."),
      h("label", {}, "Client ID"), client, err,
      h("div", { class: "row", style: "margin-top:12px" },
        h("button", { class: "btn primary", onclick: () => run(true) }, d.connected ? "Reconnect" : "Connect"),
        d.connected ? h("button", { class: "btn", onclick: () => run(false) }, "Back up now") : null,
        d.connected ? h("button", { class: "btn danger", onclick: async () => { d.connected = false; d.error = null; await save(); draw(); } }, "Disconnect") : null)];
  }

  function changeAdminPin(step = "old", old) {
    const titles = { old: "Current admin PIN", new: "New admin PIN", again: "Repeat the new PIN" };
    render(pinPad({
      title: titles[step], min: 4, max: 8, onCancel: draw,
      onSubmit: async (pin) => {
        if (step === "old") {
          const r = await checkAdminPin(state, pin, new Date());
          await save();
          if (r !== "ok") return r === "locked" ? "Too many wrong tries. Wait 5 minutes." : "Wrong PIN";
          changeAdminPin("new");
        } else if (step === "new") changeAdminPin("again", pin);
        else if (pin !== old) changeAdminPin("new");
        else { await act(() => setAdminPin(state, pin)); draw(); }
        return null;
      },
    }));
  }

  function draw() {
    resetIdle();
    const body = { People: people, Punches: punches, Hours: hours, Settings: settings }[view.tab]();
    render(h("h1", {}, "Admin"), backupBanner(), tabs(), body);
  }
  draw();
}
