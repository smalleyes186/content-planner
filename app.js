"use strict";
const cfg = window.TT_CONFIG || {};
const app = document.getElementById("app");
const WD = ["一", "二", "三", "四", "五", "六", "日"];
const KINDS = { 貼文: "#fbe6bd", 短影片: "#d5e4f2", 直播: "#f6d9d3", 長影片: "#dfe7b8" };
const OTHER = "#e4def0";
const CELL_MAX = 4; // 月曆一格最多列幾項，其餘看當天明細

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
const tint = (title) => KINDS[title] || OTHER;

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
    h("h1", {}, admin ? "E-Rise 工作表・管理" : "E-Rise 工作表"), form,
    h("div", { class: "foot" },
      h("button", { class: "link", onclick: () => gate(mode === "login" && code ? "join" : "login") },
        mode === "login" ? (code ? "第一次使用，建立帳號" : "") : "已經有帳號，登入"),
      !admin && h("button", { class: "link", onclick: () => gate("admin") }, "管理人入口"))));
  for (const b of app.querySelectorAll(".foot .link")) if (!b.textContent) b.remove();
  (admin || name.value ? pass : name).focus();
}

/* ---------- 全員共用的課表 ---------- */
let month, picked, data; // picked：選到的那一天
let status = [], hideRemind = false;
let filter = ""; // 空字串代表全部夥伴，否則是夥伴的 id

async function loadBoard() {
  const m = month;
  const [d, r] = await Promise.all([call("tt_board", { p_month: m }), call("tt_status", { p_today: today() })]);
  if (m !== month) return; // 已經切到別的月份
  data = d;
  status = r;
  if (filter && !d.members.some((x) => x.id === filter)) filter = "";
  // 自己排最前面
  d.members.sort((a, b) => (b.id === d.me) - (a.id === d.me));
  const order = new Map(d.members.map((x, i) => [x.id, i]));
  d.tasks.sort((a, b) => order.get(a.member) - order.get(b.member));
  draw();
}

function openMonth(day) {
  month = monthOf(day);
  picked = day;
  return loadBoard();
}

const daysIn = (m) => {
  const n = (Date.parse(addMonths(m, 1)) - Date.parse(m)) / 864e5;
  return Array.from({ length: n }, (_, i) => addDays(m, i));
};

// 自己的事項可以打勾、點開修改；別人的只能看
function taskRow(t, name) {
  const mine = t.member === data.me;
  const label = [name && h("b", { class: "who" }, name), t.title];
  return h("div", { class: `task${t.done ? " done" : ""}`, style: { "--tint": tint(t.title) } },
    mine ? h("input", { type: "checkbox", checked: t.done, "aria-label": `完成：${t.title}`, onchange: async (e) => {
      t.done = e.target.checked;
      draw();
      try { await call("tt_done", { p_id: t.id, p_done: t.done }); await loadBoard(); }
      catch (x) { t.done = !t.done; if (me) draw(); toast(x.message); }
    } }) : h("span", { class: "mark", role: "img", "aria-label": t.done ? "已完成" : "未完成" }, t.done ? "✓" : ""),
    mine ? h("button", { class: "t", onclick: () => editor(t) }, label) : h("span", { class: "t" }, label));
}

// 夥伴看自己的提醒，管理人看全部人的；週五起才提醒排下週
function reminderBar() {
  if (hideRemind) return null;
  const now = today(), w = addDays(now, -weekday(now)), lines = [];
  const planNext = weekday(now) >= 4;
  const jump = (label, day) => h("button", { class: "link", onclick: guard(() => openMonth(day)) }, label);
  if (me.admin) {
    const say = (title, list) => list.length && lines.push(h("li", {}, h("b", {}, title), list.join("、")));
    say("上週沒做完：", status.filter((r) => r.last_undone).map((r) => `${r.name} ${r.last_undone} 項`));
    say("這週到昨天沒做完：", status.filter((r) => r.week_undone).map((r) => `${r.name} ${r.week_undone} 項`));
    say("這週還沒排：", status.filter((r) => !r.this_total).map((r) => r.name));
    if (planNext) say("下週還沒排：", status.filter((r) => !r.next_total).map((r) => r.name));
  } else {
    const r = status.find((x) => x.id === data.me);
    if (!r) return null;
    if (r.last_undone) lines.push(h("li", {}, `上週還有 ${r.last_undone} 項沒完成`, jump("去看看", r.last_day)));
    if (r.week_undone) lines.push(h("li", {}, `這週到昨天還有 ${r.week_undone} 項沒完成`, jump("去看看", r.week_day)));
    if (!r.this_total) lines.push(h("li", {}, "這週還沒排", jump("現在排", now)));
    if (planNext && !r.next_total) lines.push(h("li", {}, "下週還沒排", jump("現在排", addDays(w, 7))));
  }
  return lines.length ? h("section", { class: "remind", "aria-label": "提醒" }, h("ul", {}, lines),
    h("button", { class: "link", onclick: () => { hideRemind = true; draw(); } }, "知道了")) : null;
}

