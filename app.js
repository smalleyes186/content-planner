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
const monthOf = (d) => d.slice(0, 7) + "-01";
const addMonths = (d, n) => new Date(Date.UTC(+d.slice(0, 4), +d.slice(5, 7) - 1 + n, 1)).toISOString().slice(0, 10);
const md = (d) => `${+d.slice(5, 7)}/${+d.slice(8)}`;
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
// 記住這台裝置上用過的帳號，登出後只要輸入密碼
const lastName = { get: () => localStorage.getItem("tt-name") || "", set: (v) => localStorage.setItem("tt-name", v) };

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
  mode ||= code && !lastName.get() ? "join" : "login";
  const join = mode === "join", admin = mode === "admin";
  const err = h("p", { class: "error", role: "alert" }, message || "");
  const name = h("input", { name: "name", maxlength: 20, required: true, autocomplete: "username", value: join ? "" : lastName.get() });
  const pass = h("input", { name: "password", type: "password", required: true, minlength: join ? 6 : null,
    autocomplete: join ? "new-password" : "current-password" });
  const go = h("button", { class: "btn main" }, join ? "建立帳號" : admin ? "進入管理" : "登入");
  const form = h("form", { onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true; err.textContent = "";
    try {
      const r = admin ? await rpc("tt_admin_login", { p_password: pass.value })
        : join ? await rpc("tt_register", { p_code: code, p_name: name.value, p_password: pass.value })
        : await rpc("tt_login", { p_name: name.value, p_password: pass.value });
      store.set(me = { token: r.token, admin });
      if (!admin) lastName.set(r.name);
      history.replaceState(null, "", location.pathname);
      await start();
      if (join) toast(`帳號建立好了，以後用「${r.name}」和密碼登入`);
    } catch (x) { err.textContent = x.message; go.disabled = false; }
  } },
    join && h("p", {}, "設定一次就好。以後登入都用這組帳號和密碼，課表會一直保留。"),
    !admin && h("label", { class: "field" }, "帳號（你的名字）", name),
    h("label", { class: "field" }, admin ? "管理密碼" : join ? "設一組密碼（至少 6 個字）" : "密碼", pass),
    err, go,
    mode === "login" && !code && h("p", { class: "muted" }, "第一次使用？請打開管理人給你的邀請連結。忘記密碼請找管理人重設。"));
  app.replaceChildren(h("div", { class: "gate" },
    h("h1", {}, admin ? "夥伴課表・管理" : "夥伴課表"), form,
    h("div", { class: "foot" },
      h("button", { class: "link", onclick: () => gate(mode === "login" && code ? "join" : "login") },
        mode === "login" ? (code ? "第一次使用，建立帳號" : "") : "已經有帳號，登入"),
      !admin && h("button", { class: "link", onclick: () => gate("admin") }, "管理人入口"))));
  for (const b of app.querySelectorAll(".foot .link")) if (!b.textContent) b.remove();
  (admin || name.value ? pass : name).focus();
}

/* ---------- 課表（月曆） ---------- */
let month, picked, data, viewing; // picked：選到的那一天；viewing：管理人正在看的夥伴

async function loadMonth() {
  const m = month;
  const d = await call("tt_month", { p_month: m, p_member: viewing?.id || null });
  if (m !== month) return; // 已經切到別的月份
  data = d;
  drawMonth();
}

function openMonth(day) {
  month = monthOf(day);
  picked = day;
  return loadMonth();
}

const daysIn = (m) => {
  const n = (Date.parse(addMonths(m, 1)) - Date.parse(m)) / 864e5;
  return Array.from({ length: n }, (_, i) => addDays(m, i));
};

function taskRow(t, ro) {
  return h("div", { class: `task${t.done ? " done" : ""}`, style: { "--tint": tint(t.title) } },
    h("input", { type: "checkbox", checked: t.done, disabled: ro, "aria-label": `完成：${t.title}`, onchange: async (e) => {
      t.done = e.target.checked;
      drawMonth();
      try { await call("tt_done", { p_id: t.id, p_done: t.done }); }
      catch (x) { t.done = !t.done; if (me) drawMonth(); toast(x.message); }
    } }),
    ro ? h("span", { class: "t" }, t.title) : h("button", { class: "t", onclick: () => editor(t) }, t.title));
}

