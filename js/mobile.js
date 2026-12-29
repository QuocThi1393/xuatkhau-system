// ====== GIAO DIỆN ĐIỆN THOẠI ======
// 4.2: trang chủ gọn (ô tìm, hàng nút lọc theo việc còn thiếu, cảnh báo gộp trong chuông),
// chi tiết lô bấm vào số để chép, chế độ tối Rêu, hiệu ứng nhẹ (tắt được). CSS: css/mobile4.css.
import { db } from "./firebase-config.js";
import { isAdmin, isGuest, loginUser, logout, onAuthChange } from "./auth.js";
import { showToast, fullPort, getProgress, CHECKLIST_STEPS, openModal, closeModal, normName, toggleTheme, currentTheme, saveGuard, DEFAULT_LC_CUSTOMERS } from "./utils.js";
import { lcWarnings, lcNoPrice } from "./lccheck.js";
import {
  collection, onSnapshot, doc, updateDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

window.closeModalById = closeModal;

let allShipments = [];
let allCustomers = [];        // chỉ đọc: để báo lô chưa liên kết khách hàng (giống bản máy tính)
let allLC = [], lcCusts = DEFAULT_LC_CUSTOMERS;   // 4.3: chỉ đọc, để báo LC không đủ tiền
let loaded = false;           // đã nhận dữ liệu lần đầu chưa (chưa → khung chờ)
window.__getAllShipments = () => allShipments;  // cho exports.js dùng chung

let curMonth = (() => { const n = new Date(); return `${n.getFullYear()}-${String(n.getMonth()+1).padStart(2,"0")}`; })();
let curShipId = null; // đang xem chi tiết lô nào (null = trang chủ)

const $ = id => document.getElementById(id);
const esc = v => String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");

// ====== HIỆU ỨNG (0,15–0,3 giây, chỉ transform/opacity) ======
// Mặc định theo máy ("giảm chuyển động" → tắt); người dùng tự gạt thì theo người dùng.
const calm = matchMedia("(prefers-reduced-motion:reduce)").matches;
let FX = !calm;
try { const v = localStorage.getItem("mfx"); if (v) FX = v === "1"; } catch (e) {}
const anim = (el, frames, ms) => FX && el && el.animate ? el.animate(frames, { duration: ms, easing: "cubic-bezier(.2,.7,.2,1)" }) : null;
function setFx(v) {
  FX = v;
  document.documentElement.classList.toggle("fx", FX);
  document.querySelectorAll("[data-fx]").forEach(b => b.setAttribute("aria-checked", String(FX)));
}
setFx(FX);
const runBars = els => FX && [...els].slice(0, 60).forEach((b, i) => {
  b.style.transformOrigin = "left";
  b.animate?.([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }], { duration: 220, delay: (i % 10) * 22, easing: "ease-out", fill: "backwards" });
});

// ====== ĐĂNG NHẬP ======
function show(id, on) { $(id).style.display = on ? "" : "none"; }

onAuthChange(u => {
  if (u) {
    show("m-login", false);
    show("m-app", true);
    render();
    subscribe();
  } else {
    curShipId = null;
    closeSheet();
    document.querySelectorAll(".modal-backdrop.open").forEach(m => m.classList.remove("open"));
    show("m-detail", false);
    $("m-home").inert = false;
    show("m-app", false);
    show("m-login", true);
  }
});

$("ml-btn").addEventListener("click", doLogin);
$("ml-pass").addEventListener("keydown", e => { if (e.key === "Enter") doLogin(); });
async function doLogin() {
  const email = $("ml-email").value.trim();
  const pass = $("ml-pass").value;
  const err = $("ml-err");
  err.textContent = "";
  try { await loginUser(email, pass); }
  catch (e) { err.textContent = "Sai email hoặc mật khẩu. Thử lại nhé."; }
}

// ====== DỮ LIỆU ======
let unsub = null;
function subscribe() {
  if (unsub) return;
  unsub = onSnapshot(collection(db, "shipments"), snap => {
    allShipments = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    const first = !loaded;
    loaded = true;
    render();
    if (first) { fadeList(); runBars($("m-list").querySelectorAll(".bars .ok")); }
  });
  onSnapshot(collection(db, "customers"), snap => {
    allCustomers = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (loaded) render();
  });
  onSnapshot(collection(db, "lc"), snap => {
    allLC = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    if (loaded) render();
  });
  onSnapshot(doc(db, "settings", "lcCustomers"), snap => {
    const l = snap.exists() ? snap.data().list : null;
    lcCusts = Array.isArray(l) && l.length ? l : DEFAULT_LC_CUSTOMERS;
    if (loaded) render();
  });
}

const monthOf = s => s.period || (s.stuffingDate || "").slice(0,7);
const shipmentsOfMonth = month => allShipments.filter(s => monthOf(s) === month);
const custNames = s => [...new Set((s.orders||[]).map(o => o.customer).filter(Boolean))];
const custLabel = s => custNames(s).join(" / ") || "—";
function totalOf(s, field) { return (s.orders||[]).reduce((a,o)=>a+(parseFloat(o[field])||0),0); }

function localISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
const todayISO = () => localISO(new Date());
const dm = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso||""); return m ? `${m[3]}/${m[2]}` : "—"; };
const daysTo = (iso, today) => Math.round((new Date(iso + "T00:00:00") - new Date(today + "T00:00:00")) / 86400000);

const stepDone = (s, id) => { const v = (s.checklist||{})[id]; return v === "done" || v === "skip"; };
const isDone = s => getProgress(s.checklist).pct === 100;
const nextStep = s => CHECKLIST_STEPS.find(st => !stepDone(s, st.id));

// Hình thức xuất, nhóm "Sắp cắt máng", khách chưa liên kết: cùng quy tắc với bản máy tính (main.js)
const URGENT_DAYS = 3;
function modeOf(s) {
  const C = (s.container||"").toUpperCase();
  if (C.includes("AIR")) return "AIR";
  if (C.includes("LCL")) return "LCL";
  if (C.includes("CPN") || C.includes("OCS")) return "CPN";
  if (C.includes("KNQ")) return "KNQ";
  return "";
}
function unlinked(s) {
  if (!allCustomers.length) return [];
  const known = new Set(allCustomers.map(c => normName(c.name)));
  return custNames(s).filter(n => !known.has(normName(n)));
}
const isUrgent = (s, today) => {
  if (!s.cyCut || stepDone(s, 8)) return false;
  const q = daysTo(s.cyCut, today);
  return q >= 0 && q <= URGENT_DAYS;
};

