"use strict";
const cfg = window.TT_CONFIG || {};
const app = document.getElementById("app");
const WD = ["一", "二", "三", "四", "五", "六", "日"];
const TINTS = ["#d8e8df", "#fbe6bd", "#d5e4f2", "#f6d9d3", "#e4def0", "#dfe7b8"];

/* ---------- 小工具 ---------- */
// 一律用 textContent 放文字，夥伴輸入的內容不會被當成網頁程式碼
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
    else if (k === "style") for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else el.setAttribute(k, v === true ? "" : v);
  }
  el.append(...kids.flat().filter((k) => k != null && k !== false));
  return el;
}
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Taipei" }).format(new Date());
const addDays = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const weekday = (d) => (new Date(d).getUTCDay() + 6) % 7; // 週一 = 0
const monday = (d) => addDays(d, -weekday(d));
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
const hm = (m) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const tint = (s) => TINTS[[...s].reduce((a, c) => (a * 31 + c.codePointAt(0)) >>> 0, 7) % TINTS.length];

let toastTimer;
function toast(msg) {
  document.getElementById("toast").textContent = msg;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (document.getElementById("toast").textContent = ""), 4000);
}

const store = {
  get: () => { try { return JSON.parse(localStorage.getItem("tt-session")); } catch { return null; } },
  set: (v) => (v ? localStorage.setItem("tt-session", JSON.stringify(v)) : localStorage.removeItem("tt-session")),
};
let me = store.get();

