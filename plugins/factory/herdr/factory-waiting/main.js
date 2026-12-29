// «Te esperan»: a block for the sidebar of the Herdr app with everything that waits for the user, in
// every project. It reads the queues that factory saves in ~/.goiblas-factory/batches and the live
// agents of Herdr. It writes nothing there, sends nothing to any agent and uses no network.
//
// Installed by scripts/next.mjs sidebar, and replaced when the plugin changes: do not edit the copy.

import { View, div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { agents, checking, exec, home, readTextFile, run, setBadge, theme } from "herdr";
import * as fs from "fs/promises";
import { ageText, recentFolders, waiting } from "./list.js";

const BLOCK = "factory-waiting";
const READ_MS = 10_000;
const FIT_MS = 1_000;
const REDRAW_MS = 100;
const HEADER = 30;
const ROW = 46;
const NARROW = 160;
const MAX_ROWS = 5; // the rest scroll
const HIDDEN = "hidden";

export default class FactoryWaiting extends View {
  init(_props, cx) {
    this.batches = [];
    this.text = "";
    this.width = 268;
    this.hidden = JSON.parse(localStorage.getItem(HIDDEN) ?? "[]");
    this.read(cx);
    if (checking()) return;
    cx.timer.every(READ_MS, (cx) => this.read(cx));
    cx.timer.every(FIT_MS, (cx) => this.fit(cx));
  }

  rows() {
    return waiting({ batches: this.batches, agents: agents(), hidden: this.hidden, now: Date.now() });
  }

  read(cx) {
    if (this.reading) return;
    this.reading = true;
    cx.spawn(async (cx) => {
      try {
        const root = `${home()}/.goiblas-factory/batches`;
        const names = (await fs.exists(root)) ? recentFolders(await fs.readdir(root), Date.now()) : [];
        const batches = [];
        for (const name of names) {
          try {
            batches.push(JSON.parse(await readTextFile(`${root}/${name}/batch.json`)));
          } catch {
            // one that cannot be read does not hide the others
          }
        }
        this.batches = batches.filter(Boolean);
      } catch (error) {
        console.log(`factory-waiting: ${error}`);
      } finally {
        this.reading = false;
      }
      // Drawing again redraws the whole window: only if it would look different.
      const text = JSON.stringify(this.rows().map((row) => [row, ageText(Date.now() - row.since)]));
      if (text !== this.text) {
        this.text = text;
        cx.notify();
      }
    });
  }

  /** The block takes only the room it needs, and the Dock shows how many there are. */
  fit(cx) {
    const count = this.rows().length;
    if (count !== this.count) setBadge(count > 0 ? String(count) : null);
    this.count = count;
    // With the sidebar folded there is only the number.
    const px = this.width < NARROW || count === 0 ? HEADER : HEADER + Math.min(count, MAX_ROWS) * ROW + 6;
    if (px === this.px) return;
    this.px = px;
    run("layout.resize", { id: BLOCK, px });
    // Herdr applies the size after this and does not draw it by itself.
    cx.timer.after(REDRAW_MS, (cx) => cx.notify());
  }

  async close() {
    if (!checking()) setBadge(null);
  }

  hide(key, cx) {
    this.hidden = [...this.hidden, key].slice(-100);
    localStorage.setItem(HIDDEN, JSON.stringify(this.hidden));
    cx.notify();
  }

  row(t, row) {
    const openPr = () => exec("open", [row.pr.url]);
    const age = row.since ? ageText(Date.now() - row.since) : "";
    const detail = [row.reason, row.project, row.stale && "sin actualizar"].filter(Boolean).join(" · ");
    const stop = (action) => (_event, cx) => {
      cx.stop_propagation();
      action(cx);
    };
    const small = (id, label, tip, action) =>
      div().id(`${id}-${row.key}`).flex_none().px(4).rounded(4).text_size(11).text_color(t.dim).cursor_pointer()
        .hover((s) => s.bg(t.selected).text_color(t.foreground)).tooltip(tip)
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_click(stop(action)).child(label);
    return v_flex().id(`waiting-${row.key}`).h(ROW).flex_none().px(8).justify_center().gap(2).rounded(7).cursor_pointer()
      .hover((s) => s.bg(t.hover)).tooltip(`${row.title}\n${detail}`)
      .on_click(() => (row.terminal ? run("agent.focus", { terminal: row.terminal }) : openPr()))
      .child(h_flex().gap(7).items_center()
        .child(div().size(7).flex_none().rounded_full().bg(row.failed ? t.dim : t.blocked))
        .child(div().flex_1().min_w(0).truncate().text_size(12.5).text_color(t.foreground).child(row.title))
        .child(div().flex_none().text_size(11).text_color(t.dim).child(age)))
      .child(h_flex().gap(4).pl(14).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(11).text_color(t.muted).child(detail))
        .when(Boolean(row.pr), (el) => el.child(small("pr", `PR ${row.pr.number}`, "Abrir la PR", openPr)))
        .child(small("hide", "×", "Quitar de la lista", (cx) => this.hide(row.key, cx))));
  }

  render() {
    const t = theme();
    const rows = this.rows();
    const root = v_flex().id("root").size_full().min_h(0)
      .on_size_change((size, cx) => {
        if ((size.width < NARROW) === (this.width < NARROW)) return;
        this.width = size.width;
        if (!checking()) this.fit(cx);
        cx.notify();
      });
    const color = rows.length > 0 ? t.blocked : t.dim;
    if (this.width < NARROW) {
      return root.child(h_flex().h(HEADER).items_center().justify_center().text_size(12).text_color(color).child(String(rows.length)));
    }
    return root
      .child(h_flex().h(HEADER).flex_none().px(16).gap(6).items_center().text_size(11.5).font_medium().text_color(color)
        .child("Te esperan").child(String(rows.length)))
      .when(rows.length > 0, (el) => el.child(v_flex().id("rows").flex_1().min_h(0).px(8).pb(6)
        .overflow_y_scrollbar().mode("hover").children(rows.map((row) => this.row(t, row)))));
  }
}
