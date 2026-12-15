// Small DOM helpers. Text always goes in as text nodes, never HTML, so a name cannot inject markup.
export function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === false || v == null) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "class") el.className = v;
    else if (k === "value") el.value = v;
    else el.setAttribute(k, v === true ? "" : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : String(kid));
  return el;
}

export function render(...nodes) {
  const app = document.getElementById("app");
  app.replaceChildren(...nodes.flat(Infinity).filter((n) => n != null && n !== false));
  window.scrollTo(0, 0);
}

// On-screen number pad. onSubmit(pin) returns an error string to show, or null/undefined when done.
export function pinPad({ title, subtitle, min, max, onSubmit, onCancel }) {
  let pin = "";
  const dots = h("div", { class: "dots", "aria-hidden": "true" });
  const msg = h("div", { class: "msg", role: "alert" });
  const ok = h("button", { class: "btn primary", disabled: true }, "OK");
  const draw = () => {
    dots.replaceChildren(...Array.from({ length: max }, (_, i) => h("span", { class: "dot" + (i < pin.length ? " on" : "") })));
    ok.disabled = pin.length < min;
  };
  const press = (d) => { if (pin.length < max) { pin += d; msg.textContent = ""; draw(); } };
  const submit = async () => {
    if (pin.length < min) return;
    ok.disabled = true;
    const err = await onSubmit(pin);
    if (err) { pin = ""; msg.textContent = err; draw(); }
  };
  ok.addEventListener("click", submit);
  const keys = h("div", { class: "keys" },
    ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((d) => h("button", { class: "key", onclick: () => press(String(d)) }, d)),
    h("button", { class: "key", "aria-label": "Clear", onclick: () => { pin = ""; draw(); } }, "C"),
    h("button", { class: "key", onclick: () => press("0") }, "0"),
    h("button", { class: "key", "aria-label": "Delete last digit", onclick: () => { pin = pin.slice(0, -1); draw(); } }, "⌫"));
  draw();
  return h("div", { class: "pad-wrap" },
    h("h1", {}, title), subtitle ? h("div", { class: "muted" }, subtitle) : null,
    dots, msg, keys,
    h("div", { class: "row", style: "justify-content:center;margin-top:14px" },
      ok, h("button", { class: "btn", onclick: onCancel }, "Cancel")));
}
