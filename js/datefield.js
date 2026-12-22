// ====== 4.0: Ô NGÀY / Ô THÁNG KIỂU VIỆT NAM (DD/MM/YYYY, MM/YYYY) ======
// Ô <input type="date|month|time"> của trình duyệt hiện theo ngôn ngữ Chrome (MM/DD/YYYY) → thay hiển thị.
// Cách làm: GIỮ NGUYÊN ô gốc (ẩn đi) để mọi code cũ vẫn đọc/ghi .value dạng "YYYY-MM-DD" / "YYYY-MM"
// như trước; thêm 1 ô chữ hiển thị "14/12/2026 · T2" + bảng chọn ngày. Chọn xong thì ghi vào ô gốc
// và phát sự kiện input + change (để onchange cũ, đánh dấu "chưa lưu"... vẫn chạy).
// Chỉ chạy ở trang máy tính (<html class="ui4">). Không đụng ô trong bảng Handsontable.

import { showToast } from "./utils.js";

const DOW = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const proto = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
const pad = n => String(n).padStart(2, "0");
const isoOf = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
const todayISO = () => { const t = new Date(); return isoOf(t.getFullYear(), t.getMonth() + 1, t.getDate()); };

function validYMD(y, m, d) {
  if (!(y >= 1900 && y <= 2200 && m >= 1 && m <= 12 && d >= 1)) return false;
  return d <= new Date(y, m, 0).getDate();
}
function showDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
}
function showMonth(v) {
  const m = /^(\d{4})-(\d{2})$/.exec(v || "");
  return m ? `${m[2]}/${m[1]}` : "";
}
function dowOf(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso || "");
  return m ? DOW[new Date(+m[1], +m[2] - 1, +m[3]).getDay()] : "";
}
const fullYear = y => (y < 100 ? 2000 + y : y);

// Gõ tay: 14/12/2026 · 14-12-26 · 14.12 · 14122026 · 141226 · 2026-12-14
export function parseDateVN(s) {
  s = String(s || "").trim();
  if (!s) return "";
  let m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(s);
  if (m) return validYMD(+m[1], +m[2], +m[3]) ? isoOf(+m[1], +m[2], +m[3]) : null;
  m = /^(\d{1,2})[\/\-. ](\d{1,2})(?:[\/\-. ](\d{2}|\d{4}))?$/.exec(s);
  if (!m) {
    const dg = s.replace(/\D/g, "");
    if (dg.length === 8) m = [0, dg.slice(0, 2), dg.slice(2, 4), dg.slice(4)];
    else if (dg.length === 6) m = [0, dg.slice(0, 2), dg.slice(2, 4), dg.slice(4)];
    else if (dg.length === 4) m = [0, dg.slice(0, 2), dg.slice(2, 4), ""];
    else return null;
  }
  const d = +m[1], mo = +m[2], y = m[3] ? fullYear(+m[3]) : new Date().getFullYear();
  return validYMD(y, mo, d) ? isoOf(y, mo, d) : null;
}
// Gõ tay giờ (24h): 16:00 · 16h · 1600 · 4:5 · 16h30
export function parseTimeVN(s) {
  s = String(s || "").trim().toLowerCase();
  if (!s) return "";
  let m = /^(\d{1,2})\s*[:h.]\s*(\d{1,2})?$/.exec(s) || /^(\d{1,2})$/.exec(s);
  if (!m) { const dg = s.replace(/\D/g, ""); if (dg.length === 3 || dg.length === 4) m = [0, dg.slice(0, dg.length - 2), dg.slice(-2)]; else return null; }
  const h = +m[1], mi = m[2] ? +m[2] : 0;
  return h <= 23 && mi <= 59 ? `${pad(h)}:${pad(mi)}` : null;
}
// Gõ tay tháng: 12/2026 · 12-26 · 122026 · 2026-12
export function parseMonthVN(s) {
  s = String(s || "").trim();
  if (!s) return "";
  let m = /^(\d{4})-(\d{1,2})$/.exec(s);
  if (m) return +m[2] >= 1 && +m[2] <= 12 ? `${m[1]}-${pad(+m[2])}` : null;
  m = /^(\d{1,2})[\/\-. ](\d{2}|\d{4})$/.exec(s);
  if (!m) {
    const dg = s.replace(/\D/g, "");
    if (dg.length === 6) m = [0, dg.slice(0, 2), dg.slice(2)];
    else if (dg.length === 4) m = [0, dg.slice(0, 2), dg.slice(2)];
    else if (dg.length <= 2 && dg) m = [0, dg, String(new Date().getFullYear())];
    else return null;
  }
  const mo = +m[1], y = fullYear(+m[2]);
  return mo >= 1 && mo <= 12 && y >= 1900 ? `${y}-${pad(mo)}` : null;
}