// 4 mốc ngày của lô: ok = đã qua, ur = sắp cắt máng, nx = mốc kế tiếp, fu = sau đó, na = chưa có
function milestones(s, today) {
  let found = false;
  const eta = s.eta && s.etd && s.eta < s.etd ? null : s.eta;   // ngày đến trước ngày đi → coi như chưa có
  return [["stuffingDate","Đóng hàng",s.stuffingDate], ["cyCut","Cắt máng",s.cyCut], ["etd","ETD",s.etd], ["eta","Đến nơi",eta]].map(([k, l, d]) => {
    if (!d) return { k, l, c: "na" };
    if (d < today) return { k, l, d, c: "ok" };
    if (found) return { k, l, d, c: "fu" };
    found = true;
    return { k, l, d, q: daysTo(d, today), c: k === "cyCut" && isUrgent(s, today) ? "ur" : "nx" };
  });
}

// ====== TRANG CHỦ ======
// Lọc theo việc còn thiếu: tính theo bước CHƯA TICK trong tiến trình (người dùng chốt 26/12/2026)
const MISS = [[8,"Chưa tờ khai"],[4,"Chưa booking"],[5,"Chưa HS code"],[6,"Chưa định mức"],[7,"Chưa gửi SI / bill"],[9,"Chưa gửi nháp"],[11,"Chưa gửi gốc"]];
const KINDS = [["FCL","Nguyên cont"],["LCL","LCL"],["AIR","AIR"],["CPN","Chuyển phát"],["KNQ","KNQ"]];
const STATES = ["open","done","all"];
let fState = "open", fMiss = 0, fKind = "";
let showDone = false;       // mở nhóm Hoàn tất ở cuối danh sách
let openAlert = "";         // nhóm đang mở trong chuông
let sheetYear = 0;

function filtered() {       // tháng + ô tìm + hình thức (chưa lọc tình trạng và việc thiếu → để đếm số trên nút)
  const kw = normName($("m-search").value);
  return shipmentsOfMonth(curMonth).filter(s =>
    (!fKind || (modeOf(s) || "FCL") === fKind) &&
    (!kw || normName([custLabel(s), s.invoiceNo, s.booking, s.vessel, s.tkhq, s.port, fullPort(s.port), s.contNo,
      ...(s.containers||[]).map(c => c.no)].filter(Boolean).join(" ")).includes(kw)));
}
const missing = (list, id) => id ? list.filter(s => !stepDone(s, id)) : list;
function visible(base) {
  const l = missing(base, fMiss);
  return fState === "open" ? l.filter(s => !isDone(s)) : fState === "done" ? l.filter(isDone) : l;
}

function cardHTML(s, today) {
  const M = milestones(s, today), cur = M.find(m => m.q !== undefined), next = nextStep(s);
  const { done, total } = getProgress(s.checklist);
  const chip = (s.container||"").trim();
  const when = cur ? `<b style="color:var(--${cur.c === "ur" ? "warn" : "pri"})">${cur.l} ${cur.q === 0 ? "hôm nay" : `còn ${cur.q} ngày`}</b> · `
    : s.etd && s.etd < today ? "<b>Đã chạy tàu</b> · " : "";
  return `<button type="button" class="card lt" data-id="${esc(s.id)}">
    <span class="a"><span class="nm">${esc(custLabel(s))}</span>${chip ? `<span class="chip">${esc(chip)}</span>` : ""}<span class="pc">${done}/${total}</span></span>
    <span class="s">${esc(fullPort(s.port))} · ${s.invoiceNo ? esc(s.invoiceNo) : "chưa có INV"}</span>
    ${!isDone(s) && unlinked(s).length ? `<span class="nl"><i class="ti ti-link-off"></i>Chưa liên kết khách hàng</span>` : ""}
    ${lcNoPrice(s, lcCusts) ? `<span class="nl"><i class="ti ti-credit-card"></i>Lô này có LC nhưng chưa có trị giá dự kiến lô hàng</span>` : ""}
    <span class="ms">${M.map(m => `<span class="m ${m.c}"><small>${m.l}</small><b>${dm(m.d)}</b></span>`).join("")}</span>
    <span class="bars">${CHECKLIST_STEPS.map(st => `<span class="${stepDone(s, st.id) ? "ok" : ""}"></span>`).join("")}</span>
    <span class="nx2">${when}${next ? `Tiếp: ${esc(next.label)}` : "Hoàn tất"}</span></button>`;
}

function alertGroups() {    // cùng điều kiện với ngăn "Cần xử lý" bản máy tính, tính trên mọi tháng
  const today = todayISO();
  const plus = n => { const d = new Date(); d.setDate(d.getDate() + n); return localISO(d); };
  const tmr = plus(1), ago5 = plus(-5);
  const open = allShipments.filter(s => !isDone(s));
  const cut = d => allShipments.filter(s => s.cyCut === d && !stepDone(s, 8));
  const cutIds = new Set([...cut(today), ...cut(tmr)].map(s => s.id));
  const late = open.filter(s => !cutIds.has(s.id) && s.etd && s.etd <= ago5).sort((a,b) => a.etd.localeCompare(b.etd));
  const lcw = lcWarnings(allShipments, allLC, lcCusts), lcText = new Map(lcw.map(w => [w.s.id, w.text]));
  const at = s => s.cyCutTime ? `Giờ cắt ${s.cyCutTime}` : "Chưa có giờ cắt";
  return [
    { k:"today",  c:"t", ic:"alarm",    t:"Cắt máng hôm nay, chưa tờ khai",      r:cut(today), sub:at },
    { k:"tmr",    c:"m", ic:"clock",    t:"Cắt máng ngày mai, chưa tờ khai",     r:cut(tmr),   sub:at },
    { k:"lc",     c:"t", ic:"credit-card",     t:"LC không đủ tiền cho lô sắp xuất", r:lcw.filter(w => w.kind === "lc").map(w => w.s),   sub:s => lcText.get(s.id) },
    { k:"nolc",   c:"t", ic:"credit-card-off", t:"Lô sắp xuất, khách chưa có LC",    r:lcw.filter(w => w.kind === "nolc").map(w => w.s), sub:s => lcText.get(s.id) },
    { k:"nolink", c:"m", ic:"link-off", t:"Chưa liên kết khách hàng",            r:open.filter(s => unlinked(s).length), sub:() => "Tên không khớp trang Khách hàng" },
    { k:"late",   c:"",  ic:"ship",     t:"Tàu chạy quá 5 ngày, chưa hoàn tất",  r:late, sub:s => `Tàu chạy ${-daysTo(s.etd, today)} ngày trước` },
  ].filter(g => g.r.length);
}

