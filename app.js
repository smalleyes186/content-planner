"use strict";
const cfg = window.TT_CONFIG || {};
const app = document.getElementById("app");
const WD = ["一", "二", "三", "四", "五", "六", "日"];
const KINDS = { 貼文: "#f7e017", 短影片: "#25dfe6", 直播: "#ff5c97", 長影片: "#a99bff" };
const OTHER = "#93a4b8";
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

// 管理頁（admin.html）和夥伴頁（index.html）分開登入，互不影響
const ADMIN = document.documentElement.dataset.page === "admin";
const TITLE = ADMIN ? "E-Rise 工作表・管理" : "E-Rise 工作表";
const KEY = ADMIN ? "tt-admin" : "tt-session";
// 以前兩種登入存在同一處，把舊的管理登入搬到管理頁用的位置
try {
  const old = localStorage.getItem("tt-session");
  if (JSON.parse(old)?.admin) {
    localStorage.setItem("tt-admin", old);
    localStorage.removeItem("tt-session");
  }
} catch { /* 沒有舊資料 */ }
const store = {
  get: () => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } },
  set: (v) => (v ? localStorage.setItem(KEY, JSON.stringify(v)) : localStorage.removeItem(KEY)),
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
  const code = !ADMIN && inviteCode();
  if (ADMIN) mode = "admin";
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
    h("p", { class: "tag" }, "E-RISE"),
    h("h1", {}, TITLE), form,
    code && h("div", { class: "foot" },
      h("button", { class: "link", onclick: () => gate(join ? "login" : "join") }, join ? "已經有帳號，登入" : "第一次使用，建立帳號"))));
  app.append(h("div", { class: "skyline", "aria-hidden": "true" }, h("div", { class: "towers" },
    [22, 38, 30, 52, 44, 66, 58, 92].map((x, i) => h("i", { class: i % 3 ? "" : "lit", style: { height: `${x}%` } })))));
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
    mine ? h("input", { type: "checkbox", checked: t.done, "aria-label": `完成：${t.title}`, onchange: (e) => {
      const box = e.target.getBoundingClientRect(), at = { x: box.x + box.width / 2, y: box.y };
      if (e.target.checked) { e.target.checked = false; finishDialog(t, at); } // 按下「完成」才算數
      else guard(async () => { await call("tt_done", { p_id: t.id, p_done: false }); await loadBoard(); })().finally(() => me && draw());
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

// 打勾時跳出：貼成品連結，確認完成
function finishDialog(t, at) {
  const url = h("input", { type: "url", maxlength: 500, value: t.link || "", placeholder: "https://", inputmode: "url", autocomplete: "off" });
  const err = h("p", { class: "error", role: "alert" });
  const go = h("button", { class: "btn main" }, "完成");
  const d = openDialog(h("form", { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    go.disabled = true; err.textContent = "";
    const before = status.find((r) => r.id === data.me);
    try {
      if (url.value.trim() !== (t.link || "")) await call("tt_link", { p_id: t.id, p_link: url.value });
      await call("tt_done", { p_id: t.id, p_done: true });
      d.close();
      await loadBoard();
      celebrate(before, status.find((r) => r.id === data.me), at);
    } catch (x) { err.textContent = x.message; go.disabled = false; if (!d.isConnected) toast(x.message); }
  } },
    h("h2", {}, `完成「${t.title}」`),
    h("label", { class: "field" }, "貼上成品連結", url),
    h("p", { class: "muted" }, "貼文或影片的網址，大家都能點開看。沒有連結可以空著。"), err,
    h("div", { class: "acts" }, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "取消"), go)));
  url.focus();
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
      h("div", {}, h("b", {}, m.id === data.me ? `${m.name}（我）` : m.name),
        h("small", {}, `LV.${levelOf(m.xp || 0)} ${rankOf(levelOf(m.xp || 0))}${streaks(m.clears || []).now ? `・連破 ${streaks(m.clears).now} 週` : ""}`)),
      h("span", { class: "goals" }, goals.length ? goals.map((k) => {
        const n = m.week_kinds?.[k] || 0, g = +data.goals[k];
        return h("span", { class: `goal${n >= g ? " met" : ""}`, style: { "--tint": tint(k) } }, `${k} ${n}/${g}${n >= g ? " ✓" : `，差 ${g - n}`}`);
      }) : "沒有設定目標"),
      h("span", { "data-label": "這週" }, rate(m.week_done, m.week_due)),
      h("span", { "data-label": "本月" }, rate(m.month_done, m.month_due)))));
}