// ---------- 4.0.1: KHUNG GÕ CỐ ĐỊNH ----------
// Khi đang gõ, ô luôn hiện khung "__/__/____": dấu / và : đứng yên, chỉ điền được chữ số vào chỗ trống.
// Dùng chung cho ô ngày/tháng/giờ và cho ô "Ngày TT" trong bảng Handsontable (thanhtoan.html).
const MASKS = {
  date:  { groups: [2, 2, 4], sep: "/", parse: parseDateVN },
  month: { groups: [2, 4],    sep: "/", parse: parseMonthVN },
  time:  { groups: [2, 2],    sep: ":", parse: parseTimeVN },
};
// Nhóm 2 số của từng loại: [nhỏ nhất, lớn nhất]
const RANGES = { date: [[1, 31], [1, 12]], month: [[1, 12]], time: [[0, 23], [0, 59]] };
for (const m of Object.values(MASKS)) {
  m.pos = []; m.start = []; let p = 0;         // vị trí trên chuỗi của từng chữ số
  m.groups.forEach((n, g) => { m.start.push(m.pos.length); for (let i = 0; i < n; i++) m.pos.push(p++); if (g < m.groups.length - 1) p++; });
}

export function attachMask(el, kind, { onChange, onReject } = {}) {
  const M = MASKS[kind], R = RANGES[kind], N = M.pos.length;
  let d = Array(N).fill("");                   // từng chữ số, "" = còn trống
  const text = () => {
    let i = 0;
    return M.groups.map(n => { let o = ""; while (n--) o += d[i++] || "_"; return o; }).join(M.sep);
  };
  const isEmpty = () => d.every(x => !x);
  const isFull = () => d.every(x => x);
  const slotAt = c => { const i = M.pos.findIndex(p => p >= c); return i < 0 ? N : i; };       // ô số kế tiếp từ con trỏ
  const caretOf = i => (i >= N ? M.pos[N - 1] + 1 : M.pos[i]);
  const groupOf = i => { let g = M.groups.length - 1; while (g > 0 && M.start[g] > i) g--; return g; };
  const draw = i => { el.value = text(); const c = caretOf(i); el.setSelectionRange(c, c); };
  const clear = (a, b) => { for (let i = a; i < b; i++) d[i] = ""; };
  const pairOk = (g, a, b) => { const v = +(a + b); return v >= R[g][0] && v <= R[g][1]; };

  // Điền 1 chữ số vào ô i → trả về ô kế tiếp, hoặc -1 nếu số đó không thể đúng
  function put(i, ch) {
    if (i >= N) return -1;
    const g = groupOf(i), st = M.start[g];
    if (!R[g]) { d[i] = ch; return i + 1; }     // năm
    if (i === st) {
      if (+ch * 10 > R[g][1]) {                 // vd gõ 5 ở ô ngày → 05; phút 6-9 thì không nhận (1675 là gõ sai)
        if (kind === "time" && g === 1) return -1;
        d[i] = "0"; d[i + 1] = ch; return i + 2;
      }
      d[i] = ch;
      if (d[i + 1] && !pairOk(g, ch, d[i + 1])) d[i + 1] = "";
      return i + 1;
    }
    if (d[st] && !pairOk(g, d[st], ch)) return -1;
    d[i] = ch;
    return i + 1;
  }
  // Gõ dấu ngăn sau 1 chữ số: "5/" → "05/"
  function closeGroup(i) {
    const g = groupOf(Math.max(0, i - 1)), st = M.start[g];
    if (g >= M.groups.length - 1) return i;
    if (i === st + 1 && d[st] && !d[st + 1] && pairOk(g, "0", d[st])) { d[st + 1] = d[st]; d[st] = "0"; return st + 2; }
    return i;
  }
  function feed(str, i) {
    let bad = false;
    for (const ch of str) {
      if (/\d/.test(ch)) { const n = put(i, ch); if (n < 0) bad = true; else i = n; }
      else if (/[\/\-. :h]/i.test(ch)) i = closeGroup(i);
      else if (ch !== "_") bad = true;
    }
    if (bad) onReject?.();
    return i;
  }
  function loadISO(v) {
    const t = kind === "date" ? showDate(v) : kind === "month" ? showMonth(v) : (v || "").slice(0, 5);
    const dg = t.replace(/\D/g, "");
    d = Array.from({ length: N }, (_, i) => dg[i] || "");
  }
  function pasteText(str, a, b) {
    const v = M.parse(str);
    if (v) { loadISO(v); return N; }
    if (/^\d{1,2}$/.test(str.trim())) { clear(a, b); return feed(str.trim(), a); }
    onReject?.();
    return null;
  }

  el.addEventListener("beforeinput", e => {
    if (el.readOnly || el.disabled || e.isComposing || e.inputType === "insertCompositionText") return;  // bộ gõ: xử lý ở "input"
    e.preventDefault();
    const a = slotAt(el.selectionStart), b = slotAt(el.selectionEnd), sel = el.selectionStart !== el.selectionEnd;
    const t = e.inputType;
    let i = null;
    if (t === "insertFromPaste" || t === "insertFromDrop" || t === "insertReplacementText") {
      i = pasteText(e.data ?? e.dataTransfer?.getData("text/plain") ?? "", a, b);
    } else if (t.startsWith("insert")) {
      if (e.data == null) return;
      if (sel && /\d/.test(e.data)) clear(a, b);
      i = feed(e.data, a);
    } else if (t.startsWith("delete")) {
      if (sel) { clear(a, b); i = a; }
      else if (t === "deleteContentForward") { if (a < N) d[a] = ""; i = a; }
      else if (t === "deleteContentBackward") { if (a > 0) d[a - 1] = ""; i = Math.max(0, a - 1); }
      else { clear(0, a); i = 0; }
    }
    if (i === null) return;
    draw(i);
    onChange?.();
  });
  // Đường dự phòng: bộ gõ tiếng Việt, tự điền... không chặn trước được → dựng lại khung từ chữ số
  el.addEventListener("input", e => {
    if (e.isComposing) return;
    refill();
  });
  el.addEventListener("compositionend", refill);
  function refill() {
    if (el.value === text()) return;
    const v = M.parse(el.value), str = el.value;
    if (v) { loadISO(v); draw(N); }
    else { clear(0, N); draw(feed(str.replace(/_/g, ""), 0)); }
    onChange?.();
  }

  return {
    text, isEmpty, isFull, loadISO,
    show() { el.value = text(); },
    // Nạp chữ có sẵn (dòng cũ gõ tự do), không tự thêm năm
    loadText(str) { clear(0, N); const v = /\d{4}/.test(str) ? M.parse(str) : null; if (v) loadISO(v); else feed(str, 0); },
    // "" = trống · null = chưa đủ hoặc không có thật · còn lại = giá trị chuẩn
    value() {
      if (isEmpty()) return "";
      const gs = M.groups.map((n, g) => d.slice(M.start[g], M.start[g] + n).join(""));
      const y = gs[gs.length - 1];
      if (isFull()) return M.parse(text());
      if (d.findIndex(x => !x) < d.reduce((l, x, i) => (x ? i : l), -1)) return null;       // trống ở giữa
      if (kind === "time") return y === "" && gs[0].length === 2 ? M.parse(gs[0] + "h") : null;
      if (gs.slice(0, -1).some(x => x.length < 2)) return null;
      if (y === "") return M.parse(gs.slice(0, -1).join("/") + (kind === "month" ? "/" + new Date().getFullYear() : ""));
      // năm 2 số: 26 → 2026. Riêng 19, 20 là đang gõ dở năm 4 số
      return y.length === 2 && y !== "19" && y !== "20" ? M.parse(gs.join("/")) : null;
    },
  };
}

