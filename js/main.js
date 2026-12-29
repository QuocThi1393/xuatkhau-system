import { db } from "./firebase-config.js";
import { isAdmin, isGuest, isLoggedIn, loginUser, logout, onAuthChange, perms, canEditAnyCol, nickname, resetPassword } from "./auth.js";
import { initTopbar, updateWheelEvents, updateSidebarStats, updateFabWarnings } from "./topbar.js";
import { showToast, formatDate, fullPort, getProgress, getStatus, progColor, CHECKLIST_STEPS, openModal, closeModal, pdfFileName, siCustomerName, normName, findCustomerByName, saveGuard, loadLcCustomers, uiConfirm, uiAlert, uiPrompt, uiDialog, DEFAULT_LC_CUSTOMERS } from "./utils.js";
import { lcWarnings, lcNoPrice } from "./lccheck.js";
import { coGroupByHsCode } from "./exports.js";
import { remapDecl } from "./hssort.js";
import { UNIT_WORD, usdText, modeText, forwarderOf, estimate, dmyOf } from "./tariff.js";
import {
  collection, addDoc, onSnapshot, doc, updateDoc, deleteDoc, serverTimestamp, query, orderBy, setDoc, writeBatch, getDocs, getDoc
} from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

window.closeModalById = closeModal;
initTopbar("index");

let allShipments = [];
window.__getAllShipments = () => allShipments;
let importHot = null;   // Handsontable instance cho import
let editHot = null;     // Handsontable instance cho sửa
let editShipId = null;

// ====== ĐỊNH NGHĨA CỘT BẢNG EXCEL ======
const COLS = [
  { data: "stuffingDate", title: "STUFFING DATE", width: 95 },
  { data: "etd",          title: "ETD",           width: 70 },
  { data: "pod",          title: "POD",           width: 80 },
  { data: "customer",     title: "Customer",      width: 100 },
  { data: "contract",     title: "Contract",      width: 90 },
  { data: "index",        title: "Index",         width: 90 },
  { data: "items",        title: "Items",         width: 170 },
  { data: "qty",          title: "Qty (PCS)",     width: 60, type: "numeric" },
  { data: "ctns",         title: "Qty (CTNs)",    width: 60, type: "numeric" },
  { data: "kgPerCtn",     title: "Kgs/Carton",    width: 65, type: "numeric" },
  { data: "kgTotal",      title: "Qty (Kgs)",     width: 65, type: "numeric", readOnly: true },
  { data: "dimension",    title: "Dimension",     width: 95 },
  { data: "cbm",          title: "CBM",           width: 55, type: "numeric", readOnly: true },
  { data: "hsCode",       title: "HS CODE",       width: 80 },
  { data: "coForm",       title: "C/O FORM",      width: 80 },
  { data: "note",         title: "Note",          width: 120 },
];

// Cột cho bảng SỬA đơn hàng (bỏ STUFFING DATE/ETD/POD vì đã có ở thông tin lô)
const EDIT_COLS = [
  { data: "customer",     title: "Customer",      width: 110 },
  { data: "contract",     title: "Contract",      width: 95 },
  { data: "index",        title: "Index",         width: 95 },
  { data: "items",        title: "Items",         width: 175 },
  { data: "qty",          title: "Qty (PCS)",     width: 65, type: "numeric" },
  { data: "ctns",         title: "Qty (CTNs)",    width: 65, type: "numeric" },
  { data: "kgPerCtn",     title: "Kgs/Carton",    width: 70, type: "numeric" },
  { data: "kgTotal",      title: "Qty (Kgs)",     width: 70, type: "numeric", readOnly: true },
  { data: "dimension",    title: "Dimension",     width: 100 },
  { data: "tareCtn",      title: "Tare thùng",    width: 70, type: "numeric" },
  { data: "cbm",          title: "CBM",           width: 60, type: "numeric", readOnly: true },
  { data: "unitPrice",    title: "Giá GC (USD)",  width: 75, type: "numeric" },
  { data: "hsCode",       title: "HS CODE",       width: 85 },
  { data: "coForm",       title: "C/O FORM",      width: 85 },
  { data: "note",         title: "Note",          width: 130 },
];

// Gột dấu phân cách nghìn ("3,000" -> "3000") cho các cột số khi paste từ Excel
const NUMERIC_KEYS = ["qty","ctns","kgPerCtn","kgTotal","cbm","tareCtn","unitPrice"];
function cleanNumericCell(val) {
  if (typeof val !== "string") return val;
  const t = val.trim();
  // Chỉ xử lý chuỗi kiểu số có dấu phẩy phân cách nghìn: 3,000 hoặc 1,234,567 hoặc 3,000.5
  if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t)) return t.replace(/,/g, "");
  return val;
}
// Gắn beforePaste cho 1 Handsontable instance dựa trên danh sách cột
function attachPasteCleaner(cols) {
  return function(data, coords) {
    if (!data || !coords || !coords.length) return;
    const startCol = coords[0].startCol;
    data.forEach(rowArr => {
      rowArr.forEach((cell, i) => {
        const colDef = cols[startCol + i];
        if (colDef && NUMERIC_KEYS.includes(colDef.data)) {
          rowArr[i] = cleanNumericCell(cell);
        }
      });
    });
  };
}

// Suy ra tháng "YYYY-MM" từ 1 chuỗi ngày "YYYY-MM-DD"
function monthFromDate(dstr) {
  if (!dstr) return "";
  const s = String(dstr).trim();
  const m = s.match(/^(\d{4})-(\d{2})/);
  return m ? `${m[1]}-${m[2]}` : "";
}

// Tính kgTotal & cbm cho 1 dòng
function computeRow(row) {
  const ctns = parseFloat(row.ctns) || 0;
  const kgPer = parseFloat(row.kgPerCtn) || 0;
  row.kgTotal = Math.round(kgPer * ctns * 10) / 10 || "";
  // CBM từ Dimension dạng "78*55*26" (cm) → /10^6
  if (row.dimension) {
    const parts = String(row.dimension).split(/[*x×X]/).map(p => parseFloat(p.trim()));
    if (parts.length === 3 && parts.every(p => !isNaN(p))) {
      const cbmPer = parts[0]*parts[1]*parts[2] / 1000000;
      row.cbm = Math.round(cbmPer * ctns * 100) / 100 || "";
    }
  }
  return row;
}

// ====== AUTH UI ======
function updateAdminUI() {
  const on = isLoggedIn();
  const admin = isAdmin();
  const p = perms();
  document.getElementById("admin-indicator").style.display = admin ? "flex" : "none";
  document.getElementById("login-label").textContent = on ? "Đăng xuất" : "Đăng nhập";
  // Nav cần đăng nhập
  ["btn-nav-list","nav-customers","nav-lc","nav-forwarders","btn-reports"].forEach(id => {
    const el = document.getElementById(id); if (el) el.style.display = on ? "" : "none";
  });
  // Vai trò Khách: không thấy Báo cáo
  if (on && isGuest()) {
    const rp = document.getElementById("btn-reports");
    if (rp) rp.style.display = "none";
  }
  // Nút quản lý tài khoản: chỉ admin
  const navUsers = document.getElementById("nav-users");
  if (navUsers) navUsers.style.display = admin ? "" : "none";
  const btnBk = document.getElementById("btn-backup");
  if (btnBk) btnBk.style.display = admin ? "" : "none";
  // Thêm / Import lô: chỉ vai trò được thêm-xóa (admin)
  document.getElementById("btn-add-shipment").style.display = p.addDelete ? "flex" : "none";
  document.getElementById("btn-import-plan").style.display = p.addDelete ? "flex" : "none";
  if (!on) {
    hideReportView();
    document.getElementById("list-view").style.display = "none";
    document.getElementById("calendar-view").style.display = "";
  }
  renderList();
}

document.getElementById("btn-login-toggle").addEventListener("click", async () => {
  if (isLoggedIn()) { await logout(); showToast("Đã đăng xuất"); }
  else openModal("modal-login");
});

// 4.0: màn đăng nhập (giữ id cũ f-login-email, f-admin-pw, login-error, link-forgot, btn-do-login)
const lgRM = matchMedia("(prefers-reduced-motion: reduce)").matches;
function lgShake() {
  if (lgRM) return;
  const c = document.querySelector("#modal-login .lgc");
  c.classList.remove("shake"); void c.offsetWidth; c.classList.add("shake");
}
function lgBusy(b, on, txt) {
  if (on) { b.dataset.h = b.innerHTML; b.classList.add("busy"); b.innerHTML = `<i class="ti ti-loader-2 lg-spin"></i><span>${txt}</span>`; }
  else if (b.dataset.h) { b.classList.remove("busy"); b.innerHTML = b.dataset.h; }
}
function lgErr(msg, field) {
  const errEl = document.getElementById("login-error");
  document.getElementById("login-error-tx").textContent = msg;
  errEl.style.display = "flex";
  document.querySelectorAll("#lg-view-login .ff2.bad").forEach(x => x.classList.remove("bad"));
  if (field) document.getElementById(field)?.closest(".ff2")?.classList.add("bad");
  lgShake();
}
async function doLogin() {
  const email = document.getElementById("f-login-email").value.trim();
  const pw = document.getElementById("f-admin-pw").value;
  const errEl = document.getElementById("login-error");
  const btn = document.getElementById("btn-do-login");
  errEl.style.display = "none";
  document.querySelectorAll("#lg-view-login .ff2.bad").forEach(x => x.classList.remove("bad"));
  if (!email) { lgErr("Nhập email.", "f-login-email"); document.getElementById("f-login-email").focus(); return; }
  if (!pw) { lgErr("Nhập mật khẩu.", "f-admin-pw"); document.getElementById("f-admin-pw").focus(); return; }
  if (btn.classList.contains("busy")) return;
  lgBusy(btn, true, "Đang đăng nhập…");
  try {
    await loginUser(email, pw);
    btn.classList.remove("busy");
    btn.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg><span>Đã đăng nhập</span>`;
    setTimeout(() => {
      closeModal("modal-login");
      btn.innerHTML = btn.dataset.h;
      document.getElementById("f-admin-pw").value = "";
    }, lgRM ? 0 : 450);
    showToast("Đăng nhập thành công!");
    // onAuthChange sẽ tự cập nhật giao diện + tải dữ liệu
  } catch (e) {
    lgBusy(btn, false);
    lgErr("Sai email hoặc mật khẩu. Thử lại, hoặc bấm Quên mật khẩu.", "f-admin-pw");
    document.getElementById("f-admin-pw").select();
  }
}
document.getElementById("btn-do-login").addEventListener("click", doLogin);
document.getElementById("f-admin-pw").addEventListener("keydown", e => {
  if (e.key === "Enter") doLogin();
});
document.getElementById("f-admin-pw").addEventListener("keyup", e => {
  document.getElementById("lg-caps").hidden = !(e.getModifierState && e.getModifierState("CapsLock"));
});
document.getElementById("f-login-email").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("f-admin-pw").focus();
});
document.getElementById("lg-eye").addEventListener("click", () => {
  const pw = document.getElementById("f-admin-pw"), eye = document.getElementById("lg-eye");
  const show = pw.type === "password";
  pw.type = show ? "text" : "password";
  eye.setAttribute("aria-label", show ? "Ẩn mật khẩu" : "Hiện mật khẩu");
  eye.innerHTML = `<i class="ti ti-eye${show ? "-off" : ""}"></i>`;
  pw.focus();
});

// Quên mật khẩu: chuyển sang khung Đặt lại, gửi link qua email (như cũ)
function lgView(forgot) {
  document.getElementById("lg-view-login").hidden = forgot;
  document.getElementById("lg-view-forgot").hidden = !forgot;
  if (forgot) {
    document.getElementById("lg-email2").value = (document.getElementById("f-login-email").value || "").trim();
    document.getElementById("lg-ok2").hidden = true;
    document.getElementById("lg-err2").hidden = true;
    setTimeout(() => document.getElementById("lg-email2").focus(), 30);
  } else setTimeout(() => document.getElementById("f-login-email").focus(), 30);
}
document.getElementById("link-forgot").addEventListener("click", ev => { ev.preventDefault(); lgView(true); });
document.getElementById("lg-back").addEventListener("click", () => lgView(false));
async function lgSendReset() {
  const email = (document.getElementById("lg-email2").value || "").trim();
  const err = document.getElementById("lg-err2"), ok = document.getElementById("lg-ok2"), btn = document.getElementById("lg-send");
  err.hidden = true; ok.hidden = true;
  document.getElementById("lg-email2").closest(".ff2").classList.remove("bad");
  if (!email) { err.querySelector("span").textContent = "Nhập email để nhận link."; err.hidden = false; document.getElementById("lg-email2").closest(".ff2").classList.add("bad"); lgShake(); return; }
  lgBusy(btn, true, "Đang gửi…");
  try {
    await resetPassword(email);
    lgBusy(btn, false);
    document.getElementById("lg-okm").textContent = email;
    ok.hidden = false;
  } catch (e) {
    lgBusy(btn, false);
    err.querySelector("span").textContent = "Không gửi được. Kiểm tra lại email.";
    err.hidden = false; lgShake();
  }
}
document.getElementById("lg-send").addEventListener("click", lgSendReset);
document.getElementById("lg-email2").addEventListener("keydown", e => { if (e.key === "Enter") lgSendReset(); });
// Đăng nhập không phải form "chưa lưu": Esc đóng luôn, không hỏi lại
["input","change"].forEach(t => document.getElementById("modal-login").addEventListener(t, () => { delete document.getElementById("modal-login").dataset.dirty; }));
// Khi mở: về khung đăng nhập, chạy nền aurora
new MutationObserver(() => {
  const m = document.getElementById("modal-login");
  if (m.classList.contains("open")) { if (!document.getElementById("lg-view-forgot").hidden) lgView(false); lgAurora(); }
}).observe(document.getElementById("modal-login"), { attributes: true, attributeFilter: ["class"] });
// Nền aurora chạy theo chuột (dừng khi giảm chuyển động, tab ẩn hoặc cửa sổ đóng)
let _lgAurOn = false;
function lgAurora() {
  if (_lgAurOn) return;
  const c = document.getElementById("lg-aur"); if (!c) return;
  const x = c.getContext("2d"); if (!x) return;
  _lgAurOn = true;
  let w, h, t = 0, mx = .3, my = .3;
  const fit = () => { const r = c.getBoundingClientRect(); w = c.width = Math.max(1, r.width * devicePixelRatio); h = c.height = Math.max(1, r.height * devicePixelRatio); };
  fit(); addEventListener("resize", fit);
  c.parentElement.addEventListener("pointermove", e => { const r = c.getBoundingClientRect(); mx = (e.clientX - r.left) / r.width; my = (e.clientY - r.top) / r.height; });
  const B = [["#2B7352",.25,.3,.55],["#3FA06E",.7,.2,.45],["#E1A731",.6,.85,.35],["#1F7A70",.2,.8,.5]];
  const open = () => document.getElementById("modal-login").classList.contains("open");
  function f() {
    if (!w) fit();
    x.fillStyle = "#123826"; x.fillRect(0, 0, w, h);
    x.globalCompositeOperation = "lighter";
    B.forEach(([col,bx,by,r], i) => {
      const px = (bx + Math.sin(t*.0006*(i+1)+i)*.12 + (mx-.5)*.08) * w, py = (by + Math.cos(t*.0005*(i+2)+i)*.1 + (my-.5)*.08) * h;
      const g = x.createRadialGradient(px, py, 0, px, py, r * Math.max(w, h));
      g.addColorStop(0, col + "AA"); g.addColorStop(1, col + "00");
      x.fillStyle = g; x.fillRect(0, 0, w, h);
    });
    x.globalCompositeOperation = "source-over"; t += 16;
    if (!lgRM && !document.hidden && open()) requestAnimationFrame(f); else _lgAurOn = false;
  }
  requestAnimationFrame(() => { fit(); f(); });
}

// ====== IMPORT / THÊM LÔ (bảng Excel trống) ======
function emptyRows(n) {
  return Array.from({length:n}, () => ({}));
}

function initImportHot() {
  const cont = document.getElementById("hot-import");
  if (importHot) { importHot.destroy(); importHot = null; }
  importHot = new Handsontable(cont, {
    data: emptyRows(60),
    columns: COLS,
    colHeaders: COLS.map(c => c.title),
    rowHeaders: true,
    height: 390,
    rowHeights: 21,
    cells: function(row, col) {
      // 4.0: tô cam dòng tổng (không có Items/Contract/Index nhưng có chữ quy cách), tô xám cột tự tính
      const r = this.instance.getSourceDataAtRow(row) || {};
      const isOrder = ["items","contract","index"].some(k => String(r[k] ?? "").trim());
      const txt = ["customer","pod"].some(k => String(r[k] ?? "").trim());
      const cls = [];
      if (!isOrder && txt) cls.push("u4-totrow");
      if (COLS[col] && COLS[col].readOnly) cls.push("ht-readonly-cell");
      return cls.length ? { className: cls.join(" ") } : {};
    },
    width: "100%",
    stretchH: "none",
    minSpareRows: 5,
    contextMenu: true,
    licenseKey: "non-commercial-and-evaluation",
    beforePaste: attachPasteCleaner(COLS),
    afterChange: (changes, source) => {
      if (source === "loadData") return;
      if (!changes) return;
      const data = importHot.getSourceData();
      changes.forEach(([r]) => {
        if (data[r]) computeRow(data[r]);
      });
      importHot.render();
    }
  });
}

document.getElementById("btn-add-shipment").addEventListener("click", () => {
  document.getElementById("import-modal-title").textContent = "Thêm lô hàng";
  document.getElementById("import-step1").style.display = "";
  document.getElementById("import-step2").style.display = "none";
  openModal("modal-import-plan");
  setTimeout(initImportHot, 50);
});
document.getElementById("btn-import-plan").addEventListener("click", () => {
  document.getElementById("import-modal-title").textContent = "Import kế hoạch xuất hàng";
  document.getElementById("import-step1").style.display = "";
  document.getElementById("import-step2").style.display = "none";
  openModal("modal-import-plan");
  setTimeout(initImportHot, 50);
});
document.getElementById("btn-clear-import").addEventListener("click", () => {
  if (importHot) importHot.loadData(emptyRows(60));
});
document.getElementById("btn-back-import").addEventListener("click", () => {
  document.getElementById("import-step1").style.display = "";
  document.getElementById("import-step2").style.display = "none";
  document.querySelector("#modal-import-plan .modal").scrollTop = 0;
});

// 4.0: Ctrl+Enter trong cửa sổ Nhập kế hoạch (bảng Excel không tự nhận) → Phân tích / Lưu
document.addEventListener("keydown", e => {
  const m = document.getElementById("modal-import-plan");
  if (!m.classList.contains("open") || !(e.ctrlKey || e.metaKey) || e.key !== "Enter") return;
  if (importHot && importHot.getActiveEditor && importHot.getActiveEditor()?.isOpened?.()) return;
  e.preventDefault(); e.stopPropagation();
  const s2 = document.getElementById("import-step2").style.display !== "none";
  document.getElementById(s2 ? "btn-confirm-import-plan" : "btn-parse-plan").click();
}, true);

// ----- Parse từ bảng import thành các lô -----
let parsedPlan = [];

// 4.1: ngày không ghi năm → lấy năm gần hôm nay nhất (nhập kế hoạch tháng 1 trong tháng 12 → năm sau)
function nearestYear(mo, day) {
  const now = new Date(), y = now.getFullYear();
  return [y - 1, y, y + 1].reduce((a, b) =>
    Math.abs(new Date(b, mo - 1, day) - now) < Math.abs(new Date(a, mo - 1, day) - now) ? b : a);
}
function parseDate2(str) {
  if (!str) return "";
  str = String(str).trim();
  // Định dạng MM/DD hoặc MM/DD/YYYY (kiểu Nhật: tháng trước, ngày sau)
  let m = str.match(/^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?$/);
  if (m) {
    const mo = m[1], day = m[2];
    const y = m[3] ? (m[3].length===2 ? "20"+m[3] : m[3]) : nearestYear(+mo, +day);
    return `${y}-${mo.padStart(2,"0")}-${day.padStart(2,"0")}`;
  }
  // "05-Jul", "05-Jul-2027", "05-Jul-27" dạng
  m = str.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*(?:[-\s,]+(\d{4}|\d{2}))?/);
  if (m) {
    const months = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
    const mo = months[m[2].toLowerCase()];
    if (mo) return `${m[3] ? (m[3].length===2 ? "20"+m[3] : m[3]) : nearestYear(mo, +m[1])}-${String(mo).padStart(2,"0")}-${m[1].padStart(2,"0")}`;
  }
  return str;
}

document.getElementById("btn-parse-plan").addEventListener("click", () => {
  const rows = importHot.getSourceData().filter(r =>
    Object.values(r).some(v => v !== null && v !== undefined && String(v).trim() !== "")
  );
  if (!rows.length) { showToast("Bảng trống!"); return; }

  const shipments = [];
  let current = null;
  let ctxStuff = "", ctxEtd = "", ctxPod = "";

  for (const row of rows) {
    const itemVal = (row.items || "").toString().trim();
    const custVal = (row.customer || "").toString().trim();
    const contractVal = (row.contract || "").toString().trim();
    const indexVal = (row.index || "").toString().trim();
    const podVal  = (row.pod || "").toString().trim();
    const dateVal = (row.stuffingDate||"").toString().trim() || (row.etd||"").toString().trim();

    // Dòng đơn hàng THẬT phải có Items (mã hàng) HOẶC có Contract.
    // Dòng tổng: KHÔNG có Items + KHÔNG có Contract + KHÔNG có Index + KHÔNG có ngày + KHÔNG có POD
    //   (quy cách như "40F*1","AIR" thường nằm ở cột Customer, nên không xét custVal)
    const isOrderRow = itemVal !== "" || contractVal !== "" || indexVal !== "";
    const rowText = [row.customer,row.contract,row.index,row.items,row.pod]
      .map(v=>(v||"").toString().trim()).filter(Boolean).join(" ").trim();

    if (!isOrderRow) {
      // dòng không phải đơn hàng → nếu có text (quy cách) thì đóng lô
      if (rowText && current && current.orders.length) {
        current.container = rowText;
        shipments.push(current);
        current = null;
        ctxStuff = ""; ctxEtd = ""; ctxPod = ""; // reset cho lô sau
      }
      continue;
    }

    const sd = (row.stuffingDate||"").toString().trim();
    const ed = (row.etd||"").toString().trim();
    const pd = (row.pod||"").toString().trim();
    if (sd) ctxStuff = parseDate2(sd);
    if (ed) ctxEtd   = parseDate2(ed);
    if (pd) ctxPod   = pd.toUpperCase();

    if (!current) current = { stuffingDate: ctxStuff, etd: ctxEtd, pod: ctxPod, container: "", orders: [] };
    if (sd) current.stuffingDate = ctxStuff;
    if (ed) current.etd = ctxEtd;
    if (pd) current.pod = ctxPod;

    const o = computeRow({
      pod: row.pod ? String(row.pod).toUpperCase() : ctxPod,
      customer: custVal, contract: contractVal,
      index: indexVal, items: itemVal,
      qty: parseFloat(String(row.qty||"").replace(/[,]/g,""))||0,
      ctns: parseFloat(String(row.ctns||"").replace(/[,]/g,""))||0,
      kgPerCtn: parseFloat(row.kgPerCtn)||0,
      dimension: row.dimension||"",
      hsCode: row.hsCode||"", coForm: row.coForm||"", note: row.note||"",
    });
    current.orders.push(o);
  }
  if (current && current.orders.length) shipments.push(current);

  if (!shipments.length) { showToast("Không tách được lô nào. Kiểm tra dòng Quy cách!"); return; }

  // Dò trùng theo mã hàng
  shipments.forEach(ns => {
    const newItems = new Set(ns.orders.map(o=>o.items).filter(Boolean));
    ns.matched = allShipments.find(ex => {
      const exItems = new Set((ex.orders||[]).map(o=>o.items).filter(Boolean));
      let overlap = 0; newItems.forEach(i => { if (exItems.has(i)) overlap++; });
      return overlap > 0 && overlap >= Math.min(newItems.size, exItems.size) * 0.3;
    });
    // action: "overwrite" (ghi đè lô cũ) | "create" (ghi mới, tách riêng) | "skip" (bỏ qua)
    ns.action = ns.matched ? "overwrite" : "create";
  });

  parsedPlan = shipments;
  parsedPlan.forEach(ns => { ns.period = monthFromDate(ns.stuffingDate || ns.etd); });
  renderImportPreview();
  const known = new Set(allCustomers.map(c => normName(c.name)));
  const unl = new Set(); shipments.forEach(ns => ns.orders.forEach(o => { if (o.customer && !known.has(normName(o.customer))) unl.add(normName(o.customer)); }));
  const nDup = shipments.filter(s=>s.matched).length;
  document.getElementById("import-summary").innerHTML =
    `<span><i class="ti ti-package"></i><b>${shipments.length}</b> lô tách được</span>
     <span><i class="ti ti-sparkles"></i><b>${shipments.length - nDup}</b> lô mới</span>
     <span><i class="ti ti-copy"></i><b>${nDup}</b> trùng lô đã có</span>
     ${unl.size && allCustomers.length ? `<span class="w"><i class="ti ti-link-off"></i><b>${unl.size}</b> khách chưa có trong trang Khách hàng</span>` : ""}`;
  document.getElementById("import-step1").style.display = "none";
  document.getElementById("import-step2").style.display = "";
  document.querySelector("#modal-import-plan .modal").scrollTop = 0;
});

function renderImportPreview() {
  const known = new Set(allCustomers.map(c => normName(c.name)));
  const esc = v => String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;");
  const dm = d => { const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d||""); return m ? `${m[3]}/${m[2]}` : (d || "—"); };
  const my = v => { const m = /^(\d{4})-(\d{2})$/.exec(v||""); return m ? `${m[2]}/${m[1]}` : "—"; };
  document.getElementById("import-preview-tbody").innerHTML = parsedPlan.map((ns,i) => {
    const m = !!ns.matched;
    const items = ns.orders.map(o=>o.items).filter(Boolean);
    const sample = items.slice(0,2).map(esc).join(", ") + (items.length > 2 ? ` <b class="u4-more">+${items.length-2}</b>` : "");
    const custList = [...new Set(ns.orders.map(o=>o.customer).filter(Boolean))];
    const unl = allCustomers.length && custList.some(c => !known.has(normName(c)));
    const act = (v, lb) => `<button type="button" aria-pressed="${ns.action===v}" onclick="setImportAction(${i},'${v}')">${lb}</button>`;
    const mt = ns.matched;
    const mtName = mt ? (mt.invoiceNo || `Lô ${fullPort(mt.port)} ${mt.container||""} ${dm(mt.stuffingDate)} (chưa có INV)`) : "";
    return `<tr class="${m ? "dup" : ""}${ns.action === "skip" ? " skip" : ""}">
      <td>${m ? `<span class="u4-bd dup"><i class="ti ti-copy"></i> Trùng</span>` : `<span class="u4-bd new"><i class="ti ti-sparkles"></i> Mới</span>`}</td>
      <td><b>${esc(fullPort(ns.pod))}</b><small>Đóng ${dm(ns.stuffingDate)} · ETD ${dm(ns.etd)}</small></td>
      <td><span class="u4-wmon"><button type="button" aria-label="Tháng trước" onclick="shiftImportPeriod(${i},-1)"><i class="ti ti-chevron-left"></i></button><span>${my(ns.period)}</span><button type="button" aria-label="Tháng sau" onclick="shiftImportPeriod(${i},1)"><i class="ti ti-chevron-right"></i></button></span></td>
      <td><span class="u4-qc">${esc(ns.container||"?")}</span></td>
      <td>${ns.orders.length}</td>
      <td>${sample || "—"}</td>
      <td>${custList.map(esc).join(", ")}${unl ? `<span class="u4-unl"><i class="ti ti-link-off"></i> Chưa liên kết khách hàng</span>` : ""}</td>
      <td>${m ? `<span class="u4-seg">${act("overwrite","Ghi đè lô cũ")}${act("create","Tách riêng")}${act("skip","Bỏ qua")}</span><small class="u4-match">Trùng mã hàng với: ${esc(mtName)}</small>`
              : `<span class="u4-new">Tạo lô mới</span>`}</td>
    </tr>`;
  }).join("");
  const nC = parsedPlan.filter(x=>x.action==="create").length, nO = parsedPlan.filter(x=>x.action==="overwrite" && x.matched).length;
  const lb = document.getElementById("import-save-lb");
  if (lb) lb.textContent = `Lưu: tạo ${nC}` + (nO ? ` · ghi đè ${nO}` : "");
}
window.shiftImportPeriod = (i, d) => {
  let v = parsedPlan[i].period;
  if (!/^\d{4}-\d{2}$/.test(v||"")) { const t = new Date(); v = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}`; d = 0; }
  let [y, m] = v.split("-").map(Number); m += d;
  if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
  parsedPlan[i].period = `${y}-${String(m).padStart(2,"0")}`;
  renderImportPreview();
};
window.setImportAction = (i,v) => { parsedPlan[i].action = v; renderImportPreview(); };
window.setImportPeriod = (i,v) => { parsedPlan[i].period = v; };