async function rpc(fn, args) {
  let res;
  try {
    res = await fetch(`${cfg.url.replace(/\/+$/, "")}/rest/v1/rpc/${fn}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", apikey: cfg.key },
      body: JSON.stringify(args),
    });
  } catch {
    throw new Error("連不上伺服器，請檢查網路後再試一次");
  }
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* 非 JSON 視為錯誤 */ }
  if (!res.ok) {
    if (data?.message === "AUTH") {
      store.set(me = null);
      gate("login", "登入已過期，請重新登入");
      throw new Error("登入已過期，請重新登入");
    }
    if (data?.message === "LIMIT") throw new Error("這幾天的事項太多了，請先刪掉一些");
    throw new Error("沒有成功，請再試一次");
  }
  if (data?.error) throw new Error(data.error);
  return data;
}
const call = (fn, args) => rpc(fn, { p_token: me.token, ...args });
const guard = (fn) => async (...a) => { try { await fn(...a); } catch (e) { toast(e.message); } };

function logout() {
  if (me) rpc("tt_logout", { p_token: me.token }).catch(() => {});
  store.set(me = null);
  gate("login");
}

/* ---------- 登入 ---------- */
const inviteCode = () => new URLSearchParams(location.hash.slice(1)).get("join");

function gate(mode, message) {
  document.querySelector("dialog")?.remove();
  const code = inviteCode();
  mode ||= code ? "join" : "login";
  const join = mode === "join", admin = mode === "admin";
  const err = h("p", { class: "error", role: "alert" }, message || "");
  const name = h("input", { name: "name", maxlength: 20, required: true, autocomplete: "username" });
  const pass = h("input", { name: "password", type: "password", required: true, minlength: join ? 6 : null,
    autocomplete: join ? "new-password" : "current-password" });
  const go = h("button", { class: "btn main" }, join ? "建立我的課表" : admin ? "進入管理" : "登入");
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true; err.textContent = "";
    try {
      const r = admin ? await rpc("tt_admin_login", { p_password: pass.value })
        : join ? await rpc("tt_register", { p_code: code, p_name: name.value, p_password: pass.value })
        : await rpc("tt_login", { p_name: name.value, p_password: pass.value });
      store.set(me = { token: r.token, admin });
      history.replaceState(null, "", location.pathname);
      start();
    } catch (x) { err.textContent = x.message; go.disabled = false; }
  } },
    join && h("p", {}, "第一次來，先幫自己取個名字。"),
    !admin && h("label", { class: "field" }, "名字", name),
    h("label", { class: "field" }, admin ? "管理密碼" : join ? "設一組密碼（至少 6 個字）" : "密碼", pass),
    err, go,
    mode === "login" && !code && h("p", { class: "muted" }, "第一次使用？請打開管理人給你的邀請連結。忘記密碼也請找管理人重設。"));
  app.replaceChildren(h("div", { class: "gate" },
    h("h1", {}, admin ? "夥伴課表・管理" : "夥伴課表"), form,
    h("div", { class: "foot" },
      h("button", { class: "link", onclick: () => gate(mode === "login" && code ? "join" : "login") },
        mode === "login" ? (code ? "我是第一次來" : "") : "我已經有課表，登入"),
      !admin && h("button", { class: "link", onclick: () => gate("admin") }, "管理人入口"))));
  for (const b of app.querySelectorAll(".foot .link")) if (!b.textContent) b.remove();
  (admin ? pass : name).focus();
}

/* ---------- 課表 ---------- */
let week, phoneDay, data, viewing; // viewing：管理人正在看的夥伴

async function loadWeek() {
  const from = week;
  const d = await call("tt_week", { p_from: from, p_member: viewing?.id || null });
  if (from !== week) return; // 已經切到別週
  data = d;
  drawWeek();
}

// 同時段的事項並排：回傳每項的欄位與總欄數
function lanes(tasks) {
  const out = new Map();
  let cluster = [], end = -1, cols = [];
  const flush = () => cluster.forEach((t) => (out.get(t).of = cols.length));
  for (const t of tasks) {
    if (t.start >= end) { flush(); cluster = []; cols = []; end = -1; }
    let c = cols.findIndex((e) => e <= t.start);
    if (c < 0) c = cols.length;
    cols[c] = t.end;
    end = Math.max(end, t.end);
    out.set(t, { col: c, of: 1 });
    cluster.push(t);
  }
  flush();
  return out;
}

function drawWeek() {
  const ro = !!viewing;
  const now = today();
  const days = WD.map((_, i) => addDays(week, i));
  const first = Math.min(8, ...data.tasks.map((t) => Math.floor(t.start / 60)));
  const last = Math.max(22, ...data.tasks.map((t) => Math.ceil(t.end / 60)));
  const hours = Array.from({ length: last - first }, (_, i) => first + i);
  const doneN = data.tasks.filter((t) => t.done).length;
  const go = (n) => guard(async () => {
    week = n ? addDays(week, n) : monday(today());
    phoneDay = n ? (phoneDay == null ? 0 : phoneDay) : weekday(today());
    await loadWeek();
  });

  const block = (t, pos) => {
    const label = [h("span", { class: "t" }, t.title), t.end - t.start >= 60 && h("small", {}, `${hm(t.start)}–${hm(t.end)}`)];
    return h("div", { class: `task${t.done ? " done" : ""}`, title: `${hm(t.start)}–${hm(t.end)} ${t.title}`, style: {
      "--tint": tint(t.title),
      top: `calc(var(--hour) * ${(t.start - first * 60) / 60})`,
      height: `calc(var(--hour) * ${(t.end - t.start) / 60})`,
      left: `${(100 * pos.col) / pos.of}%`, width: `${100 / pos.of}%` } },
      h("input", { type: "checkbox", checked: t.done, disabled: ro, "aria-label": `完成：${t.title}`, onchange: async (e) => {
        t.done = e.target.checked;
        drawWeek();
        try { await call("tt_done", { p_id: t.id, p_done: t.done }); }
        catch (x) { t.done = !t.done; if (me) drawWeek(); toast(x.message); }
      } }),
      ro ? h("div", { class: "body" }, label) : h("button", { onclick: () => editor(t) }, label));
  };

  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "bar" },
      h("h1", {}, `${data.name || ""}的課表`),
      h("div", { class: "nav" },
        h("button", { class: "btn", "aria-label": "上一週", onclick: go(-7) }, "‹"),
        h("strong", {}, `${md(days[0])} – ${md(days[6])}`),
        h("button", { class: "btn", "aria-label": "下一週", onclick: go(7) }, "›"),
        h("button", { class: "btn", onclick: go(0) }, "本週")),
      ro ? h("button", { class: "btn", onclick: guard(loadAdmin) }, "回到總覽")
         : h("button", { class: "link", onclick: logout }, "登出"))),
    h("main", {},
      h("div", { class: "tools" },
        h("p", {}, data.tasks.length ? `這週完成 ${doneN} / ${data.tasks.length} 項`
          : ro ? "這週還沒排。" : "這週還沒排。點格子新增事項，或複製上週的課表。"),
        !ro && h("button", { class: "btn", onclick: guard(async () => {
          const n = await call("tt_copy_week", { p_from: week });
          await loadWeek();
          toast(n ? `已複製 ${n} 項` : "上週沒有可以複製的事項");
        }) }, "複製上週"),
        !ro && h("button", { class: "btn main", onclick: () => editor({ day: days[phoneDay ?? 0], start: 540, end: 600 }) }, "新增事項")),
      h("div", { class: "sheet" },
        h("div", { class: "days" }, h("span", { class: "corner" }),
          days.map((d, i) => h("button", { class: `dayhead${d === now ? " today" : ""}`, "aria-pressed": String(i === phoneDay),
            onclick: () => { phoneDay = i; drawWeek(); } }, h("b", {}, `${WD[i]}`), h("small", {}, md(d))))),
        h("div", { class: "grid" },
          h("div", { class: "hours" }, hours.map((x) => h("div", {}, hm(x * 60)))),
          days.map((d, i) => {
            const list = data.tasks.filter((t) => t.day === d);
            const pos = lanes(list);
            return h("div", { class: `day${d === now ? " today" : ""}${i === phoneDay ? " shown" : ""}` },
              hours.map((x) => ro ? h("div", { class: "slot" }) : h("button", { class: "slot", "aria-label": `週${WD[i]} ${hm(x * 60)} 新增事項`,
                onclick: () => editor({ day: d, start: x * 60, end: x * 60 + 60 }) }, "＋")),
              list.map((t) => block(t, pos.get(t))));
          })))));
}

function openDialog(...kids) {
  document.querySelector("dialog")?.remove();
  const d = h("dialog", { onclose: () => d.remove() }, ...kids);
  document.body.append(d);
  d.showModal();
  return d;
}

function editor(t) {
  const isNew = !t.id;
  const times = (from, to, sel) => Array.from({ length: (to - from) / 30 + 1 }, (_, i) => from + i * 30)
    .map((m) => h("option", { value: m, selected: m === sel }, hm(m)));
  const title = h("input", { required: true, maxlength: 60, value: t.title || "", list: "titles", placeholder: "例如：剪短影片", autocomplete: "off" });
  const s = h("select", {}, times(0, 1410, t.start));
  const e = h("select", {}, times(30, 1440, t.end));
  let len = t.end - t.start;
  s.onchange = () => (e.value = Math.min(1440, +s.value + len));
  e.onchange = () => { if (+e.value > +s.value) len = e.value - s.value; };
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn main" }, "儲存");
  const pick = h("div", { class: "pick" }, WD.map((w, i) => h("label", {}, w,
    h("input", { type: isNew ? "checkbox" : "radio", name: "day", value: addDays(week, i), "aria-label": `週${w}`, checked: addDays(week, i) === t.day }))));
  const run = (fn) => async () => {
    save.disabled = true;
    try { await fn(); d.close(); await loadWeek(); }
    catch (x) { err.textContent = x.message; save.disabled = false; if (!d.isConnected) toast(x.message); }
  };
  const d = openDialog(h("form", { onsubmit: (ev) => {
    ev.preventDefault();
    const days = [...pick.querySelectorAll(":checked")].map((x) => x.value);
    const args = { p_start: +s.value, p_end: +e.value, p_title: title.value };
    if (!title.value.trim()) return (err.textContent = "請填要做什麼");
    if (!days.length) return (err.textContent = "請至少選一天");
    if (args.p_end <= args.p_start) return (err.textContent = "結束時間要晚於開始時間");
    run(() => isNew ? call("tt_add", { p_days: days, ...args }) : call("tt_edit", { p_id: t.id, p_day: days[0], ...args }))();
  } },
    h("h2", {}, isNew ? "新增事項" : "修改事項"),
    h("label", { class: "field" }, "要做什麼", title),
    h("datalist", { id: "titles" }, data.titles.map((x) => h("option", { value: x }))),
    h("fieldset", {}, h("legend", {}, isNew ? "哪幾天（可以選很多天）" : "哪一天"), pick),
    h("div", { class: "two" }, h("label", { class: "field" }, "開始", s), h("label", { class: "field" }, "結束", e)),
    err,
    h("div", { class: "acts" },
      !isNew && h("button", { type: "button", class: "btn danger", onclick: () => {
        if (confirm(`刪除「${t.title}」？`)) run(() => call("tt_delete", { p_id: t.id }))();
      } }, "刪除"),
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "取消"), save)));
  title.focus();
}

/* ---------- 管理人 ---------- */
let adminDay;

async function loadAdmin() {
  viewing = null;
  const day = adminDay;
  const r = await call("tt_admin_day", { p_day: day });
  if (day === adminDay && !viewing) drawAdmin(r);
}

function drawAdmin(r) {
  const isToday = adminDay === today();
  const left = (m) => m.tasks.filter((t) => !t.done).length;
  const todo = r.members.filter((m) => left(m)).sort((a, b) => left(b) - left(a));
  const none = r.members.filter((m) => !m.tasks.length);
  const done = r.members.filter((m) => m.tasks.length && !left(m));
  const go = (n) => guard(async () => { adminDay = n ? addDays(adminDay, n) : today(); await loadAdmin(); });
  const invite = `${location.origin}${location.pathname}#join=${r.invite}`;

  const person = (m) => h("div", { class: "person" },
    h("span", { class: "name" }, m.name),
    h("span", { class: "count" }, m.tasks.length ? `完成 ${m.tasks.length - left(m)} / ${m.tasks.length}` : "沒有事項"),
    h("ul", {}, m.tasks.map((t) => h("li", { class: t.done ? "done" : null }, `${hm(t.start)} ${t.title}`))),
    h("button", { class: "btn", "aria-label": `${m.name}的課表`, onclick: () => memberMenu(m) }, "課表與設定"));
  const group = (title, list, cls = "") => list.length &&
    h("section", { class: `group ${cls}` }, h("h2", {}, `${title}（${list.length}）`), list.map(person));

  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "bar" },
      h("h1", {}, "夥伴課表・總覽"),
      h("div", { class: "nav" },
        h("button", { class: "btn", "aria-label": "前一天", onclick: go(-1) }, "‹"),
        h("strong", {}, `${isToday ? "今天 " : ""}${md(adminDay)}（${WD[weekday(adminDay)]}）`),
        h("button", { class: "btn", "aria-label": "後一天", onclick: go(1) }, "›"),
        !isToday && h("button", { class: "btn", onclick: go(0) }, "今天")),
      h("button", { class: "link", onclick: logout }, "登出"))),
    h("main", {},
      h("div", { class: "tools" },
        h("div", { class: "tally" },
          h("span", {}, "還沒完成 ", h("b", {}, String(todo.length))),
          h("span", {}, "全部完成 ", h("b", {}, String(done.length))),
          h("span", {}, "沒排課表 ", h("b", {}, String(none.length)))),
        h("button", { class: "btn main", onclick: async () => {
          try { await navigator.clipboard.writeText(invite); toast("邀請連結已複製，貼給夥伴就可以"); }
          catch { prompt("複製這個連結給夥伴", invite); }
        } }, "複製邀請連結")),
      !r.members.length && h("p", {}, "還沒有夥伴加入。複製邀請連結，貼給夥伴就可以開始。"),
      group("還沒完成", todo, "todo") || null, group("沒排課表", none) || null, group("全部完成", done) || null));
}