// ---------- CSS ----------
function injectCSS() {
  if (document.getElementById("u4d-style")) return;
  const st = document.createElement("style");
  st.id = "u4d-style";
  st.textContent = `
  .u4d-src{display:none!important}
  .u4d{position:relative;display:flex;align-items:center;min-width:0}
  .u4d>.u4d-txt{width:100%;padding-right:64px!important;font-variant-numeric:tabular-nums}
  .u4d.u4d-m>.u4d-txt{padding-right:36px!important}
  .u4d.u4d-t>.u4d-txt{padding-right:10px!important}
  .u4d-dow{position:absolute;right:34px;font-size:12px;font-weight:500;color:var(--muted,#55615A);pointer-events:none}
  .u4d-dow.cn{color:var(--today,#C8412B)}
  .u4d-btn{position:absolute;right:3px;top:50%;transform:translateY(-50%);width:28px;height:28px;border:0;border-radius:7px;background:none;color:var(--muted,#55615A);display:grid;place-items:center;cursor:pointer;font-size:16px;padding:0}
  .u4d-btn:hover{background:var(--hover,#F1F5F0);color:var(--ink,#17221B)}
  .u4d-txt.u4d-bad{border-color:var(--today,#C8412B)!important;box-shadow:0 0 0 3px var(--todaybg,#FBE3DE)!important}
  .u4d-txt.u4d-no{border-color:var(--today,#C8412B)!important}
  .u4d-txt:disabled+.u4d-dow+.u4d-btn,.u4d-txt[readonly]+.u4d-dow+.u4d-btn{display:none}
  .u4d-pop{position:fixed;z-index:20000;width:272px;background:var(--surface,#fff);color:var(--ink,#17221B);border:1px solid var(--line,#D8E0D8);border-radius:12px;box-shadow:0 16px 40px rgba(14,21,17,.22);padding:10px;font-size:13px;display:none}
  .u4d-pop.open{display:block}
  .u4d-hd{display:flex;align-items:center;gap:4px;margin-bottom:6px}
  .u4d-hd b{flex:1;text-align:center;font-weight:600;font-size:14px}
  .u4d-nav{width:30px;height:30px;border:0;border-radius:8px;background:none;color:var(--muted,#55615A);cursor:pointer;display:grid;place-items:center;font-size:16px}
  .u4d-nav:hover{background:var(--hover,#F1F5F0);color:var(--ink,#17221B)}
  .u4d-g{display:grid;grid-template-columns:repeat(7,1fr);gap:2px}
  .u4d-g.mo{grid-template-columns:repeat(3,1fr);gap:6px}
  .u4d-w{font-size:12px;font-weight:500;color:var(--muted,#55615A);text-align:center;padding:4px 0}
  .u4d-w.cn{color:var(--faint,#66716A)}
  .u4d-d{height:32px;border:0;border-radius:8px;background:none;color:var(--ink,#17221B);cursor:pointer;font:inherit;font-variant-numeric:tabular-nums}
  .u4d-g.mo .u4d-d{height:38px}
  .u4d-d:hover{background:var(--hover,#F1F5F0)}
  .u4d-d.oth{color:var(--faint,#66716A);opacity:.6}
  .u4d-d.cn{color:var(--faint,#66716A)}
  .u4d-d.td{box-shadow:inset 0 0 0 1.5px var(--pri,#1E5A3D);font-weight:600}
  .u4d-d.sel{background:var(--pri,#1E5A3D);color:var(--on-pri,#fff);font-weight:600}
  .u4d-d:focus-visible{outline:2px solid var(--pri,#1E5A3D);outline-offset:1px}
  .u4d-ft{display:flex;justify-content:space-between;margin-top:8px;padding-top:8px;border-top:1px solid var(--line,#D8E0D8)}
  .u4d-ft button{border:0;background:none;color:var(--pri,#1E5A3D);font:inherit;font-weight:500;cursor:pointer;padding:4px 8px;border-radius:7px}
  .u4d-ft button:hover{background:var(--hover,#F1F5F0)}
  .u4d-ft .u4d-clr{color:var(--muted,#55615A)}`;
  document.head.appendChild(st);
}