document.getElementById("btn-confirm-import-plan").addEventListener("click", async () => {
  const create = parsedPlan.filter(s=>s.action==="create");
  const ow = parsedPlan.filter(s=>s.action==="overwrite" && s.matched);
  const skip = parsedPlan.filter(s=>s.action==="skip");
  if (!await uiConfirm(`Tạo mới ${create.length} · Ghi đè ${ow.length} · Bỏ qua ${skip.length}.`, { title: "Nhập dữ liệu từ Excel?", icon: "file-import", tone: "blue", okText: "Tiếp tục" })) return;

  for (const ns of create) {
    const period = ns.period || monthFromDate(ns.stuffingDate || ns.etd);
    await addDoc(collection(db,"shipments"), {
      stuffingDate: ns.stuffingDate||null, etd: ns.etd||null, eta: null,
      shipDate: ns.etd || ns.stuffingDate || null,
      port: ns.pod||"", container: ns.container||"",
      cyCut: null, vessel: null, period: period||null,
      checklist: {1:"done"}, orders: ns.orders,
      createdAt: serverTimestamp(),
    });
  }
  for (const ns of ow) {
    const period = ns.period || ns.matched.period || monthFromDate(ns.stuffingDate || ns.matched.stuffingDate || ns.etd);
    await updateDoc(doc(db,"shipments",ns.matched.id), {
      orders: ns.orders,
      port: ns.pod || ns.matched.port,
      container: ns.container || ns.matched.container,
      stuffingDate: ns.stuffingDate || ns.matched.stuffingDate || null,
      etd: ns.etd || ns.matched.etd || null,
      period: period||null,
    });
  }
  closeModal("modal-import-plan");
  showToast(`Xong! Tạo ${create.length} · Ghi đè ${ow.length}`);
});

// ====== DANH SÁCH LÔ HÀNG (4.0) ======
// Nhóm: Sắp cắt máng (≤3 ngày, chưa tờ khai) · Đang chuẩn bị · Đã chạy tàu, chờ chứng từ · Hoàn tất.
// Giữ id cũ: card-{id} (khối lô), detail-{id} (chi tiết), cv-{id} (mũi tên) cho các chỗ khác dùng.
const LH_URGENT_DAYS = 3;
const LH_DOW = ["CN","T2","T3","T4","T5","T6","T7"];
let lhKpiStep = null;        // bấm ô tiến độ tháng → chỉ hiện lô CHƯA xong bước này
let lhShowDone = false;      // nhóm Hoàn tất đang mở (khi lọc "Chưa xong")
let allCustomers = [];       // danh sách khách (để báo lô chưa liên kết khách hàng)
let _unsubCustomers = null;
let allLC = [], lcCusts = DEFAULT_LC_CUSTOMERS;   // 4.3: chỉ đọc, để báo LC không đủ tiền
let _unsubLC = [];
const lhEsc = t => String(t ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const lhStepDone = (s, id) => { const v = (s.checklist||{})[id]; return v === "done" || v === "skip"; };
const lhIsDone = s => getProgress(s.checklist).pct === 100;
function lhDays(iso, todayISO) {
  if (!iso) return null;
  const a = new Date(iso + "T00:00:00"), b = new Date(todayISO + "T00:00:00");
  return Math.round((a - b) / 86400000);
}
function lhDM(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso||""); return m ? `${m[3]}/${m[2]}` : "—"; }
function lhDowOf(iso) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso||""); return m ? LH_DOW[new Date(+m[1], +m[2]-1, +m[3]).getDay()] : ""; }
function lhMode(s) {
  const C = (s.container||"").toUpperCase();
  if (C.includes("AIR")) return "AIR";
  if (C.includes("LCL")) return "LCL";
  if (C.includes("CPN") || C.includes("OCS")) return "CPN";
  if (C.includes("KNQ")) return "KNQ";
  return "";
}
function lhUnlinked(s) {
  if (!allCustomers.length) return [];
  const known = new Set(allCustomers.map(c => normName(c.name)));
  return [...new Set((s.orders||[]).map(o => o.customer).filter(Boolean))].filter(n => !known.has(normName(n)));
}
function lhMonthOf(s) { return s.period || (s.stuffingDate||"").slice(0,7); }

function sortShipments(list) {
  return [...list].sort((a,b) => {
    const da = a.stuffingDate || a.shipDate || "9999";
    const db2 = b.stuffingDate || b.shipDate || "9999";
    if (da !== db2) return da < db2 ? -1 : 1;
    return getProgress(b.checklist).pct - getProgress(a.checklist).pct;
  });
}

const LH_KPI = [
  { id: 3,  label: "Request booking" },
  { id: 4,  label: "Đã có booking" },
  { id: 5,  label: "Đã có HS + CO form" },
  { id: 8,  label: "Tờ khai hải quan" },
  { id: 9,  label: "Gửi chứng từ nháp" },
  { id: 11, label: "Hoàn tất lô hàng" },
];

function renderList() {
  const filterVal = document.getElementById("filter-status").value;
  const filterMonth = document.getElementById("filter-month").value;
  const filterCust = document.getElementById("filter-customer").value;
  const filterInv = (document.getElementById("filter-invoice").value || "").trim().toLowerCase();
  const container = document.getElementById("shipment-list");
  const admin = isAdmin();

  // Tháng: có cả tháng hiện tại và tháng đang chọn dù chưa có lô
  const now = new Date();
  const thisMonth = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const monthSel = document.getElementById("filter-month");
  const curMonth = monthSel.value;
  const months = [...new Set([...allShipments.map(s=>s.period).filter(Boolean), thisMonth, curMonth].filter(Boolean))].sort().reverse();
  monthSel.innerHTML = `<option value="">Tất cả tháng</option>` + months.map(m => {
    const [y,mo] = m.split("-");
    return `<option value="${m}" ${m===curMonth?"selected":""}>Tháng ${mo}/${y}</option>`;
  }).join("");
  monthSel.value = curMonth;

  // Khách hàng (lấy từ đơn hàng các lô)
  const custs = [...new Set(allShipments.flatMap(s => (s.orders||[]).map(o=>o.customer)).filter(Boolean))].sort();
  const custSel = document.getElementById("filter-customer");
  const curCust = custSel.value;
  custSel.innerHTML = `<option value="">Tất cả khách</option>` + custs.map(c =>
    `<option value="${lhEsc(c)}" ${c===curCust?"selected":""}>${lhEsc(c)}</option>`).join("");

  const openCards = new Set();
  document.querySelectorAll("#shipment-list .card-detail.open").forEach(el => openCards.add(el.id.replace("detail-","")));

  // Lọc theo tháng, khách, ô tìm (chưa lọc tình trạng → để đếm số trên nút)
  let base = sortShipments(allShipments);
  if (filterMonth) base = base.filter(s => s.period === filterMonth);
  if (filterCust) base = base.filter(s => (s.orders||[]).some(o => o.customer === filterCust));
  if (filterInv) {
    base = base.filter(s => [s.invoiceNo, s.booking, s.vessel, s.tkhq, s.port,
      ...(s.containers||[]).map(c => c.no), s.contNo,
      ...(s.orders||[]).map(o => o.customer)].filter(Boolean).join(" ").toLowerCase().includes(filterInv));
  }

  // Dải tiến độ tháng (tháng đang chọn; "Tất cả tháng" → tháng hiện tại)
  renderListKpi(filterMonth || thisMonth);
  if (lhKpiStep) base = base.filter(s => !lhStepDone(s, lhKpiStep) && (!filterMonth ? lhMonthOf(s) === thisMonth : true));

  const nDone = base.filter(lhIsDone).length;
  document.getElementById("lh-n-open").textContent = base.length - nDone;
  document.getElementById("lh-n-done").textContent = nDone;
  document.getElementById("lh-n-all").textContent = base.length;
  document.querySelectorAll("#lh-seg button").forEach(b => {
    b.classList.toggle("on", b.dataset.v === filterVal);
    b.setAttribute("aria-pressed", String(b.dataset.v === filterVal));
  });

  let list = base;
  if (filterVal === "done") list = base.filter(lhIsDone);

  const kpiTx = lhKpiStep ? ` · đang lọc: chưa xong "${LH_KPI.find(k=>k.id===lhKpiStep)?.label}"` : "";
  document.getElementById("shipment-count").textContent = `${list.length} lô hàng · sắp theo ngày đóng hàng${kpiTx}`;
  if (!list.length) {
    container.innerHTML = `<div class="empty-state"><i class="ti ti-package"></i><p>${lhKpiStep ? "Không có lô nào chưa xong bước này" : "Chưa có lô hàng nào"}</p></div>`;
    return;
  }

  // Chia nhóm
  const today = tbLocalISO(now);
  const G = [
    { key:"cut",  title:"Sắp cắt máng", sub:`trong ${LH_URGENT_DAYS} ngày tới, chưa tờ khai`, ic:"alarm", warn:true, r:[] },
    { key:"prep", title:"Đang chuẩn bị", ic:"clipboard-list", r:[] },
    { key:"sail", title:"Đã chạy tàu, chờ chứng từ", ic:"ship", r:[] },
    { key:"done", title:"Hoàn tất", ic:"circle-check", r:[] },
  ];
  list.forEach(s => {
    if (lhIsDone(s)) { G[3].r.push(s); return; }
    const dc = lhDays(s.cyCut, today);
    if (dc !== null && dc >= 0 && dc <= LH_URGENT_DAYS && !lhStepDone(s, 8)) { G[0].r.push(s); return; }
    if (s.etd && s.etd < today) { G[2].r.push(s); return; }
    G[1].r.push(s);
  });

  const unlinkedAll = new Set();
  let html = "";
  G.forEach(g => {
    if (!g.r.length) return;
    const foldable = g.key === "done" && filterVal === "open";
    const showRows = !foldable || lhShowDone;
    html += `<div class="lh-gh${g.warn?" w":""}"><i class="ti ti-${g.ic}"></i>${g.title}<span class="n">${g.r.length} lô</span>${g.sub?`<span class="sub">${g.sub}</span>`:""}${foldable?`<button type="button" class="tg" onclick="lhToggleDone()" aria-expanded="${lhShowDone}">${lhShowDone?"Thu gọn":"Mở danh sách"}<i class="ti ti-chevron-${lhShowDone?"up":"down"}"></i></button>`:""}</div>`;
    if (showRows) g.r.forEach(s => { html += buildCard(s, admin, today, openCards.has(s.id)); });
  });
  container.innerHTML = html;
}

function renderListKpi(month) {
  const box = document.getElementById("lh-kpi");
  if (!box) return;
  const inMonth = allShipments.filter(s => lhMonthOf(s) === month);
  const T = inMonth.length;
  const [y, mo] = month.split("-");
  box.innerHTML = `<div class="kh"><b>Tiến độ tháng ${mo}/${y}</b><span>${T} lô${lhKpiStep ? ` · bấm lại ô đang chọn để bỏ lọc` : " · bấm một ô để xem lô chưa xong bước đó"}</span></div>
    <div class="kg">${LH_KPI.map(k => {
      const n = inMonth.filter(s => lhStepDone(s, k.id)).length;
      const pc = T ? Math.round(n / T * 100) : 0;
      const on = lhKpiStep === k.id;
      return `<button type="button" class="k${n?"":" z"}${on?" on":""}" aria-pressed="${on}" onclick="lhKpi(${k.id})" title="${on ? "Bỏ lọc" : `Xem ${T - n} lô chưa xong bước này`}">
        <div class="t">${k.label}</div><div class="v"><b>${n}</b><span>/${T}</span><em>${pc}%</em></div><div class="br"><i style="width:${pc}%"></i></div></button>`;
    }).join("")}</div>`;
}
window.lhKpi = function(id) {
  lhKpiStep = lhKpiStep === id ? null : id;
  if (lhKpiStep) { const st = document.getElementById("filter-status"); if (st.value === "done") st.value = "open"; }
  renderList();
};
window.lhToggleDone = function() { lhShowDone = !lhShowDone; renderList(); };

function lhStepper(s, today) {
  const ck8 = lhStepDone(s, 8);
  const L = [
    { k:"stuffingDate", l:"Đóng hàng" },
    { k:"cyCut",        l:"Cắt máng" },
    { k:"etd",          l:"ETD" },
    { k:"eta",          l:"Đến nơi" },
  ];
  const ds = L.map(n => s[n.k] || null);
  if (ds[3] && ds[2] && ds[3] < ds[2]) ds[3] = null;   // ngày đến trước ngày đi → coi như chưa có
  const firstFuture = ds.findIndex(d => d && d >= today);
  let lastPast = -1; ds.forEach((d,i) => { if (d && d < today) lastPast = i; });
  const cw = 25;
  let h = `<div class="lh-st">`;
  const pts = ds.map((d,i) => d ? i : null).filter(i => i !== null);
  for (let a = 0; a < pts.length - 1; a++) {
    const i = pts[a], j = pts[a+1];
    h += `<div class="ln${ds[j] < today ? " ok" : ""}" style="left:calc(${i*cw}% + 12px);width:calc(${(j-i)*cw}% - 12px)"></div>`;
  }
  if (lastPast >= 0 || firstFuture >= 0) {
    let tp;
    if (firstFuture < 0) tp = Math.min(lastPast*cw + cw*0.55, 96);
    else if (lastPast < 0) tp = null;
    else tp = (lastPast*cw + firstFuture*cw) / 2 + 1.5;
    if (firstFuture >= 0 && ds[firstFuture] === today) tp = undefined;   // hôm nay đúng mốc → nhãn dưới mốc đã đủ
    if (tp === undefined) {}
    else if (tp !== null) h += `<div class="td" style="left:${tp}%"><b>Hôm nay</b></div>`;
    else h += `<div class="tdb"><b>Hôm nay</b></div>`;   // hôm nay trước mốc đầu: nhãn bên trái, nối 1 đoạn vào chấm
  }
  let nx = false;
  L.forEach((n, i) => {
    const d = ds[i];
    if (!d) { h += `<div class="s na"><span class="dt"></span><div class="l">${n.l}</div><div class="d">—</div></div>`; return; }
    let c = "fu", due = "";
    if (d < today) c = "ok";
    else if (!nx) {
      nx = true;
      const q = lhDays(d, today);
      c = (n.k === "cyCut" && q <= LH_URGENT_DAYS && !ck8) ? "ur" : "nx";
      due = q === 0 ? "Hôm nay" : `Còn ${q} ngày`;
    }
    const dow = lhDowOf(d);
    const time = n.k === "cyCut" && s.cyCutTime ? ` <small>${lhEsc(s.cyCutTime)}</small>` : "";
    h += `<div class="s ${c}${dow==="CN"?" sun":""}"><span class="dt"></span><div class="l">${n.l}</div><div class="d"><span><small>${dow}</small>${lhDM(d)}${time}</span>${due?`<span class="due">${due}</span>`:""}</div></div>`;
  });
  return h + `</div>`;
}

function lhInfo(s) {
  const mode = lhMode(s);
  const it = (ic, t, v) => `<span><i class="ti ti-${ic}"></i>${t} ${v ? `<b class="cp" data-cp="${lhEsc(v)}" title="Bấm để chép">${lhEsc(v)}</b>` : `<em class="q">chưa có</em>`}</span>`;
  let h = it(mode === "AIR" ? "plane" : mode === "CPN" ? "truck-delivery" : "ship", mode === "AIR" ? "Chuyến bay" : mode === "CPN" ? "Chuyển phát" : "Tàu", s.vessel);
  if (mode === "LCL") h += `<span><i class="ti ti-box"></i>Cont <b>LCL, đi ghép</b></span>`;
  else if (mode === "KNQ") h += `<span><i class="ti ti-building-warehouse"></i><b>Kho ngoại quan</b></span>`;
  else if (!mode) {
    const conts = (s.containers && s.containers.length) ? s.containers
                : (s.contNo || s.sealNo) ? [{ type:"", no:s.contNo, seal:s.sealNo }] : [];
    if (conts.length) h += `<div class="cts">${conts.map(c =>
      `<span><i class="ti ti-container"></i><u>${lhEsc(c.type || "Cont")}</u> ${c.no ? `<b class="cp" data-cp="${lhEsc(c.no)}" title="Bấm để chép">${lhEsc(c.no)}</b> · Seal ${c.seal ? `<b class="cp" data-cp="${lhEsc(c.seal)}" title="Bấm để chép">${lhEsc(c.seal)}</b>` : "<b>—</b>"}` : `<em class="q">chưa có số cont</em>`}</span>`).join("")}</div>`;
  }
  if (s.lcId) h += `<span><i class="ti ti-credit-card"></i><b>Đã gán LC</b></span>`;
  return `<div class="lh-inf">${h}</div>`;
}

function lhIds(s, today) {
  const mode = lhMode(s);
  const etdPast = s.etd && s.etd < today;
  const it = (ic, t, v, miss) => `<span><i class="ti ti-${ic}"></i>${t} ${v ? `<b class="cp" data-cp="${lhEsc(v)}" title="${lhEsc(v)} · bấm để chép">${lhEsc(v)}</b>` : `<em class="${miss ? "" : "q"}">chưa có</em>`}</span>`;
  let h = "";
  if (mode !== "CPN") h += it("bookmark", mode === "AIR" ? "AWB" : "Booking", s.booking, false);
  h += it("file-certificate", "TKHQ", s.tkhq, etdPast);
  return `<div class="lh-ids">${h}</div>`;
}

function lhProg(s) {
  const ck = s.checklist || {};
  const next = CHECKLIST_STEPS.find(st => !lhStepDone(s, st.id));
  const done = CHECKLIST_STEPS.filter(st => lhStepDone(s, st.id)).length;
  const bars = CHECKLIST_STEPS.map(st => {
    const v = ck[st.id];
    const cls = v === "done" ? "ok" : v === "skip" ? "ok sk" : (next && st.id === next.id) ? "nx" : "";
    return `<span class="${cls}" title="${st.short}. ${lhEsc(st.label)}${v==="skip"?" (bỏ qua)":""}"></span>`;
  }).join("");
  return `<div class="lh-pg"><div class="h"><strong>${done}/${CHECKLIST_STEPS.length}</strong><span>bước</span></div><div class="bars">${bars}</div>
    <div class="nx">${next ? `Tiếp: <b title="${lhEsc(next.label)}">${lhEsc(next.label)}</b>` : `<b class="ok"><i class="ti ti-circle-check"></i> Hoàn tất</b>`}</div></div>`;
}

function buildCard(s, admin, today, isOpen) {
  today = today || tbLocalISO(new Date());
  const customers = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))];
  const unl = lhUnlinked(s);
  const chip = (s.container || "").trim();
  const sub = `<span>${lhEsc(fullPort(s.port))}</span><span>${s.invoiceNo ? lhEsc(s.invoiceNo) : `<em class="q0">chưa có INV</em>`}</span>`;
  const ordersCount = (s.orders||[]).length;
  const next = CHECKLIST_STEPS.find(st => !lhStepDone(s, st.id));

  const ckHTML = CHECKLIST_STEPS.map(st => {
    const v = (s.checklist||{})[st.id] || "pending";
    const cls = v === "done" ? "ok" : v === "skip" ? "ok sk" : (next && st.id === next.id) ? "nx" : "";
    const ic = v === "done" ? "circle-check-filled" : v === "skip" ? "circle-minus" : (next && st.id === next.id) ? "circle-dot" : "circle";
    const tag = admin ? "button" : "div";
    return `<${tag} ${admin?`type="button" onclick="event.stopPropagation();ckToggle('${s.id}',${st.id},'${v}',${st.skippable})" title="Bấm để đổi trạng thái"`:""} class="${cls}"><i class="ti ti-${ic}"></i>${st.short}. ${lhEsc(st.label)}${v==="skip"?` <small>(bỏ qua)</small>`:""}</${tag}>`;
  }).join("");

  const alertHTML = unl.length ? `<div class="lh-al" role="alert"><i class="ti ti-link-off" aria-hidden="true"></i><div>
      <b>Lô hàng này chưa có liên kết khách hàng</b>
      <p>Tên khách trong đơn hàng là ${unl.map(n=>`<q>${lhEsc(n)}</q>`).join(", ")}, không khớp khách nào ở trang Khách hàng. Vì vậy SI, Packing list, Debit Note và email booking sẽ không tự lấy được Messrs, Consignee và email mẫu.</p>
      ${admin ? `<div class="aa"><button type="button" class="btn btn-sm btn-primary" onclick="lhLinkCustomer('${s.id}')"><i class="ti ti-link"></i> Chọn khách đúng</button>
        <a class="btn btn-sm" href="customers.html#new=${encodeURIComponent(unl[0])}"><i class="ti ti-user-plus"></i> Thêm khách mới tên này</a>
        ${(() => { const g = lhSuggest(unl[0]); return g ? `<span>Gợi ý: <b>${lhEsc(g)}</b></span>` : ""; })()}</div>` : `<div class="aa"><span>Báo admin để sửa liên kết.</span></div>`}
    </div></div>` : "";

  const docBtn = !isGuest() ? `<button type="button" class="btn btn-sm btn-primary" onclick="event.stopPropagation();toggleDocMenu(event,'${s.id}')"><i class="ti ti-file-export"></i> Chứng từ <i class="ti ti-chevron-down"></i></button>` : "";
  const moreBtn = admin ? `<div class="lh-dd"><button type="button" class="btn btn-sm lh-ic" aria-label="Thêm thao tác" aria-haspopup="menu" onclick="lhMore(event,this)"><i class="ti ti-dots"></i></button>
      <div class="lh-mn" role="menu"><button type="button" role="menuitem" onclick="lhCloseMore();editPeriod('${s.id}')"><i class="ti ti-calendar-month"></i> Đổi tháng của lô${s.period?` (${s.period.slice(5)}/${s.period.slice(0,4)})`:""}</button>
      <button type="button" role="menuitem" class="del" onclick="lhCloseMore();deleteShipment('${s.id}')"><i class="ti ti-trash"></i> Xóa lô hàng</button></div></div>` : "";

  return `<div class="lh-lot${isOpen?" open":""}" id="card-${s.id}">
    <div class="lh-rw" tabindex="0" role="button" aria-expanded="${isOpen}" aria-controls="detail-${s.id}" onclick="toggleCard('${s.id}')" onkeydown="lhRowKey(event,'${s.id}')">
      <div class="who">
        <div class="c"><span class="nm" title="${lhEsc(customers.join(" / "))}">${lhEsc(customers.join(" / ") || "—")}</span>${chip?`<span class="chip" title="${lhEsc(chip)}">${lhEsc(chip)}</span>`:""}</div>
        ${unl.length ? `<div class="nl" title="Lô hàng này chưa có liên kết khách hàng"><i class="ti ti-link-off" aria-hidden="true"></i>Chưa liên kết khách hàng</div>` : ""}
        ${lcNoPrice(s, lcCusts) ? `<div class="nl lcn"><i class="ti ti-credit-card" aria-hidden="true"></i>Lô này có LC nhưng chưa có trị giá dự kiến lô hàng</div>` : ""}
        <div class="p">${sub}</div>
        ${lhIds(s, today)}
      </div>
      <div class="mid">${lhStepper(s, today)}${lhInfo(s)}</div>
      ${lhProg(s)}
      <i class="ti ti-chevron-down cv chevron${isOpen?" open":""}" id="cv-${s.id}" aria-hidden="true"></i>
    </div>
    <div class="card-detail lh-dt${isOpen?" open":""}" id="detail-${s.id}">
      ${alertHTML}
      <div class="dtc">
        <div class="acts">
          <span class="t">${ordersCount} đơn hàng</span>
          ${canEditAnyCol() ? `<button type="button" class="btn btn-sm" onclick="openEditOrders('${s.id}')"><i class="ti ti-table"></i> Chỉnh sửa (Excel)</button>` : ""}
          <span class="sp"></span>
          ${canEditAnyCol() ? `<button type="button" class="btn btn-sm" onclick="openShipMark('${s.id}')"><i class="ti ti-tag"></i> Shipping mark</button>` : ""}
          ${admin ? `<button type="button" class="btn btn-sm" onclick="openAssignLC('${s.id}')"><i class="ti ti-credit-card"></i> Gán LC</button>` : ""}
          ${admin ? `<button type="button" class="btn btn-sm" onclick="openEditShipment('${s.id}')"><i class="ti ti-edit"></i> Sửa lô</button>` : ""}
          ${docBtn}${moreBtn}
        </div>
        <div class="dgrid">
          <div class="tbl">${buildReadonlyTable(s.orders||[])}</div>
          <div class="lh-ck"><h4>Checklist ${CHECKLIST_STEPS.length} bước${admin?` <small>· bấm để đổi</small>`:""}</h4>${ckHTML}</div>
        </div>
      </div>
      <div class="fold"><button type="button" onclick="toggleCard('${s.id}')"><i class="ti ti-chevron-up"></i> Thu gọn</button></div>
    </div>
  </div>`;
}

// Gợi ý tên khách gần đúng (bỏ dấu chấm, khoảng trắng)
function lhSuggest(name) {
  const k = normName(name).replace(/[^A-Z0-9]/g, "");
  if (!k) return "";
  const hit = allCustomers.find(c => normName(c.name).replace(/[^A-Z0-9]/g, "") === k)
           || allCustomers.find(c => { const x = normName(c.name).replace(/[^A-Z0-9]/g, ""); return x && (x.includes(k) || k.includes(x)); });
  return hit ? hit.name : "";
}
// Admin: đổi tên khách trong đơn hàng của lô cho khớp khách đã có
window.lhLinkCustomer = async function(shipId) {
  if (!isAdmin()) return;
  const s = allShipments.find(x => x.id === shipId);
  if (!s) return;
  const unl = lhUnlinked(s);
  if (!unl.length) return;
  const from = unl[0];
  const sug = lhSuggest(from);
  const names = allCustomers.map(c => c.name).filter(Boolean).sort();
  const opts = names.map(n => `<option value="${lhEsc(n)}" ${n===sug?"selected":""}>${lhEsc(n)}</option>`).join("");
  const v = await uiDialog({
    title: "Chọn khách đúng cho lô này", icon: "link", tone: "blue",
    html: `<div style="font-size:13px;margin-bottom:8px">Đổi tên khách <b>${lhEsc(from)}</b> trong các đơn hàng của lô này thành:</div>
      <select class="form-select" id="lh-link-sel" style="width:100%">${opts}</select>
      <div style="font-size:12px;color:var(--text-muted);margin-top:8px">Chỉ đổi lô này. Các lô khác cùng tên vẫn giữ nguyên.</div>`,
    buttons: [{ label: "Hủy", value: null }, { label: "Đổi tên khách", value: "ok", cls: "btn-primary" }], focus: 1,
  });
  if (v !== "ok") return;
  const to = document.getElementById("lh-link-sel")?.value;
  if (!to) return;
  const orders = (s.orders||[]).map(o => normName(o.customer) === normName(from) ? { ...o, customer: to } : o);
  await saveGuard(updateDoc(doc(db, "shipments", shipId), { orders }), `Đã liên kết với khách ${to}`);
};

window.lhRowKey = function(e, id) {
  if (e.target !== e.currentTarget) return;
  if (e.key === "Enter" || e.key === " ") { e.preventDefault(); toggleCard(id); }
};
window.lhMore = function(e, btn) {
  e.stopPropagation();
  const dd = btn.closest(".lh-dd");
  const on = !dd.classList.contains("on");
  lhCloseMore();
  dd.classList.toggle("on", on);
  if (on) dd.querySelector(".lh-mn button")?.focus();
};
window.lhCloseMore = function() { document.querySelectorAll(".lh-dd.on").forEach(d => d.classList.remove("on")); };
document.addEventListener("click", e => { if (!e.target.closest(".lh-dd")) lhCloseMore(); });
document.addEventListener("keydown", e => {
  if (e.key === "Escape" && document.querySelector(".lh-dd.on")) {
    const b = document.querySelector(".lh-dd.on .lh-ic"); lhCloseMore(); b?.focus(); e.stopPropagation();
  }
}, true);