// 當天明細裡，事項下面的小動作：看成品、附連結、順延
function taskExtras(t) {
  const mine = t.member === data.me, out = [];
  if (t.link && /^https?:\/\//.test(t.link)) out.push(h("a", { href: t.link, target: "_blank", rel: "noopener noreferrer" }, "看成品 ↗"));
  if (mine && t.done) out.push(h("button", { class: "link", onclick: () => linkEditor(t) }, t.link ? "改連結" : "附上成品連結"));
  if (mine && !t.done && t.day <= today()) out.push(h("button", { class: "link", onclick: guard(async () => {
    await call("tt_edit", { p_id: t.id, p_day: addDays(today(), 1), p_title: t.title });
    await loadBoard();
    toast(`「${t.title}」已移到明天`);
  }) }, "移到明天"));
  return out.length ? h("div", { class: "extras" }, out) : null;
}

function linkEditor(t) {
  const url = h("input", { type: "url", maxlength: 500, value: t.link || "", placeholder: "https://" });
  const err = h("p", { class: "error", role: "alert" });
  const d = openDialog(h("form", { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    try { await call("tt_link", { p_id: t.id, p_link: url.value }); d.close(); await loadBoard(); }
    catch (x) { err.textContent = x.message; }
  } },
    h("h2", {}, `${md(t.day)} ${t.title}的成品`),
    h("label", { class: "field" }, "貼上貼文或影片網址（清空就是移除）", url), err,
    h("div", { class: "acts" }, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "取消"),
      h("button", { class: "btn main" }, "儲存"))));
}

// 每人進度：本週目標、本週與本月完成率
function progress() {
  const list = data.members.filter((m) => !filter || m.id === filter)
    .map((m) => ({ ...status.find((r) => r.id === m.id), name: m.name, id: m.id }));
  if (!list.length) return null;
  const goals = Object.keys(KINDS).filter((k) => +data.goals[k] > 0);
  const rate = (a, b) => (b ? `${Math.round((100 * a) / b)}%（${a}/${b}）` : "還沒有事項");
  return h("section", { class: "progress" },
    h("h2", {}, "每人進度"),
    h("p", { class: "muted" }, "完成率算到今天為止；目標從週一算到週日。"),
    h("div", { class: "row title", "aria-hidden": "true" }, h("span", {}, "夥伴"), h("span", {}, "這週目標"), h("span", {}, "這週完成率"), h("span", {}, "本月完成率")),
    list.map((m) => h("div", { class: "row" },
      h("b", {}, m.id === data.me ? `${m.name}（我）` : m.name),
      h("span", { class: "goals" }, goals.length ? goals.map((k) => {
        const n = m.week_kinds?.[k] || 0, g = +data.goals[k];
        return h("span", { class: `goal${n >= g ? " met" : ""}`, style: { "--tint": tint(k) } }, `${k} ${n}/${g}${n >= g ? " ✓" : `，差 ${g - n}`}`);
      }) : "沒有設定目標"),
      h("span", { "data-label": "這週" }, rate(m.week_done, m.week_due)),
      h("span", { "data-label": "本月" }, rate(m.month_done, m.month_due)))));
}