// ---------- BẢNG CHỌN (dùng chung 1 cái) ----------
let pop = null, cur = null;   // cur = { src, txt, kind, y, m, focus }
function getPop() {
  if (pop) return pop;
  pop = document.createElement("div");
  pop.className = "u4d-pop";
  pop.setAttribute("role", "dialog");
  pop.setAttribute("aria-label", "Chọn ngày");
  document.body.appendChild(pop);
  pop.addEventListener("mousedown", e => e.preventDefault()); // không làm mất focus ô chữ khi bấm nút
  pop.addEventListener("click", e => {
    const b = e.target.closest("button");
    if (!b || !cur) return;
    if (b.dataset.nav) { step(+b.dataset.nav); return; }
    if (b.dataset.v !== undefined) { pick(b.dataset.v); return; }
    if (b.classList.contains("u4d-today")) {
      const t = new Date();
      pick(cur.kind === "month" ? `${t.getFullYear()}-${pad(t.getMonth() + 1)}` : todayISO());
    }
    if (b.classList.contains("u4d-clr")) pick("");
  });
  pop.addEventListener("keydown", onPopKey);
  document.addEventListener("mousedown", e => {
    if (cur && !pop.contains(e.target) && !e.target.closest(".u4d")) closePop(false);
  });
  window.addEventListener("resize", () => cur && place());
  document.addEventListener("scroll", e => { if (cur && !pop.contains(e.target)) place(); }, true);
  return pop;
}
function place() {
  const r = cur.txt.getBoundingClientRect();
  const h = pop.offsetHeight || 320, w = 272;
  let top = r.bottom + 4;
  if (top + h > innerHeight - 8 && r.top - h - 4 > 8) top = r.top - h - 4;
  pop.style.top = Math.max(8, top) + "px";
  pop.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + "px";
}
function render() {
  const { kind, y, m } = cur;
  const val = proto.get.call(cur.src);
  let h = `<div class="u4d-hd"><button type="button" class="u4d-nav" data-nav="-1" aria-label="${kind === "month" ? "Năm trước" : "Tháng trước"}"><i class="ti ti-chevron-left"></i></button>
    <b>${kind === "month" ? `Năm ${y}` : `Tháng ${pad(m)}/${y}`}</b>
    <button type="button" class="u4d-nav" data-nav="1" aria-label="${kind === "month" ? "Năm sau" : "Tháng sau"}"><i class="ti ti-chevron-right"></i></button></div>`;
  if (kind === "month") {
    const nowM = (() => { const t = new Date(); return `${t.getFullYear()}-${pad(t.getMonth() + 1)}`; })();
    h += `<div class="u4d-g mo">`;
    for (let i = 1; i <= 12; i++) {
      const v = `${y}-${pad(i)}`;
      h += `<button type="button" class="u4d-d${v === val ? " sel" : ""}${v === nowM ? " td" : ""}" data-v="${v}" tabindex="-1">Tháng ${i}</button>`;
    }
    h += `</div><div class="u4d-ft"><button type="button" class="u4d-clr">Xóa</button><button type="button" class="u4d-today">Tháng này</button></div>`;
  } else {
    const td = todayISO();
    h += `<div class="u4d-g">` + ["T2", "T3", "T4", "T5", "T6", "T7", "CN"].map(d => `<span class="u4d-w${d === "CN" ? " cn" : ""}">${d}</span>`).join("");
    const first = new Date(y, m - 1, 1);
    const lead = (first.getDay() + 6) % 7;          // tuần bắt đầu thứ 2
    const start = new Date(y, m - 1, 1 - lead);
    for (let i = 0; i < 42; i++) {
      const d = new Date(start); d.setDate(start.getDate() + i);
      const v = isoOf(d.getFullYear(), d.getMonth() + 1, d.getDate());
      if (i >= 35 && d.getMonth() !== m - 1) break;
      const cls = (d.getMonth() !== m - 1 ? " oth" : "") + (d.getDay() === 0 ? " cn" : "") + (v === td ? " td" : "") + (v === val ? " sel" : "");
      h += `<button type="button" class="u4d-d${cls}" data-v="${v}" tabindex="-1" aria-label="${DOW[d.getDay()]} ${showDate(v)}">${d.getDate()}</button>`;
    }
    h += `</div><div class="u4d-ft"><button type="button" class="u4d-clr">Xóa</button><button type="button" class="u4d-today">Hôm nay</button></div>`;
  }
  pop.innerHTML = h;
  place();
}
function focusCell(v) {
  const b = pop.querySelector(`.u4d-d[data-v="${v}"]`) || pop.querySelector(".u4d-d.sel") || pop.querySelector(".u4d-d:not(.oth)");
  if (b) { b.tabIndex = 0; b.focus(); cur.focus = b.dataset.v; }
}
function step(n) {
  if (cur.kind === "month") cur.y += n;
  else { cur.m += n; if (cur.m < 1) { cur.m = 12; cur.y--; } if (cur.m > 12) { cur.m = 1; cur.y++; } }
  render();
}
function openPop(src, txt, kind, focusGrid) {
  getPop();
  const v = proto.get.call(src);
  const base = v ? v.split("-") : todayISO().split("-");
  cur = { src, txt, kind, y: +base[0], m: +base[1] };
  pop.setAttribute("aria-label", kind === "month" ? "Chọn tháng" : "Chọn ngày");
  pop.classList.add("open");
  render();
  if (focusGrid) focusCell(v || (kind === "month" ? `${base[0]}-${base[1]}` : todayISO()));
}
function closePop(refocus) {
  if (!cur) return;
  const t = cur.txt;
  pop.classList.remove("open");
  cur = null;
  if (refocus) t.focus();
}
function pick(v) {
  const { src, txt } = cur;
  src._u4d.typing = false;
  setFromUser(src, v);
  closePop(false);
  txt.focus();
}
function onPopKey(e) {
  if (!cur) return;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closePop(true); return; }
  if (e.key === "Tab") { closePop(true); return; }
  const a = document.activeElement;
  if (!a || !a.classList.contains("u4d-d")) return;
  const isM = cur.kind === "month";
  const mv = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: isM ? -3 : -7, ArrowDown: isM ? 3 : 7 }[e.key];
  if (mv) {
    e.preventDefault();
    if (isM) {
      let mo = +a.dataset.v.slice(5) + mv, y = cur.y;
      if (mo < 1) { mo += 12; y--; } if (mo > 12) { mo -= 12; y++; }
      if (y !== cur.y) { cur.y = y; render(); }
      focusCell(`${y}-${pad(mo)}`);
    } else {
      const [y, m, d] = a.dataset.v.split("-").map(Number);
      const nd = new Date(y, m - 1, d + mv);
      const v = isoOf(nd.getFullYear(), nd.getMonth() + 1, nd.getDate());
      if (nd.getMonth() + 1 !== cur.m || nd.getFullYear() !== cur.y) { cur.y = nd.getFullYear(); cur.m = nd.getMonth() + 1; render(); }
      focusCell(v);
    }
  } else if (e.key === "PageUp" || e.key === "PageDown") {
    e.preventDefault();
    step(e.key === "PageUp" ? -1 : 1);
    focusCell(null);
  } else if (e.key === "Enter" || e.key === " ") {
    e.preventDefault(); pick(a.dataset.v);
  }
}