function render() {
  if (!loaded) {
    $("m-list").innerHTML = `<div class="card sk" aria-hidden="true"><i></i><i></i><i></i><i></i></div>`.repeat(4);
    return;
  }
  renderHome();
  if (curShipId) renderDetail();
}

function renderHome() {
  const today = todayISO();
  const base = filtered();
  const list = visible(base).sort((a,b) => (a.stuffingDate||"9999").localeCompare(b.stuffingDate||"9999"));
  const done = list.filter(isDone), work = list.filter(s => !isDone(s));
  const urgent = work.filter(s => isUrgent(s, today)).sort((a,b) => a.cyCut.localeCompare(b.cyCut));
  const rest = work.filter(s => !urgent.includes(s));
  const sailed = rest.filter(s => s.etd && s.etd < today), prep = rest.filter(s => !sailed.includes(s));
  const doneFold = fState === "open" && !fMiss ? base.filter(isDone) : [];

  const group = (r, cls, ic, t) => r.length ? `<div class="gh ${cls}"><i class="ti ti-${ic}"></i>${t} (${r.length})</div>${r.map(s => cardHTML(s, today)).join("")}` : "";
  const label = fMiss ? MISS.find(m => m[0] === fMiss)[1].toLowerCase() : fState === "open" ? "chưa xong" : fState === "done" ? "hoàn tất" : "";
  const [y, mo] = curMonth.split("-");
  const filtering = fMiss || fKind || fState !== "open" || $("m-search").value.trim();

  $("m-list").innerHTML = `<div class="ln1"><button type="button" data-sheet="month">Tháng ${mo}/${y}<i class="ti ti-chevron-down"></i></button><span>${list.length} lô ${label}</span></div>`
    + group(urgent, "wn", "alarm", "Sắp cắt máng") + group(prep, "", "clipboard-list", "Đang chuẩn bị")
    + group(sailed, "", "ship", "Đã chạy tàu, chờ chứng từ") + group(done, "", "circle-check", "Hoàn tất")
    + (list.length ? "" : filtering
      ? `<div class="em"><i class="ti ti-search-off"></i><p>Không có lô nào khớp trong tháng ${mo}/${y}</p><button type="button" class="b2" data-clear>Bỏ tìm và lọc</button></div>`
      : `<div class="em"><i class="ti ti-package"></i><p>${doneFold.length ? "Các lô trong tháng đã hoàn tất" : "Không có lô hàng trong tháng này"}</p></div>`)
    + (doneFold.length ? `<button type="button" class="dn" data-fold aria-expanded="${showDone}"><span><i class="ti ti-circle-check" style="color:var(--done)"></i> Hoàn tất (${doneFold.length} lô)</span><i class="ti ti-chevron-${showDone ? "up" : "down"}"></i></button>
      ${showDone ? `<div class="df">${doneFold.sort((a,b) => (a.stuffingDate||"9999").localeCompare(b.stuffingDate||"9999")).map(s => cardHTML(s, today)).join("")}</div>` : ""}` : "");

  $("m-chips").innerHTML = MISS.map(([id, t]) => [id, t, missing(base, id).length]).filter(a => a[2] || a[0] === fMiss)
    .map(([id, t, n]) => `<button type="button" class="cp1${id === fMiss ? " on" : ""}" aria-pressed="${id === fMiss}" data-miss="${id}">${t} <b>${n}</b></button>`).join("");
  $("m-filter").classList.toggle("on", !!fKind || fState !== "open");
  $("m-search-x").hidden = !$("m-search").value;

  const n = alertGroups().reduce((a, g) => a + g.r.length, 0);
  $("m-badge").textContent = n ? (n > 99 ? "99+" : n) : "";
  $("m-bell").setAttribute("aria-label", n ? `Cần xử lý: ${n} việc` : "Cần xử lý: không có việc");
}
const fadeList = () => anim($("m-list"), [{ opacity: 0 }, { opacity: 1 }], 180);   // đổi bộ lọc: cả danh sách hiện mượt cùng lúc
function refilter() {
  renderHome();
  fadeList();
  $("m-list").scrollTop = 0;
  const on = $("m-chips").querySelector(".on");
  if (on) $("m-chips").scrollTo({ left: on.offsetLeft - $("m-chips").offsetLeft - 12, behavior: FX ? "smooth" : "auto" });
}
function clearFilters() {
  fState = "open"; fMiss = 0; fKind = ""; $("m-search").value = "";
}