function buildReadonlyTable(orders) {
  if (!orders.length) return `<p style="font-size:12px;color:var(--text-muted);padding:8px 0">Chưa có đơn hàng.</p>`;
  const tPcs = orders.reduce((a,o)=>a+(parseFloat(o.qty)||0),0);
  const tCtns= orders.reduce((a,o)=>a+(parseFloat(o.ctns)||0),0);
  const tKg  = orders.reduce((a,o)=>a+(parseFloat(o.kgTotal)||0),0);
  const tCbm = orders.reduce((a,o)=>a+(parseFloat(o.cbm)||0),0);
  const tAmt = orders.reduce((a,o)=>a+(parseFloat(o.qty)||0)*(parseFloat(o.unitPrice)||0),0);
  const fmtAmt = n => n ? Number(n).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2}) : "—";
  const rows = orders.map(o => {
    const amt = (parseFloat(o.qty)||0)*(parseFloat(o.unitPrice)||0);
    return `<tr>
    <td>${o.customer||"—"}</td><td>${o.contract||"—"}</td><td>${o.index||"—"}</td><td>${o.items||"—"}</td>
    <td class="qty-pcs">${(parseFloat(o.qty)||0).toLocaleString()}</td><td>${parseFloat(o.ctns)||0}</td>
    <td>${parseFloat(o.kgTotal)||0}</td><td>${parseFloat(o.cbm)||0}</td>
    <td class="amount-cell">${fmtAmt(amt)}</td>
    <td>${o.hsCode||"—"}</td><td>${o.coForm||"—"}</td><td style="font-size:11px;color:var(--text-muted)">${o.note||""}</td>
  </tr>`;}).join("");
  return `<table class="data-table">
    <colgroup><col style="width:90px"><col style="width:80px"><col style="width:85px"><col style="width:90px">
    <col style="width:65px"><col style="width:50px"><col style="width:60px"><col style="width:55px">
    <col style="width:85px"><col style="width:65px"><col style="width:65px"><col style="width:auto"></colgroup>
    <thead><tr><th>Customer</th><th>Contract</th><th>Index</th><th>Items</th>
    <th>Qty PCS</th><th>CTNs</th><th>Qty Kgs</th><th>CBM</th><th>Amount (USD)</th><th>HS Code</th><th>C/O Form</th><th>Note</th></tr></thead>
    <tbody>${rows}</tbody>
    <tfoot><tr><td colspan="4" style="color:var(--text-muted)">Tổng (${orders.length} đơn)</td>
    <td class="qty-pcs">${tPcs.toLocaleString()}</td><td>${tCtns}</td>
    <td>${Math.round(tKg*10)/10}</td><td>${Math.round(tCbm*100)/100}</td>
    <td class="amount-cell">${fmtAmt(tAmt)}</td><td colspan="3"></td></tr></tfoot>
  </table>`;
}

window.editPeriod = async function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;
  const cur = s.period || "";
  const val = await uiPrompt("Nhập tháng cho lô hàng (định dạng YYYY-MM, ví dụ 2026-06). Để trống để xóa.", { title: "Tháng của lô hàng", icon: "calendar", value: cur, placeholder: "2026-06", okText: "Lưu" });
  if (val === null) return; // hủy
  const v = val.trim();
  if (v && !/^\d{4}-\d{2}$/.test(v)) { showToast("Sai định dạng! Dùng YYYY-MM, ví dụ 2026-06"); return; }
  updateDoc(doc(db,"shipments",shipId), { period: v || null }).then(() => {
    showToast(v ? "Đã gán tháng "+v : "Đã xóa tháng");
  });
};

// 4.0: bấm số Booking/AWB, TKHQ, tàu, cont, seal trên dòng lô = chép luôn, không mở chi tiết.
// Bôi đen chữ trên dòng cũng không mở chi tiết.
async function lhCopy(text) {
  try { await navigator.clipboard.writeText(text); }
  catch (e) { const t = document.createElement("textarea"); t.value = text; document.body.appendChild(t); t.select(); try { document.execCommand("copy"); } catch (e2) {} t.remove(); }
}
document.addEventListener("click", e => {
  const b = e.target.closest?.(".lh-rw .cp");
  if (b) {
    e.stopPropagation(); e.preventDefault();
    lhCopy(b.dataset.cp || b.textContent.trim());
    b.classList.add("ok"); clearTimeout(b._t); b._t = setTimeout(() => b.classList.remove("ok"), 1200);
    showToast(`Đã chép: ${b.dataset.cp || b.textContent.trim()}`);
    return;
  }
  const rw = e.target.closest?.(".lh-rw");
  if (rw) { const sel = String(window.getSelection?.() || ""); if (sel.trim() && rw.contains(window.getSelection().anchorNode)) { e.stopPropagation(); } }
}, true);
window.toggleCard = function(id) {
  const detail = document.getElementById("detail-"+id);
  if (!detail) return;
  const open = !detail.classList.contains("open");
  detail.classList.toggle("open", open);
  document.getElementById("cv-"+id)?.classList.toggle("open", open);
  const card = document.getElementById("card-"+id);
  card?.classList.toggle("open", open);
  card?.querySelector(".lh-rw")?.setAttribute("aria-expanded", String(open));
  if (!open) {   // thu gọn từ nút cuối chi tiết → đưa dòng lô về tầm nhìn
    const r = card?.getBoundingClientRect();
    if (r && r.top < 60) card.scrollIntoView({ block: "start", behavior: "smooth" });
  }
};

window.ckToggle = async function(shipId, stepId, state, skippable) {
  let next;
  if (state==="pending") next="done";
  else if (state==="done" && skippable) next="skip";
  else if (state==="done") next="pending";
  else next="pending";
  const s = allShipments.find(x=>x.id===shipId);
  const ck = (s && s.checklist) || {};

  // Bước 8 (Tờ khai hải quan) chỉ tick được khi bước 6 (Tạo định mức) đã xong
  if (stepId === 8 && next === "done" && ck[6] !== "done") {
    showToast("Chưa xong bước 6 (Tạo định mức) — không thể đánh dấu Tờ khai hải quan.");
    return;
  }
  // Đã khai tờ khai rồi thì không được gỡ bước 6 nữa
  if (stepId === 6 && next !== "done" && ck[8] === "done") {
    showToast("Lô đã khai tờ khai — không gỡ được bước Tạo định mức.");
    return;
  }
  if (stepId === 8 && next === "done" && !(s && s.tkhq)) {
    if (!await uiConfirm("Lô này chưa có Số TKHQ. Vẫn đánh dấu hoàn thành bước Tờ khai hải quan?", { title: "Chưa có Số TKHQ", okText: "Vẫn đánh dấu" })) return;
  }
  await saveGuard(updateDoc(doc(db,"shipments",shipId), { [`checklist.${stepId}`]: next }));
};

// ====== SỬA ĐƠN HÀNG BẰNG HANDSONTABLE ======
// 4.0: dòng tổng dưới bảng Chỉnh sửa đơn hàng + Ctrl+S lưu
let editChanged = new Set();
let editHs = null;   // đã bấm "Xếp theo HS code": Map HS → số nhóm (tô màu cột HS)
function renderEditTotals() {
  const el = document.getElementById("edit-orders-total");
  if (!el || !editHot) return;
  const rows = editHot.getSourceData().filter(r => String(r.items ?? "").trim() || String(r.customer ?? "").trim());
  const sum = k => rows.reduce((a, r) => a + (parseFloat(r[k]) || 0), 0);
  const money = rows.reduce((a, r) => a + (parseFloat(r.qty) || 0) * (parseFloat(r.unitPrice) || 0), 0);
  const f = (n, d = 2) => (Math.round(n * 10 ** d) / 10 ** d).toLocaleString("en-US");
  el.innerHTML = `<b>Tổng ${rows.length} đơn</b><span>Tiền GC <b>${f(money)}</b> USD</span><span>PCS <b>${f(sum("qty"),0)}</b></span><span>CTNs <b>${f(sum("ctns"),0)}</b></span><span>Kgs <b>${f(sum("kgTotal"))}</b></span><span>CBM <b>${f(sum("cbm"),3)}</b></span>`;
}
document.addEventListener("keydown", e => {
  if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== "s") return;
  if (!document.getElementById("modal-edit-orders").classList.contains("open")) return;
  e.preventDefault(); e.stopPropagation();
  if (editHot && editHot.getActiveEditor && editHot.getActiveEditor()?.isOpened?.()) editHot.getActiveEditor().finishEditing();
  document.getElementById("btn-save-edit-orders").click();
}, true);
window.openEditOrders = function(shipId) {
  editShipId = shipId;
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;
  document.getElementById("edit-orders-title").textContent = "Chỉnh sửa đơn hàng";
  const eoCust = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(", ");
  document.getElementById("edit-orders-sub").textContent = [eoCust, fullPort(s.port), s.container||"?", s.invoiceNo ? "INV " + s.invoiceNo : ""].filter(Boolean).join(" · ");
  const pr0 = perms();
  const allowCols = pr0.editCols === "all" ? null : (Array.isArray(pr0.editCols) ? pr0.editCols : []);
  document.getElementById("edit-orders-role").innerHTML = allowCols === null
    ? `<i class="ti ti-lock-open"></i> Sửa được tất cả cột (trừ cột tự tính).`
    : allowCols.length
      ? `<i class="ti ti-lock"></i> Vai trò của bạn chỉ sửa được: <b>${EDIT_COLS.filter(c => allowCols.includes(c.data)).map(c => c.title).join(", ")}</b>. Cột khác đã khóa.`
      : `<i class="ti ti-lock"></i> Vai trò của bạn chỉ được xem, mọi cột đã khóa.`;
  editChanged = new Set();
  editHs = null;
  document.getElementById("edit-orders-hs").hidden = true;
  document.getElementById("btn-sort-hs").style.display = allowCols === null ? "" : "none";
  openModal("modal-edit-orders");

  setTimeout(() => {
    const cont = document.getElementById("hot-edit");
    if (editHot) { editHot.destroy(); editHot = null; }
    const data = (s.orders||[]).map((o, i) => ({...o, _i: i}));   // _i: vị trí cũ, không lưu lên hệ thống
    while (data.length < 5) data.push({});
    editHot = new Handsontable(cont, {
      data,
      columns: EDIT_COLS.map(c => ({ ...c, width: Math.round(c.width * 1.12) })),
      colHeaders: EDIT_COLS.map(c=>c.title),
      rowHeaders: true,
      height: 440,
      rowHeights: 26,
      width: "100%",
      stretchH: "none",
      minSpareRows: 3,
      contextMenu: true,
      licenseKey: "non-commercial-and-evaluation",
      beforePaste: attachPasteCleaner(EDIT_COLS),
      cells: (row, col) => {
        const cp = EDIT_COLS[col];
        if (cp && cp.readOnly) return { className: "ht-readonly-cell", readOnly: true };
        if (cp && editChanged.has(row + "|" + cp.data)) return { className: "u4-chg" };
        if (cp && cp.data === "hsCode" && editHs) {
          const g = editHs.get(String(editHot?.getSourceDataAtRow(row)?.hsCode || ""));
          if (g !== undefined) return { className: "hs-g" + g % 7 };
        }
        // Khóa cột theo vai trò: admin (editCols="all") sửa hết; vai trò khác chỉ sửa cột được phép
        const pr = perms();
        if (pr.editCols !== "all") {
          const allow = Array.isArray(pr.editCols) ? pr.editCols : [];
          if (!cp || !allow.includes(cp.data)) return { className: "ht-readonly-cell", readOnly: true };
        }
        return {};
      },
      afterChange: (changes, source) => {
        if (source === "loadData" || !changes) return;
        const d = editHot.getSourceData();
        changes.forEach(([r, prop, ov, nv]) => { if (d[r]) computeRow(d[r]); if (String(ov ?? "") !== String(nv ?? "")) editChanged.add(r + "|" + prop); });
        editHot.render();
        renderEditTotals();
      },
      afterCreateRow: () => renderEditTotals(),
      afterRemoveRow: () => renderEditTotals(),
    });
    editHot.updateSettings({ height: Math.min(440, 34 + 26 * editHot.countRows()) });
    renderEditTotals();
  }, 50);
};

document.getElementById("btn-add-edit-row").addEventListener("click", () => {
  if (editHot) editHot.alter("insert_row_below", editHot.countRows()-1);
});

// Xếp theo HS code: gộp dòng cùng HS như Draft CO. Chỉ đổi trên bảng, bấm Lưu mới ghi.
const isOrderRow = r => (r.items||"").toString().trim() || (r.customer||"").toString().trim();
async function readDeclLines(shipId) {
  const d = await getDoc(doc(db, "declarations", shipId));
  return d.exists() ? (d.data().lines || []) : null;
}
document.getElementById("btn-sort-hs").addEventListener("click", async () => {
  const s = allShipments.find(x => x.id === editShipId);
  if (!editHot || !s) return;
  const hot = editHot, id = editShipId;
  if (hot.getActiveEditor()?.isOpened?.()) hot.getActiveEditor().finishEditing();
  const src = hot.getSourceData();
  const rows = src.filter(isOrderRow);
  const groups = coGroupByHsCode(rows);
  const noHs = rows.filter(r => !String(r.hsCode || "").trim()).length;
  if (!rows.length || noHs === rows.length) { showToast("Lô chưa có HS code nào để xếp."); return; }
  const sorted = groups.flatMap(g => g.lines);
  if (sorted.every((r, i) => r === rows[i])) { showToast("Lô đã đúng thứ tự HS code, không cần xếp lại."); return; }

  let decl = null;
  try { decl = await readDeclLines(id); }
  catch (e) { showToast("Chưa đọc được Định mức của lô, thử lại sau."); return; }
  if (hot !== editHot) return;   // đã đóng hoặc mở lô khác trong lúc tải
  const m = decl ? remapDecl(s.orders || [], sorted, decl) : null;
  if (m && m.mixed.length) {
    const nm = o => o.items || o.index || o.contract || "?";
    const list = m.mixed.slice(0, 4).map(x => `Mã ${x.code}:\n` + x.hs.map(h => `• HS ${h.hs}: ${h.rows.slice(0, 5).map(nm).join(", ")}${h.rows.length > 5 ? ` và ${h.rows.length - 5} dòng khác` : ""}`).join("\n")).join("\n\n");
    await uiAlert(`Mỗi mã khai báo chỉ ứng với 1 HS code, nhưng lô này có mã đang nằm ở nhiều HS code:\n\n${list}\n\nSửa HS code trong bảng này, hoặc điền đúng mã ở trang Định mức, rồi xếp lại.`, { title: "Chưa xếp được: mã khai báo lệch HS code", tone: "amber" });
    return;
  }
  if (m && m.bad.length) {
    await uiAlert(`Nếu xếp lại, các dòng sau sẽ nhận sai mã khai báo ở trang Định mức:\n\n${m.bad.slice(0, 8).map(o => "• " + [o.contract, o.index, o.items].filter(Boolean).join(" · ")).join("\n")}\n\nVào trang Định mức điền mã cho các dòng này trước, rồi xếp lại.`, { title: "Chưa xếp được", tone: "amber" });
    return;
  }
  if (m && m.codes && (s.checklist || {})[8] === "done"
    && !await uiConfirm("Lô này đã khai tờ khai. Xếp lại sẽ đổi thứ tự dòng trên các INV xuất lại sau này, có thể khác bản đã nộp hải quan. Mã và giá khai báo không đổi.", { title: "Lô đã khai tờ khai, vẫn xếp?", okText: "Vẫn xếp" })) return;
  if (hot !== editHot) return;

  const chg = new Map();   // ô đang tô "vừa sửa" đi theo đúng dòng
  editChanged.forEach(k => { const i = k.indexOf("|"), r = src[+k.slice(0, i)]; if (r) chg.set(r, [...(chg.get(r) || []), k.slice(i + 1)]); });
  const rest = src.filter(r => !isOrderRow(r));
  const next = [...sorted, ...rest];
  editChanged = new Set();
  next.forEach((r, i) => (chg.get(r) || []).forEach(p => editChanged.add(i + "|" + p)));
  editHs = new Map(groups.filter(g => String(g.hsCode).trim()).map((g, i) => [String(g.hsCode), i]));
  hot.loadData(next);
  hot.clearUndo?.();   // Ctrl+Z cũ nhớ theo số dòng, giữ lại sẽ sửa nhầm dòng
  hot.scrollViewportTo(0, EDIT_COLS.length - 1);   // cuộn tới cột HS CODE để thấy ngay kết quả
  renderEditTotals();
  document.getElementById("modal-edit-orders").dataset.dirty = "1";
  const box = document.getElementById("edit-orders-hs");
  box.innerHTML = `<i class="ti ti-circle-check"></i><span><b>Đã xếp ${rows.length} dòng thành ${editHs.size} nhóm HS code, chưa lưu.</b>`
    + (noHs ? ` ${noHs} dòng chưa có HS code.` : "")
    + (m && m.codes ? ` ${m.codes} mã khai báo ở Định mức sẽ đi theo đúng dòng.` : "")
 + `</span>`;
  box.hidden = false;
});

document.getElementById("btn-save-edit-orders").addEventListener("click", async () => {
  if (!editHot || !editShipId) return;
  if (!await uiConfirm("Lưu tất cả thay đổi trong bảng?", { title: "Lưu thay đổi?", icon: "device-floppy", tone: "blue", okText: "Lưu" })) return;
  const rowsNow = editHot.getSourceData().filter(isOrderRow);
  const data = rowsNow
    .map(o => computeRow({
      pod:o.pod||"", customer:o.customer||"", contract:o.contract||"", index:o.index||"",
      items:o.items||"", qty:parseFloat(o.qty)||0, ctns:parseFloat(o.ctns)||0,
      kgPerCtn:parseFloat(o.kgPerCtn)||0, kgTotal:parseFloat(o.kgTotal)||0,
      dimension:o.dimension||"", cbm:parseFloat(o.cbm)||0,
      tareCtn:parseFloat(o.tareCtn)||0,
      unitPrice:parseFloat(o.unitPrice)||0,
      hsCode:o.hsCode||"", coForm:o.coForm||"", note:o.note||"",
      stuffingDate:o.stuffingDate||"", etd:o.etd||"",
    }));
  const saveOrders = async () => {
    const ref = doc(db,"shipments",editShipId);
    const decl = editHs ? await readDeclLines(editShipId) : null;
    if (!decl) return updateDoc(ref, { orders: data });
    // Đã xếp lại: ghi thứ tự mới và mã khai báo cùng một lần, không để lệch nhau
    const old = allShipments.find(x => x.id === editShipId)?.orders || [];
    const m = remapDecl(old, rowsNow, decl);
    if (m.bad.length) throw new Error("declarations: mã khai báo vừa thay đổi");
    const b = writeBatch(db);
    b.update(ref, { orders: data });
    b.update(doc(db,"declarations",editShipId), { lines: m.lines });
    return b.commit();
  };
  if (!await saveGuard(saveOrders())) return;
  closeModal("modal-edit-orders");
  showToast(`Đã lưu ${data.length} đơn hàng!`);
});

// ====== 4.1: FORWARDER CỦA LÔ + ƯỚC TÍNH CHI PHÍ (dùng trong cửa sổ Sửa lô) ======
let editShipFormOf = null;
async function loadTariffData() {
  const [f, c] = await Promise.all([getDocs(collection(db,"forwarders")), getDoc(doc(db,"settings","payment"))]);
  return {
    fwds: f.docs.map(d => ({ ...d.data(), id: d.id })).sort((a,b) => String(a.name||"").localeCompare(String(b.name||""))),
    cfg: c.exists() ? c.data() : {},
  };
}
function drawShipEstimate(s, e) {
  const nf = n => Math.round(n).toLocaleString("en-US");
  const row = (ok, label, text) => `<div class="${ok?"":"no"}"><i class="ti ti-${ok?"circle-check":"alert-triangle"}"></i><span>${label}</span><b>${lhEsc(text)}</b></div>`;
  const sel = document.getElementById("es-fwd"), n = e.linked.length;
  sel.classList.toggle("uc-need", !s.forwarderId && !e.skip);
  document.getElementById("es-fwd-hint").textContent = e.skip ? "Hàng chuyển phát không cần chọn forwarder."
    : n > 1 ? `Khách này liên kết ${n} forwarder (${e.linked.map(f=>f.name).join(", ")}), web không tự đoán.`
    : n === 1 ? "Tự điền vì khách chỉ có 1 forwarder. Sửa được. SI dùng chung ô này."
    : "Khách này chưa liên kết forwarder nào. Chọn tay, hoặc liên kết ở trang Forwarder.";
  const box = document.getElementById("es-est");
  if (e.skip) {
    box.innerHTML = `<div class="uc-ck">${row(true, "Hình thức xuất", `${e.skip}, chuyển phát`)}</div><p style="margin:6px 0 10px"><span class="uc-skip">Không thanh toán</span></p>`;
    return;
  }
  const picked = s.forwarderId ? e.fwd : null;   // ô để trống = coi như chưa chọn
  const keys = Object.keys(e.mode.q || {});
  const missOf = k => (e.miss || []).filter(x => x.kind === k).map(x => x.text);
  const noTariff = picked ? missOf("fee") : [], other = missOf("data");
  box.innerHTML = `<div class="uc-ck">
      ${row(!e.mode.why, "Hình thức xuất", e.mode.why || modeText(e.mode.q))}
      ${row(!!picked, "Forwarder", picked ? picked.name : "Chưa chọn")}
      ${row(picked && keys.length && e.date && !noTariff.length, "Biểu phí", noTariff.length ? noTariff.join(". ") : picked && keys.length && e.date ? `${picked.name} · ${keys.join(" + ")} · từ ${dmyOf(e.from)}` : "Chưa xác định được bảng phí")}
      ${other.map(w => row(false, "Dữ liệu", w)).join("")}
    </div>` + (e.whys || !picked
    ? `<p style="margin:6px 0 10px"><span class="uc-mis"><i class="ti ti-alert-triangle"></i>Chưa tính được</span></p>`
    : `<div class="uc-ls">${e.lines.map(l => `<div class="uc-ln"><span>${lhEsc(l.name)}${keys.length>1 && l.by==="cont" ? " " + l.k : ""}</span><small>${l.n} ${UNIT_WORD[l.by]} × ${l.cur==="USD" ? usdText(l.net) + " USD" : nf(l.net)}</small><b>${nf(l.amount)}</b></div>`).join("")}
        <div class="uc-ln t"><span>Tổng đã có VAT ${e.vat}%</span><b>${nf(e.total)} đ</b></div></div>`);
}