function dayPanel(shown) {
  const people = data.members.filter((m) => !filter || m.id === filter)
    .map((m) => ({ ...m, tasks: shown.filter((t) => t.day === picked && t.member === m.id) }))
    .map((m) => ({ ...m, left: m.tasks.filter((t) => !t.done).length }));
  const group = (title, cls, list) => list.length > 0 && h("section", { class: `group ${cls}` },
    h("h3", {}, `${title}（${list.length} 人）`),
    list.map((m) => h("div", { class: "person" },
      h("div", { class: "head" },
        h("b", {}, m.id === data.me ? `${m.name}（我）` : m.name),
        m.tasks.length > 0 && h("span", {}, `${m.tasks.length - m.left}/${m.tasks.length}`),
        me.admin && h("button", { class: "link", "aria-label": `${m.name}的設定`, onclick: () => memberMenu(m) }, "設定")),
      m.tasks.map((t) => [taskRow(t), taskExtras(t)]).flat())));
  return h("aside", { class: "daypanel", "aria-label": "當天明細" },
    h("h2", {}, `${picked === today() ? "今天 " : ""}${md(picked)}（${WD[weekday(picked)]}）`),
    !me.admin && h("button", { class: "btn main", onclick: () => editor({ day: picked }) }, "在這天新增"),
    group("還沒完成", "todo", people.filter((m) => m.left)),
    group("沒有排事項", "", people.filter((m) => !m.tasks.length)),
    group("全部完成", "", people.filter((m) => m.tasks.length && !m.left)));
}