// ====== TẤM TRƯỢT TỪ DƯỚI LÊN (chuông, lọc, tháng, tài khoản, sửa, chứng từ) ======
// Công tắc ngày/đêm — Lucian UX/UI Prompt #447 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#447
// (cùng mẫu với THEME_SWITCH trong topbar.js; CSS dùng chung ở ui4.css)
const THEME_SWITCH = `<span class="u447"><button type="button" class="u447-b" data-theme-sw role="switch" aria-checked="false" aria-label="Chế độ tối" title="Đổi giao diện sáng/tối"><span class="u447-sky"></span><span class="u447-ngt"></span><svg class="u447-sr" viewBox="0 0 90 58" aria-hidden="true"><path d="M14 9Q14 14 19 14Q14 14 14 19Q14 14 9 14Q14 14 14 9Z"/><path d="M42 6Q42 10 46 10Q42 10 42 14Q42 10 38 10Q42 10 42 6Z"/><path d="M28 31Q28 35 32 35Q28 35 28 39Q28 35 24 35Q28 35 28 31Z"/><path d="M60 23Q60 26 63 26Q60 26 60 29Q60 26 57 26Q60 26 60 23Z"/><circle cx="7" cy="31" r="1.3"/><circle cx="50" cy="42" r="1.1"/><circle cx="68" cy="10" r="1.3"/><circle cx="36" cy="51" r="1"/><circle cx="76" cy="38" r="1"/></svg><span class="u447-halo"><i></i><i></i><i></i></span><svg class="u447-cl" viewBox="0 0 136 68" aria-hidden="true"><g fill="#CFE7FF"><circle cx="34" cy="46" r="18"/><circle cx="58" cy="36" r="20"/><circle cx="86" cy="40" r="18"/><circle cx="110" cy="28" r="21"/><circle cx="132" cy="40" r="18"/></g><g fill="#FFFFFF"><circle cx="22" cy="60" r="16"/><circle cx="46" cy="52" r="18"/><circle cx="74" cy="56" r="18"/><circle cx="98" cy="46" r="19"/><circle cx="124" cy="54" r="19"/></g></svg><span class="u447-th"><svg viewBox="0 0 62 62" aria-hidden="true"><circle cx="22" cy="24" r="6.5"/><circle cx="40" cy="38" r="8"/><circle cx="39" cy="18" r="3.6"/></svg></span></button></span>`;
const CLOSE_BTN = `<button type="button" data-close aria-label="Đóng"><i class="ti ti-x"></i></button>`;
const gridBtns = l => `<div class="gr">${l.map(([ic, t, act, soon]) => `<button type="button" data-act="${act}"${soon ? ' class="soon"' : ""}><i class="ti ti-${ic}"></i><span>${t}${soon ? " <small>(sắp có)</small>" : ""}</span></button>`).join("")}</div>`;

const SHEETS = {
  bell() {
    const g = alertGroups();
    return ["Cần xử lý", g.length ? g.map(x => {
      const on = openAlert === x.k;
      return `<div class="ag ${x.c}"><button type="button" data-alert="${x.k}" aria-expanded="${on}"><i class="ti ti-${x.ic}"></i><span>${x.t}</span><b>${x.r.length}</b><i class="ti ti-chevron-${on ? "up" : "down"}"></i></button>
        ${on ? x.r.map(s => `<button type="button" class="ai" data-id="${esc(s.id)}"><span>${esc(custLabel(s))} · ${esc(fullPort(s.port))}<small>${s.invoiceNo ? esc(s.invoiceNo) : "chưa có INV"} · ${esc(x.sub(s))}</small></span><i class="ti ti-chevron-right"></i></button>`).join("") : ""}</div>`;
    }).join("") : `<div class="em"><i class="ti ti-circle-check"></i><p>Không có việc cần xử lý</p></div>`];
  },
  filter() {
    const f = filtered(), m = missing(f, fMiss);
    const cnt = { open: m.filter(s => !isDone(s)).length, done: m.filter(isDone).length, all: m.length };
    return ["Lọc lô hàng", `<h5>Tình trạng</h5>
      <div class="seg"><span class="pill" style="transform:translateX(${STATES.indexOf(fState)*100}%)"></span>${[["open","Chưa xong"],["done","Hoàn tất"],["all","Tất cả"]].map(([v, t]) => `<button type="button" class="${fState === v ? "on" : ""}" aria-pressed="${fState === v}" data-state="${v}">${t} ${cnt[v]}</button>`).join("")}</div>
      <h5>Còn thiếu việc gì</h5>${MISS.map(([id, t]) => { const n = missing(f, id).length, on = id === fMiss;
        return `<button type="button" class="op${on ? " on" : ""}" aria-pressed="${on}" data-miss="${id}"><i class="ti ti-circle${on ? "-check-filled" : ""}"></i><span>${t}</span><u><s style="width:${f.length ? n/f.length*100 : 0}%"></s></u><b>${n}</b></button>`; }).join("")}
      <h5>Hình thức</h5><div class="wr">${KINDS.map(([v, t]) => `<button type="button" class="cp1${fKind === v ? " on" : ""}" aria-pressed="${fKind === v}" data-kind="${v}">${t}</button>`).join("")}</div>
      <div class="ft"><button type="button" class="b2" data-clear>Bỏ lọc</button><button type="button" class="b2 p" data-close>Xem ${visible(f).length} lô</button></div>`];
  },
  month() {
    return ["Chọn tháng", `<div class="yr"><button type="button" class="ib" data-year="-1" aria-label="Năm trước"><i class="ti ti-chevron-left"></i></button>${sheetYear}<button type="button" class="ib" data-year="1" aria-label="Năm sau"><i class="ti ti-chevron-right"></i></button></div>
      <div class="mg">${Array.from({ length: 12 }, (_, i) => { const v = `${sheetYear}-${String(i+1).padStart(2,"0")}`; return `<button type="button" class="${v === curMonth ? "on" : ""}" data-month="${v}">Tháng ${i+1}</button>`; }).join("")}</div>`];
  },
  me() {
    return ["Tài khoản", `<div class="gr">${isAdmin() ? `<button type="button" data-act="desktop"><i class="ti ti-device-desktop"></i><span>Bản máy tính</span></button>` : ""}<button type="button" data-act="logout"><i class="ti ti-logout"></i><span>Đăng xuất</span></button>
      <div class="trw">Chế độ tối ${THEME_SWITCH}</div>
      <div class="trw">Hiệu ứng <button type="button" class="sw" data-fx role="switch" aria-checked="${FX}" aria-label="Hiệu ứng"></button></div>
      ${calm ? `<p class="calm">Máy đang bật "giảm chuyển động" nên hiệu ứng tắt sẵn. Vẫn gạt bật được.</p>` : ""}</div><p class="ver">Phiên bản 4.3</p>`];
  },
  edit() {
    return ["Sửa nhanh", gridBtns([["ship","Tàu và ngày","vessel"],["box","Cont / Seal","cont"],["tag","Shipping mark","mark"],["checklist","Tick tiến trình","check"]])];
  },
  docs() {
    const s = curShip();
    const isFcl = !((s?.container||"").toUpperCase().match(/AIR|CPN|KNQ/));
    return ["Xuất chứng từ (PDF)", gridBtns([["file-text","Packing List","packing"], ...(isFcl ? [["scale","VGM","vgm"]] : []), ["file-description","SI (Draft B/L)","si"], ["certificate","Draft CO","co"]])
      + `<p class="calm">Bấm In → chọn "Lưu PDF" → share qua Zalo/Line</p>`];
  },
  co() {
    return ["Draft CO", gridBtns([["certificate","CO RCEP","co-RCEP"],["certificate","CO AJ","co-AJ"],["certificate","CO Form D","co-soon-D",1],["certificate","CO Form E","co-soon-E",1]])];
  },
};
let sheetName = "";
function openSheet(name) {
  const fresh = !sheetName, el = $("m-sheet");
  const [title, body] = SHEETS[name]();
  sheetName = name;
  el.setAttribute("aria-label", title);
  el.innerHTML = `<div class="hd"></div><h4>${title}${CLOSE_BTN}</h4>${body}`;
  el.querySelector("[data-theme-sw]")?.setAttribute("aria-checked", String(currentTheme() === "dark"));
  el.classList.add("on"); $("m-scrim").classList.add("on");
  if (fresh) {
    el.scrollTop = 0;
    if (name === "filter") runBars(el.querySelectorAll(".op s"));
  }
}
function closeSheet() {
  sheetName = "";
  $("m-sheet").classList.remove("on"); $("m-scrim").classList.remove("on");
}
// Kéo xuống để đóng
{
  const el = $("m-sheet");
  let on = false, y0 = 0, t0 = 0, dy = 0;
  el.addEventListener("pointerdown", e => {
    if (!e.target.closest(".hd,h4") || e.target.closest("button")) return;
    on = true; y0 = e.clientY; t0 = e.timeStamp; dy = 0;
    el.setPointerCapture(e.pointerId); el.style.setProperty("transition", "none", "important");
  });
  el.addEventListener("pointermove", e => { if (on) { dy = Math.max(0, e.clientY - y0); el.style.transform = `translateY(${dy}px)`; } });
  const up = e => {
    if (!on) return;
    on = false; el.style.removeProperty("transition"); el.style.transform = "";
    if (dy > 90 || (dy > 24 && dy / (e.timeStamp - t0) > .5)) closeSheet();
  };
  el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
}