// ====== SỬA THÔNG TIN LÔ ======
window.openEditShipment = function(id) {
  const s = allShipments.find(x=>x.id===id);
  if (!s) return;
  const esCust = [...new Set((s.orders||[]).map(o => (o.customer||"").trim()).filter(Boolean))].join(", ");
  const esSub = document.getElementById("edit-shipment-sub");
  if (esSub) esSub.textContent = [esCust, s.port, s.invoiceNo ? "INV " + s.invoiceNo : ""].filter(Boolean).join(" · ");
  const esAir = /AIR/i.test(s.container||"");
  const esToken = editShipFormOf = {};   // mỗi lần mở 1 dấu riêng: dữ liệu tải chậm không đổ nhầm sang lô khác
  document.getElementById("edit-shipment-body").innerHTML = `
    <form id="form-edit-ship">
      <div class="u4-sec"><h3><i class="ti ti-calendar-event"></i> Lịch trình</h3>
        <div class="u4-g2">
          <div class="form-group"><label class="form-label" for="es-stuffing">Ngày đóng hàng</label><input type="date" class="form-input" id="es-stuffing" value="${s.stuffingDate||""}"></div>
          <div class="form-group"><label class="form-label" for="es-etd">ETD (tàu đi) <b class="rq">*</b></label><input type="date" class="form-input" id="es-etd" value="${s.etd||""}" required></div>
        </div>
        <div class="u4-g3">
          <div class="form-group"><label class="form-label" for="es-cycut">Ngày cắt máng</label><input type="date" class="form-input" id="es-cycut" value="${s.cyCut||""}"></div>
          <div class="form-group"><label class="form-label" for="es-cycut-time">Giờ cắt máng</label><input type="time" class="form-input" id="es-cycut-time" value="${s.cyCutTime||""}"></div>
          <div class="form-group"><label class="form-label" for="es-eta">ETA (tàu đến)</label><input type="date" class="form-input" id="es-eta" value="${s.eta||""}"></div>
        </div>
      </div>
      <div class="u4-sec"><h3><i class="ti ti-ship"></i> Vận chuyển</h3>
        <div class="u4-g2">
          <div class="form-group"><label class="form-label" for="es-port">Cảng đến (POD)</label><input class="form-input" id="es-port" value="${s.port||""}"></div>
          <div class="form-group"><label class="form-label" for="es-container">Phương thức vận chuyển</label><input class="form-input" id="es-container" value="${s.container||""}" placeholder="20F*1, 40HC*2, AIR, LCL, KNQ..." oninput="window._refreshFclLock&&window._refreshFclLock()">
            <div class="u4-qk" id="es-qk">${["20F*1","40F*1","40HC*1","LCL","AIR","KNQ"].map(v=>`<button type="button" data-v="${v}">${v}</button>`).join("")}</div></div>
        </div>
        <div class="u4-g2">
          <div class="form-group"><label class="form-label" for="es-vessel">Tên tàu / Hãng bay</label><input class="form-input" id="es-vessel" value="${s.vessel||""}"></div>
          <div class="form-group"><label class="form-label" for="es-booking" id="es-booking-lb">${esAir ? "Số AWB" : "Số Booking"}</label><input class="form-input" id="es-booking" value="${s.booking||""}" placeholder="SITSGYKW506862"></div>
        </div>
        <div class="form-group"><label class="form-label" for="es-fwd">Forwarder</label>
          <select class="form-select" id="es-fwd" disabled><option value="">Đang tải...</option></select>
          <div class="field-hint" id="es-fwd-hint"></div></div>
      </div>
      <div class="u4-sec"><h3><i class="ti ti-calculator"></i> Ước tính chi phí forwarder</h3>
        <div id="es-est"></div>
      </div>
      <div class="u4-sec"><h3><i class="ti ti-container"></i> Container <small id="es-cont-cnt"></small></h3>
        <div id="es-cont-note" class="u4-lock" style="display:none"><i class="ti ti-lock"></i> Phương thức này không dùng container, danh sách đã khóa.</div>
        <div id="es-cont-list"></div>
        <button type="button" class="btn btn-sm" id="es-add-cont" style="margin:0 0 12px"><i class="ti ti-plus"></i> Thêm container</button>
      </div>
      <div class="u4-sec"><h3><i class="ti ti-file-invoice"></i> Hóa đơn và tờ khai</h3>
        <div class="u4-r25">
          <div class="form-group"><label class="form-label" for="es-period">Lô thuộc tháng</label>
            <div class="u4-mon"><button type="button" id="es-period-prev" aria-label="Tháng trước"><i class="ti ti-chevron-left"></i></button><input type="month" class="form-input" id="es-period" value="${s.period||""}"><button type="button" id="es-period-next" aria-label="Tháng sau"><i class="ti ti-chevron-right"></i></button></div></div>
          <div class="form-group"><label class="form-label" for="es-tkhq">Số TKHQ (tờ khai hải quan)</label>
            <input class="form-input" id="es-tkhq" value="${s.tkhq||""}" placeholder="VD: 308730154260" maxlength="12" inputmode="numeric">
            <div class="field-hint" id="es-tkhq-hint"></div></div>
        </div>
        <div class="u4-r25">
          <div class="form-group"><label class="form-label" for="es-invoice">Số hóa đơn (Invoice No.)</label><input class="form-input" id="es-invoice" value="${s.invoiceNo||""}" placeholder="862/26 -NPT"></div>
          <div class="form-group"><label class="form-label" for="es-invdate">Ngày hóa đơn</label><input type="date" class="form-input" id="es-invdate" value="${s.invoiceDate||""}"></div>
        </div>
      </div>
      <div class="form-footer">
        <span class="u4-kb">Ctrl+Enter: Lưu · Esc: Đóng</span>
        <button type="button" class="btn" onclick="closeModalById('modal-edit-shipment')">Hủy</button>
        <button type="submit" class="btn btn-primary"><i class="ti ti-check"></i> Lưu</button>
      </div>
    </form>`;
  // 4.0: nút nhanh phương thức, đổi nhãn Booking ↔ AWB, ‹ › tháng
  const esCtEl = document.getElementById("es-container");
  const esBkLb = () => { document.getElementById("es-booking-lb").textContent = /AIR/i.test(esCtEl.value) ? "Số AWB" : "Số Booking"; };
  esCtEl.addEventListener("input", esBkLb);
  document.getElementById("es-qk").addEventListener("click", e => {
    const b = e.target.closest("button[data-v]"); if (!b) return;
    esCtEl.value = b.dataset.v; esCtEl.dispatchEvent(new Event("input", { bubbles:true })); esCtEl.focus();
  });
  const esPer = document.getElementById("es-period");
  const esShiftPer = d => {
    let v = esPer.value;
    if (!/^\d{4}-\d{2}$/.test(v)) { const t = new Date(); v = `${t.getFullYear()}-${String(t.getMonth()+1).padStart(2,"0")}`; d = 0; }
    let [y, m] = v.split("-").map(Number); m += d;
    if (m < 1) { m = 12; y--; } if (m > 12) { m = 1; y++; }
    esPer.value = `${y}-${String(m).padStart(2,"0")}`;
    esPer.dispatchEvent(new Event("input", { bubbles:true })); esPer.dispatchEvent(new Event("change", { bubbles:true }));
  };
  document.getElementById("es-period-prev").addEventListener("click", () => esShiftPer(-1));
  document.getElementById("es-period-next").addEventListener("click", () => esShiftPer(1));
  document.getElementById("form-edit-ship").addEventListener("submit", async e => {
    e.preventDefault();
    if (!await uiConfirm("Lưu các thay đổi của lô hàng này?", { title: "Lưu thay đổi?", icon: "device-floppy", tone: "blue", okText: "Lưu" })) return;
    const tkhqVal = document.getElementById("es-tkhq").value.trim();
    if (tkhqVal && !/^3\d{11}$/.test(tkhqVal)) {
      if (!await uiConfirm(`Số TKHQ "${tkhqVal}" không đúng định dạng (12 chữ số, bắt đầu bằng 3).`, { title: "Số TKHQ chưa đúng", okText: "Vẫn lưu" })) return;
    }
    const etdVal = document.getElementById("es-etd").value;
    // Thu thập danh sách container
    const containers = [];
    let contError = "";
    document.querySelectorAll("#es-cont-list .es-cont-row").forEach(row => {
      const type = row.querySelector(".ec-type").value;
      const no   = normContNo(row.querySelector(".ec-no").value);
      const seal = row.querySelector(".ec-seal").value.trim();
      const tare = parseFloat(row.querySelector(".ec-tare").value) || 0;
      const gw   = parseFloat(row.querySelector(".ec-gw").value) || 0;
      const ctns = parseFloat(row.querySelector(".ec-ctns").value) || 0;
      const nw   = parseFloat(row.querySelector(".ec-nw").value) || 0;
      const cbm  = parseFloat(row.querySelector(".ec-cbm").value) || 0;
      // Quy tắc số cont: 4 chữ cái + 7 chữ số (vd ABCD1234567)
      if (no && !/^[A-Z]{4}[0-9]{7}$/.test(no)) contError = no;
      if (no || seal) containers.push({ type, no, seal, tare, gw, ctns, nw, cbm });
    });
    if (contError) {
      await uiAlert(`Số cont "${contError}" không đúng quy tắc. Đúng phải là 4 chữ cái + 7 chữ số (ví dụ: ABCD1234567). Vui lòng kiểm tra lại số cont.`, { title: "Số cont sai quy tắc" });
      return;
    }
    await updateDoc(doc(db,"shipments",id), {
      stuffingDate: document.getElementById("es-stuffing").value||null,
      shipDate: etdVal,
      etd: etdVal||null,
      port: document.getElementById("es-port").value.trim().toUpperCase(),
      container: document.getElementById("es-container").value.trim(),
      vessel: document.getElementById("es-vessel").value.trim()||null,
      cyCut: document.getElementById("es-cycut").value||null,
      cyCutTime: document.getElementById("es-cycut-time").value||null,
      eta: document.getElementById("es-eta").value||null,
      booking: document.getElementById("es-booking").value.trim()||null,
      containers: containers,
      period: document.getElementById("es-period").value||null,
      invoiceNo: document.getElementById("es-invoice").value.trim()||null,
      invoiceDate: document.getElementById("es-invdate").value||null,
      tkhq: document.getElementById("es-tkhq").value.trim()||null,
      // 4.1: chưa tải xong danh sách forwarder thì không đụng tới
      ...(esFwds ? { forwarderId: document.getElementById("es-fwd").value||null } : {}),
    });
    closeModal("modal-edit-shipment");
    showToast("Đã cập nhật lô hàng!");
  });

  // 4.1: chọn forwarder + kiểm tra liên kết + ước tính (tính lại ngay khi đổi ô liên quan)
  let esFwds = null, esCfg = {};
  const esEstimate = () => {
    if (!esFwds || !document.getElementById("es-fwd")) return;
    const v = x => document.getElementById(x).value.trim();
    // si: null để ô đang chọn trống thì không lấy lại forwarder cũ của SI
    const cur = { ...s, si: null, container: v("es-container"), stuffingDate: v("es-stuffing"), etd: v("es-etd"), forwarderId: v("es-fwd") };
    drawShipEstimate(cur, estimate(cur, esFwds, esCfg));
  };
  loadTariffData().then(d => {
    const sel = document.getElementById("es-fwd");
    if (!sel || !sel.isConnected || editShipFormOf !== esToken) return;
    esFwds = d.fwds; esCfg = d.cfg;
    const w = forwarderOf(s, esFwds), lk = new Set(w.linked.map(f => f.id));
    sel.innerHTML = `<option value="">— Chọn forwarder —</option>` + esFwds.map(f =>
      `<option value="${f.id}">${lhEsc(f.name)}${lk.has(f.id) ? " (đã liên kết với khách)" : ""}</option>`).join("");
    sel.value = w.fwd ? w.fwd.id : "";
    sel.disabled = false;
    esEstimate();
  }).catch(err => {
    const h = document.getElementById("es-fwd-hint");
    if (h && editShipFormOf === esToken) h.textContent = "Không tải được forwarder: " + (err.message || err);
  });
  ["es-container","es-stuffing","es-etd","es-fwd"].forEach(x => {
    ["input","change"].forEach(t => document.getElementById(x).addEventListener(t, esEstimate));
  });

  // 3.2b: cảnh báo Số TKHQ ngay khi gõ (chỉ cảnh báo, vẫn cho lưu)
  const tkhqEl = document.getElementById("es-tkhq");
  const tkhqHintEl = document.getElementById("es-tkhq-hint");
  const refreshTkhqHint = () => {
    const v = tkhqEl.value.trim();
    let msg = "", cls = "";
    if (v) {
      if (/^3\d{11}$/.test(v)) { msg = "Đúng định dạng"; cls = "ok"; }
      else if (/\D/.test(v)) { msg = "Chỉ được gồm chữ số (12 số, bắt đầu bằng 3). Vẫn lưu được."; cls = "warn"; }
      else if (v.length !== 12) { msg = `Mới có ${v.length} số, cần đủ 12 số và bắt đầu bằng 3. Vẫn lưu được.`; cls = "warn"; }
      else { msg = "Số TKHQ phải bắt đầu bằng 3. Vẫn lưu được."; cls = "warn"; }
    }
    tkhqEl.classList.toggle("fi-warn", cls === "warn");
    tkhqHintEl.className = "field-hint" + (cls ? " " + cls : "");
    tkhqHintEl.innerHTML = msg ? `<i class="ti ti-${cls==="ok"?"circle-check":"alert-triangle"}"></i> ${msg}` : "";
  };
  tkhqEl.addEventListener("input", refreshTkhqHint);
  refreshTkhqHint();

  // Khởi tạo danh sách container
  const contListEl = document.getElementById("es-cont-list");
  const contNoteEl = document.getElementById("es-cont-note");
  const addContBtn = document.getElementById("es-add-cont");

  // FCL = có 20F/40F (hoặc bất kỳ thứ gì không phải AIR/LCL/KNQ/CPN). Trống cũng coi như FCL.
  function isFclMethod() {
    const v = (document.getElementById("es-container").value || "").toUpperCase();
    return !/AIR|LCL|KNQ|CPN/.test(v);
  }
  function refreshGwState() {
    const fcl = isFclMethod();
    const rows = contListEl.querySelectorAll(".es-cont-row");
    const multi = rows.length > 1;
    rows.forEach(r => {
      const gw = r.querySelector(".ec-gw");
      const on = fcl && multi;
      gw.disabled = !on;
      gw.placeholder = !fcl ? "" : (multi ? "G.W cont" : "= tổng lô");
      gw.style.opacity = on ? "1" : "0.45";
    });
  }
  window._refreshFclLock = function() {
    const fcl = isFclMethod();
    contListEl.style.opacity = fcl ? "1" : "0.45";
    contListEl.querySelectorAll("input,select,button").forEach(el => { el.disabled = !fcl; });
    addContBtn.disabled = !fcl;
    addContBtn.style.opacity = fcl ? "1" : "0.45";
    if (contNoteEl) contNoteEl.style.display = fcl ? "none" : "flex";
    if (fcl) refreshGwState();
  };
  // Dải kiểm tra khớp tổng lô (chỉ hiện khi từ 2 cont)
  window._refreshContSum = function() {
    const rows = [...contListEl.querySelectorAll(".es-cont-row")];
    let bar = document.getElementById("es-cont-sum");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "es-cont-sum";

      contListEl.parentNode.insertBefore(bar, contListEl.nextSibling);
    }
    // Đánh số CONT 1, CONT 2... và bật/tắt tầng chi tiết
    const multi = rows.length >= 2;
    const cntEl = document.getElementById("es-cont-cnt");
    if (cntEl) cntEl.textContent = rows.length ? `${rows.length} cont` : "";
    rows.forEach((r,i) => {
      const b = r.querySelector(".ec-badge");
      if (b) b.textContent = multi ? `CONT ${i+1}` : "CONT";
      const d = r.querySelector(".ec-detail");
      if (d) d.style.display = multi ? "grid" : "none";
    });
    if (!multi) { bar.style.display = "none"; return; }
    bar.style.display = "block";

    const num = (r,cls) => parseFloat(r.querySelector(cls)?.value) || 0;
    const sum = cls => rows.reduce((a,r)=>a+num(r,cls), 0);
    const tCtns = totalCtnsShip(s), tGw = totalGW(s), tCbm = totalCBM(s);
    const sCtns = sum(".ec-ctns"), sGw = sum(".ec-gw"), sCbm = sum(".ec-cbm");
    const r2 = v => Math.round(v*100)/100;
    const bad = [];
    if (r2(sCtns) !== r2(tCtns)) bad.push(`carton <b>${r2(sCtns).toLocaleString()}</b>/${r2(tCtns).toLocaleString()}`);
    if (r2(sGw)   !== r2(tGw))   bad.push(`G.W <b>${r2(sGw).toLocaleString()}</b>/${r2(tGw).toLocaleString()}`);
    if (r2(sCbm)  !== r2(tCbm))  bad.push(`CBM <b>${r2(sCbm).toLocaleString()}</b>/${r2(tCbm).toLocaleString()}`);
    if (bad.length) {
      bar.style.background = "var(--todaybg)";
      bar.style.color = "var(--today)";
      bar.innerHTML = `⚠ Lệch so với tổng lô: ${bad.join(" · ")} — Kiểm tra lại trước khi lưu.`;
    } else {
      bar.style.background = "var(--soft)";
      bar.style.color = "var(--pri)";
      bar.innerHTML = `✓ Đã khớp tổng lô: ${r2(tCtns).toLocaleString()} ctns · ${r2(tGw).toLocaleString()} G.W · ${r2(tCbm).toLocaleString()} CBM`;
    }
  };

  function addContRow(c = {}) {
    const row = document.createElement("div");
    row.className = "es-cont-row";
    const f = (cls, lb, v, extra="") => `<div><label>${lb}</label><input class="form-input ${cls}" ${extra} value="${v ?? ""}"></div>`;
    row.innerHTML = `
      <div class="ec-r1">
        <span class="ec-badge">CONT</span>
        <div><label>Loại</label><select class="form-select ec-type">
            ${["20GP","40DC","40HC"].map(t=>`<option value="${t}" ${c.type===t?"selected":""}>${t}</option>`).join("")}
          </select></div>
        ${f("ec-no","Số cont",c.no||"")}
        ${f("ec-seal","Số seal",c.seal||"")}
        <div><label title="Trọng lượng vỏ container (kg), luôn cần nhập để xuất VGM đúng, kể cả lô chỉ có 1 container">Tare cont <i class="ti ti-info-circle"></i></label><input class="form-input ec-tare" type="number" step="any" value="${c.tare||""}" title="Trọng lượng vỏ container (kg) — luôn cần nhập để xuất VGM đúng, kể cả lô chỉ có 1 container"></div>
        <button type="button" class="ec-del" title="Xóa container này" aria-label="Xóa container này"><i class="ti ti-trash"></i></button>
      </div>
      <div class="field-hint ec-hint"></div>
      <div class="ec-detail" style="display:none">
        <span></span>
        ${f("ec-ctns","Số thùng",c.ctns||"",'type="number" step="any" title="Số carton đóng trong cont này"')}
        ${f("ec-nw","N.W",c.nw||"",'type="number" step="any" title="Net weight cont này"')}
        ${f("ec-gw","G.W",c.gw||"",'type="number" step="any" title="Gross weight cont này"')}
        ${f("ec-cbm","CBM",c.cbm||"",'type="number" step="any" title="Thể tích cont này"')}
        <span></span>
      </div>`;
    // 3.2b: số cont — rời ô thì tự viết hoa, bỏ khoảng trắng/gạch; sai quy tắc báo đỏ ngay dưới ô
    const noEl = row.querySelector(".ec-no"), sealEl = row.querySelector(".ec-seal");
    const hintEl = row.querySelector(".ec-hint");
    const refreshNoHint = (fixed) => {
      const v = normContNo(noEl.value);
      const err = v ? contNoError(v) : "";
      noEl.classList.toggle("fi-err", !!err);
      hintEl.className = "field-hint ec-hint" + (err ? " err" : fixed ? " ok" : "");
      hintEl.innerHTML = err ? `<i class="ti ti-alert-circle"></i> ${err}`
                       : fixed ? `<i class="ti ti-circle-check"></i> Đã tự sửa thành ${v}` : "";
    };
    noEl.addEventListener("blur", () => {
      const before = noEl.value, v = normContNo(before);
      noEl.value = v;
      refreshNoHint(v && before !== v && !contNoError(v));
    });
    noEl.addEventListener("input", () => { if (noEl.classList.contains("fi-err")) refreshNoHint(false); });
    sealEl.addEventListener("blur", () => { sealEl.value = sealEl.value.trim(); });
    if (noEl.value) refreshNoHint(false);
    // 3.3c: xóa dòng có Hoàn tác trong 6 giây (dòng được tháo ra, giữ nguyên số liệu để gắn lại)
    row.querySelector(".ec-del").addEventListener("click", () => {
      const label = normContNo(noEl.value) || "(chưa có số)";
      const ph = document.createElement("div");
      ph.className = "es-cont-undo";
      ph.innerHTML = `<div class="ecu-bar"><i class="ti ti-trash"></i><span>Đã xóa container <b></b></span>
        <button type="button" class="btn btn-sm ecu-btn"><i class="ti ti-arrow-back-up"></i> Hoàn tác</button></div>
        <div class="ecu-prog"><i></i></div>`;
      ph.querySelector("b").textContent = label;
      row.replaceWith(ph);
      ph.closest(".modal-backdrop")?.setAttribute("data-dirty", "1");
      window._refreshFclLock(); window._refreshContSum?.();
      const timer = setTimeout(() => ph.remove(), 6000);
      ph.querySelector(".ecu-btn").addEventListener("click", () => {
        clearTimeout(timer);
        ph.replaceWith(row);
        window._refreshFclLock(); window._refreshContSum?.();
      });
    });
    row.querySelectorAll(".ec-ctns,.ec-nw,.ec-gw,.ec-cbm").forEach(el =>
      el.addEventListener("input", () => window._refreshContSum?.()));
    contListEl.appendChild(row);
    window._refreshFclLock();
    window._refreshContSum?.();
  }
  // Nạp dữ liệu cũ: ưu tiên mảng containers, fallback contNo/sealNo cũ
  const existing = (s.containers && s.containers.length) ? s.containers
                 : (s.contNo||s.sealNo) ? [{type:"20GP", no:s.contNo||"", seal:s.sealNo||""}] : [];
  if (existing.length) existing.forEach(addContRow); else addContRow();
  window._refreshContSum?.();
  addContBtn.addEventListener("click", () => { if (isFclMethod()) { addContRow(); window._refreshContSum?.(); } });
  window._refreshFclLock();
  openModal("modal-edit-shipment");
};

// 3.2b: chuẩn hóa & kiểm tra số container (4 chữ cái + 7 chữ số)
function normContNo(v) {
  return String(v || "").toUpperCase().replace(/[\s\-._/]+/g, "");
}
function contNoError(v) {
  if (/^[A-Z]{4}[0-9]{7}$/.test(v)) return "";
  const m = v.match(/^([A-Z]{4})([0-9]+)$/);
  if (m) {
    const d = m[2].length - 7;
    return d < 0 ? `Thiếu ${-d} số. Đúng: 4 chữ + 7 số` : `Thừa ${d} số. Đúng: 4 chữ + 7 số`;
  }
  return "Sai quy tắc. Đúng: 4 chữ + 7 số (VD: ABCD1234567)";
}

window.deleteShipment = async function(id) {
  if (!await uiConfirm("Toàn bộ lô hàng sẽ bị xóa và không thể hoàn tác.", { title: "Xóa lô hàng này?", danger: true, okText: "Xóa lô hàng", okIcon: "trash" })) return;
  if (!await saveGuard(deleteDoc(doc(db,"shipments",id)))) return;
  showToast("Đã xóa lô hàng!");
};

// ====== EMAIL BOOKING ======
function fillEmailTemplate(tpl, vars) {
  return (tpl||"").replace(/\{(\w+)\}/g, (m,k) => (vars[k] !== undefined && vars[k] !== null) ? String(vars[k]) : "");
}

function cleanEmailHtml(html) {
  if (!html) return html;
  const tmp = document.createElement("div");
  tmp.innerHTML = html;

  tmp.querySelectorAll("*").forEach(node => {
    node.style.removeProperty("height");
    node.style.removeProperty("min-height");
    node.style.removeProperty("margin-top");
    node.style.removeProperty("margin-bottom");
    node.style.removeProperty("margin");
    node.style.removeProperty("padding-top");
    node.style.removeProperty("padding-bottom");
    if (node.getAttribute("style") === "") node.removeAttribute("style");
    if (node.tagName === "DIV" || node.tagName === "P" || node.tagName === "SPAN") node.removeAttribute("height");
  });

  function isEmptyBlock(node) {
    if (node.querySelector && node.querySelector("table, img")) return false;
    const text = node.textContent.replace(/\u00a0/g, " ").trim();
    return !text;
  }

  function collapseEmptyBlocks(parent) {
    let consecutiveEmpty = 0;
    Array.from(parent.children).forEach(node => {
      const tag = node.tagName;
      if (tag === "DIV" || tag === "P") {
        if (isEmptyBlock(node)) {
          consecutiveEmpty++;
          if (consecutiveEmpty > 1) { node.remove(); return; }
        } else {
          consecutiveEmpty = 0;
        }
      } else {
        consecutiveEmpty = 0;
      }
      collapseEmptyBlocks(node);
    });
  }
  collapseEmptyBlocks(tmp);

  let out = tmp.innerHTML;
  out = out.replace(/(<br\s*\/?>\s*){3,}/gi, "<br><br>");
  return out;
}
function setupRichEditor(el) {
  if (!el || el._richSetup) return;
  el._richSetup = true;
  try { document.execCommand("defaultParagraphSeparator", false, "br"); } catch(e){}
  el.addEventListener("paste", (e) => {
    e.preventDefault();
    const html = e.clipboardData && e.clipboardData.getData("text/html");
    const text = e.clipboardData && e.clipboardData.getData("text/plain");
    if (html) {
      document.execCommand("insertHTML", false, cleanEmailHtml(html));
    } else if (text) {
      document.execCommand("insertText", false, text);
    }
  });
}

function buildEmailTable1(s) {
  const orders = s.orders || [];
  if (!orders.length) return "";
  const etd = s.etd ? new Date(s.etd).toLocaleDateString("en-GB",{day:"2-digit",month:"2-digit"}) : "";
  const pod = fullPort(s.port);
  const cust = siCustomerName(s);
  const td = "border:1px solid #000;padding:4px 8px;line-height:1.3;margin:0";
  const rows = orders.map((o,i) => `<tr style="text-align:center">
    ${i===0 ? `<td style="${td};color:#1a56db;font-weight:bold" rowspan="${orders.length}">${etd}</td>
    <td style="${td}" rowspan="${orders.length}">${pod}</td>
    <td style="${td}" rowspan="${orders.length}">${cust}</td>` : ""}
    <td style="${td}">${o.contract||""}</td>
    <td style="${td}">${o.index||o.items||""}</td>
    <td style="${td}">${Math.round(parseFloat(o.qty)||0).toLocaleString()}</td>
    <td style="${td}">${Math.round(parseFloat(o.ctns)||0).toLocaleString()}</td>
    <td style="${td}">${Math.round(parseFloat(o.kgTotal)||0).toLocaleString()}</td>
    <td style="${td}">${(parseFloat(o.cbm)||0).toFixed(2)}</td>
  </tr>`).join("");
  const tQty = orders.reduce((a,o)=>a+(parseFloat(o.qty)||0),0);
  const tCtns= orders.reduce((a,o)=>a+(parseFloat(o.ctns)||0),0);
  const tKg  = orders.reduce((a,o)=>a+(parseFloat(o.kgTotal)||0),0);
  const tCbm = orders.reduce((a,o)=>a+(parseFloat(o.cbm)||0),0);
  return `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.3;font-family:Arial,Helvetica,sans-serif;margin:0">
    <tr style="text-align:center;font-weight:bold">
      <td style="${td};color:#1a56db">ETD</td>
      <td style="${td}">POD</td>
      <td style="${td}">Customer</td>
      <td style="${td}">ORDER</td>
      <td style="${td}">STYLE</td>
      <td style="${td}">Qty<br>(PCS)</td>
      <td style="${td}">Qty<br>(CTNs)</td>
      <td style="${td}">Qty<br>(Kgs)</td>
      <td style="${td}">CBM</td>
    </tr>
    ${rows}
    <tr style="text-align:center;font-weight:bold;color:#C0392B">
      <td style="${td}" colspan="5">${s.container||""}</td>
      <td style="${td}">${Math.round(tQty).toLocaleString()}</td>
      <td style="${td}">${Math.round(tCtns).toLocaleString()}</td>
      <td style="${td}">${Math.round(tKg).toLocaleString()}</td>
      <td style="${td}">${tCbm.toFixed(2)}</td>
    </tr>
  </table>`;
}

function buildEmailTable2(s) {
  const orders = s.orders || [];
  if (!orders.length) return "";
  const etd = s.etd ? new Date(s.etd).toLocaleDateString("en-GB",{day:"2-digit",month:"2-digit"}) : "";
  const pod = fullPort(s.port);
  const cust = siCustomerName(s);
  const td = "border:1px solid #000;padding:4px 8px;line-height:1.3;margin:0";
  const rows = orders.map((o,i) => `<tr style="text-align:center">
    ${i===0 ? `<td style="${td};color:#1a56db;font-weight:bold" rowspan="${orders.length}">${etd}</td>
    <td style="${td}" rowspan="${orders.length}">${pod}</td>
    <td style="${td}" rowspan="${orders.length}">${cust}</td>` : ""}
    <td style="${td}">${o.contract||""}</td>
    <td style="${td}">${o.index||o.items||""}</td>
    <td style="${td}">${Math.round(parseFloat(o.qty)||0).toLocaleString()}</td>
    <td style="${td}">${o.hsCode||""}</td>
    <td style="${td}">${o.coForm||""}</td>
  </tr>`).join("");
  const tQty = orders.reduce((a,o)=>a+(parseFloat(o.qty)||0),0);
  return `<table cellpadding="0" cellspacing="0" style="width:100%;border-collapse:collapse;font-size:13px;line-height:1.3;font-family:Arial,Helvetica,sans-serif;margin:0">
    <tr style="text-align:center;font-weight:bold">
      <td style="${td};color:#1a56db">ETD</td>
      <td style="${td}">POD</td>
      <td style="${td}">Customer</td>
      <td style="${td}">Contract</td>
      <td style="${td}">Items</td>
      <td style="${td}">Qty<br>(PCS)</td>
      <td style="${td};background:#FFFF00">HS CODE</td>
      <td style="${td};background:#C6E0B4">C/O FORM<br>(RCEP or AJ)</td>
    </tr>
    ${rows}
    <tr style="text-align:center;font-weight:bold;color:#C0392B">
      <td style="${td}" colspan="5">${s.container||""}</td>
      <td style="${td}">${Math.round(tQty).toLocaleString()}</td>
      <td style="${td}"></td>
      <td style="${td}"></td>
    </tr>
  </table>`;
}

// 4.0: ô email dạng thẻ. Giá trị thật vẫn nằm ở input ẩn (#em-to, #em-cc), nối bằng "; " như cũ
function u4TagField(box) {
  const hid = box.querySelector('input[type="hidden"]'), tin = box.querySelector(".u4-tin");
  const sep0 = /;/.test(hid.value) ? "; " : (/,/.test(hid.value) ? ", " : "; ");
  let list = hid.value.split(/[;,]/).map(x => x.trim()).filter(Boolean);
  const draw = () => {
    box.querySelectorAll(".u4-tag").forEach(x => x.remove());
    list.forEach((m, i) => {
      const t = document.createElement("span");
      t.className = "u4-tag" + (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(m) ? "" : " bad");
      t.textContent = m;
      const x = document.createElement("button"); x.type = "button"; x.innerHTML = '<i class="ti ti-x"></i>'; x.setAttribute("aria-label", "Bỏ " + m);
      x.onclick = () => { list.splice(i, 1); sync(); draw(); tin.focus(); };
      t.appendChild(x); box.insertBefore(t, tin);
    });
  };
  const sync = () => { hid.value = list.join(sep0); box.closest(".modal-backdrop")?.setAttribute("data-dirty", "1"); };
  const add = () => { const v = tin.value.split(/[;,\s]+/).map(x => x.trim()).filter(Boolean); if (!v.length) return; list.push(...v); tin.value = ""; sync(); draw(); };
  tin.addEventListener("keydown", e => {
    if (e.key === "Enter" || e.key === "," || e.key === ";") { e.preventDefault(); e.stopPropagation(); add(); }
    else if (e.key === "Backspace" && !tin.value && list.length) { list.pop(); sync(); draw(); }
  });
  tin.addEventListener("blur", add);
  tin.addEventListener("paste", () => setTimeout(add, 0));
  box.addEventListener("click", e => { if (e.target === box) tin.focus(); });
  draw();
}
// Bỏ phần tô xanh trước khi copy/mở mail để nội dung gửi đi giống hệt bản cũ
function emailCleanNode(el) {
  const c = el.cloneNode(true);
  c.querySelectorAll("span.u4-fill").forEach(sp => sp.replaceWith(...sp.childNodes));
  return c;
}

window.cleanCurrentEditor = function(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.innerHTML = cleanEmailHtml(el.innerHTML);
  showToast("Đã dọn khoảng trắng!");
};