// ---------- GẮN VÀO TỪNG Ô ----------
function paint(src) {
  const w = src._u4d; if (!w) return;
  const v = proto.get.call(src);
  if (w.kind === "month") { w.txt.value = showMonth(v); return; }
  if (w.kind === "time") { w.txt.value = (v || "").slice(0, 5); return; }
  w.txt.value = showDate(v);
  const d = dowOf(v);
  w.dow.textContent = d;
  w.dow.classList.toggle("cn", d === "CN");
}
function setFromUser(src, v, keepText) {
  const old = proto.get.call(src);
  proto.set.call(src, v);
  if (keepText) { const d = dowOf(v); src._u4d.dow.textContent = d; src._u4d.dow.classList.toggle("cn", d === "CN"); }
  else paint(src);
  clearBad(src._u4d.txt);
  if (old !== v) {
    src.dispatchEvent(new Event("input", { bubbles: true }));
    src.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
function markBad(src) {
  const w = src._u4d;
  w.txt.classList.add("u4d-bad");
  w.txt.setAttribute("aria-invalid", "true");
  w.txt.title = w.kind === "time" ? "Giờ chưa đúng hoặc chưa đủ, ví dụ đúng: 16:00" : w.kind === "month" ? "Tháng chưa đúng hoặc chưa đủ, ví dụ đúng: 12/2026" : "Ngày chưa đúng hoặc chưa đủ, ví dụ đúng: 14/12/2026";
}
function clearBad(txt) {
  txt.classList.remove("u4d-bad");
  txt.removeAttribute("aria-invalid");
  txt.removeAttribute("title");
}
// Chốt phần đang gõ dở. Trả về false nếu ngày/giờ chưa đúng (ô đỏ, giá trị cũ chưa bị thay).
function commitTyped(src) {
  const w = src._u4d;
  if (!w.typing) return !w.txt.classList.contains("u4d-bad");
  const v = w.mask.value();
  if (v === null) { markBad(src); return false; }
  setFromUser(src, v);
  w.typing = false;
  return true;
}
function syncAttrs(src) {
  const t = src._u4d.txt;
  t.disabled = src.disabled;
  t.readOnly = src.readOnly;
  t.required = src.required;
}

function enhance(src) {
  if (src._u4d || src.closest(".handsontable") || src.dataset.u4d === "off") return;
  const kind = src.type === "month" ? "month" : src.type === "time" ? "time" : "date";
  const wrap = document.createElement("span");
  wrap.className = "u4d" + (kind === "month" ? " u4d-m" : kind === "time" ? " u4d-t" : "");
  const txt = document.createElement("input");
  txt.type = "text";
  txt.className = (src.className || "") + " u4d-txt";
  txt.style.cssText = src.style.cssText;
  txt.style.width = "100%";
  txt.placeholder = kind === "month" ? "mm/yyyy" : kind === "time" ? "hh:mm (24 giờ)" : "dd/mm/yyyy";
  txt.autocomplete = "off";
  txt.inputMode = "numeric";
  txt.spellcheck = false;
  if (src.id) {
    txt.id = src.id + "__vn";
    const lbl = document.querySelector(`label[for="${CSS.escape(src.id)}"]`);
    if (lbl) lbl.htmlFor = txt.id;
  }
  const al = src.getAttribute("aria-label") || src.title;
  if (al) txt.setAttribute("aria-label", al);
  if (src.style.width) wrap.style.width = src.style.width;
  if (src.style.flex) wrap.style.flex = src.style.flex;
  if (src.style.display === "inline-block" || src.style.width) wrap.style.display = "inline-flex";
  const dow = document.createElement("span");
  dow.className = "u4d-dow";
  dow.setAttribute("aria-hidden", "true");
  const btn = document.createElement("button");
  btn.type = "button";
  btn.className = "u4d-btn";
  btn.tabIndex = -1;
  btn.setAttribute("aria-label", kind === "month" ? "Chọn tháng" : "Chọn ngày");
  btn.innerHTML = `<i class="ti ti-calendar"></i>`;
  if (kind === "time") wrap.append(txt); else wrap.append(txt, dow, btn);
  src.after(wrap);
  src.classList.add("u4d-src");
  src._u4d = { wrap, txt, dow, kind };
  syncAttrs(src);

  // code cũ gán .value = "YYYY-MM-DD" → ô chữ đổi theo
  Object.defineProperty(src, "value", {
    configurable: true,
    get() { return proto.get.call(this); },
    set(v) { proto.set.call(this, v); const w = this._u4d; if (w) { w.typing = false; clearBad(w.txt); } paint(this); },
  });
  new MutationObserver(() => syncAttrs(src)).observe(src, { attributes: true, attributeFilter: ["disabled", "readonly", "required"] });
  // code cũ gọi .focus() trên ô gốc (đang ẩn) → chuyển sang ô chữ
  src.focus = () => txt.focus();

  paint(src);
  btn.addEventListener("click", () => {
    if (txt.disabled || txt.readOnly) return;
    if (cur && cur.src === src) closePop(true); else openPop(src, txt, kind, true);
  });
  // 4.0.1: khung gõ cố định. Đủ số và đúng thì ghi ngay vào ô gốc; đủ số mà sai thì báo đỏ ngay.
  const w = src._u4d;
  let noTimer = null;
  const mask = w.mask = attachMask(txt, kind, {
    onChange() {
      w.typing = true;
      clearBad(txt);
      if (kind === "date") dow.textContent = "";
      if (!mask.isFull()) return;
      const v = mask.value();
      if (v === null) markBad(src); else setFromUser(src, v, true);
    },
    onReject() {                               // số không nhận → viền đỏ chớp nhẹ
      txt.classList.add("u4d-no");
      clearTimeout(noTimer);
      noTimer = setTimeout(() => txt.classList.remove("u4d-no"), 350);
    },
  });
  txt.addEventListener("focus", () => {
    if (txt.disabled || txt.readOnly) return;
    if (!w.typing) mask.loadISO(proto.get.call(src));
    mask.show();
    if (mask.isEmpty()) txt.setSelectionRange(0, 0); else txt.select();
  });
  // Bấm chuột lần đầu vào ô: chọn cả ô để gõ đè; ô trống thì con trỏ về đầu
  let firstClick = false;
  txt.addEventListener("mousedown", () => { firstClick = document.activeElement !== txt; });
  txt.addEventListener("mouseup", () => {
    if (txt.disabled || txt.readOnly || txt.selectionStart !== txt.selectionEnd) return;
    if (mask.isEmpty()) txt.setSelectionRange(0, 0); else if (firstClick) txt.select();
  });
  txt.addEventListener("blur", () => {
    if (cur && cur.src === src && pop.contains(document.activeElement)) return;
    if (!w.typing) { paint(src); return; }
    commitTyped(src);
  });
  txt.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
      if (w.typing) { e.preventDefault(); if (commitTyped(src)) { mask.loadISO(proto.get.call(src)); mask.show(); } }
    } else if (kind !== "time" && ((e.key === "ArrowDown" && e.altKey) || e.key === "F4")) {
      e.preventDefault(); openPop(src, txt, kind, true);
    } else if (e.key === "Escape" && cur && cur.src === src) {
      e.preventDefault(); e.stopPropagation(); closePop(true);
    }
  });
}