// ====== CHI TIẾT LÔ ======
const curShip = () => allShipments.find(x => x.id === curShipId);

function openDetail(id) {
  curShipId = id;
  closeSheet();
  if (!renderDetail()) return;
  $("m-detail").querySelector(".sc").scrollTop = 0;
  show("m-detail", true);
  $("m-home").inert = true;
  anim($("m-detail"), [{ transform: "translateX(100%)" }, { transform: "none" }], 260);
  anim($("m-home"), [{ transform: "none" }, { transform: "translateX(-22%)" }], 260);
}
function closeDetail() {
  curShipId = null;
  $("m-home").inert = false;
  const a = anim($("m-detail"), [{ transform: "none" }, { transform: "translateX(100%)" }], 200);
  const end = () => { if (!curShipId) show("m-detail", false); };
  if (!a) return end();
  anim($("m-home"), [{ transform: "translateX(-22%)" }, { transform: "none" }], 200);
  a.onfinish = end;
}

const cp = v => v ? `<button type="button" class="cpy" data-cp="${esc(v)}" aria-label="Chép ${esc(v)}">${esc(v)}<i class="ti ti-copy"></i></button>` : `<em>chưa có</em>`;
let ordersOpen = "";   // id lô đang mở "Xem từng dòng"

function renderDetail() {
  const s = curShip();
  if (!s) { closeDetail(); return false; }
  const today = todayISO(), M = milestones(s, today), mode = modeOf(s), next = nextStep(s), unl = isDone(s) ? [] : unlinked(s);
  const { done, total } = getProgress(s.checklist);
  const orders = s.orders || [], canEdit = isAdmin();
  const chip = (s.container||"").trim();

  // Lộ trình dọc, vạch "Hôm nay" đặt trước mốc đầu tiên chưa qua
  const mark = `<div class="tdl">Hôm nay ${dm(today)}</div>`;
  const at = M.findIndex(m => m.d && m.d >= today);
  const route = M.map((m, i) => `${i === at ? mark : ""}<div class="d ${m.c}"><i></i>${i < 3 ? "<u></u>" : ""}</div>
    <div class="l"><b>${m.l}</b>${m.k === "cyCut" && s.cyCutTime ? `<small>Giờ cắt ${esc(s.cyCutTime)}</small>` : ""}</div>
    <div class="r ${m.c}">${dm(m.d)}${m.q !== undefined ? `<small>${m.q === 0 ? "Hôm nay" : `Còn ${m.q} ngày`}</small>` : ""}</div>`).join("") + (at < 0 ? mark : "");

  const conts = (s.containers && s.containers.length) ? s.containers
              : (s.contNo||s.sealNo) ? [{type:"",no:s.contNo,seal:s.sealNo}] : [];
  const contHTML = mode === "AIR" || mode === "CPN" ? "" : mode === "LCL" ? `<span>Cont / Seal</span><b>LCL, đi ghép</b>`
    : mode === "KNQ" ? `<span>Kho</span><b>Kho ngoại quan</b>`
    : (conts.length ? conts : [{}]).map((c, i) => `<span>${conts.length > 1 ? `Cont ${i+1}` : "Cont / Seal"}</span><div class="ctn">${c.type ? `<u>${esc(c.type)}</u>` : ""}${cp(c.no)}${c.seal ? cp(c.seal) : ""}</div>`).join("");
  const [ic, head, vLabel] = mode === "AIR" ? ["plane","Chuyến bay","Chuyến bay"] : mode === "CPN" ? ["truck-delivery","Chuyển phát","Hãng"] : ["ship","Tàu và cont","Tàu"];

  const box = $("m-detail"), oldTop = box.querySelector(".sc")?.scrollTop || 0;
  const docs = !isGuest();
  box.innerHTML = `<div class="dh"><button type="button" class="ib" data-back aria-label="Quay lại danh sách"><i class="ti ti-arrow-left"></i></button>
      <div><b>${esc(custLabel(s))}${chip ? ` <span class="chip">${esc(chip)}</span>` : ""}</b><small>${esc(fullPort(s.port))} · ${s.invoiceNo ? cp(s.invoiceNo) : "chưa có INV"}</small></div></div>
    <div class="sc">
      ${unl.length ? `<div class="al"><i class="ti ti-link-off"></i><div><b>Lô hàng này chưa có liên kết khách hàng</b>
        <p>Tên ${unl.map(n => `"${esc(n)}"`).join(", ")} không khớp khách nào ở trang Khách hàng.</p>${canEdit ? `<button type="button" data-act="link">Chọn khách đúng</button>` : `<p class="rs">Báo admin để sửa liên kết.</p>`}</div></div>` : ""}
      <div class="card bx"><h3><i class="ti ti-route"></i>Lộ trình</h3><div class="vt">${route}</div></div>
      <div class="card bx"><h3><i class="ti ti-${ic}"></i>${head}${canEdit ? `<button type="button" class="e" data-act="vessel"><i class="ti ti-edit"></i>Sửa</button>` : ""}</h3>
        <div class="kv k2">${mode === "CPN" ? "" : `<span>${mode === "AIR" ? "AWB" : "Booking"}</span><div>${cp(s.booking)}</div>`}<span>${vLabel}</span><div>${cp(s.vessel)}</div>${contHTML}<span>Số TKHQ</span><div>${cp(s.tkhq)}</div></div></div>
      <div class="card bx"><h3><i class="ti ti-checklist"></i>Tiến trình <span class="cnt">${done}/${total} bước</span></h3>
        <div class="stp">${CHECKLIST_STEPS.map(st => { const v = (s.checklist||{})[st.id], c = v === "done" || v === "skip" ? "ok" : st === next ? "nx" : "";
          return `<div class="${c}"><i class="ti ti-${v === "done" ? "circle-check-filled" : v === "skip" ? "circle-minus" : st === next ? "circle-dot" : "circle"}"></i>${st.short}. ${esc(st.label)}${v === "skip" ? " (bỏ qua)" : ""}</div>`; }).join("")}</div></div>
      <div class="card bx"><h3><i class="ti ti-package"></i>${orders.length} đơn hàng</h3>
        <div class="tot">${[["PCS",Math.round(totalOf(s,"qty"))],["CTNs",Math.round(totalOf(s,"ctns"))],["Kg",Math.round(totalOf(s,"kgTotal"))],["CBM",Math.round(totalOf(s,"cbm")*100)/100]].map(([u, n]) => `<div><b>${n.toLocaleString("en-US")}</b><small>${u}</small></div>`).join("")}</div>
        ${orders.length ? `<div class="od"${ordersOpen === s.id ? "" : " hidden"}>${orders.map(o => `<div><span>${esc(o.customer)} · ${esc(o.index||o.items)}</span><span>${Math.round(parseFloat(o.qty)||0).toLocaleString("en-US")} PCS</span></div>`).join("")}</div>
        <button type="button" class="lk" data-orders>${ordersOpen === s.id ? `Thu gọn<i class="ti ti-chevron-up"></i>` : `Xem từng dòng<i class="ti ti-chevron-down"></i>`}</button>` : ""}</div>
    </div>
    ${canEdit || docs ? `<div class="ab">${canEdit ? `<button type="button" data-sheet="edit"><i class="ti ti-edit"></i>Sửa</button>` : ""}${docs ? `<button type="button" class="p" data-sheet="docs"><i class="ti ti-file-export"></i>Chứng từ</button>` : ""}</div>` : ""}`;
  box.querySelector(".sc").scrollTop = oldTop;
  return true;
}