window.openEmailModal = async function(shipId) {
  if (isGuest()) { showToast("Tài khoản Khách chỉ được xem, không dùng chức năng này."); return; }
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;
  let consignee="—", description="SHIRTS", note="", mailTo="", mailCc="", shortName="", emailTemplate=null;
  const first = (s.orders||[])[0];
  if (first?.customer) {
    const c = await findCustomerByName(db, first.customer);
    if (c && Object.keys(c).length) {
      consignee=c.consignee||"—"; description=c.description||"SHIRTS"; note=c.note||"";
      mailTo=c.mailTo||""; mailCc=c.mailCc||""; shortName=c.shortName||c.name||"";
      emailTemplate = c.emailTemplate || null;
    }
  }
  const contracts = [...new Set((s.orders||[]).map(o=>o.contract).filter(Boolean))];
  const firstContract = contracts[0] || "";
  const tPcs = (s.orders||[]).reduce((a,o)=>a+(parseFloat(o.qty)||0),0);
  const tCtns= (s.orders||[]).reduce((a,o)=>a+(parseFloat(o.ctns)||0),0);
  const tKg  = Math.round((s.orders||[]).reduce((a,o)=>a+(parseFloat(o.kgTotal)||0),0));
  const tCbm = Math.round((s.orders||[]).reduce((a,o)=>a+(parseFloat(o.cbm)||0),0)*100)/100;
  const etdStr = s.etd ? new Date(s.etd).toLocaleDateString("en-US",{month:"short",day:"2-digit",year:"numeric"}).toUpperCase() : "???";
  const etdShort = s.etd ? new Date(s.etd).toLocaleDateString("en-US",{month:"short",day:"2-digit"}).toUpperCase() : "???";

  const vars = {
    container: s.container||"???",
    port: fullPort(s.port),
    etd: etdStr,
    etdShort: etdShort,
    description,
    contract: contracts.join(", ") || firstContract,
    qty: tPcs.toLocaleString(),
    ctns: tCtns,
    kg: tKg,
    cbm: tCbm,
    consignee,
    note: note ? "\nNote: "+note : "",
    shortName,
    table1: buildEmailTable1(s),
    table2: buildEmailTable2(s),
  };
  vars.table = vars.table1;

  const subjectTpl = emailTemplate?.subject || "New Booking {container} shipments //HCM-{port}/ ETD {etdShort} / Consignee: {shortName}//{contract}";
  const bodyTpl = emailTemplate?.body || `Please arrange for our NEW FCL BOOKING as follows!

{container} TO {port}, JAPAN:

ETD: ~ {etd}  TO: {port}: ETA:???  VESSEL: AS YOUR ARRANGEMENT

Description: {description}
Contract number: {contract}
Quantity: {qty} pcs = (about) {ctns} cartons = (about) {kg} kgs = (about) {cbm} cbm

Consignee: {consignee}
{note}

Best regards,`;

  const subject = fillEmailTemplate(subjectTpl, vars);
  // 4.0: tô xanh số tự điền từ lô (chỉ trên màn hình; khi Copy/Mở Mail bỏ phần tô)
  const hlVars = { ...vars };
  ["container","port","etd","etdShort","description","contract","qty","ctns","kg","cbm","consignee","shortName"].forEach(k => {
    if (vars[k] !== undefined && vars[k] !== null && String(vars[k]) !== "" && String(vars[k]) !== "—") hlVars[k] = `<span class="u4-fill">${String(vars[k]).replace(/&/g,"&amp;").replace(/</g,"&lt;")}</span>`;
  });
  const bodyHtml = cleanEmailHtml(fillEmailTemplate(bodyTpl, hlVars).replace(/\n/g,"<br>"));
  const emCust = first?.customer || "";
  const emSub = document.getElementById("email-sub");
  if (emSub) emSub.textContent = [[...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(", "), fullPort(s.port), s.container, s.etd ? "ETD " + formatDate(s.etd) : ""].filter(Boolean).join(" · ");
  const emEsc = v => String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/"/g,"&quot;");

  document.getElementById("email-body").innerHTML = `
    <div class="u4-tpl${emailTemplate ? "" : " gen"}"><i class="ti ti-template"></i>
      <span>${emailTemplate ? `Dùng mẫu email riêng của khách <b>${emEsc(emCust)}</b> (trang Khách hàng › Mẫu đã lưu)` : `Dùng mẫu email chung${emCust ? ` (khách <b>${emEsc(emCust)}</b> chưa có mẫu riêng)` : ""}`}</span>
      ${emCust && isAdmin() ? `<a class="btn btn-sm" href="customers.html#name=${encodeURIComponent(emCust)}"><i class="ti ti-pencil"></i> ${emailTemplate ? "Sửa mẫu" : "Tạo mẫu"}</a>` : ""}</div>
    <div class="u4-mf">
      <label for="em-to__in">Gửi tới</label><div class="u4-tags" data-for="em-to"><input type="hidden" id="em-to" value="${emEsc(mailTo)}"><input class="u4-tin" id="em-to__in" placeholder="Thêm email, Enter"></div>
      <label for="em-cc__in">CC</label><div class="u4-tags" data-for="em-cc"><input type="hidden" id="em-cc" value="${emEsc(mailCc)}"><input class="u4-tin" id="em-cc__in" placeholder="Thêm email, Enter"></div>
      <label for="em-subject">Tiêu đề</label><input class="form-input" id="em-subject" value="${emEsc(subject)}">
    </div>
    <div class="u4-ebar"><span>Sửa trực tiếp nội dung. Phần tô xanh là số tự điền từ lô.</span>
      <button type="button" class="btn btn-sm" onclick="cleanCurrentEditor('em-body')"><i class="ti ti-eraser"></i> Dọn khoảng trắng</button></div>
    <div class="rich-edit u4-em" id="em-body" contenteditable="true">${bodyHtml}</div>
    <p class="u4-note"><i class="ti ti-info-circle"></i> "Copy nội dung" giữ nguyên bảng khi dán vào Gmail/Outlook. "Mở Mail" chỉ gửi được chữ thường, không có bảng (giới hạn của mailto).</p>`;
  document.querySelectorAll("#email-body .u4-tags").forEach(u4TagField);
  setupRichEditor(document.getElementById("em-body"));

  window._emailData = { mailTo, mailCc };
  openModal("modal-email");
};
document.getElementById("btn-copy-email").addEventListener("click", async () => {
  const el0 = document.getElementById("em-body");
  if (!el0) return;
  const el = emailCleanNode(el0);
  const html = el.innerHTML;
  const text = el0.innerText;
  try {
    if (navigator.clipboard && window.ClipboardItem) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/html": new Blob([html], {type:"text/html"}),
          "text/plain": new Blob([text], {type:"text/plain"}),
        })
      ]);
    } else {
      await navigator.clipboard.writeText(text);
    }
    showToast("Đã copy nội dung email (giữ nguyên bảng)!");
  } catch(e) {
    try {
      const range = document.createRange();
      range.selectNodeContents(el0);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
      document.execCommand("copy");
      sel.removeAllRanges();
      showToast("Đã copy nội dung email!");
    } catch(e2) {
      showToast("Không copy được, anh bôi đen rồi Ctrl+C thử nhé.");
    }
  }
});
document.getElementById("btn-open-mail").addEventListener("click", () => {
  const to = document.getElementById("em-to")?.value || "";
  const cc = document.getElementById("em-cc")?.value || "";
  const subject = document.getElementById("em-subject")?.value || "";
  const body = document.getElementById("em-body")?.innerText || "";
  const link = `mailto:${encodeURIComponent(to)}?cc=${encodeURIComponent(cc)}&subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  window.location.href = link;
});

document.getElementById("filter-status").addEventListener("change", renderList);
// 4.0: nút Chưa xong / Hoàn tất / Tất cả và mũi tên tháng
document.getElementById("lh-seg").addEventListener("click", e => {
  const b = e.target.closest("button[data-v]");
  if (!b) return;
  document.getElementById("filter-status").value = b.dataset.v;
  renderList();
});
function lhShiftMonth(delta) {
  const sel = document.getElementById("filter-month");
  const now = new Date();
  const base = sel.value || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const m = shiftMonth(base, delta);
  if (![...sel.options].some(o => o.value === m)) sel.add(new Option(`Tháng ${m.slice(5)}/${m.slice(0,4)}`, m));
  sel.value = m;
  lhKpiStep = null;
  renderList(); syncTopbarWidgets();
}
document.getElementById("lh-prev").addEventListener("click", () => lhShiftMonth(-1));
document.getElementById("lh-next").addEventListener("click", () => lhShiftMonth(1));
document.getElementById("filter-month").addEventListener("change", () => { lhKpiStep = null; renderList(); syncTopbarWidgets(); });
document.getElementById("filter-customer").addEventListener("change", renderList);
document.getElementById("filter-invoice").addEventListener("input", renderList);

// ====== GÁN LC ======
const lcFull = v => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v||""); return m ? `${m[3]}/${m[2]}/${m[1]}` : "—"; };
const lcEsc = v => String(v ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;");
window.openAssignLC = async function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;

  // Lấy danh sách LC từ Firestore
  let lcList = [];
  try {
    const { collection:col, getDocs } = await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js");
    const snap = await getDocs(col(db,"lc"));
    lcList = snap.docs.map(d=>({id:d.id, ...d.data()}));
  } catch(e){}

  // Map tên khách LC ↔ key (theo danh sách khách LC ở trang LC — 3.1.2)
  const lcCustomers = await loadLcCustomers(db);
  const LC_MAP = Object.fromEntries(lcCustomers.map(x => [x.linkedCustomer, x.key]));
  const custs = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))];
  const lcKey = custs.map(c=>LC_MAP[c]).find(Boolean);

  const alSub = document.getElementById("assign-lc-sub");
  if (alSub) alSub.textContent = [custs.join(", "), s.port, s.container, s.invoiceNo ? "INV " + s.invoiceNo : ""].filter(Boolean).join(" · ");
  const alEmpty = (ic, html) => `<div class="u4-empty"><i class="ti ti-${ic}"></i>${html}</div>
    <div class="u4-foot"><button class="btn" onclick="closeModalById('modal-assign-lc')">Đóng</button></div>`;
  let body;
  if (!lcKey) {
    body = alEmpty("credit-card-off", `Lô này không thuộc khách hàng dùng LC<br><small>${lcEsc(lcCustomers.map(x=>x.key===x.linkedCustomer?x.key:`${x.key}/${x.linkedCustomer}`).join(", "))}</small>`);
  } else {
    const relevant = lcList.filter(x=>x.lcKey===lcKey).sort((a,b)=>(b.issueDate||"").localeCompare(a.issueDate||""));
    if (!relevant.length) {
      body = alEmpty("credit-card", `Khách <b>${lcEsc(lcKey)}</b> chưa có LC nào.<br><small>Vào trang LC để tạo trước.</small>`);
    } else {
      // Còn lại của LC: cùng cách tính với trang LC (gốc + amend − INV tự động − INV nhập tay)
      const lcDef = lcCustomers.find(x => x.key === lcKey);
      const lcRemain = lc => {
        let total = parseFloat(lc.amount)||0, expiry = lc.expiry, shipDate = lc.shipDate;
        (lc.amendments||[]).forEach(a => { total += parseFloat(a.addAmount)||0; if (a.expiry) expiry = a.expiry; if (a.shipDate) shipDate = a.shipDate; });
        const auto = allShipments.filter(x => {
          const ex = (x.checklist||{})[8]==="done" || (x.checklist||{})[8]==="skip";
          return ex && lcDef && (x.orders||[]).some(o => o.customer === lcDef.linkedCustomer) && x.lcId === lc.id;
        }).reduce((a,x) => a + (x.orders||[]).reduce((b,o)=>b+Math.round((parseFloat(o.qty)||0)*(parseFloat(o.unitPrice)||0)*100)/100, 0), 0);
        const manual = (lc.manualInvoices||[]).reduce((a,v)=>a+(parseFloat(v.amount)||0), 0);
        total = Math.round(total*100)/100;
        return { total, remain: Math.round((total - auto - manual)*100)/100, expiry, shipDate };
      };
      const today0 = new Date(); today0.setHours(0,0,0,0);
      const fmtN = n => (Math.round(n*100)/100).toLocaleString("en-US");
      const opts = relevant.map(lc => {
        const r = lcRemain(lc);
        const ended = lc.status !== "active" || (r.expiry && new Date(r.expiry) < today0);
        const pct = r.total > 0 ? Math.max(0, Math.min(100, r.remain / r.total * 100)) : 0;
        return `<label class="u4-rc">
          <input type="radio" name="assign-lc" value="${lc.id}" ${s.lcId === lc.id ? "checked" : ""}>
          <div><b>${lcEsc(lc.name)} <span class="u4-st2 ${ended?"e":"a"}">${ended ? "Đã kết thúc" : "Đang hoạt động"}</span></b>
            <small>Còn lại <b>${fmtN(r.remain)}</b> / ${fmtN(r.total)} USD · Hạn LC ${lcFull(r.expiry)}${r.shipDate ? " · Hạn giao " + lcFull(r.shipDate) : ""}</small>
            <div class="u4-rbar"><i style="width:${pct}%"></i></div></div>
        </label>`;
      }).join("");
      const exported = (s.checklist||{})[8]==="done" || (s.checklist||{})[8]==="skip";
      const hasInv = !!s.invoiceNo, hasInvDate = !!s.invoiceDate;
      const hasPrice = (s.orders||[]).length>0 && (s.orders||[]).every(o => parseFloat(o.unitPrice)>0);
      const conds = [
        [exported, "Đã làm tờ khai hải quan (bước 8)", `<a onclick="closeModalById('modal-assign-lc');openShipmentPopup('${shipId}')">Tick bước 8 →</a>`],
        [hasInv, "Có số hóa đơn (Invoice No.)", `<a onclick="closeModalById('modal-assign-lc');openEditShipment('${shipId}')">Sửa lô →</a>`],
        [hasInvDate, "Có ngày hóa đơn", `<a onclick="closeModalById('modal-assign-lc');openEditShipment('${shipId}')">Sửa lô →</a>`],
        [hasPrice, "Tất cả mã hàng có giá gia công", `<a onclick="closeModalById('modal-assign-lc');openEditOrders('${shipId}')">Nhập giá →</a>`],
      ];
      const nOk = conds.filter(c => c[0]).length, allOk = nOk === conds.length;
      body = `<p class="u4-help">Khách LC: <b>${lcEsc(lcKey)}</b>. Chọn LC để gán lô này, tiền INV sẽ trừ vào LC đó.</p>
        <div class="u4-cond${allOk?" ok":""}"><h4>Điều kiện để INV cộng vào LC (${nOk}/${conds.length})</h4>
          ${conds.map(([ok,lb,lk]) => `<div><i class="ti ti-${ok?"circle-check y":"circle-x n"}"></i> ${lb}${ok?"":lk}</div>`).join("")}
          <p>${allOk ? "Đủ điều kiện, INV sẽ tự cộng vào LC." : "Còn thiếu: vẫn gán được, INV tự cộng vào LC khi bổ sung đủ."}</p>
        </div>
        ${opts}
        <label class="u4-rc"><input type="radio" name="assign-lc" value="" ${!s.lcId?"checked":""}>
          <div><b>Không gán LC</b><small>Bỏ gán nếu lô đang gán nhầm</small></div></label>
        <div class="u4-foot">
          <span class="u4-kb">Ctrl+Enter: Lưu</span>
          <button class="btn" onclick="closeModalById('modal-assign-lc')">Hủy</button>
          <button class="btn btn-primary" onclick="saveAssignLC('${shipId}')"><i class="ti ti-check"></i> Lưu</button>
        </div>`;
    }
  }
  document.getElementById("assign-lc-body").innerHTML = body;
  openModal("modal-assign-lc");
};

window.saveAssignLC = async function(shipId) {
  const sel = document.querySelector('input[name="assign-lc"]:checked');
  const lcId = sel ? sel.value : "";
  const s = allShipments.find(x=>x.id===shipId);

  // Nếu gán LC (không phải bỏ gán) → kiểm tra điều kiện để INV được cộng vào LC
  if (lcId && s) {
    const missing = [];
    const exported = (s.checklist||{})[8]==="done" || (s.checklist||{})[8]==="skip";
    if (!exported) missing.push("Lô chưa làm tờ khai Hải quan (bước 8)");
    if (!s.invoiceNo) missing.push("Chưa có Số hóa đơn (Invoice No.)");
    if (!s.invoiceDate) missing.push("Chưa có Ngày hóa đơn");
    const noPrice = (s.orders||[]).some(o => !(parseFloat(o.unitPrice)>0));
    if (noPrice) missing.push("Có mã hàng chưa nhập Giá gia công");

    if (missing.length) {
      const ok = await uiConfirm(
        "⚠️ Lô này được gán LC nhưng INV CHƯA được cộng vào LC vì còn thiếu:\n\n• " +
        missing.join("\n• ") +
        "\n\nINV sẽ tự động cộng vào LC khi bổ sung đủ các thông tin trên.\n\nVẫn lưu việc gán LC?",
        { title: "INV chưa được cộng vào LC", okText: "Vẫn lưu",
          html: "Còn thiếu:<ul>" + missing.map(m => "<li>" + m + "</li>").join("") + "</ul>INV sẽ tự cộng vào LC khi bổ sung đủ. Vẫn lưu việc gán LC?" }
      );
      if (!ok) return;
    }
  }

  if (!await saveGuard(updateDoc(doc(db,"shipments",shipId), { lcId: lcId || null }))) return;
  closeModal("modal-assign-lc");
  showToast(lcId ? "Đã gán LC cho lô hàng!" : "Đã bỏ gán LC.");
};

// ====== PACKING LIST ======
// ====== 4.0: TRANG BÁO CÁO VÀ THỐNG KÊ (thay 2 cửa sổ Báo cáo + Thống kê cũ) ======
// Gộp 1 màn 2 tab trong index.html (#report-view). Giữ nguyên id ô cũ (rp-month, rp-asof, rp-bx-from,
// rp-bx-to, st-from, st-to) nên reportNguonThu / reportBocXep / exportStats chạy như trước.
const _bcRM = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const _bcNf = (v, d = 0) => (+v || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });
const _bcYM = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}`;
const _bcISO = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
function _bcCount(el, to, d = 0) {
  if (!el) return;
  if (_bcRM()) { el.textContent = _bcNf(to, d); return; }
  const from = +(el.dataset.v || 0); el.dataset.v = to;
  const t0 = performance.now();
  const st = t => { const k = Math.min(1, (t - t0) / 600), e = 1 - Math.pow(1 - k, 3); el.textContent = _bcNf(from + (to - from) * e, d); if (k < 1) requestAnimationFrame(st); };
  requestAnimationFrame(st);
}
// Thanh trượt dưới nút đang chọn (tab, nút nhanh)
function _bcSlide(wrap, sel) {
  const sp = wrap?.querySelector(".bc-sp, .bc-sp2"); if (!sp) return;
  const b = wrap.querySelector(sel);
  if (!b || !wrap.offsetParent) { sp.style.width = "0"; return; }
  const r = b.getBoundingClientRect(), w = wrap.getBoundingClientRect();
  sp.style.width = r.width + "px";
  sp.style.transform = `translateX(${r.left - w.left - 1}px)`;
}
function _bcPv(box, items) {
  // items: [[giá trị, nhãn, số lẻ]]
  const old = [...box.querySelectorAll("b")].map(b => b.dataset.v || 0);
  box.innerHTML = items.map(([, t], i) => `<div><b data-v="${old[i] || 0}">0</b><span>${t}</span></div>`).join("");
  items.forEach(([v, , d], i) => _bcCount(box.children[i].querySelector("b"), v, d || 0));
}
function _bcCustOf(s) { return [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(" / ") || "—"; }
function _bcDdmm(iso) { return iso ? iso.slice(8,10) + "/" + iso.slice(5,7) : "—"; }

function hideReportView() {
  const rv = document.getElementById("report-view");
  if (rv) rv.style.display = "none";
}
window.showReportView = function(tab) {
  if (isGuest()) { showToast("Tài khoản Khách chỉ được xem, không dùng chức năng này."); return; }
  if (!isLoggedIn()) return;
  document.getElementById("calendar-view").style.display = "none";
  document.getElementById("list-view").style.display = "none";
  const rv = document.getElementById("report-view");
  const first = !rv.dataset.init;
  if (first) {
    rv.dataset.init = "1";
    const now = new Date();
    document.getElementById("rp-month").value = _bcYM(now);
    document.getElementById("rp-asof").value = _bcISO(now);
    ensureBxRange();
    statsSetRange(3);
  }
  rv.style.display = "block";
  bcTab(tab === "tk" ? "tk" : "bc");
  window.scrollTo({ top: 0 });
};
// Giữ tên cũ: mở thống kê = mở trang ở tab Thống kê
window.openStats = () => showReportView("tk");

function bcTab(t) {
  const rv = document.getElementById("report-view");
  rv.dataset.tab = t;
  document.querySelectorAll("#bc-seg [data-t]").forEach(b => {
    b.setAttribute("aria-selected", String(b.dataset.t === t));
    b.tabIndex = b.dataset.t === t ? 0 : -1;
  });
  document.getElementById("bc-v-bc").hidden = t !== "bc";
  document.getElementById("bc-v-tk").hidden = t !== "tk";
  _bcSlide(document.getElementById("bc-seg"), "[aria-selected=true]");
  if (t === "tk") { runStats(); _bcSlide(document.getElementById("st-qk"), "[aria-pressed=true]"); }
  else { bcPreviewNT(); bcPreviewBX(); _bcSlide(document.getElementById("rp-qk"), "[aria-pressed=true]"); }
}

// --- Thẻ Nguồn thu: xem trước theo tháng ---
function bcPreviewNT() {
  const month = document.getElementById("rp-month").value;
  if (!month) return;
  const [y, m] = month.split("-");
  document.getElementById("rp-mlbl").textContent = `Tháng ${m}/${y}`;
  const list = shipmentsOfMonth(month);
  const isExported = s => (s.checklist||{})[8] === "done" || (s.checklist||{})[8] === "skip";
  const done = list.filter(isExported).length;
  const lines = list.reduce((a, s) => a + (s.orders||[]).length, 0);
  _bcPv(document.getElementById("rp-pv1"), [[list.length, "Lô trong tháng"], [done, "Đã xuất"], [list.length - done, "Dự kiến"], [lines, "Dòng mã hàng"]]);
  const noInv = list.filter(s => !s.invoiceNo);
  const w = document.getElementById("rp-w1");
  if (!list.length) {
    w.hidden = false; w.className = "bc-wn";
    w.innerHTML = `<i class="ti ti-info-circle"></i><span>Tháng này chưa có lô hàng nào.</span>`;
  } else if (noInv.length) {
    const names = noInv.slice(0, 4).map(s => `${lhEsc(_bcCustOf(s))} ${_bcDdmm(s.stuffingDate)}`).join(", ") + (noInv.length > 4 ? `, +${noInv.length - 4} lô` : "");
    w.hidden = false; w.className = "bc-wn";
    w.innerHTML = `<i class="ti ti-alert-triangle"></i><span><b>${noInv.length} lô chưa có số INV</b> (${names}). Vẫn xuất được, các lô này để trống cột hóa đơn.</span>`;
  } else {
    w.hidden = false; w.className = "bc-wn ok";
    w.innerHTML = `<i class="ti ti-circle-check"></i><span>Mọi lô trong tháng đều đã có số INV.</span>`;
  }
  const asOf = document.getElementById("rp-asof").value;
  const dt = asOf ? fmtDateVN(asOf) : (() => { const t = new Date(); return `${String(t.getDate()).padStart(2,"0")}/${String(t.getMonth()+1).padStart(2,"0")}/${t.getFullYear()}`; })();
  const [rd, rm, ry] = dt.split("/");
  document.getElementById("rp-fn1").textContent = `Báo cáo nguồn thu ${rd} ${rm} ${(ry||"").slice(2)}.xlsx`;
}
function bcStepMonth(n) {
  const el = document.getElementById("rp-month");
  const [y, m] = (el.value || _bcYM(new Date())).split("-").map(Number);
  el.value = _bcYM(new Date(y, m - 1 + n, 1));
  bcPreviewNT();
}

// --- Thẻ Bốc xếp: xem trước theo khoảng ngày ---
function bcPreviewBX() {
  const from = document.getElementById("rp-bx-from").value;
  const to = document.getElementById("rp-bx-to").value;
  const w = document.getElementById("rp-w2");
  const ok = from && to && from <= to;
  const list = ok ? allShipments.filter(s => s.stuffingDate && s.stuffingDate >= from && s.stuffingDate <= to) : [];
  _bcPv(document.getElementById("rp-pv2"), [
    [list.length, "Lô"],
    [list.reduce((a, s) => a + totalCtnsShip(s), 0), "Carton"],
    [list.reduce((a, s) => a + totalGW(s), 0), "G.W (kg)", 1],
    [list.reduce((a, s) => a + totalCBM(s), 0), "CBM", 2],
  ]);
  w.hidden = false;
  if (!from || !to) { w.className = "bc-wn"; w.innerHTML = `<i class="ti ti-alert-triangle"></i><span>Chọn đủ Từ ngày và Đến ngày.</span>`; }
  else if (from > to) { w.className = "bc-wn"; w.innerHTML = `<i class="ti ti-alert-triangle"></i><span>"Từ ngày" phải trước "Đến ngày".</span>`; }
  else {
    // Lô thuộc các tháng của khoảng này nhưng chưa có ngày đóng hàng → không vào báo cáo
    const ms = new Set(monthRange(from.slice(0,7), to.slice(0,7)));
    const miss = allShipments.filter(s => !s.stuffingDate && s.period && ms.has(s.period));
    if (miss.length) { w.className = "bc-wn"; w.innerHTML = `<i class="ti ti-alert-triangle"></i><span><b>${miss.length} lô chưa có ngày đóng hàng</b> (${miss.slice(0,4).map(s => lhEsc(_bcCustOf(s))).join(", ")}${miss.length > 4 ? ", …" : ""}) nên chưa vào báo cáo này.</span>`; }
    else { w.className = "bc-wn ok"; w.innerHTML = `<i class="ti ti-circle-check"></i><span>Mọi lô trong khoảng này đều có ngày đóng hàng.</span>`; }
  }
  const t = new Date();
  document.getElementById("rp-fn2").textContent = `Báo cáo bốc xếp ${String(t.getDate()).padStart(2,"0")} ${String(t.getMonth()+1).padStart(2,"0")} ${String(t.getFullYear()).slice(2)}.xlsx`;
}

// Đặt sẵn khoảng ngày cho báo cáo Bốc xếp (Tháng này) + 3 nút nhanh
let _bxQuickBound = false;
function ensureBxRange() {
  const fromEl = document.getElementById("rp-bx-from");
  const toEl   = document.getElementById("rp-bx-to");
  if (!fromEl || !toEl) return;
  const now = new Date();
  fromEl.value = _bcISO(new Date(now.getFullYear(), now.getMonth(), 1));
  toEl.value   = _bcISO(new Date(now.getFullYear(), now.getMonth()+1, 0));
  const qk = document.getElementById("rp-qk");
  qk.querySelectorAll("[data-bxq]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.bxq === "this")));
  if (_bxQuickBound) return;
  _bxQuickBound = true;
  qk.querySelectorAll("[data-bxq]").forEach(b => b.addEventListener("click", () => {
    const n = new Date(); let f, t;
    if (b.dataset.bxq === "this")      { f = new Date(n.getFullYear(), n.getMonth(), 1);   t = new Date(n.getFullYear(), n.getMonth()+1, 0); }
    else if (b.dataset.bxq === "prev") { f = new Date(n.getFullYear(), n.getMonth()-1, 1); t = new Date(n.getFullYear(), n.getMonth(), 0); }
    else                               { f = new Date(n.getTime() - 6*86400000);            t = n; }
    fromEl.value = _bcISO(f);
    toEl.value   = _bcISO(t);
    qk.querySelectorAll("[data-bxq]").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
    _bcSlide(qk, "[aria-pressed=true]");
    bcPreviewBX();
  }));
  // Gõ tay ngày → bỏ chọn nút nhanh
  [fromEl, toEl].forEach(el => el.addEventListener("change", () => {
    qk.querySelectorAll("[data-bxq]").forEach(x => x.setAttribute("aria-pressed", "false"));
    _bcSlide(qk, "[aria-pressed=true]");
    bcPreviewBX();
  }));
}

// Gắn sự kiện trang (1 lần)
(function bindReportView() {
  const seg = document.getElementById("bc-seg");
  if (!seg) return;
  seg.addEventListener("click", e => { const b = e.target.closest("[data-t]"); if (b) bcTab(b.dataset.t); });
  seg.addEventListener("keydown", e => {
    if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
    e.preventDefault();
    const t = document.getElementById("report-view").dataset.tab === "tk" ? "bc" : "tk";
    bcTab(t); seg.querySelector(`[data-t="${t}"]`).focus();
  });
  document.getElementById("rp-mprev").addEventListener("click", () => bcStepMonth(-1));
  document.getElementById("rp-mnext").addEventListener("click", () => bcStepMonth(1));
  document.getElementById("rp-asof").addEventListener("change", bcPreviewNT);
  // Thống kê: nút nhanh + đổi tháng
  const qk2 = document.getElementById("st-qk");
  qk2.addEventListener("click", e => { const b = e.target.closest("[data-n]"); if (!b) return; statsSetRange(b.dataset.n === "y" ? "y" : +b.dataset.n); runStats(); });
  ["st-from", "st-to"].forEach(id => document.getElementById(id).addEventListener("change", () => {
    qk2.querySelectorAll("[data-n]").forEach(x => x.setAttribute("aria-pressed", "false"));
    _bcSlide(qk2, "[aria-pressed=true]");
    runStats();
  }));
  // Bảng: bấm tiêu đề cột để sắp xếp
  const tb = document.getElementById("st-table");
  const sortBy = h => { const k = h.dataset.s; _statsSort = _statsSort === k ? null : k; renderStatsResult(); };
  tb.addEventListener("click", e => { const h = e.target.closest("[data-s]"); if (h) sortBy(h); });
  tb.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { const h = e.target.closest("[data-s]"); if (h) { e.preventDefault(); sortBy(h); } } });
  // Ánh sáng theo chuột trên thẻ báo cáo
  document.querySelectorAll("#report-view .bc-spot").forEach(c => c.addEventListener("mousemove", e => {
    const r = c.getBoundingClientRect();
    c.style.setProperty("--mx", (e.clientX - r.left) + "px");
    c.style.setProperty("--my", (e.clientY - r.top) + "px");
  }));
  addEventListener("resize", () => {
    _bcSlide(seg, "[aria-selected=true]");
    _bcSlide(document.getElementById("rp-qk"), "[aria-pressed=true]");
    _bcSlide(qk2, "[aria-pressed=true]");
  });
})();

// ====== THỐNG KÊ NHIỀU THÁNG ======
function statsSetRange(n) {
  const now = new Date();
  if (n === "y") {
    document.getElementById("st-from").value = `${now.getFullYear()}-01`;
    document.getElementById("st-to").value = `${now.getFullYear()}-12`;
  } else {
    document.getElementById("st-from").value = _bcYM(new Date(now.getFullYear(), now.getMonth()-(n-1), 1));
    document.getElementById("st-to").value = _bcYM(now);
  }
  const qk2 = document.getElementById("st-qk");
  qk2.querySelectorAll("[data-n]").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.n === String(n))));
  _bcSlide(qk2, "[aria-pressed=true]");
}
window.statsQuick = function(n) { statsSetRange(n); runStats(); };
window.statsYear = function() { statsSetRange("y"); runStats(); };

