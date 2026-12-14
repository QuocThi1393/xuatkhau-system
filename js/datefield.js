// ====== 4.0: Ô NGÀY / Ô THÁNG KIỂU VIỆT NAM (DD/MM/YYYY, MM/YYYY) ======
// Ô <input type="date|month|time"> của trình duyệt hiện theo ngôn ngữ Chrome (MM/DD/YYYY) → thay hiển thị.
// Cách làm: GIỮ NGUYÊN ô gốc (ẩn đi) để mọi code cũ vẫn đọc/ghi .value dạng "YYYY-MM-DD" / "YYYY-MM"
// như trước; thêm 1 ô chữ hiển thị "14/12/2026 · T2" + bảng chọn ngày. Chọn xong thì ghi vào ô gốc
// và phát sự kiện input + change (để onchange cũ, đánh dấu "chưa lưu"... vẫn chạy).
// Chỉ chạy ở trang máy tính (<html class="ui4">). Không đụng ô trong bảng Handsontable.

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
function setFromUser(src, v) {
  const old = proto.get.call(src);
  proto.set.call(src, v);
  paint(src);
  src._u4d.txt.classList.remove("u4d-bad");
  src._u4d.txt.removeAttribute("title");
  if (old !== v) {
    src.dispatchEvent(new Event("input", { bubbles: true }));
    src.dispatchEvent(new Event("change", { bubbles: true }));
  }
}
function commitTyped(src) {
  const w = src._u4d;
  const s = w.txt.value;
  const v = w.kind === "month" ? parseMonthVN(s) : w.kind === "time" ? parseTimeVN(s) : parseDateVN(s);
  if (v === null) {
    w.txt.classList.add("u4d-bad");
    w.txt.title = w.kind === "time" ? "Giờ không hợp lệ — gõ kiểu 16:00" : w.kind === "month" ? "Tháng không hợp lệ — gõ kiểu 12/2026" : "Ngày không hợp lệ — gõ kiểu 14/12/2026";
    return false;
  }
  setFromUser(src, v);
  return true;
}
function shownOf(src) {
  const v = proto.get.call(src), k = src._u4d.kind;
  return k === "month" ? showMonth(v) : k === "time" ? (v || "").slice(0, 5) : showDate(v);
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
    set(v) { proto.set.call(this, v); paint(this); this._u4d?.txt.classList.remove("u4d-bad"); },
  });
  new MutationObserver(() => syncAttrs(src)).observe(src, { attributes: true, attributeFilter: ["disabled", "readonly", "required"] });
  // code cũ gọi .focus() trên ô gốc (đang ẩn) → chuyển sang ô chữ
  src.focus = () => txt.focus();

  paint(src);
  btn.addEventListener("click", () => {
    if (txt.disabled || txt.readOnly) return;
    if (cur && cur.src === src) closePop(true); else openPop(src, txt, kind, true);
  });
  txt.addEventListener("input", () => {
    txt.classList.remove("u4d-bad");
    if (kind === "date") dow.textContent = "";
  });
  txt.addEventListener("blur", () => {
    if (cur && cur.src === src && pop.contains(document.activeElement)) return;
    if (txt.value !== shownOf(src)) commitTyped(src);
  });
  txt.addEventListener("keydown", e => {
    if (e.key === "Enter" && !e.ctrlKey && !e.metaKey) {
      if (txt.value !== shownOf(src)) { e.preventDefault(); commitTyped(src); }
    } else if (kind !== "time" && ((e.key === "ArrowDown" && e.altKey) || e.key === "F4")) {
      e.preventDefault(); openPop(src, txt, kind, true);
    } else if (e.key === "Escape" && cur && cur.src === src) {
      e.preventDefault(); e.stopPropagation(); closePop(true);
    }
  });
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
  new MutationObserver(muts => {
    for (const m of muts) m.addedNodes.forEach(n => { if (n.nodeType === 1) scan(n); });
  }).observe(document.body, { childList: true, subtree: true });
}