// ====== BẤM VÀO SỐ ĐỂ CHÉP ======
async function copyText(v, btn) {
  let ok = true;
  try { await navigator.clipboard.writeText(v); }
  catch (e) {
    const t = document.createElement("textarea");
    t.value = v; t.style.cssText = "position:fixed;top:0;opacity:0"; document.body.appendChild(t); t.select();
    try { ok = document.execCommand("copy"); } catch (e2) { ok = false; }
    t.remove();
  }
  showToast(ok ? `Đã chép: ${v}` : "⚠ Chưa chép được, bấm giữ để chép tay.");
  const ic = btn.querySelector("i");
  if (!ok || !ic) return;
  ic.className = "ti ti-check";
  anim(ic, [{ transform: "scale(.4)" }, { transform: "scale(1.3)", offset: .6 }, { transform: "scale(1)" }], 240);
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { ic.className = "ti ti-copy"; }, 1400);
}

// ====== BẤM NÚT ======
const ACTS = {
  desktop() { sessionStorage.setItem("forceDesktop", "1"); location.href = "index.html"; },   // admin, chỉ trong phiên này
  async logout() { if (confirm("Đăng xuất?")) await logout(); },
  vessel: id => mEditVessel(id), cont: id => mEditCont(id), mark: id => mEditShipMark(id), check: id => mEditChecklist(id), link: id => mLinkCustomer(id),
  packing: id => window.openPackingList(id), vgm: id => window.openVGM(id), si: id => window.openSI(id),
  "co-RCEP": id => window.openCODraft(id, "RCEP"), "co-AJ": id => window.openCODraft(id, "AJ"),
  "co-soon-D": () => showToast("CO Form D: đang chờ mẫu, sẽ cập nhật sau!"), "co-soon-E": () => showToast("CO Form E: đang chờ mẫu, sẽ cập nhật sau!"),
};
$("m-app").addEventListener("click", e => {
  const b = e.target.closest("button");
  if (!b) { if (e.target.id === "m-scrim") closeSheet(); return; }
  const d = b.dataset;
  if (!d.cp) $("toast")?.classList.remove("show");   // thông báo cũ không che bảng vừa mở
  if (d.cp) copyText(d.cp, b);
  else if (d.id) openDetail(d.id);
  else if ("back" in d) closeDetail();
  else if (d.sheet) {
    if (d.sheet === "bell") openAlert = alertGroups()[0]?.k || "";
    if (d.sheet === "month") sheetYear = +curMonth.slice(0,4);
    openSheet(d.sheet);
  }
  else if ("close" in d) closeSheet();
  else if (d.act === "co") openSheet("co");
  else if (d.act) { closeSheet(); ACTS[d.act](curShipId); }
  else if (d.alert) {
    openAlert = openAlert === d.alert ? "" : d.alert;
    openSheet("bell");
    $("m-sheet").querySelectorAll(".ai").forEach(x => anim(x, [{ opacity: 0, transform: "translateY(-6px)" }, { opacity: 1, transform: "none" }], 180));
  }
  else if (d.miss) {
    fMiss = fMiss === +d.miss ? 0 : +d.miss;
    if (fMiss && fState === "done") fState = "open";    // lô hoàn tất thì không còn thiếu việc nào
    refilter();
    if (sheetName) openSheet("filter");
  }
  else if (d.state) {
    const from = STATES.indexOf(fState);
    fState = d.state;
    if (fState === "done") fMiss = 0;
    refilter();
    openSheet("filter");
    anim($("m-sheet").querySelector(".pill"), [{ transform: `translateX(${from*100}%)` }, { transform: `translateX(${STATES.indexOf(fState)*100}%)` }], 220);
  }
  else if (d.kind) { fKind = fKind === d.kind ? "" : d.kind; refilter(); openSheet("filter"); }
  else if ("clear" in d) { clearFilters(); closeSheet(); refilter(); }
  else if (d.year) { sheetYear += +d.year; openSheet("month"); }
  else if (d.month) { curMonth = d.month; closeSheet(); refilter(); }
  else if ("fold" in d) { showDone = !showDone; renderHome(); }
  else if ("orders" in d) { ordersOpen = ordersOpen === curShipId ? "" : curShipId; renderDetail(); }
  else if ("fx" in d) { setFx(!FX); try { localStorage.setItem("mfx", FX ? "1" : "0"); } catch (e2) {} }
  else if ("themeSw" in d) b.setAttribute("aria-checked", String(toggleTheme() === "dark"));
});
$("m-search").addEventListener("input", () => { if (loaded) renderHome(); });
$("m-search-x").addEventListener("click", () => { $("m-search").value = ""; if (loaded) renderHome(); $("m-search").focus(); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && sheetName) closeSheet(); });

