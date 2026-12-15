import { h, render } from "./ui.js";
export function showAdmin({ goClock }) {
  render(h("div", { class: "panel" }, h("h1", {}, "Admin"), h("button", { class: "btn", onclick: goClock }, "Done")));
}