/* ---------- 破關 ---------- */
// 升到第 n 級需要的累計經驗值：0、50、150、300、500…
const needFor = (lv) => 25 * lv * (lv - 1);
function levelOf(xp) {
  let lv = 1;
  while (xp >= needFor(lv + 1)) lv++;
  return lv;
}
const RANKS = [[1, "街區新人"], [2, "霓虹跑者"], [4, "夜城行動員"], [7, "高樓攻略者"], [11, "天際傳說"]];
const rankOf = (lv) => RANKS.filter(([n]) => lv >= n).pop()[1];

function streaks(clears) {
  const set = new Set(clears), w = addDays(today(), -weekday(today()));
  let now = 0, best = 0;
  // 這週還沒破關不算中斷，從上週往回數
  for (let d = set.has(w) ? w : addDays(w, -7); set.has(d); d = addDays(d, -7)) now++;
  for (const c of set) {
    if (set.has(addDays(c, -7))) continue;
    let n = 0;
    for (let d = c; set.has(d); d = addDays(d, 7)) n++;
    best = Math.max(best, n);
  }
  return { now, best };
}

// 某人這週的關卡進度
function stage(r) {
  const goals = Object.keys(KINDS).map((k) => [k, +data.goals[k] || 0]).filter(([, g]) => g > 0);
  const total = goals.reduce((a, [, g]) => a + g, 0);
  const got = goals.reduce((a, [k, g]) => a + Math.min(g, r?.week_kinds?.[k] || 0), 0);
  return { goals, total, got, left: total - got, cleared: total > 0 && got === total };
}

const BADGES = [
  ["起", "第一步", "完成第 1 件事", (r) => r.total_done >= 1],
  ["破", "初次破關", "達成 1 次每週目標", (r) => r.clears.length >= 1],
  ["連", "三連破", "連續 3 週破關", (r) => streaks(r.clears).best >= 3],
  ["全", "全頻道", "貼文、短影片、直播、長影片都完成過", (r) => r.kinds_done >= 4],
  ["證", "有圖有真相", "附上 10 個成品連結", (r) => r.links >= 10],
  ["百", "百件達人", "完成 100 件事", (r) => r.total_done >= 100],
];
const badgeRow = ([mark, name, how, test], r) => h("li", { class: test(r) ? "badge on" : "badge" },
  h("span", { class: "emblem", "aria-hidden": "true" }, mark),
  h("div", {}, h("b", {}, name), h("small", {}, `${test(r) ? "已取得・" : ""}${how}`)));

function badgeDialog(r) {
  const d = openDialog(h("div", { class: "pad" }, h("h2", {}, `${r.name}的徽章`),
    h("ul", { class: "badges" }, BADGES.map((b) => badgeRow(b, r))),
    h("p", { class: "muted" }, "經驗值：貼文 10、短影片 20、直播 30、長影片 40、其他 5。"),
    h("button", { class: "btn main", onclick: () => d.close() }, "關閉")));
}

// 中文名字取最後一個字，其他取第一個字
const initial = (name) => { const c = [...name]; return /\p{Script=Han}/u.test(c.at(-1)) ? c.at(-1) : c[0].toUpperCase(); };
let lastStep = new Map(); // 每個人上次站在第幾棟，用來做移動動畫

function city() {
  const total = stage().total, n = Math.min(10, total || 5);
  const height = (i) => 13 + 57 * Math.pow(i / n, 1.25);
  const people = status.map((r) => {
    const s = stage(r);
    const p = total ? s.got / total : r.this_total ? r.week_done / r.this_total : 0;
    return { r, step: Math.floor(p * n + 1e-6) };
  }).sort((a, b) => (b.r.id === data.me) - (a.r.id === data.me));
  const roofs = Array.from({ length: n + 1 }, (_, i) => people.filter((p) => p.step === i));
  const mine = people.find((p) => p.r.id === data.me)?.step ?? -1;
  const place = (el, step) => {
    el.style.left = `calc(${((step + 0.5) * 100) / (n + 1)}% + ${el.dataset.dx} * var(--gap))`;
    el.style.bottom = `${height(step)}%`;
  };
  const tokens = [];
  roofs.forEach((list, step) => {
    const show = list.slice(0, list.length > 4 ? 3 : 4), more = list.length - show.length;
    const count = show.length + (more ? 1 : 0);
    const put = (label, title, cls, from, k) => {
      const el = h("span", { class: `runner ${cls}`, title, "data-dx": k - (count - 1) / 2 }, label);
      place(el, from);
      if (from !== step) requestAnimationFrame(() => requestAnimationFrame(() => place(el, step)));
      tokens.push(el);
    };
    show.forEach(({ r }, k) => put(initial(r.name), `${r.name}：第 ${step} 棟，共 ${n} 棟`, r.id === data.me ? "me" : "", Math.min(n, lastStep.get(r.id) ?? step), k));
    if (more) put(`+${more}`, list.slice(3).map((x) => x.r.name).join("、"), "more", step, count - 1);
  });
  lastStep = new Map(people.map((p) => [p.r.id, p.step]));
  return h("div", { class: "city", role: "img", "aria-label": `關卡地圖，共 ${n} 棟，${roofs[n].length} 人到頂` },
    h("div", { class: "far" }),
    h("div", { class: "towers" }, roofs.map((_, i) => h("i", { class: `${i <= mine ? "lit" : ""}${i === n ? " goal" : ""}`, style: { height: `${height(i)}%` } },
      i === n ? h("em", {}, "破關") : null))),
    tokens);
}