// ====== SỬA NHANH ======
window.mEditVessel = function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s || !isAdmin()) return;
  document.getElementById("m-edit-title").textContent = "Sửa tàu / ngày";
  document.getElementById("m-edit-body").innerHTML = `
    <div class="form-group"><label class="form-label">Tên tàu / Hãng bay</label><input class="form-input" id="me-vessel" value="${esc(s.vessel)}"></div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">Ngày đóng hàng</label><input type="date" class="form-input" id="me-stuffing" value="${s.stuffingDate||""}"></div>
      <div class="form-group"><label class="form-label">Cắt máng</label><input type="date" class="form-input" id="me-cycut" value="${s.cyCut||""}"></div>
    </div>
    <div class="form-row">
      <div class="form-group"><label class="form-label">ETD</label><input type="date" class="form-input" id="me-etd" value="${s.etd||""}"></div>
      <div class="form-group"><label class="form-label">ETA</label><input type="date" class="form-input" id="me-eta" value="${s.eta||""}"></div>
    </div>
    <div class="form-group"><label class="form-label">Số Booking</label><input class="form-input" id="me-booking" value="${esc(s.booking)}"></div>
    <div class="form-footer">
      <button type="button" class="btn" onclick="closeModalById('modal-m-edit')">Hủy</button>
      <button type="button" class="btn btn-primary" onclick="mSaveVessel('${shipId}')"><i class="ti ti-device-floppy"></i> Lưu</button>
    </div>`;
  openModal("modal-m-edit");
};

window.mSaveVessel = async function(shipId) {
  const ok = await saveGuard(updateDoc(doc(db,"shipments",shipId), {
    vessel: document.getElementById("me-vessel").value.trim(),
    stuffingDate: document.getElementById("me-stuffing").value || null,
    cyCut: document.getElementById("me-cycut").value || null,
    etd: document.getElementById("me-etd").value || null,
    eta: document.getElementById("me-eta").value || null,
    booking: document.getElementById("me-booking").value.trim(),
  }), "Đã lưu!");
  if (ok) closeModal("modal-m-edit");
};

window.mEditCont = function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s || !isAdmin()) return;
  const conts = (s.containers && s.containers.length) ? s.containers
              : (s.contNo||s.sealNo) ? [{type:"",no:s.contNo,seal:s.sealNo}] : [{type:"",no:"",seal:""}];
  document.getElementById("m-edit-title").textContent = "Container / Seal";
  document.getElementById("m-edit-body").innerHTML = `
    <div class="m-hint">Loại · Số cont · Số seal</div>
    <div id="me-cont-list">${conts.map(c => `
      <div class="m-cont-row">
        <input class="form-input" placeholder="40HC" value="${esc(c.type)}">
        <input class="form-input" placeholder="Số cont" value="${esc(c.no)}">
        <input class="form-input" placeholder="Số seal" value="${esc(c.seal)}">
      </div>`).join("")}</div>
    <button type="button" class="btn btn-sm" onclick="mAddContRow()"><i class="ti ti-plus"></i> Thêm container</button>
    <div class="form-footer">
      <button type="button" class="btn" onclick="closeModalById('modal-m-edit')">Hủy</button>
      <button type="button" class="btn btn-primary" onclick="mSaveCont('${shipId}')"><i class="ti ti-device-floppy"></i> Lưu</button>
    </div>`;
  openModal("modal-m-edit");
};

window.mAddContRow = function() {
  const div = document.createElement("div");
  div.className = "m-cont-row";
  div.innerHTML = `<input class="form-input" placeholder="40HC"><input class="form-input" placeholder="Số cont"><input class="form-input" placeholder="Số seal">`;
  document.getElementById("me-cont-list").appendChild(div);
};

window.mSaveCont = async function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;
  const rows = [...document.querySelectorAll("#me-cont-list .m-cont-row")];
  const oldConts = (s.containers && s.containers.length) ? s.containers : [];
  const containers = rows.map((r, i) => {
    const [type, no, seal] = [...r.querySelectorAll("input")].map(x=>x.value.trim());
    // Giữ lại tare/gw cũ nếu có (mobile không sửa 2 trường này)
    const old = oldConts[i] || {};
    return { type, no, seal, tare: old.tare||"", gw: old.gw||"" };
  }).filter(c => c.type || c.no || c.seal);
  const ok = await saveGuard(updateDoc(doc(db,"shipments",shipId), { containers }), "Đã lưu container!");
  if (ok) closeModal("modal-m-edit");
};