function monthRange(from, to) {
  const out = [];
  let [fy, fm] = from.split("-").map(Number);
  const [ty, tm] = to.split("-").map(Number);
  if (fy > ty || (fy === ty && fm > tm)) return out;
  while (fy < ty || (fy === ty && fm <= tm)) {
    out.push(`${fy}-${String(fm).padStart(2,"0")}`);
    fm++; if (fm > 12) { fm = 1; fy++; }
    if (out.length > 60) break;
  }
  return out;
}

let _statsRows = [];
let _statsSort = null;
window.runStats = function() {
  const from = document.getElementById("st-from").value;
  const to = document.getElementById("st-to").value;
  const box = document.getElementById("stats-result");
  const err = document.getElementById("st-err");
  const months = (from && to) ? monthRange(from, to) : [];
  if (!months.length) {
    _statsRows = [];
    box.hidden = true; err.hidden = false;
    err.innerHTML = `<i class="ti ti-alert-triangle"></i><span>${!from || !to ? "Chọn đủ Từ tháng và Đến tháng." : '"Từ tháng" phải trước "Đến tháng".'}</span>`;
    return;
  }
  box.hidden = false; err.hidden = true;
  _statsRows = months.map(mo => {
    const list = shipmentsOfMonth(mo);
    const done = list.filter(s => getProgress(s.checklist).pct >= 100).length;
    return {
      month: mo,
      lots: list.length,
      done,
      pcs: list.reduce((a,s) => a + (s.orders||[]).reduce((x,o)=>x+(parseFloat(o.qty)||0),0), 0),
      ctns: list.reduce((a,s) => a + totalCtnsShip(s), 0),
      kg: list.reduce((a,s) => a + totalGW(s), 0),
      cbm: list.reduce((a,s) => a + totalCBM(s), 0),
      // Tiền gia công (USD) = Σ PCS × Giá GC — chỉ dùng cho biểu đồ
      money: list.reduce((a,s) => a + (s.orders||[]).reduce((x,o)=>x+(parseFloat(o.qty)||0)*(parseFloat(o.unitPrice)||0),0), 0),
    };
  });
  renderStatsResult();
};

function renderStatsResult() {
  const rows = _statsRows.slice();
  if (!rows.length) return;
  const sum = rows.reduce((a,r) => ({
    lots:a.lots+r.lots, done:a.done+r.done, pcs:a.pcs+r.pcs, ctns:a.ctns+r.ctns, kg:a.kg+r.kg, cbm:a.cbm+r.cbm
  }), {lots:0,done:0,pcs:0,ctns:0,kg:0,cbm:0});
  const mLbl = mo => `${mo.slice(5)}/${mo.slice(0,4)}`;
  const title = `${rows.length} tháng (${mLbl(rows[0].month)} – ${mLbl(rows[rows.length-1].month)})`;
  U95.set(rows, title);

  // 6 ô tổng
  const K = [["Lô hàng", sum.lots, 0, ""], ["Hoàn tất", sum.done, 0, Math.round(sum.done / Math.max(1, sum.lots) * 100) + "% số lô"],
             ["PCS", sum.pcs, 0, ""], ["CTNs", sum.ctns, 0, ""], ["Kgs", sum.kg, 0, ""], ["CBM", sum.cbm, 2, ""]];
  const kt = document.getElementById("st-kt");
  const old = [...kt.querySelectorAll("b")].map(b => b.dataset.v || 0);
  kt.innerHTML = K.map((k, i) => `<div style="--d:${i*50}ms"><b data-v="${old[i] || 0}">0</b><span>${k[0]}</span>${k[3] ? `<small>${k[3]}</small>` : ""}</div>`).join("");
  K.forEach((k, i) => _bcCount(kt.children[i].querySelector("b"), k[1], k[2]));

  // Bảng (sắp xếp giảm dần theo cột đang chọn)
  if (_statsSort) rows.sort((a, b) => b[_statsSort] - a[_statsSort]);
  const maxPcs = Math.max(1, ...rows.map(r => r.pcs));
  const curM = _bcYM(new Date());
  const H = [["Tháng", null], ["Lô", "lots"], ["Hoàn tất", "done"], ["PCS", "pcs"], ["CTNs", "ctns"], ["Kgs", "kg"], ["CBM", "cbm"]];
  document.getElementById("st-table").innerHTML =
    `<thead><tr>${H.map(([t, k]) => k
      ? `<th data-s="${k}" tabindex="0" title="Sắp xếp giảm dần"${_statsSort === k ? ' aria-sort="descending"' : ""}>${t} <i class="ti ti-arrows-sort"></i></th>`
      : `<th>${t}</th>`).join("")}<th class="bc-brh">Sản lượng (PCS)</th></tr></thead>
    <tbody>${rows.map((r, i) => `<tr class="${r.month === curM ? "cur" : ""}" style="--d:${i*40}ms">
      <td>${mLbl(r.month)}</td><td>${r.lots}</td><td class="dn">${r.done}</td><td>${_bcNf(r.pcs)}</td>
      <td>${_bcNf(r.ctns)}</td><td>${_bcNf(r.kg)}</td><td>${_bcNf(r.cbm, 2)}</td>
      <td class="br"><div><i data-w="${Math.round(r.pcs / maxPcs * 100)}"></i></div></td></tr>`).join("")}</tbody>
    <tfoot><tr><td>Tổng ${rows.length} tháng</td><td>${sum.lots}</td><td class="dn">${sum.done}</td><td>${_bcNf(sum.pcs)}</td>
      <td>${_bcNf(sum.ctns)}</td><td>${_bcNf(sum.kg)}</td><td>${_bcNf(sum.cbm, 2)}</td><td></td></tr></tfoot>`;
  requestAnimationFrame(() => requestAnimationFrame(() =>
    document.querySelectorAll("#st-table .br i").forEach(i => i.style.width = i.dataset.w + "%")));
}

/* Lucian UX/UI Prompt #095 · MIT License (c) 2026 Seokwoooo · dữ liệu: thống kê theo tháng */
const U95 = (function () {
  var root = document.querySelector("#report-view .u095");
  if (!root) return { set: function () {} };
  var lab = root.querySelector(".u095-lab"), big = root.querySelector(".u095-v b"), un = root.querySelector(".u095-un"), dl = root.querySelector(".u095-dl"), segs = root.querySelectorAll(".u095-seg button");
  var grid = root.querySelector(".u095-grid"), bars = root.querySelector(".u095-bars"), avg = root.querySelector(".u095-avg"), tip = root.querySelector(".u095-tip"), ch = root.querySelector(".u095-ch");
  var rm = function () { return _bcRM(); };
  // Chỉ 4 chỉ số (người dùng chốt): Tiền (USD), PCS, Lô, Thùng
  var MET = [["Tiền", "money", 0, "USD"], ["PCS", "pcs", 0, "pcs"], ["Lô", "lots", 0, "lô"], ["Thùng", "ctns", 0, "thùng"]];
  var D = { l: [], f: [], v: [] }, rows = [], met = 0, title = "";
  var B = [];
  function ensureBars(n) {
    while (B.length < n) { var b = document.createElement("button"); b.type = "button"; b.className = "u095-b off"; b.tabIndex = -1; b.innerHTML = "<i></i><em></em>"; bars.appendChild(b); B.push(b); }
  }
  var G = [0, 1, 2, 3].map(function (k) { var g = document.createElement("div"); g.className = "u095-gl"; g.style.bottom = "calc(26px + " + (k / 3).toFixed(4) + " * (100% - 26px))"; g.innerHTML = "<span></span>"; grid.appendChild(g); return g; });
  var act = -1, pin = -1, shown = 0, tw = 0, first = true;
  function fmt(v) { var d = MET[met][2]; return (+v || 0).toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d }); }
  function axis(v) { return !v ? "0" : v >= 1e6 ? +(v / 1e6).toFixed(1) + "M" : v >= 1000 ? +(v / 1000).toFixed(1) + "K" : String(+v.toFixed(MET[met][2] ? 1 : 0)); }
  function nice(m) { var p = Math.pow(10, Math.floor(Math.log10(Math.max(1, m) / 3))), s = [1, 2, 2.5, 5, 10].map(function (k) { return k * p; }).filter(function (k) { return k * 3 >= m; })[0]; return s * 3; }
  function roll(to) { cancelAnimationFrame(tw); var from = shown, t0 = performance.now(), dur = rm() ? 1 : 420; (function f(n) { var k = Math.min(1, (n - t0) / dur), e = 1 - Math.pow(1 - k, 3); shown = from + (to - from) * e; big.textContent = fmt(shown); if (k < 1) tw = requestAnimationFrame(f); })(t0); }
  function pct(a, b) { if (!b) return ""; var r = (a - b) / b; return (r >= 0 ? "+" : "−") + Math.abs(Math.round(r * 100)) + "%"; }
  function header() {
    var idx = act >= 0 ? act : pin; un.textContent = MET[met][3];
    if (idx >= 0) { lab.textContent = D.f[idx]; roll(D.v[idx]); var p = idx ? pct(D.v[idx], D.v[idx - 1]) : ""; dl.textContent = p ? p + " so với tháng trước" : ""; dl.classList.toggle("dn", idx > 0 && D.v[idx] < D.v[idx - 1]); }
    else { var sum = D.v.reduce(function (a, b) { return a + b; }, 0); lab.textContent = "Tổng " + title; roll(sum); var n = D.v.length, q = n > 1 ? pct(D.v[n - 1], D.v[n - 2]) : ""; dl.textContent = q ? "Tháng cuối " + q + " so với tháng trước" : ""; dl.classList.toggle("dn", n > 1 && D.v[n - 1] < D.v[n - 2]); }
  }
  function draw() {
    act = -1; pin = -1;
    var key = MET[met][1];
    D = { l: rows.map(function (r) { return "T" + (+r.month.slice(5)); }), f: rows.map(function (r) { return "Tháng " + r.month.slice(5) + "/" + r.month.slice(0, 4); }), v: rows.map(function (r) { return r[key] || 0; }) };
    var n = D.v.length; ensureBars(n);
    var max = nice(Math.max.apply(null, D.v.concat([1]))), mean = D.v.reduce(function (a, b) { return a + b; }, 0) / Math.max(1, n);
    segs.forEach(function (s, j) { s.setAttribute("aria-pressed", String(j === met)); });
    root.querySelector(".u095-seg").style.setProperty("--k", met);
    // Nhiều tháng (trên 12) → nhãn tháng thưa ra cho khỏi đè
    var step = n > 24 ? 3 : n > 12 ? 2 : 1;
    B.forEach(function (b, j) {
      var on = j < n;
      b.classList.toggle("off", !on); b.classList.remove("on", "pin"); b.classList.toggle("last", j === n - 1);
      b.style.setProperty("--d", j); b.style.setProperty("--pad", n > 18 ? "2px" : n > 8 ? "6px" : "14px");
      if (on) { b.querySelector("em").textContent = (j % step === 0 || j === n - 1) ? D.l[j] : ""; b.setAttribute("aria-label", D.f[j] + " " + fmt(D.v[j]) + " " + MET[met][3]); b.style.setProperty("--h", first && !rm() ? 0 : (D.v[j] / max).toFixed(3)); }
      else b.style.setProperty("--h", 0);
      b.tabIndex = on && j === n - 1 ? 0 : -1;
    });
    if (first && !rm()) requestAnimationFrame(function () { requestAnimationFrame(function () { B.forEach(function (b, j) { if (j < n) b.style.setProperty("--h", (D.v[j] / max).toFixed(3)); }); }); });
    first = false;
    G.forEach(function (g, j) { g.firstChild.textContent = axis(max * j / 3); g.firstChild.style.opacity = Math.abs(j / 3 - mean / max) < 0.07 ? 0 : 1; });
    avg.style.setProperty("--a", (mean / max).toFixed(3)); avg.firstChild.textContent = "TB " + axis(mean);
    root.classList.remove("has"); header();
  }
  function show(j) {
    act = j; B.forEach(function (b, k) { b.classList.toggle("on", k === j || (j < 0 && k === pin)); });
    var idx = j >= 0 ? j : pin; root.classList.toggle("has", idx >= 0);
    if (idx >= 0) {
      var b = B[idx]; tip.firstChild.textContent = fmt(D.v[idx]) + " " + MET[met][3];
      var sm = tip.querySelector("small"); sm.textContent = idx ? pct(D.v[idx], D.v[idx - 1]) : ""; sm.classList.toggle("dn", idx > 0 && D.v[idx] < D.v[idx - 1]);
      var cw = ch.clientWidth, tw2 = tip.offsetWidth, cx = b.offsetLeft + b.offsetWidth / 2, hh = parseFloat(b.style.getPropertyValue("--h")) * (ch.clientHeight - 26);
      tip.style.setProperty("--tx", Math.max(0, Math.min(cw - tw2, cx - tw2 / 2)).toFixed(1) + "px"); tip.style.setProperty("--ty", Math.max(-6, ch.clientHeight - 26 - hh - 36).toFixed(1) + "px");
    }
    header();
  }
  function idxAt(x) { var n = D.v.length, best = 0; for (var j = 0; j < n; j++) { var r = B[j].getBoundingClientRect(); if (x >= r.left) best = j; } return best; }
  bars.addEventListener("pointermove", function (e) { if (D.v.length) show(idxAt(e.clientX)); });
  bars.addEventListener("pointerdown", function (e) { if (e.pointerType !== "mouse" && D.v.length) { bars.setPointerCapture(e.pointerId); show(idxAt(e.clientX)); } });
  bars.addEventListener("pointerleave", function () { show(-1); });
  bars.addEventListener("click", function (e) { var b = e.target.closest(".u095-b"); if (!b) return; var j = B.indexOf(b); pin = pin === j ? -1 : j; B.forEach(function (x, k) { x.classList.toggle("pin", k === pin); }); show(j); });
  bars.addEventListener("keydown", function (e) { var n = D.v.length, j = B.indexOf(document.activeElement); var to = e.key === "ArrowRight" ? j + 1 : e.key === "ArrowLeft" ? j - 1 : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : null; if (to === null) return; e.preventDefault(); to = Math.max(0, Math.min(n - 1, to)); B.forEach(function (b, k) { b.tabIndex = k === to ? 0 : -1; }); B[to].focus(); show(to); });
  bars.addEventListener("focusin", function (e) { var j = B.indexOf(e.target); if (j >= 0) show(j); });
  bars.addEventListener("focusout", function (e) { if (!bars.contains(e.relatedTarget)) show(-1); });
  segs.forEach(function (s, k) { s.addEventListener("click", function () { if (k !== met) { met = k; draw(); } }); });
  return { set: function (r, t) { rows = r; title = t; draw(); } };
})();

window.exportStats = function() {
  if (!_statsRows.length) return;
  const aoa = [
    ["THỐNG KÊ THEO THÁNG"],
    [`Từ ${document.getElementById("st-from").value} đến ${document.getElementById("st-to").value}`],
    [],
    ["Tháng","Số lô","Hoàn tất","PCS","CTNs","Kgs","CBM"],
    ..._statsRows.map(r => [r.month, r.lots, r.done, Math.round(r.pcs), Math.round(r.ctns), Math.round(r.kg), Math.round(r.cbm*100)/100]),
  ];
  const sum = _statsRows.reduce((a,r) => ({
    lots:a.lots+r.lots, done:a.done+r.done, pcs:a.pcs+r.pcs, ctns:a.ctns+r.ctns, kg:a.kg+r.kg, cbm:a.cbm+r.cbm
  }), {lots:0,done:0,pcs:0,ctns:0,kg:0,cbm:0});
  aoa.push(["TỔNG", sum.lots, sum.done, Math.round(sum.pcs), Math.round(sum.ctns), Math.round(sum.kg), Math.round(sum.cbm*100)/100]);
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  ws["!cols"] = [{wch:12},{wch:8},{wch:10},{wch:12},{wch:10},{wch:12},{wch:10}];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Thống kê");
  XLSX.writeFile(wb, `Thong ke ${document.getElementById("st-from").value} - ${document.getElementById("st-to").value}.xlsx`);
};

// ====== BÁO CÁO ======
document.getElementById("btn-reports").addEventListener("click", () => showReportView("bc"));

function shipmentsOfMonth(month) {
  // month = "YYYY-MM"; lọc theo period, nếu không có period thì theo stuffingDate
  return allShipments.filter(s => {
    if (s.period) return s.period === month;
    if (s.stuffingDate) return s.stuffingDate.slice(0,7) === month;
    return false;
  });
}

function totalGW(s){ return (s.orders||[]).reduce((a,o)=>a+(parseFloat(o.kgTotal)||0),0); }
function totalCBM(s){ return (s.orders||[]).reduce((a,o)=>a+(parseFloat(o.cbm)||0),0); }
function totalCtnsShip(s){ return (s.orders||[]).reduce((a,o)=>a+(parseFloat(o.ctns)||0),0); }

// --- BÁO CÁO BỐC XẾP ---
window.reportBocXep = async function() {
  const from = document.getElementById("rp-bx-from")?.value;
  const to   = document.getElementById("rp-bx-to")?.value;
  if (!from || !to) { showToast("Chọn khoảng ngày!"); return; }
  if (from > to)    { showToast("Từ ngày phải trước Đến ngày!"); return; }
  let list = allShipments.filter(s => s.stuffingDate && s.stuffingDate >= from && s.stuffingDate <= to);
  if (!list.length) { showToast("Không có lô hàng trong khoảng ngày này!"); return; }
  list = [...list].sort((a,b)=>(a.stuffingDate||"9999")<(b.stuffingDate||"9999")?-1:1);
  const rangeTx = `Từ ${fmtDateVN(from)} đến ${fmtDateVN(to)}`;

  try { await loadExcelJS(); }
  catch(e) { showToast("Lỗi mạng: không tải được thư viện Excel. Thử lại!"); return; }

  const today = new Date();
  const todayVN = `${String(today.getDate()).padStart(2,"0")}/${String(today.getMonth()+1).padStart(2,"0")}/${today.getFullYear()}`;

  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(todayVN.replaceAll("/","-"));
  ws.columns = [
    { width: 3.5 },  // A STT
    { width: 10.5 }, // B Ngày đóng hàng
    { width: 15 },   // C Số INV
    { width: 22 },   // D Khách hàng
    { width: 13 },   // E Số TKHQ
    { width: 8 },    // F Số carton
    { width: 9.5 },  // G G.W
    { width: 7.5 },  // H CBM
    { width: 8 },    // I Hình thức xuất
    { width: 6.5 },  // J Loại cont
    { width: 13 },   // K Số cont
    { width: 11 }    // L Số seal
  ];
  ws.pageSetup = { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };

  const FONT   = { name: "Arial", size: 10 };
  const FONT_B = { name: "Arial", size: 10, bold: true };
  const FONT_H = { name: "Arial", size: 8, bold: true };
  const THIN   = { style: "thin" };
  const BOX    = { top: THIN, left: THIN, right: THIN, bottom: THIN };
  const setCell = (r, c, val, opt={}) => {
    const cell = ws.getCell(r, c);
    if (val !== undefined && val !== null && val !== "") cell.value = val;
    cell.font = opt.header ? FONT_H : (opt.bold ? FONT_B : FONT);
    if (opt.numFmt) cell.numFmt = opt.numFmt;
    if (opt.align)  cell.alignment = opt.align;
    cell.border = BOX;
    return cell;
  };
  const boxRow = r => { for (let c=1;c<=12;c++){ const cell=ws.getCell(r,c); cell.border=BOX; if(!cell.font) cell.font=FONT; } };

  // ===== Tiêu đề =====
  ws.getCell("A1").value = "CTY TNHH TOMIYA SUMMIT GARMENT EXPORT";
  ws.getCell("A1").font = { name: "Arial", size: 12, bold: true };
  ws.getCell("A2").value = "Phòng Xuất Nhập Khẩu";
  ws.getCell("A2").font = { name: "Arial", size: 12, bold: true };
  ws.mergeCells("A3:L3");
  ws.getCell("A3").value = "BÁO CÁO BỐC XẾP";
  ws.getCell("A3").font = { name: "Arial", size: 13, bold: true };
  ws.getCell("A3").alignment = { horizontal: "center" };
  ws.mergeCells("A4:L4");
  ws.getCell("A4").value = rangeTx;
  ws.getCell("A4").font = FONT;
  ws.getCell("A4").alignment = { horizontal: "center" };

  // ===== Header (dòng 6) =====
  const HC = { horizontal: "center", vertical: "center", wrapText: true };
  const heads = ["STT","NGÀY ĐÓNG\nHÀNG","SỐ INV","KHÁCH HÀNG","SỐ\nTKHQ","SỐ\nCARTON","G.W\n(KGS)","CBM","HÌNH THỨC\nXUẤT","LOẠI\nCONT","SỐ CONT","SỐ SEAL"];
  heads.forEach((h,i) => setCell(6, i+1, h, {header:true, align:HC}));

  // ===== Dữ liệu =====
  let row = 7;
  const sumRows = [];   // các dòng có số liệu — để SUM (không cộng trùng)
  let cFCL = 0, cLCL = 0, cAIR = 0, nCont = 0;

  list.forEach((s, i) => {
    const contUp = (s.container||"").toUpperCase();
    const conts = (s.containers && s.containers.length) ? s.containers.filter(c=>c.no||c.type||c.seal)
                : (s.contNo||s.sealNo) ? [{type:"",no:s.contNo,seal:s.sealNo}] : [];
    const isAir = contUp.includes("AIR");
    const isFcl = conts.length > 0 && !isAir;
    const hinhthuc = isFcl ? "FCL" : (isAir ? "AIR" : (s.container || "—"));
    if (isFcl) { cFCL++; nCont += conts.length; }
    else if (isAir) cAIR++;
    else cLCL++;

    const custs = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(", ");
    const nRows = Math.max(1, conts.length);

    for (let k = 0; k < nRows; k++) {
      const c = conts[k] || {};
      // Số liệu: nhiều cont thì ưu tiên số nhập tay của từng cont
      const hasPerCont = conts.length > 1 && conts.some(x => parseFloat(x.ctns) || parseFloat(x.gw) || parseFloat(x.cbm));
      if (hasPerCont) {
        setCell(row,6, Math.round(parseFloat(c.ctns)||0), {numFmt:"#,##0", align:{horizontal:"right"}});
        setCell(row,7, Math.round(parseFloat(c.gw)||0),   {numFmt:"#,##0", align:{horizontal:"right"}});
        setCell(row,8, Math.round((parseFloat(c.cbm)||0)*100)/100, {numFmt:"#,##0.00", align:{horizontal:"right"}});
        sumRows.push(row);
      } else if (k === 0) {
        setCell(row,6, Math.round(totalCtnsShip(s)), {numFmt:"#,##0", align:{horizontal:"right"}});
        setCell(row,7, Math.round(totalGW(s)), {numFmt:"#,##0", align:{horizontal:"right"}});
        setCell(row,8, Math.round(totalCBM(s)*100)/100, {numFmt:"#,##0.00", align:{horizontal:"right"}});
        sumRows.push(row);
      }
      if (k === 0) {
        setCell(row,1, i+1, {align:{horizontal:"center"}});
        setCell(row,2, fmtDateVN(s.stuffingDate), {align:{horizontal:"center"}});
        setCell(row,3, s.invoiceNo || "");
        setCell(row,4, custs);
        setCell(row,5, s.tkhq || "", {align:{horizontal:"center"}});
        setCell(row,9, hinhthuc, {align:{horizontal:"center"}});
      }
      setCell(row,10, c.type || "", {align:{horizontal:"center"}});
      setCell(row,11, c.no || "");
      setCell(row,12, c.seal || "");
      boxRow(row);
      row++;
    }
  });

  // ===== TỔNG CỘNG (công thức) =====
  ws.mergeCells(row,1,row,5);
  setCell(row,1,"TỔNG CỘNG:",{bold:true,align:{horizontal:"right"}});
  const sumF = col => sumRows.map(r=>`${col}${r}`).join("+") || "0";
  setCell(row,6, { formula: sumF("F") }, {bold:true,numFmt:"#,##0", align:{horizontal:"right"}});
  setCell(row,7, { formula: sumF("G") }, {bold:true,numFmt:"#,##0", align:{horizontal:"right"}});
  setCell(row,8, { formula: sumF("H") }, {bold:true,numFmt:"#,##0.00", align:{horizontal:"right"}});
  boxRow(row);
  row++;

  // Tóm tắt hình thức xuất
  const parts = [];
  if (cFCL) parts.push(`FCL × ${cFCL} lô (${nCont} cont)`);
  if (cLCL) parts.push(`LCL × ${cLCL}`);
  if (cAIR) parts.push(`AIR × ${cAIR}`);
  ws.getCell(row,1).value = `Tóm tắt: ${parts.join(" · ")} — Tổng ${list.length} lô`;
  ws.getCell(row,1).font = FONT_B;
  row += 2;

  // ===== Chân ký =====
  ws.getCell(row,9).value = `Ngày ${String(today.getDate()).padStart(2,"0")} tháng ${String(today.getMonth()+1).padStart(2,"0")} năm ${today.getFullYear()}`;
  ws.getCell(row,9).font = FONT;
  row++;
  ws.getCell(row,2).value = "Duyệt bởi:"; ws.getCell(row,2).font = FONT;
  ws.getCell(row,9).value = "Lập bởi:";   ws.getCell(row,9).font = FONT;
  row++;
  ws.getCell(row,9).value = "Phòng XNK";  ws.getCell(row,9).font = FONT;
  row += 4;
  ws.getCell(row,9).value = "NGUYỄN QUỐC THI"; ws.getCell(row,9).font = FONT_B;

  // ===== Tải file =====
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const [td, tm, ty] = todayVN.split("/");
  a.download = `Báo cáo bốc xếp ${td} ${tm} ${ty.slice(2)}.xlsx`;
  a.click();
  URL.revokeObjectURL(a.href);

  showToast("Đã xuất Excel Báo cáo Bốc xếp!");
};

// --- BÁO CÁO NGUỒN THU (xuất Excel, ExcelJS — kẻ khung + công thức) ---
let _excelJSPromise = null;
function loadExcelJS() {
  if (window.ExcelJS) return Promise.resolve();
  if (_excelJSPromise) return _excelJSPromise;
  _excelJSPromise = new Promise((resolve, reject) => {
    const sc = document.createElement("script");
    sc.src = "https://cdnjs.cloudflare.com/ajax/libs/exceljs/4.4.0/exceljs.min.js";
    sc.onload = resolve;
    sc.onerror = () => { _excelJSPromise = null; reject(new Error("Không tải được thư viện ExcelJS")); };
    document.head.appendChild(sc);
  });
  return _excelJSPromise;
}