function hero() {
  const r = status.find((x) => x.id === data.me);
  const all = status.map((x) => stage(x)), cleared = all.filter((x) => x.cleared).length;
  const team = status.length ? `全隊 ${cleared}/${status.length} 人破關` : "等夥伴加入";
  let body;
  if (r) {
    const s = stage(r), lv = levelOf(r.xp), a = needFor(lv), b = needFor(lv + 1), run = streaks(r.clears).now;
    body = [
      h("p", { class: "big" }, !s.total ? "這週還沒設關卡" : s.cleared ? "這週破關了！" : `再 ${s.left} 步破關`),
      h("ul", { class: "quests" }, s.goals.map(([k, g]) => {
        const got = Math.min(g, r.week_kinds?.[k] || 0);
        return h("li", { style: { "--tint": tint(k) }, "aria-label": `${k} 完成 ${got}，目標 ${g}` }, h("span", {}, k),
          g <= 10 ? h("span", { class: "pips", "aria-hidden": "true" }, Array.from({ length: g }, (_, i) => h("i", { class: i < got ? "on" : null }))) : `${got}/${g}`);
      })),
      h("div", { class: "level" },
        h("b", {}, `LV.${lv}`), h("span", {}, rankOf(lv)),
        h("div", { class: "xp", role: "progressbar", "aria-label": "經驗值", "aria-valuemin": a, "aria-valuemax": b, "aria-valuenow": r.xp },
          h("i", { style: { width: `${(100 * (r.xp - a)) / (b - a)}%` } })),
        h("small", {}, `再 ${b - r.xp} XP 升級`)),
      h("div", { class: "meta" },
        h("span", {}, run ? `連續破關 ${run} 週` : "還沒有連續破關"), h("span", {}, team),
        h("button", { class: "link", onclick: () => badgeDialog(r) }, `徽章 ${BADGES.filter((x) => x[3](r)).length}/${BADGES.length}`)),
    ];
  } else {
    body = [h("p", { class: "big" }, team), h("p", { class: "meta" }, stage().total
      ? `這週關卡：${stage().goals.map(([k, g]) => `${k} ${g}`).join("、")}` : "還沒設定每週目標，按「目標、備份與連結」設定。")];
  }
  return h("section", { class: "hero", "aria-label": "本週關卡" }, h("div", { class: "hud" }, body), city());
}

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
function burst(x, y, label, big) {
  const host = document.querySelector("dialog[open]") || document.body; // 視窗在最上層，火花要放進去才看得到
  const gone = (el, frames, opt) => { host.append(el); el.animate(frames, { fill: "forwards", ...opt }).onfinish = () => el.remove(); };
  if (label) {
    const el = h("span", { class: "gain", style: { left: `${Math.min(innerWidth - 90, Math.max(8, x - 20))}px`, top: `${y - 20}px` } }, label);
    gone(el, calm() ? [{ opacity: 1 }, { opacity: 0 }] : [{ transform: "none", opacity: 1 }, { transform: "translateY(-54px)", opacity: 1, offset: 0.7 }, { transform: "translateY(-64px)", opacity: 0 }], { duration: 1200, easing: "ease-out" });
  }
  if (calm()) return;
  const colors = Object.values(KINDS);
  for (let i = 0; i < (big ? 90 : 18); i++) {
    const a = Math.random() * Math.PI * 2, v = (big ? 380 : 90) * (0.35 + Math.random());
    const el = h("span", { class: "bit", style: { left: `${x}px`, top: `${y}px`, background: colors[i % 4], width: `${3 + Math.random() * 10}px` } });
    gone(el, [{ transform: "none", opacity: 1 }, { transform: `translate(${Math.cos(a) * v}px, ${Math.sin(a) * v + (big ? 160 : 30)}px)`, opacity: 0 }],
      { duration: (big ? 1500 : 700) * (0.6 + Math.random() * 0.6), easing: "cubic-bezier(.1,.7,.3,1)" });
  }
}