// 4.0.1: còn ô ngày/giờ sai hoặc gõ dở thì nút chính (Lưu, Xuất Excel) không chạy.
// Trước đây ô đỏ vẫn giữ giá trị cũ bên trong nên bấm Lưu là lưu ngày cũ mà không báo.
function guardPrimary(e) {
  const b = e.target.closest?.(".btn-primary");
  const box = b?.closest(".modal-backdrop, .bc-card, .bc-tkb");
  if (!box) return;
  const bad = [...box.querySelectorAll(".u4d-src")].filter(x => x._u4d && !x.disabled && x._u4d.wrap.offsetParent !== null && !commitTyped(x));
  if (!bad.length) return;
  e.preventDefault();
  e.stopImmediatePropagation();
  bad[0]._u4d.txt.focus();
  const names = bad.map(x => (document.querySelector(`label[for="${CSS.escape(x._u4d.txt.id)}"]`) || x.closest(".form-group")?.querySelector(".form-label"))?.textContent.replace(/[*]|\(.*?\)/g, "").trim() || x.getAttribute("aria-label")).filter(Boolean);
  showToast(`Chưa thực hiện được: ${names.join(", ") || "ô ngày giờ"} chưa đúng hoặc chưa đủ.`, 4000);
}

function scan(root) {
  if (!root.querySelectorAll) return;
  if (root.matches?.('input[type="date"],input[type="month"],input[type="time"]')) enhance(root);
  root.querySelectorAll('input[type="date"],input[type="month"],input[type="time"]').forEach(enhance);
}

export function initDateFields() {
  if (window.__u4dInit || !document.documentElement.classList.contains("ui4")) return;
  window.__u4dInit = true;
  injectCSS();
  scan(document.body);
  document.addEventListener("click", guardPrimary, true);
  // form.reset() không đi qua .value → vẽ lại ô chữ
  document.addEventListener("reset", e => setTimeout(() => e.target.querySelectorAll?.(".u4d-src").forEach(x => { if (x._u4d) { x._u4d.typing = false; clearBad(x._u4d.txt); paint(x); } })), true);
  new MutationObserver(muts => {
    for (const m of muts) m.addedNodes.forEach(n => { if (n.nodeType === 1) scan(n); });
  }).observe(document.body, { childList: true, subtree: true });
}
