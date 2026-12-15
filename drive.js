// Backs the state up to the owner's Google Drive. Uses only the drive.file permission, which can see
// just the files this app created. Google's script is loaded only when a backup or sign-in is needed.
import { exportBackup, backupName, filesToPrune } from "./core.js";

const SCOPE = "https://www.googleapis.com/auth/drive.file";
const FOLDER = "Time Clock backups";
const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3";

let gisPromise;
function loadGis() {
  return (gisPromise ||= new Promise((resolve, reject) => {
    if (globalThis.google?.accounts?.oauth2) return resolve();
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client";
    s.onload = () => resolve();
    s.onerror = () => { gisPromise = null; reject(new Error("Could not reach Google (no internet?)")); };
    document.head.append(s);
  }));
}

// interactive: true shows Google's consent window (needs a tap). false tries to renew quietly.
async function getToken(clientId, interactive) {
  await loadGis();
  return new Promise((resolve, reject) => {
    const client = google.accounts.oauth2.initTokenClient({
      client_id: clientId, scope: SCOPE,
      callback: (r) => (r.error ? reject(new Error(r.error_description || r.error)) : resolve(r.access_token)),
      error_callback: (e) => reject(new Error(e.type === "popup_closed" ? "sign-in window closed" : "needs reconnect")),
    });
    client.requestAccessToken({ prompt: interactive ? "consent" : "" });
  });
}

async function api(token, url, opts = {}) {
  const r = await fetch(url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.headers || {}) } });
  if (!r.ok) throw new Error(`Google Drive said ${r.status}`);
  return r.status === 204 ? null : r.json();
}

async function ensureFolder(token, d) {
  const q = encodeURIComponent(`name='${FOLDER}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = await api(token, `${API}/files?q=${q}&fields=files(id)`);
  if (found.files.length) return (d.folderId = found.files[0].id);
  const made = await api(token, `${API}/files`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name: FOLDER, mimeType: "application/vnd.google-apps.folder" }),
  });
  return (d.folderId = made.id);
}

function multipart(metadata, json) {
  const b = "tcboundary" + Math.random().toString(36).slice(2);
  const body = `--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${b}\r\nContent-Type: application/json\r\n\r\n${json}\r\n--${b}--`;
  return { body, headers: { "Content-Type": `multipart/related; boundary=${b}` } };
}

// Uploads today's backup, then prunes old ones. Updates state.settings.drive; the caller saves.
// Never throws: a failure is recorded as a message and shown as a warning on the admin screens.
export async function backupToDrive(state, { interactive = false } = {}) {
  const d = state.settings.drive;
  try {
    if (!d.clientId) throw new Error("add the client ID first");
    const token = await getToken(d.clientId, interactive);
    const folder = d.folderId || (await ensureFolder(token, d));
    let list;
    try {
      list = await api(token, `${API}/files?q=${encodeURIComponent(`'${folder}' in parents and trashed=false`)}&fields=files(id,name)`);
    } catch (e) { // the folder was deleted in Drive: make a new one
      list = { files: [] };
      await ensureFolder(token, d);
    }
    const name = backupName(new Date());
    const json = exportBackup(state);
    const existing = list.files.find((f) => f.name === name);
    const m = multipart(existing ? { name } : { name, parents: [d.folderId] }, json);
    await api(token, existing
      ? `${UPLOAD}/files/${existing.id}?uploadType=multipart`
      : `${UPLOAD}/files?uploadType=multipart`, { method: existing ? "PATCH" : "POST", ...m });
    // Count today's new file too, so exactly 14 remain; it has no id yet and is never deleted.
    const all = existing ? list.files : [...list.files, { id: null, name }];
    for (const f of filesToPrune(all)) {
      if (f.id) await api(token, `${API}/files/${f.id}`, { method: "DELETE" }).catch(() => {});
    }
    d.lastAt = new Date().toISOString();
    d.error = null;
    d.connected = true;
    return true;
  } catch (e) {
    d.error = e.message;
    return false;
  }
}