window.reportNguonThu = async function() {
  const month = document.getElementById("rp-month").value;
  const asOf  = document.getElementById("rp-asof").value;
  if (!month) { showToast("Chọn tháng!"); return; }
  let list = shipmentsOfMonth(month);
  if (!list.length) { showToast("Không có lô hàng trong tháng này!"); return; }
  const [y,mo] = month.split("-");

  try { await loadExcelJS(); }
  catch(e) { showToast("Lỗi mạng: không tải được thư viện Excel. Thử lại!"); return; }

  // ===== MÃ KHAI BÁO HẢI QUAN (trang Định mức) =====
  // Mã chỉ được gõ ở dòng ĐẦU của nhóm; các dòng dưới để trống = dùng chung mã đó.
  // Ở đây mỗi mã được gõ tay sẽ sinh 1 dòng in đậm nằm trên nhóm mã hàng của nó.
  const declByShip = {};
  try {
    const dsnap = await getDocs(collection(db, "declarations"));
    dsnap.docs.forEach(d => {
      const m = {};
      ((d.data()||{}).lines || []).forEach(l => { if (l && l.k) m[l.k] = l; });
      declByShip[d.id] = m;
    });
  } catch (e) { /* không có mã khai báo thì báo cáo in như cũ */ }
  const declCodeOfLine = (sid, o) => {
    const m = declByShip[sid]; if (!m) return "";
    const k = `${String(o.index||"").trim()}|${String(o.items||"").trim()}`;
    return String((m[k]||{}).declCode || "").trim();
  };

  const isExported = s => (s.checklist||{})[8] === "done" || (s.checklist||{})[8] === "skip";
  const lastDay = new Date(+y, +mo, 0).getDate();

  // Cảnh báo nếu còn lô chưa có số INV
  const noInv = list.filter(s => !s.invoiceNo);
  if (noInv.length) {
    if (!await uiConfirm(`Vẫn còn ${noInv.length} lô hàng chưa có số INV. Vẫn xuất báo cáo?`, { title: "Còn lô chưa có số INV", okText: "Vẫn xuất" })) return;
  }

  // Ngày xuất báo cáo (dùng cho nhãn "Đã xuất" / "Dự kiến")
  const today = new Date();
  const todayVN = `${String(today.getDate()).padStart(2,"0")}/${String(today.getMonth()+1).padStart(2,"0")}/${today.getFullYear()}`;
  const reportDateVN = asOf ? fmtDateVN(asOf) : todayVN;

  // Khách hàng dùng LC (cùng danh sách với chức năng gán LC)
  const LC_CUSTOMERS = (await loadLcCustomers(db)).map(x => x.linkedCustomer);
  // Hình thức chuyển phát nhanh / hàng không → FCA
  const FCA_KEYS = ["AIR", "OCS", "DHL", "FEDEX", "EMS", "UPS", "TNT"];

  // Nhóm theo khách hàng — các khách có tiền tố dưới đây gộp thành 1 nhóm.
  // Sau này thêm khách "MNIF XYZ" mới sẽ TỰ ĐỘNG gộp vào nhóm MNIF, không cần sửa code.
  const GROUP_PREFIXES = ["MNIF", "FLEX"];
  const groupKeyOf = name => {
    const up = (name||"").toUpperCase().trim();
    return GROUP_PREFIXES.find(p => up.startsWith(p)) || name;
  };
  const byCustomer = {};
  list.forEach(s => {
    const rawCust = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))][0] || "KHÁC";
    const cust = groupKeyOf(rawCust);
    if (!byCustomer[cust]) byCustomer[cust] = [];
    byCustomer[cust].push(s);
  });
  // Trong mỗi nhóm: sắp theo ngày đóng hàng tăng dần
  Object.values(byCustomer).forEach(arr =>
    arr.sort((a,b) => (a.stuffingDate||"9999") < (b.stuffingDate||"9999") ? -1 : 1));

  const wb = new ExcelJS.Workbook();
  const sheetName = reportDateVN.replaceAll("/","-");   // VD "17-07-2026"
  const ws = wb.addWorksheet(sheetName, { views: [{ showGridLines: true }] });
  ws.columns = [
    { width: 3.5 },  // A Stt
    { width: 6.5 },  // B P.thức giao
    { width: 6.5 },  // C P.thức TT
    { width: 16 },   // D Số & ngày hóa đơn
    { width: 11 },   // E Hợp đồng
    { width: 24 },   // F Mã hàng
    { width: 4.5 },  // G ĐVT
    { width: 8 },    // H Số lượng
    { width: 7.5 },  // I Đơn giá
    { width: 11 },   // J Thành tiền
    { width: 10.5 }, // K Ngày xuất
    { width: 10.5 }, // L Ngày tàu chạy
    { width: 8.5 },  // M Ngày thu tiền
    { width: 8 }     // N Ghi chú
  ];
  // Khổ in: lề hẹp, co vừa chiều ngang 1 trang
  ws.pageSetup = { orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
    margins: { left: 0.25, right: 0.25, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 } };

  const FONT   = { name: "Arial", size: 10 };
  const FONT_B = { name: "Arial", size: 10, bold: true };
  const FONT_H = { name: "Arial", size: 8, bold: true };
  const THIN   = { style: "thin" };
  const BOX    = { top: THIN, left: THIN, right: THIN, bottom: THIN };
  const SIDE   = { left: THIN, right: THIN };                           // chỉ kẻ dọc
  const SIDE_T = { left: THIN, right: THIN, top: THIN };                // kẻ dọc + trên
  const SIDE_B = { left: THIN, right: THIN, bottom: THIN };             // kẻ dọc + dưới
  const setCell = (r, c, val, opt={}) => {
    const cell = ws.getCell(r, c);
    if (val !== undefined && val !== null && val !== "") cell.value = val;
    cell.font = opt.header ? FONT_H : (opt.bold ? FONT_B : FONT);
    if (opt.numFmt) cell.numFmt = opt.numFmt;
    if (opt.align)  cell.alignment = opt.align;
    if (opt.border !== false) cell.border = opt.box || SIDE;
    return cell;
  };
  const fillRow = (r, bd) => { for (let c=1;c<=14;c++){ const cell=ws.getCell(r,c); cell.border=bd; if(!cell.font) cell.font=FONT; } };
  const sideRow = r => fillRow(r, SIDE);   // chỉ kẻ dọc — dùng cho dòng dữ liệu
  const boxRow  = r => fillRow(r, BOX);    // kẻ đủ 4 cạnh — header, CỘNG, TỔNG CỘNG

  // ===== Tiêu đề =====
  ws.getCell("A1").value = "CTY TNHH TOMIYA SUMMIT GARMENT EXPORT";
  ws.getCell("A1").font = { name: "Arial", size: 12, bold: true };
  ws.getCell("A2").value = "Phòng Xuất Nhập Khẩu";
  ws.getCell("A2").font = { name: "Arial", size: 12, bold: true };
  ws.mergeCells("A3:N3");
  ws.getCell("A3").value = "BÁO CÁO NGUỒN THU";
  ws.getCell("A3").font = { name: "Arial", size: 13, bold: true };
  ws.getCell("A3").alignment = { horizontal: "center" };
  ws.mergeCells("A4:N4");
  ws.getCell("A4").value = asOf
    ? `(Từ 01/${mo}/${y} đến 31/${mo}/${y} — tính đến ${fmtDateVN(asOf)})`
    : `(Từ 01/${mo}/${y} đến ${lastDay}/${mo}/${y})`;
  ws.getCell("A4").font = FONT;
  ws.getCell("A4").alignment = { horizontal: "center" };

  // ===== Header bảng 3 tầng (dòng 6-8) =====
  const HC = { horizontal: "center", vertical: "center", wrapText: true };
  ws.mergeCells("A6:A8"); setCell(6,1,"Stt",{header:true,align:HC});
  ws.mergeCells("B6:F6"); setCell(6,2,"TÊN KHÁCH HÀNG",{header:true,align:HC});
  ws.mergeCells("B7:B8"); setCell(7,2,"P.thức\ngiao hàng",{header:true,align:HC});
  ws.mergeCells("C7:C8"); setCell(7,3,"P.thức\nthanh toán",{header:true,align:HC});
  ws.mergeCells("D7:D8"); setCell(7,4,"Số & ngày\nhóa đơn",{header:true,align:HC});
  ws.mergeCells("E7:E8"); setCell(7,5,"Hợp đồng",{header:true,align:HC});
  ws.mergeCells("F7:F8"); setCell(7,6,"Mã hàng",{header:true,align:HC});
  ws.mergeCells("G6:G8"); setCell(6,7,"ĐVT",{header:true,align:HC});
  ws.mergeCells("H6:H8"); setCell(6,8,"SỐ\nLƯỢNG",{header:true,align:HC});
  ws.mergeCells("I6:I8"); setCell(6,9,"ĐƠN\nGIÁ\n(USD)",{header:true,align:HC});
  ws.mergeCells("J6:J8"); setCell(6,10,"THÀNH\nTIỀN\n(USD)",{header:true,align:HC});
  ws.mergeCells("K6:K8"); setCell(6,11,"NGÀY XUẤT\nHÀNG TẠI\nCTY",{header:true,align:HC});
  ws.mergeCells("L6:L8"); setCell(6,12,"NGÀY TÀU\nCHẠY\n(NGÀY BAY)",{header:true,align:HC});
  ws.mergeCells("M6:M8"); setCell(6,13,"NGÀY\nTHU\nTIỀN",{header:true,align:HC});
  ws.mergeCells("N6:N8"); setCell(6,14,"GHI\nCHÚ",{header:true,align:HC});
  for (let r=6;r<=8;r++) boxRow(r);

  // ===== Dữ liệu =====
  let row = 9;
  let stt = 0;
  const custTotalRows = [];   // dòng CỘNG của từng khách (để TỔNG CỘNG cộng lại)

  Object.keys(byCustomer).sort().forEach(cust => {
    stt++;
    const shipments = byCustomer[cust];

    // Dòng tên khách
    setCell(row,1,stt,{bold:true,align:{horizontal:"center"}});
    ws.mergeCells(row,2,row,14);
    setCell(row,2,cust,{bold:true});
    sideRow(row); row++;

    const exported = shipments.filter(isExported);
    const planned  = shipments.filter(s=>!isExported(s));
    const invTotalRows = [];  // dòng tổng từng hóa đơn của khách này

    const renderGroup = (groupShipments, label) => {
      if (!groupShipments.length) return;
      ws.mergeCells(row,2,row,14);
      setCell(row,2,label,{align:{horizontal:"left"}});
      ws.getCell(row,2).font = { name:"Arial", size:10, italic:true, underline:true };
      sideRow(row); row++;

      groupShipments.forEach(s => {
        const orders = s.orders||[];
        if (!orders.length) return;
        const contUp = (s.container||"").toUpperCase();
        const pGiao = FCA_KEYS.some(k => contUp.includes(k)) ? "FCA" : "FOB";
        const pTT   = LC_CUSTOMERS.includes(cust) ? "L/C" : "T/T";
        const firstItemRow = row;
        const invDateStr = fmtDateVN(s.invoiceDate || s.stuffingDate);

        // Lên danh sách DÒNG IN của lô: mỗi mã khai báo gõ tay chèn 1 dòng in đậm trước nhóm
        const plan = [];
        orders.forEach(o => {
          const code = declCodeOfLine(s.id, o);
          if (code) plan.push({ t:"decl", code });
          plan.push({ t:"item", o });
        });

        // P.thức giao / P.thức TT / Số hóa đơn / Ngày xuất / Ngày tàu chạy bám theo
        // DÒNG IN thứ nhất của lô (có thể là dòng mã khai báo), ngày Invoice ở dòng in thứ hai.
        plan.forEach((p, pi) => {
          setCell(row,1,"");
          setCell(row,2, pi===0?pGiao:"", {align:{horizontal:"center"}});
          setCell(row,3, pi===0?pTT:"",   {align:{horizontal:"center"}});
          setCell(row,4, pi===0?(s.invoiceNo||""):(pi===1?`(Ngày: ${invDateStr})`:""));

          if (p.t === "decl") {
            setCell(row,5, p.code, {bold:true});     // chữ tràn sang cột F (F để trống, không merge)
            setCell(row,6,""); setCell(row,7,"");
            setCell(row,8,""); setCell(row,9,""); setCell(row,10,"");
            setCell(row,11, pi===0?invDateStr:"", {align:{horizontal:"center"}});
            setCell(row,12, pi===0?fmtDateVN(s.etd):"", {align:{horizontal:"center"}});
          } else {
            const o = p.o;
            const qty = parseFloat(o.qty)||0;
            const price = parseFloat(o.unitPrice)||0;
            setCell(row,5, o.contract||"");
            setCell(row,6, `${o.items||""}${o.index?`(${o.index})`:""}`);
            setCell(row,7, "Cái", {align:{horizontal:"center"}});
            setCell(row,8, qty, {numFmt:"#,##0"});
            setCell(row,9, price||"", {numFmt:"0.00"});
            setCell(row,10, { formula:`ROUND(H${row}*I${row},2)` }, {numFmt:"#,##0.00"});
            setCell(row,11, pi===0?invDateStr:'"', {align:{horizontal:"center"}});
            setCell(row,12, pi===0?fmtDateVN(s.etd):'"', {align:{horizontal:"center"}});
          }
          setCell(row,13,""); setCell(row,14,"");
          sideRow(row);
          row++;
        });
        // Lô chỉ in đúng 1 dòng → thêm dòng phụ để ghi ngày Invoice
        if (plan.length === 1) {
          setCell(row,4, `(Ngày: ${invDateStr})`);
          sideRow(row);
          row++;
        }
        // Dòng tổng hóa đơn (in đậm, cột D hiện Số TKHQ nếu có) — theo file mẫu
        setCell(row,4, s.tkhq ? `Số TKHQ: ${s.tkhq}` : "", {bold:true});
        setCell(row,8, { formula:`SUM(H${firstItemRow}:H${row-1})` }, {bold:true,numFmt:"#,##0"});
        setCell(row,10,{ formula:`SUM(J${firstItemRow}:J${row-1})` }, {bold:true,numFmt:"#,##0.00"});
        sideRow(row);
        invTotalRows.push(row);
        row++;
      });
    };
    renderGroup(exported, `Đã xuất từ 01/${mo}/${y} đến ${reportDateVN}`);
    renderGroup(planned, `Dự kiến xuất từ ${reportDateVN} đến ${String(lastDay).padStart(2,"0")}/${mo}/${y}`);

    // Dòng CỘNG khách hàng
    setCell(row,4,"CỘNG:",{bold:true,align:{horizontal:"right"}});
    const sumH = invTotalRows.map(r=>`H${r}`).join("+") || "0";
    const sumJ = invTotalRows.map(r=>`J${r}`).join("+") || "0";
    setCell(row,8, { formula: sumH }, {bold:true,numFmt:"#,##0"});
    setCell(row,10,{ formula: sumJ }, {bold:true,numFmt:"#,##0.00"});
    boxRow(row);   // dòng CỘNG: kẻ đủ để tách khối khách hàng
    custTotalRows.push(row);
    row++;
  });

  // ===== TỔNG CỘNG =====
  setCell(row,4,"TỔNG CỘNG:",{bold:true,align:{horizontal:"right"}});
  const gH = custTotalRows.map(r=>`H${r}`).join("+") || "0";
  const gJ = custTotalRows.map(r=>`J${r}`).join("+") || "0";
  setCell(row,8, { formula: gH }, {bold:true,numFmt:"#,##0"});
  setCell(row,10,{ formula: gJ }, {bold:true,numFmt:"#,##0.00"});
  boxRow(row);
  row += 2;

  // ===== Chân ký =====
  ws.getCell(row,10).value = `Ngày ${String(today.getDate()).padStart(2,"0")} tháng ${String(today.getMonth()+1).padStart(2,"0")} năm ${today.getFullYear()}`;
  ws.getCell(row,10).font = FONT;
  row++;
  ws.getCell(row,2).value = "Duyệt bởi:";  ws.getCell(row,2).font = FONT;
  ws.getCell(row,10).value = "Lập bởi:";   ws.getCell(row,10).font = FONT;
  row++;
  ws.getCell(row,10).value = "Phòng XNK";  ws.getCell(row,10).font = FONT;
  row += 4;
  ws.getCell(row,10).value = "NGUYỄN QUỐC THI";   ws.getCell(row,10).font = FONT_B;

  // ===== Tải file =====
  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  const [rd, rm, ry] = reportDateVN.split("/");
  a.download = `Báo cáo nguồn thu ${rd} ${rm} ${ry.slice(2)}.xlsx`;
  a.click();
  URL.revokeObjectURL(a.href);

  showToast("Đã xuất file Excel (có khung + công thức)!");
};

function fmtDateVN(str) {
  if (!str) return "—";
  const d = new Date(str);
  if (isNaN(d)) return str;
  return `${String(d.getDate()).padStart(2,"0")}/${String(d.getMonth()+1).padStart(2,"0")}/${d.getFullYear()}`;
}

// ====== LỊCH (TRANG CHỦ) ======
let calMonth = new Date().getFullYear() + "-" + String(new Date().getMonth()+1).padStart(2,"0");

function showCalendar() {
  hideReportView();
  document.getElementById("calendar-view").style.display = "block";
  document.getElementById("list-view").style.display = "none";
  renderCutoffWarnings();
  renderCalendar();
}
window.__searchOpenCustomer = function(name) {
  showListView("");                                  // "" = tất cả tháng
  setTimeout(() => {
    const sel = document.getElementById("filter-customer");
    if (sel) { sel.value = name; renderList(); }
    document.getElementById("list-view")?.scrollIntoView({behavior:"smooth"});
  }, 50);
};

function showListView(month) {
  hideReportView();
  document.getElementById("calendar-view").style.display = "none";
  document.getElementById("list-view").style.display = "block";
  if (month !== undefined) document.getElementById("filter-month").value = month;
  renderList();
}

// ====== CẢNH BÁO CẮT MÁNG ======
function renderCutoffWarnings() {
  const box = document.getElementById("cutoff-warning");
  if (!box) return;
  if (!isLoggedIn()) { box.innerHTML = ""; return; }
  const now = new Date();
  const items = [];
  allShipments.forEach(s => {
    if (!s.cyCut) return;                                   // không có ngày cắt máng (AIR/LCL) → bỏ
    const ck = s.checklist || {};
    if (ck[8] === "done" || ck[8] === "skip") return;       // đã làm tờ khai → bỏ
    const dt = new Date(s.cyCut + "T" + (s.cyCutTime || "23:59"));
    if (isNaN(dt)) return;
    const diffH = (dt - now) / 3600000;
    if (diffH > 48) return;                                 // còn xa hơn 48h → chưa cảnh báo
    if (diffH < -168) return;                               // quá hạn > 7 ngày → coi như tồn cũ, bỏ
    items.push({ s, dt, diffH });
  });
  if (!items.length) { box.innerHTML = ""; return; }
  items.sort((a,b) => a.dt - b.dt);
  // 4.0: gọn thành 1 dải; bấm 1 lô để mở lô đó
  const chips = items.map(({s, dt, diffH}) => {
    const cust = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(" / ") || "—";
    const overdue = diffH < 0, hrs = Math.round(Math.abs(diffH));
    const dd = String(dt.getDate()).padStart(2,"0") + "/" + String(dt.getMonth()+1).padStart(2,"0");
    return `<button type="button" class="cw-i${overdue?" over":""}" onclick="gotoShipment('${s.id}')" title="INV ${lhEsc(s.invoiceNo||"—")} · Cắt máng ${dd}${s.cyCutTime?" "+lhEsc(s.cyCutTime):""}">
      <b>${lhEsc(cust)}</b><span>${lhEsc(fullPort(s.port))} · cắt ${dd}${s.cyCutTime?" "+lhEsc(s.cyCutTime):""}</span><em>${overdue?`Quá ${hrs} giờ`:`Còn ${hrs} giờ`}</em></button>`;
  }).join("");
  box.innerHTML = `<div class="cw" role="region" aria-label="Sắp cắt máng, chưa làm tờ khai">
    <div class="cw-h"><i class="ti ti-alarm"></i><b>Sắp cắt máng, chưa tờ khai</b><span>${items.length} lô</span></div>
    <div class="cw-l">${chips}</div></div>`;
}

window.gotoShipment = function(id) {
  const s = allShipments.find(x=>x.id===id);
  ["filter-status","filter-customer","filter-invoice"].forEach(fid => {
    const el = document.getElementById(fid); if (el) el.value = "";
  });
  openShipmentPopup(id, s?.period ?? "");
};

document.getElementById("btn-home").addEventListener("click", showCalendar);

// Bấm 1 ngày trên wheel -> mở lịch đúng tháng đó
window.__onWheelDayClick = function(iso) {
  const month = String(iso).slice(0, 7);
  if (month && month !== calMonth) calMonth = month;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(iso))) calSel = String(iso);
  showCalendar();
  document.getElementById("calendar-view").scrollIntoView({ behavior: "smooth", block: "start" });
};
document.getElementById("btn-nav-list").addEventListener("click", () => showListView(calMonth));
document.getElementById("btn-back-calendar").addEventListener("click", showCalendar);