function drawMonth() {
  const ro = !!viewing;
  const now = today();
  const by = (d) => data.tasks.filter((t) => t.day === d);
  const doneN = data.tasks.filter((t) => t.done).length;
  const go = (n) => guard(() => {
    const m = n ? addMonths(month, n) : monthOf(today());
    return openMonth(m === monthOf(today()) ? today() : m);
  });
  const list = by(picked);

  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "bar" },
      h("h1", {}, `${data.name || ""}的課表`),
      h("div", { class: "nav" },
        h("button", { class: "btn", "aria-label": "上個月", onclick: go(-1) }, "‹"),
        h("strong", {}, `${month.slice(0, 4)} 年 ${+month.slice(5, 7)} 月`),
        h("button", { class: "btn", "aria-label": "下個月", onclick: go(1) }, "›"),
        h("button", { class: "btn", onclick: go(0) }, "今天")),
      ro ? h("button", { class: "btn", onclick: guard(loadAdmin) }, "回到總覽")
         : h("button", { class: "link", onclick: logout }, "登出"))),
    h("main", {},
      h("div", { class: "tools" },
        h("p", {}, data.tasks.length ? `這個月完成 ${doneN} / ${data.tasks.length} 項`
          : ro ? "這個月還沒排。" : "這個月還沒排。點日期就能新增要做的事。"),
        !ro && h("button", { class: "btn main", onclick: () => editor({ day: picked }) }, "新增事項")),
      h("div", { class: "sheet" },
        h("div", { class: "week head" }, WD.map((w) => h("span", {}, w))),
        h("div", { class: "week" },
          Array.from({ length: weekday(month) }, () => h("div", { class: "cell off" })),
          daysIn(month).map((d) => {
            const ts = by(d), left = ts.filter((t) => !t.done).length;
            return h("div", { class: `cell${d === now ? " today" : ""}${d === picked ? " picked" : ""}` },
              h("button", { class: "date", "aria-label": `${md(d)} 週${WD[weekday(d)]}，${ts.length} 項${ro ? "" : "，新增事項"}`,
                onclick: () => {
                  const phone = matchMedia("(max-width: 760px)").matches;
                  picked = d; drawMonth();
                  if (!ro && !phone) editor({ day: d });
                } },
                h("b", {}, String(+d.slice(8))),
                ts.length ? h("small", { class: left ? "" : "ok" }, left ? `${ts.length - left}/${ts.length}` : "✓") : null),
              h("div", { class: "items" }, ts.map((t) => taskRow(t, ro))));
          }))),
      h("section", { class: "daylist" },
        h("h2", {}, `${md(picked)}（${WD[weekday(picked)]}）`),
        list.length ? list.map((t) => taskRow(t, ro)) : h("p", { class: "muted" }, "這天還沒有事項。"),
        !ro && h("button", { class: "btn", onclick: () => editor({ day: picked }) }, "在這天新增"))));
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
  const title = h("input", { required: true, maxlength: 60, value: t.title || "", list: "titles", placeholder: "例如：剪短影片", autocomplete: "off" });
  const day = h("input", { type: "date", required: true, value: t.day });
  const repeat = h("select", {});
  // 重複只排到選定日期的那個月底
  const fill = () => {
    if (!day.value) return;
    const w = WD[weekday(day.value)], keep = repeat.value || "one";
    repeat.replaceChildren(...[["one", "只有這一天"], ["all", "每天，到月底"], ["work", "週一到週五，到月底"], ["week", `每週${w}，到月底`]]
      .map(([v, x]) => h("option", { value: v, selected: v === keep }, x)));
  };
  fill();
  day.onchange = fill;
  const chosen = () => daysIn(monthOf(day.value)).filter((d) => d === day.value || (d > day.value && (
    repeat.value === "all" || (repeat.value === "work" && weekday(d) < 5) ||
    (repeat.value === "week" && weekday(d) === weekday(day.value)))));
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn main" }, "儲存");
  const run = (fn, after) => async () => {
    save.disabled = true;
    try { const r = await fn(); d.close(); await openMonth(after || t.day); return r; }
    catch (x) { err.textContent = x.message; save.disabled = false; if (!d.isConnected) toast(x.message); }
  };
  const d = openDialog(h("form", { onsubmit: async (ev) => {
    ev.preventDefault();
    if (!title.value.trim()) return (err.textContent = "請填要做什麼");
    const n = await run(() => isNew ? call("tt_add", { p_days: chosen(), p_title: title.value })
      : call("tt_edit", { p_id: t.id, p_day: day.value, p_title: title.value }), day.value)();
    if (isNew && n > 1) toast(`已排好 ${n} 天`);
    if (isNew && n === 0) toast("這天已經有一樣的事項了");
  } },
    h("h2", {}, isNew ? "新增事項" : "修改事項"),
    h("label", { class: "field" }, "要做什麼", title),
    h("datalist", { id: "titles" }, data.titles.map((x) => h("option", { value: x }))),
    h("label", { class: "field" }, "哪一天", day),
    isNew && h("label", { class: "field" }, "重複", repeat),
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
    h("ul", {}, m.tasks.map((t) => h("li", { class: t.done ? "done" : null }, t.title))),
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
      viewing = m;
      await openMonth(adminDay);
    }) }, "看整個月的課表"),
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
    else { viewing = null; await openMonth(today()); }
  } catch (x) {
    if (me) app.replaceChildren(h("div", { class: "gate" }, h("h1", {}, "夥伴課表"),
      h("form", { onsubmit: (e) => { e.preventDefault(); start(); } }, h("p", {}, x.message), h("button", { class: "btn main" }, "再試一次"))));
  }
}
// 每分鐘及切回畫面時更新，不打斷正在填寫的視窗
function refresh() {
  if (!me || document.hidden || document.querySelector("dialog") || !app.querySelector("main")) return;
  (me.admin && !viewing ? loadAdmin() : loadMonth()).catch(() => {});
}
setInterval(refresh, 60000);
document.addEventListener("visibilitychange", refresh);
addEventListener("hashchange", () => { if (!me) gate(); });

if (!cfg.url || !cfg.key) app.append(h("div", { class: "gate" }, h("h1", {}, "夥伴課表"), h("form", {}, h("p", {}, "課表還在設定中，請稍後再來。"))));
else if (me) start();
else gate();