function draw() {
  const now = today();
  const names = new Map(data.members.map((m) => [m.id, m.name]));
  const shown = data.tasks.filter((t) => !filter || t.member === filter);
  const doneN = shown.filter((t) => t.done).length;
  const go = (n) => guard(() => {
    const m = n ? addMonths(month, n) : monthOf(now);
    return openMonth(m === monthOf(now) ? now : m);
  });
  const pick = (d) => { picked = d; draw(); };
  const invite = `${location.origin}${location.pathname}#join=${data.invite}`;

  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "bar" },
      h("h1", {}, me.admin ? "E-Rise 工作表・管理" : "E-Rise 工作表"),
      h("div", { class: "nav" },
        h("button", { class: "btn", "aria-label": "上個月", onclick: go(-1) }, "‹"),
        h("strong", {}, `${month.slice(0, 4)} 年 ${+month.slice(5, 7)} 月`),
        h("button", { class: "btn", "aria-label": "下個月", onclick: go(1) }, "›"),
        h("button", { class: "btn", onclick: go(0) }, "今天")),
      h("span", { class: "whoami" }, names.get(data.me) || ""),
      h("button", { class: "link", onclick: logout }, "登出"))),
    h("main", {},
      reminderBar() || "",
      h("div", { class: "tools" },
        h("select", { class: "filter", "aria-label": "看誰的課表", onchange: (e) => { filter = e.target.value; draw(); } },
          h("option", { value: "" }, `全部夥伴（${data.members.length}）`),
          data.members.map((m) => h("option", { value: m.id, selected: m.id === filter }, m.id === data.me ? `只看我的（${m.name}）` : m.name))),
        h("p", {}, shown.length ? `這個月完成 ${doneN} / ${shown.length} 項`
          : data.members.length ? "這個月還沒有人排。" : "還沒有夥伴加入。複製邀請連結，貼給夥伴就可以開始。"),
        !me.admin && month >= monthOf(now) && h("button", { class: "btn", onclick: guard(async () => {
          const from = +addMonths(month, -1).slice(5, 7), to = +month.slice(5, 7);
          if (!confirm(`把你 ${from} 月排的事項，照星期幾複製到 ${to} 月？\n已經有的不會重複，過去的日子不會補。`)) return;
          const n = await call("tt_copy_month", { p_month: month, p_today: today() });
          await loadBoard();
          toast(n ? `已複製 ${n} 項到 ${to} 月` : `${from} 月沒有可以複製的事項`);
        }) }, "複製上個月"),
        me.admin && h("button", { class: "btn", onclick: adminMenu }, "目標、備份與連結"),
        me.admin ? h("button", { class: "btn main", onclick: async () => {
          try { await navigator.clipboard.writeText(invite); toast("邀請連結已複製，貼給夥伴就可以"); }
          catch { prompt("複製這個連結給夥伴", invite); }
        } }, "複製邀請連結")
          : h("button", { class: "btn main", onclick: () => editor({ day: picked }) }, "新增事項")),
      h("div", { class: "board" },
        h("div", { class: "sheet" },
          h("div", { class: "week head" }, WD.map((w) => h("span", {}, w))),
          h("div", { class: "week" },
            Array.from({ length: weekday(month) }, () => h("div", { class: "cell off" })),
            daysIn(month).map((d) => {
              const ts = shown.filter((t) => t.day === d), n = ts.filter((t) => t.done).length;
              const cut = ts.length > CELL_MAX ? CELL_MAX - 1 : ts.length;
              return h("div", { class: `cell${d === now ? " today" : ""}${d === picked ? " picked" : ""}` },
                h("button", { class: "date", "aria-label": `${md(d)} 週${WD[weekday(d)]}，完成 ${n}，共 ${ts.length} 項`,
                  "aria-pressed": String(d === picked), onclick: () => pick(d) },
                  h("b", {}, String(+d.slice(8))),
                  ts.length > 0 && h("small", { class: n === ts.length ? "ok" : null }, n === ts.length ? "✓" : `${n}/${ts.length}`)),
                h("div", { class: "items" }, ts.slice(0, cut).map((t) => taskRow(t, names.get(t.member))),
                  ts.length > cut && h("button", { class: "more", onclick: () => pick(d) }, `還有 ${ts.length - cut} 項`)));
            }))),
        dayPanel(shown)),
      progress() || ""));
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
  const other = "其他";
  const kinds = h("div", { class: "kinds" }, [...Object.keys(KINDS), other].map((k) => h("label", {}, k,
    h("input", { type: "radio", name: "kind", value: k, required: true, checked: !isNew && k === (KINDS[t.title] ? t.title : other) }))));
  const title = h("input", { maxlength: 60, value: KINDS[t.title] ? "" : t.title || "", placeholder: "自己打要做什麼", autocomplete: "off", "aria-label": "自己打要做什麼" });
  const kind = () => kinds.querySelector(":checked")?.value;
  const sync = () => { title.hidden = kind() !== other; title.required = !title.hidden; };
  kinds.onchange = () => { sync(); if (!title.hidden) title.focus(); };
  sync();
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
  const wd = WD[weekday(t.day)];
  const scope = h("select", {}, [["one", "只有這一天"], ["week", `這天和之後每週${wd}的「${t.title}」`], ["all", `這天和之後全部的「${t.title}」`]]
    .map(([v, x]) => h("option", { value: v }, x)));
  const dayField = h("label", { class: "field" }, "哪一天", day);
  scope.onchange = () => { dayField.hidden = scope.value !== "one"; };
  const err = h("p", { class: "error", role: "alert" });
  const save = h("button", { class: "btn main" }, "儲存");
  const run = (fn, after) => async () => {
    save.disabled = true;
    try { const r = await fn(); d.close(); await openMonth(after || t.day); return r; }
    catch (x) { err.textContent = x.message; save.disabled = false; if (!d.isConnected) toast(x.message); }
  };
  const d = openDialog(h("form", { onsubmit: async (ev) => {
    ev.preventDefault();
    const text = kind() === other ? title.value : kind();
    if (!text.trim()) return (err.textContent = "請填要做什麼");
    const many = !isNew && scope.value !== "one";
    const n = await run(() => isNew ? call("tt_add", { p_days: chosen(), p_title: text })
      : many ? call("tt_rename_later", { p_id: t.id, p_scope: scope.value, p_title: text })
      : call("tt_edit", { p_id: t.id, p_day: day.value, p_title: text }), many ? t.day : day.value)();
    if (many && n) toast(`已修改 ${n} 項`);
    if (isNew && n > 1) toast(`已排好 ${n} 天`);
    if (isNew && n === 0) toast("這天已經有一樣的事項了");
  } },
    h("h2", {}, isNew ? "新增事項" : "修改事項"),
    h("fieldset", {}, h("legend", {}, "要做什麼"), kinds, title),
    dayField,
    isNew ? h("label", { class: "field" }, "重複", repeat) : h("label", { class: "field" }, "修改或刪除哪些", scope),
    err,
    h("div", { class: "acts" },
      !isNew && h("button", { type: "button", class: "btn danger", onclick: async () => {
        const which = scope.options[scope.selectedIndex].textContent;
        if (scope.value === "one") { if (confirm(`刪除 ${md(t.day)} 的「${t.title}」？`)) run(() => call("tt_delete", { p_id: t.id }))(); return; }
        if (!confirm(`刪除${which}？\n已經完成的會保留。`)) return;
        const n = await run(() => call("tt_delete_later", { p_id: t.id, p_scope: scope.value }))();
        if (n) toast(`已刪除 ${n} 項`);
      } }, "刪除"),
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "取消"), save)));
}