// 比較完成前後的狀態，決定要不要慶祝
function celebrate(before, after, at) {
  if (!before || !after) return;
  const gain = after.xp - before.xp, lv = levelOf(after.xp), up = lv > levelOf(before.xp);
  const fresh = BADGES.filter((b) => !b[3](before) && b[3](after));
  const win = after.clears.find((c) => !before.clears.includes(c));
  const spark = () => gain > 0 && burst(at.x, at.y, `+${gain} XP`);
  if (!win && !up && !fresh.length) return spark();
  const run = streaks(after.clears).now;
  const thisWeek = win === addDays(today(), -weekday(today()));
  const title = win ? "破關" : up ? "升級" : "新徽章";
  const d = openDialog(h("div", { class: "pad win" },
    h("p", { class: "glitch", "data-text": title }, title),
    win && h("p", {}, `${thisWeek ? "這週" : `${md(win)} 那週`}的目標全部達成。${thisWeek && run > 1 ? `已經連續 ${run} 週破關。` : ""}`),
    up && h("p", {}, `升到 LV.${lv}，${rankOf(lv)}`),
    fresh.length > 0 && h("ul", { class: "badges" }, fresh.map((b) => badgeRow(b, after))),
    h("button", { class: "btn main", onclick: () => d.close() }, "繼續")));
  spark();
  if (win) burst(innerWidth / 2, innerHeight / 2, "", true);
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
  const invite = `${new URL("./", location.href).href}#join=${data.invite}`;

  app.replaceChildren(
    h("header", { class: "top" }, h("div", { class: "bar" },
      h("h1", {}, TITLE),
      h("div", { class: "nav" },
        h("button", { class: "btn", "aria-label": "上個月", onclick: go(-1) }, "‹"),
        h("strong", {}, `${month.slice(0, 4)} 年 ${+month.slice(5, 7)} 月`),
        h("button", { class: "btn", "aria-label": "下個月", onclick: go(1) }, "›"),
        h("button", { class: "btn", onclick: go(0) }, "今天")),
      h("span", { class: "whoami" }, names.get(data.me) || ""),
      h("button", { class: "link", onclick: logout }, "登出"))),
    hero(),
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
        me.admin && h("button", { class: "btn", onclick: adminMenu }, "管理設定"),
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
            }),
            Array.from({ length: (7 - ((weekday(month) + daysIn(month).length) % 7)) % 7 }, () => h("div", { class: "cell off" })))),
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
function adminPassword() {
  const field = (complete) => h("input", { type: "password", required: true, autocomplete: complete });
  const old = field("current-password"), next = field("new-password"), again = field("new-password");
  const err = h("p", { class: "error", role: "alert" }), go = h("button", { class: "btn main" }, "更換密碼");
  const d = openDialog(h("form", { novalidate: true, onsubmit: async (e) => {
    e.preventDefault();
    err.textContent = next.value.length < 8 ? "新密碼至少 8 個字" : next.value !== again.value ? "兩次輸入的新密碼不一樣" : "";
    if (err.textContent) return;
    go.disabled = true;
    try {
      await call("tt_admin_password", { p_old: old.value, p_new: next.value });
      d.close(); toast("管理密碼已更換，下次用新密碼登入");
    } catch (x) { err.textContent = x.message; go.disabled = false; }
  } },
    h("h2", {}, "更換管理密碼"),
    h("label", { class: "field" }, "目前的密碼", old),
    h("label", { class: "field" }, "新密碼（至少 8 個字）", next),
    h("label", { class: "field" }, "再輸入一次新密碼", again),
    h("p", { class: "muted" }, "換好後，其他裝置上的管理登入都會登出。"), err,
    h("div", { class: "acts" }, h("button", { type: "button", class: "btn", onclick: () => d.close() }, "取消"), go)));
  old.focus();
}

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
    h("h2", {}, "管理密碼"),
    h("button", { type: "button", class: "btn", onclick: () => { d.close(); adminPassword(); } }, "更換管理密碼"),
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
    if (me) app.replaceChildren(h("div", { class: "gate" }, h("h1", {}, TITLE),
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

if (!cfg.url || !cfg.key) app.append(h("div", { class: "gate" }, h("h1", {}, TITLE), h("form", {}, h("p", {}, "課表還在設定中，請稍後再來。"))));
else if (me) start();
else gate();