window.mEditShipMark = function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s || !isAdmin()) return;
  const safe = (s.shipMark||"").replace(/&/g,"&amp;").replace(/</g,"&lt;");
  document.getElementById("m-edit-title").textContent = "Shipping Mark";
  // 4.0.2: lô đã chọn hình (trên máy tính) thì sửa riêng chữ trong hình và chữ ngoài hình
  const inside = s.shipMarkShape ? `
    <label class="form-label" for="me-shipmark-in">Chữ trong hình (đổi hình trên máy tính)</label>
    <textarea id="me-shipmark-in" rows="3" spellcheck="false" class="m-mark" style="margin-bottom:10px">${(s.shipMarkInside||"").replace(/&/g,"&amp;").replace(/</g,"&lt;")}</textarea>
    <label class="form-label" for="me-shipmark">Chữ ngoài hình</label>` : "";
  document.getElementById("m-edit-body").innerHTML = `${inside}
    <textarea id="me-shipmark" spellcheck="false" class="m-mark" style="min-height:200px;white-space:pre">${safe}</textarea>
    <div class="form-footer" style="justify-content:space-between">
      <button type="button" class="btn" onclick="mCopyShipMark()"><i class="ti ti-copy"></i> Copy</button>
      <div style="display:flex;gap:8px">
        <button type="button" class="btn" onclick="closeModalById('modal-m-edit')">Đóng</button>
        <button type="button" class="btn btn-primary" onclick="mSaveShipMark('${shipId}')"><i class="ti ti-device-floppy"></i> Lưu</button>
      </div>
    </div>`;
  openModal("modal-m-edit");
};

window.mCopyShipMark = function() {
  const ta = document.getElementById("me-shipmark");
  const ins = document.getElementById("me-shipmark-in");
  const full = ins && window.__smJoin ? window.__smJoin(ins.value, ta.value) : ta.value;
  ta.select(); ta.setSelectionRange(0, ta.value.length);
  try { document.execCommand("copy"); } catch(e){}
  if (navigator.clipboard) navigator.clipboard.writeText(full).catch(()=>{});
  showToast("Đã copy shipping mark!");
};

window.mSaveShipMark = async function(shipId) {
  const ok = await saveGuard(updateDoc(doc(db,"shipments",shipId), { shipMark: document.getElementById("me-shipmark").value,
    ...(document.getElementById("me-shipmark-in") ? { shipMarkInside: document.getElementById("me-shipmark-in").value } : {}) }), "Đã lưu shipping mark!");
  if (ok) closeModal("modal-m-edit");
};

window.mEditChecklist = function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s || !isAdmin()) return;
  document.getElementById("m-edit-title").textContent = "Tick tiến trình";
  document.getElementById("m-edit-body").innerHTML = `
    <div class="m-hint">Bấm để đổi: chưa làm → xong → chưa làm</div>
    <div id="me-ck-list">${renderCkList(s)}</div>
    <div class="form-footer">
      <button type="button" class="btn btn-primary" onclick="closeModalById('modal-m-edit')">Xong</button>
    </div>`;
  openModal("modal-m-edit");
};

function renderCkList(s) {
  return CHECKLIST_STEPS.map(st => {
    const v = (s.checklist||{})[st.id] || "pending";
    const cls = v==="done"?"done":v==="skip"?"skip":"";
    const dot = v==="done"?"✓":v==="skip"?"—":st.short;
    return `<div class="m-ck-item ${cls}" onclick="mCkToggle('${s.id}',${st.id},'${v}',${st.skippable})">
      <span class="m-ck-dot">${dot}</span><span>${st.label}</span>
    </div>`;
  }).join("");
}

window.mCkToggle = async function(shipId, stepId, state, skippable) {
  let next;
  if (state==="pending") next="done";
  else if (state==="done" && skippable) next="skip";
  else next="pending";
  const s = allShipments.find(x=>x.id===shipId);
  await saveGuard(updateDoc(doc(db,"shipments",shipId), { checklist: {...(s.checklist||{}), [stepId]: next} }));
  // Cập nhật lại danh sách trong modal sau khi snapshot về
  setTimeout(() => {
    const s2 = allShipments.find(x=>x.id===shipId);
    const el = document.getElementById("me-ck-list");
    if (el && s2) el.innerHTML = renderCkList(s2);
  }, 400);
};

// Admin: đổi tên khách trong đơn hàng của lô cho khớp khách đã có (giống "Chọn khách đúng" ở bản máy tính)
window.mLinkCustomer = function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  const from = s && isAdmin() ? unlinked(s)[0] : "";
  if (!from) return;
  const key = n => normName(n).replace(/[^A-Z0-9]/g, ""), k = key(from);
  const names = allCustomers.map(c => c.name).filter(Boolean).sort();
  const sug = k ? names.find(n => key(n) === k) || names.find(n => key(n) && (key(n).includes(k) || k.includes(key(n)))) : "";
  $("m-edit-title").textContent = "Chọn khách đúng";
  $("m-edit-body").innerHTML = `
    <div class="form-group"><label class="form-label" for="me-link">Đổi tên khách "${esc(from)}" trong các đơn hàng của lô này thành</label>
      <select class="form-select" id="me-link">${sug ? "" : `<option value="">Chọn khách...</option>`}${names.map(n => `<option value="${esc(n)}"${n === sug ? " selected" : ""}>${esc(n)}</option>`).join("")}</select></div>
    <div class="m-hint">Chỉ đổi lô này. Các lô khác cùng tên vẫn giữ nguyên.</div>
    <div class="form-footer">
      <button type="button" class="btn" onclick="closeModalById('modal-m-edit')">Hủy</button>
      <button type="button" class="btn btn-primary" id="me-link-ok"><i class="ti ti-link"></i> Đổi tên khách</button>
    </div>`;
  $("me-link-ok").addEventListener("click", async () => {
    const to = $("me-link").value;
    const cur = allShipments.find(x=>x.id===shipId);
    if (!to || !cur) return;
    const orders = (cur.orders||[]).map(o => normName(o.customer) === normName(from) ? { ...o, customer: to } : o);
    if (await saveGuard(updateDoc(doc(db,"shipments",shipId), { orders }), `Đã liên kết với khách ${to}`)) closeModal("modal-m-edit");
  });
  openModal("modal-m-edit");
};

// Nút "Nhập shipping mark" trong cửa sổ SI: cửa sổ đầy đủ chỉ có ở bản máy tính → mở ô sửa nhanh của điện thoại
window.openShipMark = function(shipId) {
  if (isAdmin()) mEditShipMark(shipId);
  else showToast("Chỉ admin sửa được shipping mark.");
};