/* ---------- 管理人 ---------- */
function adminMenu() {
  const err = h("p", { class: "error", role: "alert" });
  const fields = Object.keys(KINDS).map((k) => [k, h("input", { type: "number", min: 0, max: 99, required: true, inputmode: "numeric", value: data.goals[k] || 0 })]);
  const d = openDialog(h("form", { onsubmit: async (e) => {
    e.preventDefault();
    try {
      await call("tt_admin_goals", { p_goals: Object.fromEntries(fields.map(([k, x]) => [k, +x.value])) });
      d.close(); await loadBoard(); toast("每週目標已更新");
    } catch (x) { err.textContent = x.message; }
  } },
    h("h2", {}, "每人每週目標"),
    h("p", { class: "muted" }, "所有夥伴用同一組目標，填 0 就不顯示。"),
    h("div", { class: "four" }, fields.map(([k, x]) => h("label", { class: "field" }, k, x))), err,
    h("button", { class: "btn main" }, "儲存目標"),
    h("h2", {}, "備份"),
    h("button", { type: "button", class: "btn", onclick: guard(exportCsv) }, "下載全部事項（Excel 可開）"),
    h("h2", {}, "邀請連結"),
    h("button", { type: "button", class: "btn danger", onclick: guard(async () => {
      if (!confirm("換一個新的邀請連結？舊連結會立刻失效，已經加入的夥伴不受影響。")) return;
      await call("tt_admin_invite", {});
      d.close(); await loadBoard(); toast("已換新，請重新複製邀請連結");
    }) }, "換新連結，讓舊的失效"),
    h("button", { type: "button", class: "btn", onclick: () => d.close() }, "關閉")));
}

async function exportCsv() {
  const rows = await call("tt_admin_export", {});
  // 開頭是 = + - @ 的內容前面加單引號，避免被 Excel 當成公式執行
  const cell = (v) => `"${String(v).replace(/^[=+\-@\t\r]/, "'$&").replace(/"/g, '""')}"`;
  const csv = [["日期", "夥伴", "事項", "完成", "成品連結"], ...rows.map((r) => [r[0], r[1], r[2], r[3] ? "是" : "否", r[4]])]
    .map((r) => r.map(cell).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv" }));
  h("a", { href: url, download: `E-Rise-backup-${today()}.csv` }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  toast(`已下載 ${rows.length} 項`);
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
    h("label", { class: "field" }, "忘記密碼時，設一組新的（至少 6 個字）", pass), err,
    h("div", { class: "acts" },
      h("button", { type: "button", class: "btn danger", onclick: guard(async () => {
        if (!confirm(`移除「${m.name}」？這個人排的事項會一起刪除，無法復原。`)) return;
        await call("tt_admin_remove", { p_member: m.id });
        d.close(); await loadBoard();
      }) }, "移除夥伴"),
      h("button", { type: "button", class: "btn", onclick: () => d.close() }, "關閉"),
      h("button", { class: "btn" }, "重設密碼"))));
}

/* ---------- 啟動 ---------- */
async function start() {
  try {
    filter = ""; hideRemind = false;
    await openMonth(today());
  } catch (x) {
    if (me) app.replaceChildren(h("div", { class: "gate" }, h("h1", {}, "E-Rise 工作表"),
      h("form", { onsubmit: (e) => { e.preventDefault(); start(); } }, h("p", {}, x.message), h("button", { class: "btn main" }, "再試一次"))));
  }
}
// 每分鐘及切回畫面時更新，不打斷正在填寫的視窗
function refresh() {
  if (!me || document.hidden || document.querySelector("dialog") || !app.querySelector("main")) return;
  loadBoard().catch(() => {});
}
setInterval(refresh, 60000);
document.addEventListener("visibilitychange", refresh);
addEventListener("hashchange", () => { if (!me) gate(); });

if (!cfg.url || !cfg.key) app.append(h("div", { class: "gate" }, h("h1", {}, "E-Rise 工作表"), h("form", {}, h("p", {}, "課表還在設定中，請稍後再來。"))));
else if (me) start();
else gate();