// 4.0: lịch tuần bắt đầu T2, ô cao cố định (tối đa 3 nhãn + "+N lô nữa"), bảng lô của ngày đang chọn bên phải
let calSel = null;   // "YYYY-MM-DD" ngày đang chọn
const CAL_LB = { pk:"Đóng hàng", cut:"Cắt máng", etd:"Tàu chạy" };
const CAL_IC = { pk:"package", cut:"alarm", etd:"ship" };
const CAL_ORD = { cut:0, etd:1, pk:2 };
const CAL_WD = ["Chủ nhật","Thứ 2","Thứ 3","Thứ 4","Thứ 5","Thứ 6","Thứ 7"];
function calEvents() {
  const ev = {};
  const put = (k, t, s) => { if (k) (ev[k] = ev[k] || []).push({ t, s }); };
  allShipments.forEach(s => {
    if (s.stuffingDate && s.stuffingDate !== s.etd) put(s.stuffingDate, "pk", s);
    if (s.cyCut) put(s.cyCut, "cut", s);
    put(s.etd, "etd", s);
  });
  Object.values(ev).forEach(L => L.sort((a,b) => (lhIsDone(a.s) - lhIsDone(b.s)) || (CAL_ORD[a.t] - CAL_ORD[b.t])));
  return ev;
}
function renderCalendar() {
  const [y, m] = calMonth.split("-").map(Number);
  const box = document.getElementById("calendar-box");
  const todayStr = tbLocalISO(new Date());
  if (!calSel || calSel.slice(0,7) !== calMonth) calSel = todayStr.slice(0,7) === calMonth ? todayStr : `${calMonth}-01`;
  const ev = calEvents();
  const custOf = s => [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(" / ") || "—";

  const first = new Date(y, m-1, 1);
  const lead = (first.getDay() + 6) % 7;
  const days = new Date(y, m, 0).getDate();
  const weeks = Math.ceil((lead + days) / 7);
  const start = new Date(y, m-1, 1 - lead);
  let cells = ["T2","T3","T4","T5","T6","T7","CN"].map(d => `<div class="dw${d==="CN"?" sun":""}">${d}</div>`).join("");
  for (let i = 0; i < weeks * 7; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    const k = tbLocalISO(d), sun = d.getDay() === 0, oth = d.getMonth() !== m-1;
    const L = ev[k] || [], mx = sun ? 2 : 3;
    const vis = L.length > mx + 1 ? L.slice(0, mx) : L;
    let e = vis.map(o => {
      const done = lhIsDone(o.s);
      const tip = `${CAL_LB[o.t]}: ${custOf(o.s)} · ${o.s.container||""} · ${o.s.invoiceNo||o.s.booking||"chưa có INV"}`;
      return `<span class="e ${done ? "ok" : o.t}" title="${lhEsc(tip)}"><i class="ti ti-${done ? "circle-check" : CAL_IC[o.t]}" aria-hidden="true"></i><span>${lhEsc(custOf(o.s))}</span></span>`;
    }).join("");
    if (L.length > vis.length) e += `<span class="more">+${L.length - vis.length} lô nữa</span>`;
    cells += `<button type="button" class="c${sun?" sun":""}${oth?" oth":""}${k===todayStr?" td":""}${k===calSel?" sel":""}" data-k="${k}" tabindex="${k===calSel?0:-1}" aria-pressed="${k===calSel}" aria-label="Ngày ${lhDM(k)}, ${L.length || "không có"} việc"><span class="n"><b>${d.getDate()}</b>${L.length?`<small>${L.length}</small>`:""}</span>${e}</button>`;
  }
  const canAdd = isLoggedIn() && perms().addDelete;
  box.innerHTML = `
    <div class="lh-tb">
      <h1>Lịch xuất hàng</h1>
      <div class="lh-box lh-mon"><button type="button" id="cal-prev" aria-label="Tháng trước"><i class="ti ti-chevron-left"></i></button><span class="cal-ml">Tháng ${String(m).padStart(2,"0")}/${y}</span><button type="button" id="cal-next" aria-label="Tháng sau"><i class="ti ti-chevron-right"></i></button></div>
      <button type="button" class="btn" id="cal-today">Hôm nay</button>
      <div class="cal-lg"><span><i class="ti ti-package" style="color:var(--muted)"></i>Đóng hàng</span><span><i class="ti ti-alarm" style="color:var(--warn)"></i>Cắt máng</span><span><i class="ti ti-ship" style="color:var(--pri)"></i>Tàu chạy</span><span><i class="ti ti-circle-check" style="color:var(--done)"></i>Đã hoàn tất</span></div>
      ${canAdd ? `<button type="button" class="btn btn-primary" id="cal-add"><i class="ti ti-plus"></i> Thêm lô hàng</button>` : ""}
    </div>
    <div class="cal-lay">
      <div class="cal4"><div class="g" id="cal-g" role="grid" aria-label="Lịch tháng ${m}/${y}">${cells}</div></div>
      <aside class="cal-day" aria-live="polite" id="cal-day"></aside>
    </div>`;
  renderCalDay(ev);

  document.getElementById("cal-prev").addEventListener("click", () => { calMonth = shiftMonth(calMonth,-1); calSel = null; renderCalendar(); });
  document.getElementById("cal-next").addEventListener("click", () => { calMonth = shiftMonth(calMonth,1); calSel = null; renderCalendar(); });
  document.getElementById("cal-today").addEventListener("click", () => {
    calSel = tbLocalISO(new Date()); calMonth = calSel.slice(0,7); renderCalendar();
  });
  document.getElementById("cal-add")?.addEventListener("click", () => document.getElementById("btn-add-shipment")?.click());
  const g = document.getElementById("cal-g");
  g.addEventListener("click", e => {
    const c = e.target.closest("[data-k]"); if (!c) return;
    calSel = c.dataset.k;
    if (calSel.slice(0,7) !== calMonth) { calMonth = calSel.slice(0,7); renderCalendar(); return; }
    g.querySelectorAll(".c").forEach(x => { const on = x.dataset.k === calSel; x.classList.toggle("sel", on); x.setAttribute("aria-pressed", String(on)); x.tabIndex = on ? 0 : -1; });
    renderCalDay(ev);
  });
  g.addEventListener("keydown", e => {
    const M = { ArrowLeft:-1, ArrowRight:1, ArrowUp:-7, ArrowDown:7 }[e.key];
    if (!M) return;
    e.preventDefault();
    const d = new Date(calSel + "T00:00:00"); d.setDate(d.getDate() + M);
    calSel = tbLocalISO(d);
    if (calSel.slice(0,7) !== calMonth) calMonth = calSel.slice(0,7);
    renderCalendar();
    document.querySelector(`#cal-g [data-k="${calSel}"]`)?.focus();
  });
}
function renderCalDay(ev) {
  const box = document.getElementById("cal-day");
  if (!box) return;
  const today = tbLocalISO(new Date());
  const d = new Date(calSel + "T00:00:00");
  const L = (ev || calEvents())[calSel] || [];
  const cnt = {}; L.forEach(o => cnt[o.t] = (cnt[o.t]||0) + 1);
  const sty = { cut:"background:var(--warnbg);color:var(--warn)", etd:"background:var(--soft);color:var(--pri)", pk:"background:var(--band);color:var(--ink)" };
  let h = `<div class="dh"><h2>${CAL_WD[d.getDay()]}, ${lhDM(calSel)}${calSel===today?" · Hôm nay":""}</h2><div class="sum">${
    L.length ? ["cut","etd","pk"].filter(t=>cnt[t]).map(t => `<span style="${sty[t]}"><i class="ti ti-${CAL_IC[t]}"></i>${cnt[t]} ${CAL_LB[t].toLowerCase()}</span>`).join("")
             : `<span style="color:var(--muted);padding:0">Không có việc</span>`}</div></div>`;
  if (!isLoggedIn()) { box.innerHTML = h + `<div class="dl"><div class="emp">Đăng nhập để xem lịch xuất hàng.</div></div>`; return; }
  if (!L.length) { box.innerHTML = h + `<div class="dl"><div class="emp">Ngày này không có lô nào đóng hàng, cắt máng hay tàu chạy.</div></div>`; return; }
  h += `<div class="dl">`;
  ["cut","etd","pk"].forEach(t => {
    const G = L.filter(o => o.t === t);
    if (!G.length) return;
    h += `<div class="sg"><i class="ti ti-${CAL_IC[t]}"></i>${CAL_LB[t]} (${G.length})</div>`;
    G.forEach((o, i) => {
      const s = o.s, mode = lhMode(s);
      const { done, total, pct } = getProgress(s.checklist);
      const custs = [...new Set((s.orders||[]).map(x=>x.customer).filter(Boolean))].join(" / ") || "—";
      const ck8 = lhStepDone(s, 8);
      h += `<div class="cd" style="animation-delay:${i*40}ms">
        <div class="a"><span class="nm" title="${lhEsc(custs)}">${lhEsc(custs)}</span>${s.container?`<span class="chip">${lhEsc(s.container)}</span>`:""}<span class="pct">${done}/${total}</span></div>
        <div class="b">${lhEsc(fullPort(s.port))} · ${lhEsc(s.invoiceNo || "chưa có INV")}</div>
        <div class="bar"><i style="width:${pct}%"></i></div>
        <div class="kv"><span>${mode==="AIR"?"Chuyến bay":mode==="CPN"?"Chuyển phát":"Tàu"}</span>${s.vessel?`<b>${lhEsc(s.vessel)}</b>`:`<em>chưa có</em>`}
          ${s.cyCut?`<span>Cắt máng</span><b>${lhDM(s.cyCut)}${s.cyCutTime?` · ${lhEsc(s.cyCutTime)}`:""}</b>`:""}
          ${s.etd?`<span>Tàu chạy</span><b>${lhDM(s.etd)}</b>`:""}
          <span>Số TKHQ</span>${s.tkhq?`<b>${lhEsc(s.tkhq)}</b>`:`<em${ck8?' class="q"':""}>chưa có${t==="cut"&&!ck8?" (cần làm trước giờ cắt)":""}</em>`}</div>
        <div class="ac"><button type="button" class="p" onclick="openShipmentPopup('${s.id}','${s.period||""}')"><i class="ti ti-external-link"></i> Mở lô</button>${!isGuest()?`<button type="button" onclick="toggleDocMenu(event,'${s.id}')"><i class="ti ti-file-export"></i> Chứng từ</button>`:""}</div>
      </div>`;
    });
  });
  box.innerHTML = h + `</div>`;
}

function shiftMonth(ym, delta) {
  let [y,m] = ym.split("-").map(Number);
  m += delta;
  if (m < 1) { m = 12; y--; } else if (m > 12) { m = 1; y++; }
  return `${y}-${String(m).padStart(2,"0")}`;
}

// Popup chi tiết lô từ lịch — chuyển sang danh sách và mở card
window.openShipmentPopup = function(shipId, month) {
  showListView(month !== undefined ? month : calMonth);
  setTimeout(() => {
    const card = document.getElementById("card-"+shipId);
    if (card) {
      const detail = document.getElementById("detail-"+shipId);
      const cv = document.getElementById("cv-"+shipId);
      if (detail && !detail.classList.contains("open")) toggleCard(shipId);
      card.scrollIntoView({behavior:"smooth", block:"center"});
      card.style.transition = "box-shadow .3s";
      card.style.boxShadow = "0 0 0 3px var(--pri)";
      setTimeout(()=>{ card.style.boxShadow = ""; }, 1600);
    } else {
      // Lô không nằm trong tháng / tình trạng đang lọc → bỏ lọc rồi thử lại
      document.getElementById("filter-month").value = "";
      document.getElementById("filter-status").value = "";
      lhKpiStep = null;
      renderList();
      setTimeout(() => {
        const card2 = document.getElementById("card-"+shipId);
        if (card2) {
          if (!document.getElementById("detail-"+shipId)?.classList.contains("open")) toggleCard(shipId);
          card2.scrollIntoView({behavior:"smooth", block:"center"});
          card2.style.transition = "box-shadow .3s";
          card2.style.boxShadow = "0 0 0 3px var(--pri)";
          setTimeout(()=>{ card2.style.boxShadow = ""; }, 1600);
        }
      }, 100);
    }
  }, 100);
};

// ====== FIRESTORE REALTIME (chỉ chạy khi đã đăng nhập) ======
// ====== ĐỒNG BỘ WIDGET TOPBAR/SIDEBAR/FAB ======
function tbCustLabel(s) {
  const names = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))];
  return names.length ? names.join(" / ") : "—";
}
function tbLocalISO(d) {
  return `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
}
function syncTopbarWidgets() {
  // 1. Wheel ngày: sự kiện đóng hàng / tàu chạy
  const evMap = {};
  const ensure = (k) => (evMap[k] = evMap[k] || { pack: [], ship: [] });
  allShipments.forEach(s => {
    const label = `${tbCustLabel(s)}${s.invoiceNo ? " · " + s.invoiceNo : ""}`;
    if (s.stuffingDate) ensure(s.stuffingDate).pack.push(label);
    if (s.etd) ensure(s.etd).ship.push(label);
  });
  updateWheelEvents(evMap);

  // 2. Tổng quan — theo tháng đang chọn ở bộ lọc; "Tất cả tháng" → dùng tháng hiện tại
  const now = new Date();
  const selMonth = document.getElementById("filter-month")?.value || "";
  const curMonth = selMonth || `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const inMonth = allShipments.filter(s =>
    s.period ? s.period === curMonth : (s.stuffingDate||"").slice(0,7) === curMonth
  );
  const stepDone = (s, id) => {
    const v = (s.checklist||{})[id];
    return v === "done" || v === "skip";
  };
  const PIPELINE_STEPS = [
    { id: 3,  label: "Request Booking" },
    { id: 4,  label: "Đã có Booking" },
    { id: 5,  label: "Đã có HS + CO Form" },
    { id: 8,  label: "Tờ khai hải quan" },
    { id: 9,  label: "Gửi chứng từ nháp" },
    { id: 11, label: "Hoàn tất lô hàng", last: true },
  ];
  updateSidebarStats({
    monthLabel: `${curMonth.slice(5)}/${curMonth.slice(0,4)}`,
    total: inMonth.length,
    rows: PIPELINE_STEPS.map(p => ({
      label: p.label,
      count: inMonth.filter(s => stepDone(s, p.id)).length,
      last: !!p.last,
    })),
  });

  // 3. FAB cảnh báo: (a) cắt máng hôm nay/mai chưa tờ khai, (b) tàu chạy >5 ngày chưa hoàn tất
  const today = tbLocalISO(now);
  const tmrD = new Date(now); tmrD.setDate(tmrD.getDate()+1);
  const tmr = tbLocalISO(tmrD);
  const d5 = new Date(now); d5.setDate(d5.getDate()-5);
  const iso5 = tbLocalISO(d5);
  const warns = [];
  allShipments.forEach(s => {
    // (a) chưa tờ khai mà sắp cắt máng
    const ck8 = (s.checklist||{})[8];
    if (s.cyCut && ck8 !== "done" && ck8 !== "skip" && (s.cyCut === today || s.cyCut === tmr)) {
      warns.push({
        id: s.id,
        title: `${tbCustLabel(s)} — ${fullPort(s.port)}`,
        sub: `INV ${s.invoiceNo||"—"} · Cắt máng ${formatDate(s.cyCut)}${s.cyCutTime ? " " + s.cyCutTime : ""} · chưa tờ khai`,
        when: s.cyCut === today ? "today" : "tomorrow",
      });
      return;
    }
    // (b) tàu đã chạy quá 5 ngày mà lô chưa hoàn tất (hay quên gửi chứng từ gốc)
    if (s.etd && s.etd <= iso5 && getProgress(s.checklist).pct < 100) {
      const days = Math.round((now - new Date(s.etd)) / 86400000);
      warns.push({
        id: s.id,
        title: `${tbCustLabel(s)} — ${fullPort(s.port)}`,
        sub: `INV ${s.invoiceNo||"—"} · Tàu chạy ${days} ngày trước · lô chưa hoàn tất`,
        when: "late",
      });
    }
  });
  // 4.0: lô chưa xong mà tên khách trong đơn không khớp trang Khách hàng
  allShipments.forEach(s => {
    if (lhIsDone(s)) return;
    const unl = lhUnlinked(s);
    if (!unl.length) return;
    warns.push({
      id: s.id,
      title: `${tbCustLabel(s)} — ${fullPort(s.port)}`,
      sub: `INV ${s.invoiceNo||"—"} · Tên khách "${unl.join(", ")}" không khớp trang Khách hàng`,
      when: "nolink",
    });
  });
  // 4.3: LC không đủ tiền / khách chưa có LC (lô còn từ 15 ngày trở xuống tới Ngày đóng hàng)
  lcWarnings(allShipments, allLC, lcCusts).forEach(w => warns.push({
    id: w.s.id, when: w.kind,
    title: `${tbCustLabel(w.s)} — ${fullPort(w.s.port)}`,
    sub: w.text,
  }));
  const _rank = { today: 0, tomorrow: 1, lc: 2, nolc: 3, nolink: 4, late: 5 };
  warns.sort((a,b) => _rank[a.when] - _rank[b.when]);
  updateFabWarnings(warns, (shipId) => {
    const s = allShipments.find(x => x.id === shipId);
    if (!s) return;
    window.openShipmentPopup(shipId, s.period || (s.stuffingDate||"").slice(0,7) || calMonth);
  });
}

let _unsubShipments = null;
function startData() {
  if (_unsubShipments) return;
  const q = query(collection(db,"shipments"), orderBy("createdAt","desc"));
  _unsubShipments = onSnapshot(q, snap => {
    allShipments = snap.docs.map(d => ({id:d.id, ...d.data()}));
    renderList();
    renderCutoffWarnings();
    syncTopbarWidgets();
    if (document.getElementById("calendar-view").style.display !== "none") renderCalendar();
    const _rv = document.getElementById("report-view");
    if (_rv && _rv.style.display !== "none") {
      if (_rv.dataset.tab === "tk") runStats(); else { bcPreviewNT(); bcPreviewBX(); }
    }
  }, err => { console.warn("Firestore:", err.message); });
  // 4.0: đọc danh sách khách để báo lô "chưa liên kết khách hàng" (chỉ đọc)
  if (!_unsubCustomers) {
    _unsubCustomers = onSnapshot(collection(db,"customers"), snap => {
      allCustomers = snap.docs.map(d => ({ id: d.id, ...d.data() }));
      renderList();
      syncTopbarWidgets();
    }, err => { console.warn("Firestore customers:", err.message); });
  }
  if (!_unsubLC.length) {
    const redraw = () => { renderList(); syncTopbarWidgets(); };
    _unsubLC = [
      onSnapshot(collection(db,"lc"), snap => { allLC = snap.docs.map(d => ({ id: d.id, ...d.data() })); redraw(); }, err => { console.warn("Firestore lc:", err.message); }),
      onSnapshot(doc(db,"settings","lcCustomers"), snap => { const l = snap.exists() ? snap.data().list : null; lcCusts = Array.isArray(l) && l.length ? l : DEFAULT_LC_CUSTOMERS; redraw(); }, err => { console.warn("Firestore lcCustomers:", err.message); }),
    ];
  }
}
function stopData() {
  if (_unsubShipments) { _unsubShipments(); _unsubShipments = null; }
  if (_unsubCustomers) { _unsubCustomers(); _unsubCustomers = null; }
  _unsubLC.forEach(f => f()); _unsubLC = [];
  allLC = [];
  allCustomers = [];
  allShipments = [];
}

// ====== BACKUP DỮ LIỆU ======
async function downloadBackup() {
  try {
    showToast("Đang tạo backup...");
    const { collection:col, getDocs } = await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js");
    const names = ["shipments","customers","lc","forwarders","declarations","payments","settings","users"];
    const data = { _exportedAt: new Date().toISOString() };
    for (const n of names) {
      const snap = await getDocs(col(db, n));
      data[n] = snap.docs.map(d => ({ id:d.id, ...d.data() }));
    }
    const blob = new Blob([JSON.stringify(data, null, 2)], { type:"application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    const today = new Date().toISOString().slice(0,10);
    a.href = url; a.download = `backup-xuatkhau-${today}.json`;
    document.body.appendChild(a); a.click(); a.remove();
    URL.revokeObjectURL(url);
    try { localStorage.setItem("lastBackup", today); } catch(e){}
    showToast("Đã tải file backup!");
  } catch (e) {
    showToast("Lỗi backup: " + (e.message||e));
  }
}
const _btnBackup = document.getElementById("btn-backup");
if (_btnBackup) _btnBackup.addEventListener("click", downloadBackup);
const _btnRestore = document.getElementById("btn-restore");
if (_btnRestore) _btnRestore.addEventListener("click", () => openRestore());
const _btnDnSettings = document.getElementById("btn-debitnote-settings");
if (_btnDnSettings) _btnDnSettings.addEventListener("click", () => openDebitNoteSettings());
const _btnStats = document.getElementById("btn-stats");
if (_btnStats) _btnStats.addEventListener("click", () => openStats());

// ====== KHÔI PHỤC TỪ FILE BACKUP (chỉ admin) ======
const RESTORE_COLS = ["shipments", "customers", "lc", "forwarders", "declarations", "payments", "settings", "users"];
const RESTORE_LABEL = { shipments:"Lô hàng", customers:"Khách hàng", lc:"LC", forwarders:"Forwarder",
  declarations:"Định mức", payments:"Thanh toán", settings:"Cài đặt", users:"Tài khoản" };
// Mặc định KHÔNG tick khi khôi phục (dễ ghi đè nhầm quyền / cài đặt)
const RESTORE_DEFAULT_OFF = ["settings", "users"];
let _restoreData = null;

window.openRestore = function() {
  if (!isAdmin()) { showToast("Chỉ Admin mới được khôi phục dữ liệu."); return; }
  let m = document.getElementById("modal-restore");
  if (!m) {
    m = document.createElement("div");
    m.className = "modal-backdrop";
    m.id = "modal-restore";
    m.innerHTML = `<div class="modal" style="max-width:560px">
      <div class="modal-title">
        <span><i class="ti ti-database-import"></i> Khôi phục từ file backup</span>
        <span class="modal-close" onclick="closeModalById('modal-restore')"><i class="ti ti-x"></i></span>
      </div>
      <div id="restore-body"></div>
    </div>`;
    document.body.appendChild(m);
  }
  document.getElementById("restore-body").innerHTML = `
    <div style="background:var(--amber-bg);border:0.5px solid var(--amber-border);color:var(--amber-text);border-radius:8px;padding:10px 14px;font-size:12.5px;margin-bottom:14px">
      <b>Đọc kỹ trước khi dùng:</b> chức năng này ghi dữ liệu từ file backup vào hệ thống đang chạy.
      Nên <b>bấm Backup dữ liệu ngay bây giờ</b> để có bản lùi, phòng khi chọn nhầm file.
    </div>
    <div class="form-group">
      <label class="form-label">Chọn file backup (.json)</label>
      <input type="file" class="form-input" id="restore-file" accept=".json,application/json">
    </div>
    <div id="restore-preview"></div>`;
  document.getElementById("restore-file").addEventListener("change", handleRestoreFile);
  openModal("modal-restore");
};

async function handleRestoreFile(e) {
  const file = e.target.files[0];
  if (!file) return;
  const box = document.getElementById("restore-preview");
  try {
    const text = await file.text();
    const data = JSON.parse(text);
    const bad = RESTORE_COLS.every(c => !Array.isArray(data[c]));
    if (bad) throw new Error("Không thấy dữ liệu quen thuộc trong file này.");
    _restoreData = data;

    // Đếm hiện trạng để so sánh
    const cur = {};
    for (const c of RESTORE_COLS) {
      const snap = await getDocs(collection(db, c));
      cur[c] = new Set(snap.docs.map(d => d.id));
    }

    const rows = RESTORE_COLS.map(c => {
      const arr = Array.isArray(data[c]) ? data[c] : [];
      const add = arr.filter(x => x.id && !cur[c].has(x.id)).length;
      const over = arr.filter(x => x.id && cur[c].has(x.id)).length;
      const has = arr.length > 0;
      const checked = has && !RESTORE_DEFAULT_OFF.includes(c);
      return `<tr>
        <td><label style="display:flex;gap:6px;align-items:center;cursor:${has?"pointer":"default"}">
          <input type="checkbox" class="rst-col" value="${c}" ${checked?"checked":""} ${has?"":"disabled"}>
          ${RESTORE_LABEL[c]}</label></td>
        <td style="text-align:right">${cur[c].size}</td>
        <td style="text-align:right">${arr.length}</td>
        <td style="text-align:right;color:var(--green-text)"><b>+${add}</b></td>
        <td style="text-align:right;color:var(--amber-text)">${over}</td>
      </tr>`;
    }).join("");

    box.innerHTML = `
      <div style="font-size:12.5px;color:var(--text-muted);margin-bottom:6px">
        File tạo lúc: <b>${data._exportedAt ? new Date(data._exportedAt).toLocaleString("vi-VN") : "không rõ"}</b>
      </div>
      <table class="data-table" style="font-size:12.5px;margin-bottom:14px">
        <thead><tr>
          <th>Nhóm</th><th style="text-align:right">Đang có</th><th style="text-align:right">Trong file</th>
          <th style="text-align:right">Sẽ thêm</th><th style="text-align:right">Trùng ID</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>
      <div style="font-size:12px;color:var(--text-muted);margin:-8px 0 14px">
        Tick nhóm muốn khôi phục. <b>Cài đặt</b> và <b>Tài khoản</b> mặc định không tick. Tài khoản chỉ khôi phục vai trò/nickname, không khôi phục email/mật khẩu đăng nhập.
      </div>
      <div class="form-group">
        <label class="form-label">Cách khôi phục</label>
        <label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;cursor:pointer;margin-bottom:8px">
          <input type="radio" name="rst-mode" value="add" checked style="margin-top:3px">
          <span><b>Chỉ thêm mục còn thiếu</b> <span style="color:var(--green-text)">(an toàn)</span><br>
          <span style="color:var(--text-muted);font-size:12px">Mục đang có giữ nguyên, không bị đụng tới. Dùng khi lỡ xóa nhầm.</span></span>
        </label>
        <label style="display:flex;gap:8px;align-items:flex-start;font-size:13px;cursor:pointer">
          <input type="radio" name="rst-mode" value="overwrite" style="margin-top:3px">
          <span><b>Ghi đè bằng dữ liệu trong file</b> <span style="color:var(--red-text)">(nguy hiểm)</span><br>
          <span style="color:var(--text-muted);font-size:12px">Mục trùng ID sẽ bị thay bằng bản trong file — sửa đổi sau ngày backup sẽ mất.</span></span>
        </label>
      </div>
      <div class="form-footer">
        <button type="button" class="btn" onclick="closeModalById('modal-restore')">Hủy</button>
        <button type="button" class="btn btn-primary" onclick="doRestore()"><i class="ti ti-database-import"></i> Khôi phục</button>
      </div>`;
  } catch (err) {
    _restoreData = null;
    box.innerHTML = `<div style="background:var(--red-bg);border:0.5px solid var(--red-border);color:var(--red-text);border-radius:8px;padding:10px 14px;font-size:12.5px">
      Không đọc được file: ${err.message||err}<br>Hãy chọn đúng file <b>backup-xuatkhau-....json</b> tải từ nút Backup.
    </div>`;
  }
}

window.doRestore = async function() {
  if (!_restoreData) return;
  if (!isAdmin()) { showToast("Chỉ Admin mới được khôi phục dữ liệu."); return; }
  const mode = document.querySelector('input[name="rst-mode"]:checked')?.value || "add";
  const cols = [...document.querySelectorAll('.rst-col:checked')].map(x => x.value);
  if (!cols.length) { showToast("Chưa chọn nhóm nào để khôi phục."); return; }

  // Xác nhận 2 lớp
  if (!await uiConfirm(mode === "overwrite"
    ? "GHI ĐÈ dữ liệu hiện tại bằng file backup?\n\nCác sửa đổi sau ngày backup sẽ MẤT. Tiếp tục?"
    : "Thêm các mục còn thiếu từ file backup vào hệ thống?",
    mode === "overwrite"
      ? { title: "Ghi đè dữ liệu?", danger: true, icon: "database-import", okText: "Tiếp tục" }
      : { title: "Khôi phục dữ liệu?", icon: "database-import", tone: "blue", okText: "Khôi phục" })) return;
  if (mode === "overwrite") {
    const t = await uiPrompt('Xác nhận lần cuối: gõ chữ GHI DE (không dấu) rồi bấm OK:',
      { title: "Xác nhận lần cuối", icon: "database-import", tone: "red", danger: true, match: "GHI DE", placeholder: "GHI DE", okText: "Ghi đè dữ liệu",
        html: "Gõ chữ <b>GHI DE</b> để ghi đè dữ liệu bằng file backup." });
    if ((t||"").trim().toUpperCase() !== "GHI DE") { showToast("Đã hủy khôi phục."); return; }
  }

  try {
    showToast("Đang khôi phục, đừng đóng trình duyệt...");
    let added = 0, over = 0;
    for (const c of cols) {
      const arr = Array.isArray(_restoreData[c]) ? _restoreData[c] : [];
      if (!arr.length) continue;
      const snap = await getDocs(collection(db, c));
      const existing = new Set(snap.docs.map(d => d.id));

      let batch = writeBatch(db);
      let n = 0;
      for (const item of arr) {
        if (!item.id) continue;
        const exists = existing.has(item.id);
        if (exists && mode === "add") continue;   // giữ nguyên bản đang có
        const { id, ...body } = item;
        batch.set(doc(db, c, id), body);
        exists ? over++ : added++;
        if (++n >= 400) { await batch.commit(); batch = writeBatch(db); n = 0; }
      }
      if (n) await batch.commit();
    }
    closeModal("modal-restore");
    showToast(`Khôi phục xong: thêm ${added} mục${over ? `, ghi đè ${over} mục` : ""}.`);
  } catch (e) {
    showToast("Lỗi khôi phục: " + (e.message||e));
  }
};

// Nhắc backup mỗi thứ 6 (chỉ admin, mỗi ngày 1 lần)
function maybeFridayBackup() {
  if (!isAdmin()) return;
  const now = new Date();
  if (now.getDay() !== 5) return;   // 5 = thứ 6
  const today = now.toISOString().slice(0,10);
  try {
    if (localStorage.getItem("backupReminded") === today) return;
    localStorage.setItem("backupReminded", today);
  } catch(e){}
  setTimeout(async () => {
    if (await uiConfirm("Hôm nay thứ 6 — bạn có muốn tải file backup dữ liệu về máy không?\n\n(Nên lưu thêm 1 bản lên Google Drive cho chắc.)", { title: "Tải backup cuối tuần?", icon: "download", tone: "blue", okText: "Tải backup", cancelText: "Để sau" })) downloadBackup();
  }, 1200);
}

onAuthChange(user => {
  updateAdminUI();
  if (user) {
    startData();
    maybeFridayBackup();
    // Vào từ trang khác qua nút Lô hàng / Báo cáo / Backup
    if (location.hash.startsWith("#cal-")) {
      const iso = location.hash.slice(5);
      history.replaceState(null, "", location.pathname);
      setTimeout(() => window.__onWheelDayClick(iso), 400);
    } else if (location.hash === "#list") {
      history.replaceState(null, "", location.pathname);
      setTimeout(() => showListView(calMonth), 300);
    } else if (location.hash === "#reports" && !isGuest()) {
      history.replaceState(null, "", location.pathname);
      setTimeout(() => showReportView("bc"), 600);
    } else if (location.hash === "#backup" && isAdmin()) {
      history.replaceState(null, "", location.pathname);
      setTimeout(() => downloadBackup(), 600);
    } else if (location.hash === "#restore" && isAdmin()) {
      history.replaceState(null, "", location.pathname);
      setTimeout(() => openRestore(), 600);
    } else if (location.hash === "#debitnote-settings" && isAdmin()) {
      history.replaceState(null, "", location.pathname);
      setTimeout(() => openDebitNoteSettings(), 600);
    } else if (location.hash === "#stats" && !isGuest()) {
      history.replaceState(null, "", location.pathname);
      setTimeout(() => showReportView("tk"), 600);
    } else if (location.hash.startsWith("#edit-ship-")) {
      // 4.1: từ tab Ước tính chi phí bấm "Sửa lô" → chờ lô tải xong rồi mở cửa sổ Sửa lô
      const shipId = decodeURIComponent(location.hash.slice(11));
      history.replaceState(null, "", location.pathname);
      let tries = 0;
      const t = setInterval(() => {
        if (allShipments.some(x => x.id === shipId)) { clearInterval(t); if (isAdmin()) openEditShipment(shipId); }
        else if (++tries > 40) { clearInterval(t); showToast("Không tìm thấy lô hàng này."); }
      }, 250);
    } else if (location.hash.startsWith("#kh-")) {
      // 4.0: từ trang Khách hàng "Xem tất cả lô của khách" → danh sách lô, tất cả tháng, lọc theo khách
      const name = decodeURIComponent(location.hash.slice(4));
      history.replaceState(null, "", location.pathname);
      setTimeout(() => {
        document.getElementById("filter-month").value = "";
        document.getElementById("filter-status").value = "";
        showListView("");
        const sel = document.getElementById("filter-customer");
        const opt = [...sel.options].find(o => o.value && normName(o.value) === normName(name));
        if (opt) { sel.value = opt.value; renderList(); }
      }, 900);
    } else if (location.hash.startsWith("#search-")) {
      const q = decodeURIComponent(location.hash.slice(8));
      history.replaceState(null, "", location.pathname);
      setTimeout(() => {
        const inp = document.getElementById("tb-search-input");
        if (inp) { inp.value = q; inp.focus(); inp.dispatchEvent(new Event("input")); }
      }, 700);
    }
  } else {
    stopData();
    showCalendar();   // về lịch trống
    renderCalendar();
  }
});

showCalendar();       // hiện lịch ngay khi tải trang (trống nếu chưa đăng nhập)
renderCalendar();

// ====== 3.3b: PHÍM TẮT CHO CÁC CỬA SỔ (chỉ trang chính, bản máy tính) ======
// Esc = đóng cửa sổ trên cùng (đã gõ mà chưa lưu thì hỏi lại); Ctrl+Enter = bấm nút chính màu xanh.
// Cửa sổ có bảng Excel (Handsontable) không dùng Esc để đóng — Esc ở đó vẫn là hủy sửa ô.
window.__kbdModals = true;
function topOpenModal() {
  const list = [...document.querySelectorAll(".modal-backdrop.open")];
  return list.length ? list[list.length - 1] : null;
}
document.addEventListener("input", e => {
  const m = e.target.closest && e.target.closest(".modal-backdrop.open");
  if (m) m.dataset.dirty = "1";
}, true);
document.addEventListener("change", e => {
  const m = e.target.closest && e.target.closest(".modal-backdrop.open");
  if (m) m.dataset.dirty = "1";
}, true);
document.addEventListener("keydown", async e => {
  if (document.querySelector(".ui-dlg-backdrop")) return;   // đang có hộp thoại 3.3a, để nó tự xử lý
  if (e.key === "Escape") {
    if (document.getElementById("doc-floating-menu") || document.getElementById("co-floating-menu")) { closeDocMenu?.(); return; }
    const m = topOpenModal();
    if (!m || m.querySelector(".handsontable")) return;
    if (e.target.closest && e.target.closest(".handsontable")) return;
    e.preventDefault();
    if (m.dataset.dirty) {
      const v = await uiDialog({ title: "Đóng mà không lưu?", message: "Các thay đổi vừa nhập trong cửa sổ này sẽ mất.",
        icon: "alert-triangle", tone: "amber",
        buttons: [{ label: "Đóng, bỏ thay đổi", value: "close", cls: "btn-danger" }, { label: "Ở lại", value: null, cls: "btn-primary" }] });
      if (v !== "close") return;
    }
    const x = m.querySelector(".modal-close");
    if (x) x.click(); else closeModal(m.id);
    delete m.dataset.dirty;
  } else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
    const m = topOpenModal();
    if (!m || m.querySelector(".handsontable")) return;
    const prim = [...m.querySelectorAll(".btn-primary")].filter(b => b.offsetParent !== null && !b.disabled);
    if (prim.length !== 1) return;   // không rõ nút nào là nút chính thì không làm gì
    e.preventDefault();
    prim[0].click();
  }
});