function memberMenu(m) {
  const pass = h("input", { minlength: 6, required: true, autocomplete: "off" });
  const err = h("p", { class: "error", role: "alert" });
  const d = openDialog(h("form", { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await call("tt_admin_reset", { p_member: m.id, p_password: pass.value });
      d.close(); toast(`${m.name}的密碼已重設`);
    } catch (x) { err.textContent = x.message; }
  } },
    h("h2", {}, m.name),
    h("button", { type: "button", class: "btn main", onclick: guard(async () => {
      d.close();
      viewing = m; week = monday(adminDay); phoneDay = weekday(adminDay);
      await loadWeek();
    }) }, "看整週課表"),
    h("label", { class: "field" }, "忘記密碼時，幫他設一組新的（至少 6 個字）", pass), err,
    h("div", { class: "acts" },
      h("button", { type: "button", class: "btn danger", onclick: guard(async () => {
        if (!confirm(`移除「${m.name}」？他的課表會一起刪除，無法復原。`)) return;
        await call("tt_admin_remove", { p_member: m.id });
        d.close(); await loadAdmin();
      }) }, "移除夥伴"),
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "關閉"),
      h("button", { class: "btn" }, "重設密碼"))));
}

/* ---------- 啟動 ---------- */
async function start() {
  try {
    if (me.admin) { adminDay = today(); await loadAdmin(); }
    else { viewing = null; week = monday(today()); phoneDay = weekday(today()); await loadWeek(); }
  } catch (x) {
    if (me) app.replaceChildren(h("div", { class: "gate" }, h("h1", {}, "夥伴課表"),
      h("form", { onsubmit: (e) => { e.preventDefault(); start(); } }, h("p", {}, x.message), h("button", { class: "btn main" }, "再試一次"))));
  }
}
// 每分鐘及切回畫面時更新，不打斷正在填寫的視窗
function refresh() {
  if (!me || document.hidden || document.querySelector("dialog") || !app.querySelector("main")) return;
  (me.admin && !viewing ? loadAdmin() : loadWeek()).catch(() => {});
}
setInterval(refresh, 60000);
document.addEventListener("visibilitychange", refresh);
addEventListener("hashchange", () => { if (!me) gate(); });

if (!cfg.url || !cfg.key) app.append(h("div", { class: "gate" }, h("h1", {}, "夥伴課表"), h("form", {}, h("p", {}, "課表還在設定中，請稍後再來。"))));
else if (me) start();
else gate();
