import { db } from "./firebase-config.js";
import { isAdmin, isGuest, isLoggedIn, loginUser, logout, onAuthChange, perms, canEditAnyCol, nickname, resetPassword } from "./auth.js";
import { initTopbar, updateWheelEvents, updateSidebarStats, updateFabWarnings } from "./topbar.js";
import { showToast, formatDate, fullPort, getProgress, getStatus, progColor, CHECKLIST_STEPS, openModal, closeModal, pdfFileName, siCustomerName, normName, findCustomerByName, saveGuard, loadLcCustomers, uiConfirm, uiAlert, uiPrompt, uiDialog } from "./utils.js";
import {
  collection, addDoc, onSnapshot, doc, updateDoc, deleteDoc, serverTimestamp, query, orderBy, setDoc, writeBatch, getDocs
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
    document.getElementById("list-view").style.display = "none";
    document.getElementById("calendar-view").style.display = "";
  }
  renderList();
}

document.getElementById("btn-login-toggle").addEventListener("click", async () => {
  if (isLoggedIn()) { await logout(); showToast("Đã đăng xuất"); }
  else openModal("modal-login");
});

async function doLogin() {
  const email = document.getElementById("f-login-email").value;
  const pw = document.getElementById("f-admin-pw").value;
  const errEl = document.getElementById("login-error");
  errEl.style.display = "none";
  document.getElementById("login-info").style.display = "none";
  try {
    await loginUser(email, pw);
    closeModal("modal-login");
    document.getElementById("f-admin-pw").value = "";
    showToast("Đăng nhập thành công!");
    // onAuthChange sẽ tự cập nhật giao diện + tải dữ liệu
  } catch (e) {
    errEl.style.display = "block";
  }
}
document.getElementById("btn-do-login").addEventListener("click", doLogin);
document.getElementById("f-admin-pw").addEventListener("keydown", e => {
  if (e.key === "Enter") doLogin();
});
document.getElementById("f-login-email").addEventListener("keydown", e => {
  if (e.key === "Enter") document.getElementById("f-admin-pw").focus();
});

// Quên mật khẩu: gửi link đặt lại qua email
document.getElementById("link-forgot").addEventListener("click", async (ev) => {
  ev.preventDefault();
  const email = (document.getElementById("f-login-email").value || "").trim();
  const errEl = document.getElementById("login-error");
  const infoEl = document.getElementById("login-info");
  errEl.style.display = "none"; infoEl.style.display = "none";
  if (!email) { errEl.textContent = "Nhập email vào ô trên rồi bấm Quên mật khẩu."; errEl.style.display = "block"; return; }
  try {
    await resetPassword(email);
    infoEl.textContent = "Đã gửi link đặt lại mật khẩu tới " + email + ". Kiểm tra hộp thư (cả mục Spam).";
    infoEl.style.display = "block";
  } catch (e) {
    errEl.textContent = "Không gửi được. Kiểm tra lại email.";
    errEl.style.display = "block";
  }
});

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
    height: 420,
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
});

// ----- Parse từ bảng import thành các lô -----
let parsedPlan = [];

function parseDate2(str) {
  if (!str) return "";
  str = String(str).trim();
  // Định dạng MM/DD hoặc MM/DD/YYYY (kiểu Nhật: tháng trước, ngày sau)
  let m = str.match(/^(\d{1,2})[-/](\d{1,2})(?:[-/](\d{2,4}))?$/);
  if (m) {
    const mo = m[1], day = m[2];
    const y = m[3] ? (m[3].length===2 ? "20"+m[3] : m[3]) : new Date().getFullYear();
    return `${y}-${mo.padStart(2,"0")}-${day.padStart(2,"0")}`;
  }
  // "05-Jul" dạng
  m = str.match(/^(\d{1,2})[-\s]([A-Za-z]{3})/);
  if (m) {
    const months = {jan:1,feb:2,mar:3,apr:4,may:5,jun:6,jul:7,aug:8,sep:9,oct:10,nov:11,dec:12};
    const mo = months[m[2].toLowerCase()];
    if (mo) return `${new Date().getFullYear()}-${String(mo).padStart(2,"0")}-${m[1].padStart(2,"0")}`;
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
  document.getElementById("import-summary").textContent =
    `${shipments.length} lô · ${shipments.filter(s=>s.matched).length} trùng · ${shipments.filter(s=>!s.matched).length} mới`;
  document.getElementById("import-step1").style.display = "none";
  document.getElementById("import-step2").style.display = "";
});

function renderImportPreview() {
  document.getElementById("import-preview-tbody").innerHTML = parsedPlan.map((ns,i) => {
    const m = !!ns.matched;
    const sample = ns.orders.slice(0,2).map(o=>o.items).filter(Boolean).join(", ");
    const custs = [...new Set(ns.orders.map(o=>o.customer).filter(Boolean))].join(", ");
    return `<tr style="background:${m?'var(--amber-bg)':''}">
      <td style="text-align:center">${m?"⚠️":"🆕"}</td>
      <td><b>${fullPort(ns.pod)}</b><br><span style="font-size:11px;color:var(--text-muted)">ETD ${ns.etd||"—"} · Đóng ${ns.stuffingDate||"—"}</span></td>
      <td><input type="month" value="${ns.period||""}" onchange="setImportPeriod(${i},this.value)" style="font-size:12px;padding:3px 6px;border:0.5px solid var(--border-md);border-radius:6px;background:var(--bg-card);color:var(--text)"></td>
      <td><span class="badge badge-blue" style="font-size:11px">${ns.container||"?"}</span></td>
      <td>${ns.orders.length}</td>
      <td style="font-size:11px;color:${m?'var(--amber-text)':'var(--green-text)'}">${m?"Có":"Mới"}</td>
      <td>${m
        ? `<select style="font-size:12px;padding:3px 6px;border:0.5px solid var(--border-md);border-radius:6px;background:var(--bg-card)" onchange="setImportAction(${i},this.value)">
             <option value="overwrite" ${ns.action==="overwrite"?"selected":""}>Ghi đè lô cũ</option>
             <option value="create" ${ns.action==="create"?"selected":""}>Ghi mới (tách riêng)</option>
             <option value="skip" ${ns.action==="skip"?"selected":""}>Bỏ qua</option>
           </select>`
        : `<span style="font-size:11px;color:var(--green-text)">Tạo mới</span>`}</td>
      <td style="font-size:11px;color:var(--text-muted)">${sample}${ns.orders.length>2?"...":""}</td>
      <td style="font-size:12px">${custs}</td>
    </tr>`;
  }).join("");
}
window.setImportAction = (i,v) => { parsedPlan[i].action = v; };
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

// ====== DANH SÁCH CARD ======
function sortShipments(list) {
  return [...list].sort((a,b) => {
    const da = a.stuffingDate || a.shipDate || "9999";
    const db2 = b.stuffingDate || b.shipDate || "9999";
    if (da !== db2) return da < db2 ? -1 : 1;
    return getProgress(b.checklist).pct - getProgress(a.checklist).pct;
  });
}

function renderList() {
  const filterVal = document.getElementById("filter-status").value;
  const filterMonth = document.getElementById("filter-month").value;
  const filterCust = document.getElementById("filter-customer").value;
  const filterInv = (document.getElementById("filter-invoice").value || "").trim().toLowerCase();
  const container = document.getElementById("shipment-list");
  const admin = isAdmin();

  // Đổ danh sách tháng vào dropdown
  const months = [...new Set(allShipments.map(s=>s.period).filter(Boolean))].sort().reverse();
  const monthSel = document.getElementById("filter-month");
  const curMonth = monthSel.value;
  monthSel.innerHTML = `<option value="">Tất cả tháng</option>` + months.map(m => {
    const [y,mo] = m.split("-");
    return `<option value="${m}" ${m===curMonth?"selected":""}>Tháng ${mo}/${y}</option>`;
  }).join("");

  // Đổ danh sách khách hàng vào dropdown (lấy từ đơn hàng các lô)
  const custs = [...new Set(allShipments.flatMap(s => (s.orders||[]).map(o=>o.customer)).filter(Boolean))].sort();
  const custSel = document.getElementById("filter-customer");
  const curCust = custSel.value;
  custSel.innerHTML = `<option value="">Tất cả khách</option>` + custs.map(c =>
    `<option value="${c}" ${c===curCust?"selected":""}>${c}</option>`).join("");

  const openCards = new Set();
  document.querySelectorAll(".card-detail.open").forEach(el => openCards.add(el.id.replace("detail-","")));

  let list = sortShipments(allShipments);
  if (filterVal) {
    list = list.filter(s => {
      const { label } = getStatus(s.checklist);
      return (filterVal==="done"&&label==="Hoàn tất") || (filterVal==="booking"&&label==="Chờ booking")
          || (filterVal==="processing"&&label==="Đang xử lý") || (filterVal==="pending"&&label==="Chờ xử lý");
    });
  }
  if (filterMonth) {
    list = list.filter(s => s.period === filterMonth);
  }
  if (filterCust) {
    list = list.filter(s => (s.orders||[]).some(o => o.customer === filterCust));
  }
  if (filterInv) {
    list = list.filter(s => (s.invoiceNo||"").toLowerCase().includes(filterInv));
  }

  document.getElementById("shipment-count").textContent = list.length + " lô hàng · sắp theo ngày đóng hàng";
  if (!list.length) {
    container.innerHTML = `<div class="empty-state"><i class="ti ti-package"></i><p>Chưa có lô hàng nào</p></div>`;
    return;
  }
  container.innerHTML = "";
  list.forEach(s => container.appendChild(buildCard(s, admin)));
  openCards.forEach(id => {
    document.getElementById("detail-"+id)?.classList.add("open");
    document.getElementById("cv-"+id)?.classList.add("open");
  });
}

function buildCard(s, admin) {
  const { done, total, pct } = getProgress(s.checklist);
  const status = getStatus(s.checklist);
  const isAir = (s.container||"").toUpperCase().includes("AIR");
  const isDone = done === total;
  const card = document.createElement("div");
  card.className = "shipment-card";
  card.id = "card-"+s.id;
  // Card hoàn tất → nền xanh nhẹ (có bản dark trong style.css)
  if (isDone) card.classList.add("card-done");

  // === Lộ trình vận chuyển: 4 mốc (tô theo mốc đã qua, cắt máng khẩn cấp nháy đỏ) ===
  const _todayISO = tbLocalISO(new Date());
  const _tmrD = new Date(); _tmrD.setDate(_tmrD.getDate()+1);
  const _tmrISO = tbLocalISO(_tmrD);
  const _ck8 = (s.checklist||{})[8];
  const cutUrgent = s.cyCut && _ck8 !== "done" && _ck8 !== "skip" && (s.cyCut === _todayISO || s.cyCut === _tmrISO);
  const routeNodes = [
    { ic:"building-warehouse", date:s.stuffingDate, label:"Đóng hàng" },
    { ic:"scissors",           date:s.cyCut,        label:"Cắt máng", urgent:cutUrgent },
    { ic:"plane-departure",    date:s.etd,          label:"ETD" },
    { ic:"ship",               date:s.eta,          label:"Arrival" },
  ];
  let timelineHTML = "";
  routeNodes.forEach((n,i) => {
    const passed = n.date && n.date <= _todayISO;
    if (i>0) {
      const prev = routeNodes[i-1];
      const prevPassed = prev.date && prev.date <= _todayISO;
      timelineHTML += `<div class="ch-tl-line${prevPassed?" tlp":""}"></div>`;
    }
    const icCls = n.urgent ? "tlu" : passed ? "tlp" : "tlo";
    timelineHTML += `<div class="ch-tl-node"><div class="ch-tl-ic ${icCls}"><i class="ti ti-${n.ic}"></i></div><div class="ch-tl-date${n.urgent?" tlu-date":""}">${formatDate(n.date)}</div><div class="ch-tl-lbl">${n.label}</div></div>`;
  });

  // === Tàu + container / hình thức xuất ===
  const C = (s.container||"").toUpperCase();
  let bigMode = null;
  if (C.includes("AIR")) bigMode = { txt:"AIR", color:"blue" };
  else if (C.includes("LCL")) bigMode = { txt:"LCL", color:"teal" };
  else if (C.includes("CPN")) bigMode = { txt:"CPN", color:"amber" };
  else if (C.includes("KNQ")) bigMode = { txt:"KNQ", color:"purple" };
  const conts = (s.containers && s.containers.length) ? s.containers
              : (s.contNo||s.sealNo) ? [{type:"", no:s.contNo, seal:s.sealNo}] : [];
  let contHTML;
  if (!bigMode && conts.length) {
    const rows = conts.map(c => {
      const tcls = (c.type||"").includes("40") ? "ch-cont-type t40" : "ch-cont-type";
      return `<div class="ch-cont-line"><span class="${tcls}">${c.type||"CONT"}</span><span class="ch-cont-no">${c.no||"—"}</span><span class="ch-cont-seal">Seal: ${c.seal||"—"}</span></div>`;
    }).join("");
    const more = conts.length > 3 ? `<div class="ch-cont-more">${conts.length} container — cuộn để xem hết</div>` : "";
    contHTML = `<div class="ch-cont-list">${rows}</div>${more}`;
  } else {
    const big = bigMode || { txt:(s.container||"—"), color:"gray" };
    contHTML = `<div><span class="ch-mode-chip ${big.color}">${big.txt}</span></div>`;
  }

  // === Thanh tiến trình các bước (bấm để đổi trạng thái nếu là admin) ===
  const nextStep = CHECKLIST_STEPS.find(st => {
    const v = (s.checklist||{})[st.id];
    return v !== "done" && v !== "skip";
  });
  const stepbarHTML = CHECKLIST_STEPS.map(step => {
    const state = (s.checklist||{})[step.id] || "pending";
    let cls = state==="done"?"done":state==="skip"?"skip":"pending";
    if (nextStep && step.id === nextStep.id) cls += " next";
    return `<div class="ch-step ${cls}" title="${step.label}" ${admin?`style="cursor:pointer" onclick="ckToggle('${s.id}',${step.id},'${state}',${step.skippable})"`:""}><span class="ch-step-num">${step.short}</span><span class="ch-step-bar"></span></div>`;
  }).join("");

  const ordersCount = (s.orders||[]).length;

  const listHTML = CHECKLIST_STEPS.map(step => {
    const state = (s.checklist||{})[step.id] || "pending";
    let cls = "ck-list-item" + (state==="done"?" ck-done":state==="skip"?" ck-skipped":"");
    if (nextStep && step.id === nextStep.id) cls += " ck-next";
    const ic = state==="done"?"check":state==="skip"?"minus":"circle-dashed";
    return `<div class="${cls}" title="${step.label}" ${admin?"style='cursor:pointer'":""} onclick="${admin?`ckToggle('${s.id}',${step.id},'${state}',${step.skippable})`:''}">
      <i class="ti ti-${ic} ck-ic"></i><span class="ck-name2">${step.label}</span></div>`;
  }).join("");

  const customers = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))];
  const custLabel = customers.length ? customers.join(" / ")+" — " : "";
  const periodLabel = s.period ? (() => { const [y,mo]=s.period.split("-"); return `Tháng ${mo}/${y}`; })() : "";

  card.innerHTML = `
    <div class="sc-accent ${isDone?"ok":""}"></div>
    <div class="card-head">
      <div class="ch-id">
        <div class="ch-title"><i class="ti ti-world ch-globe"></i><span>${custLabel}${fullPort(s.port)}</span></div>
        <div class="ch-pills">
          <span class="badge ${isAir?"badge-gray":"badge-blue"}">${s.container||"?"}</span>
          <span class="badge badge-gray"><i class="ti ti-package"></i> ${ordersCount} đơn hàng</span>
          <span class="badge ${status.cls}">${status.label}</span>
        </div>
        <div class="ch-meta">
          ${s.invoiceNo?`<span><i class="ti ti-file-invoice"></i>INV: ${s.invoiceNo}</span>`:""}
          ${s.booking?`<span><i class="ti ti-bookmark"></i>Booking: ${s.booking}</span>`:""}
          ${s.tkhq?`<span><i class="ti ti-stamp"></i>Số TKHQ: ${s.tkhq}</span>`:""}
          ${s.lcId?`<span><i class="ti ti-credit-card"></i>Đã gán LC</span>`:""}
        </div>
      </div>
      <div class="ch-route">
        <div class="ch-sec-label"><i class="ti ti-route"></i>Lộ trình vận chuyển</div>
        <div class="ch-timeline">${timelineHTML}</div>
      </div>
      <div class="ch-vessel">
        <div class="ch-sec-label2"><i class="ti ti-${isAir?"plane":"ship"}"></i><span>${s.vessel||"Chưa có tàu"}</span></div>
        ${contHTML}
      </div>
      <div class="ch-status">
        <div class="ch-status-top">
          <button class="btn btn-sm" onclick="toggleCard('${s.id}')" style="padding:3px 9px">Chi tiết <i class="ti ti-chevron-down chevron" id="cv-${s.id}"></i></button>
          ${!isGuest() ? `<button class="btn btn-sm btn-export" onclick="toggleDocMenu(event,'${s.id}')" style="padding:3px 9px"><i class="ti ti-file-export"></i> Chứng từ <i class="ti ti-chevron-down"></i></button>` : ""}
        </div>
        <div class="ch-prog">
          <div class="ch-prog-head"><span>${done} / ${total} bước</span><span class="ch-pct">${pct}%</span></div>
          <div class="ch-stepbar">${stepbarHTML}</div>
        </div>
        <div class="ch-period">
          ${nextStep ? `<span class="ch-wait" title="Bước chưa xong: ${nextStep.label}">Chờ: ${nextStep.label}</span>` : `<span class="ch-wait"></span>`}
          <span class="period-label" ${admin?`onclick="editPeriod('${s.id}')" style="cursor:pointer;font-size:12px;font-weight:500;color:var(--blue-text);border:0.5px dashed var(--blue-border);padding:3px 8px;border-radius:var(--radius-md)" title="Bấm để sửa tháng"`:`style="font-size:12px;font-weight:500;color:var(--blue-text)"`}>${periodLabel || (admin?"+ Gán tháng":"")}</span></div>
      </div>
    </div>
    <div class="card-detail" id="detail-${s.id}">
      <div style="display:flex;align-items:stretch">
        <div style="flex:1;min-width:0;overflow-x:auto">
          <div class="detail-inner">
            ${buildReadonlyTable(s.orders||[])}
            <div class="action-row" style="margin-top:10px;display:flex;gap:6px;flex-wrap:wrap">
              ${canEditAnyCol() ? `<button class="btn btn-sm btn-primary" onclick="openEditOrders('${s.id}')"><i class="ti ti-table"></i> Chỉnh sửa (Excel)</button>` : ""}
              ${canEditAnyCol() ? `<button class="btn btn-sm" onclick="openShipMark('${s.id}')"><i class="ti ti-tag"></i> Shipping Mark</button>` : ""}
              ${admin ? `<button class="btn btn-sm" onclick="openAssignLC('${s.id}')"><i class="ti ti-credit-card"></i> Gán LC</button>` : ""}
              ${admin ? `<button class="btn btn-sm" onclick="openEditShipment('${s.id}')"><i class="ti ti-edit"></i> Sửa lô hàng</button>` : ""}
              ${admin ? `<button class="btn btn-sm btn-danger" onclick="deleteShipment('${s.id}')"><i class="ti ti-trash"></i> Xóa lô</button>` : ""}
            </div>
          </div>
        </div>
        <div style="width:178px;flex-shrink:0;border-left:0.5px solid var(--border);padding:10px;background:var(--bg-secondary)">
          <div style="font-size:11px;font-weight:500;color:var(--text-muted);margin-bottom:7px">Tiến trình</div>
          <div class="ck-list">${listHTML}</div>
        </div>
      </div>
    </div>`;
  return card;
}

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

window.toggleCard = function(id) {
  const detail = document.getElementById("detail-"+id);
  const cv = document.getElementById("cv-"+id);
  const open = detail.classList.contains("open");
  detail.classList.toggle("open", !open);
  cv.classList.toggle("open", !open);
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
window.openEditOrders = function(shipId) {
  editShipId = shipId;
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;
  document.getElementById("edit-orders-title").textContent = `Chỉnh sửa: ${fullPort(s.port)} (${s.container||"?"})`;
  openModal("modal-edit-orders");

  setTimeout(() => {
    const cont = document.getElementById("hot-edit");
    if (editHot) { editHot.destroy(); editHot = null; }
    const data = (s.orders||[]).map(o => ({...o}));
    while (data.length < 5) data.push({});
    editHot = new Handsontable(cont, {
      data,
      columns: EDIT_COLS,
      colHeaders: EDIT_COLS.map(c=>c.title),
      rowHeaders: true,
      height: 440,
      width: "100%",
      stretchH: "none",
      minSpareRows: 3,
      contextMenu: true,
      licenseKey: "non-commercial-and-evaluation",
      beforePaste: attachPasteCleaner(EDIT_COLS),
      cells: (row, col) => {
        const cp = EDIT_COLS[col];
        if (cp && cp.readOnly) return { className: "ht-readonly-cell", readOnly: true };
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
        changes.forEach(([r]) => { if (d[r]) computeRow(d[r]); });
        editHot.render();
      }
    });
  }, 50);
};

document.getElementById("btn-add-edit-row").addEventListener("click", () => {
  if (editHot) editHot.alter("insert_row_below", editHot.countRows()-1);
});

document.getElementById("btn-save-edit-orders").addEventListener("click", async () => {
  if (!editHot || !editShipId) return;
  if (!await uiConfirm("Lưu tất cả thay đổi trong bảng?", { title: "Lưu thay đổi?", icon: "device-floppy", tone: "blue", okText: "Lưu" })) return;
  const data = editHot.getSourceData()
    .filter(r => (r.items||"").toString().trim() || (r.customer||"").toString().trim())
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
  if (!await saveGuard(updateDoc(doc(db,"shipments",editShipId), { orders: data }))) return;
  closeModal("modal-edit-orders");
  showToast(`Đã lưu ${data.length} đơn hàng!`);
});

// ====== SỬA THÔNG TIN LÔ ======
window.openEditShipment = function(id) {
  const s = allShipments.find(x=>x.id===id);
  if (!s) return;
  document.getElementById("edit-shipment-body").innerHTML = `
    <form id="form-edit-ship">
      <div class="form-row">
        <div class="form-group"><label class="form-label">Ngày đóng hàng</label><input type="date" class="form-input" id="es-stuffing" value="${s.stuffingDate||""}"></div>
        <div class="form-group"><label class="form-label">ETD (Ngày tàu đi) *</label><input type="date" class="form-input" id="es-etd" value="${s.etd||""}" required></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Cảng (POD)</label><input class="form-input" id="es-port" value="${s.port||""}"></div>
        <div class="form-group"><label class="form-label">Phương thức vận chuyển</label><input class="form-input" id="es-container" value="${s.container||""}" placeholder="20F*1, 40HC*2, AIR, LCL, KNQ..." oninput="window._refreshFclLock&&window._refreshFclLock()"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Tên tàu / Hãng bay</label><input class="form-input" id="es-vessel" value="${s.vessel||""}"></div>
        <div class="form-group"><label class="form-label">ETA (Ngày tàu đến)</label><input type="date" class="form-input" id="es-eta" value="${s.eta||""}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Ngày cắt máng (Cut off)</label><input type="date" class="form-input" id="es-cycut" value="${s.cyCut||""}"></div>
        <div class="form-group"><label class="form-label">Giờ cắt máng</label><input type="time" class="form-input" id="es-cycut-time" value="${s.cyCutTime||""}"></div>
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Số Booking</label><input class="form-input" id="es-booking" value="${s.booking||""}" placeholder="SITSGYKW506862"></div>
        <div class="form-group"></div>
      </div>
      <div class="form-group">
        <label class="form-label">Danh sách Container</label>
        <div id="es-cont-list"></div>
        <button type="button" class="btn btn-sm" id="es-add-cont" style="margin-top:6px"><i class="ti ti-plus"></i> Thêm container</button>
        <div id="es-cont-note" style="display:none;font-size:12px;color:var(--text-muted);margin-top:6px"><i class="ti ti-lock"></i> Phương thức này không dùng container — danh sách đã khóa.</div>
      </div>
      <div class="form-group">
        <label class="form-label">Lô hàng thuộc tháng (MM/YYYY)</label>
        <input type="month" class="form-input" id="es-period" value="${s.period||""}">
      </div>
      <div class="form-row">
        <div class="form-group"><label class="form-label">Số hóa đơn (Invoice No.)</label><input class="form-input" id="es-invoice" value="${s.invoiceNo||""}" placeholder="862/26 -NPT"></div>
        <div class="form-group"><label class="form-label">Ngày hóa đơn</label><input type="date" class="form-input" id="es-invdate" value="${s.invoiceDate||""}"></div>
      </div>
      <div class="form-group">
        <label class="form-label">Số TKHQ (Tờ khai hải quan)</label>
        <input class="form-input" id="es-tkhq" value="${s.tkhq||""}" placeholder="VD: 308730154260" maxlength="12" inputmode="numeric">
        <div class="field-hint" id="es-tkhq-hint"></div>
      </div>
      <div class="form-footer">
        <button type="button" class="btn" onclick="closeModalById('modal-edit-shipment')">Hủy</button>
        <button type="submit" class="btn btn-primary"><i class="ti ti-check"></i> Lưu</button>
      </div>
    </form>`;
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
    });
    closeModal("modal-edit-shipment");
    showToast("Đã cập nhật lô hàng!");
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
    if (contNoteEl) contNoteEl.style.display = fcl ? "none" : "block";
    if (fcl) refreshGwState();
  };
  // Dải kiểm tra khớp tổng lô (chỉ hiện khi từ 2 cont)
  window._refreshContSum = function() {
    const rows = [...contListEl.querySelectorAll(".es-cont-row")];
    let bar = document.getElementById("es-cont-sum");
    if (!bar) {
      bar = document.createElement("div");
      bar.id = "es-cont-sum";
      bar.style.cssText = "font-size:11.5px;border-radius:var(--radius-md);padding:7px 10px;margin-top:2px";
      contListEl.parentNode.insertBefore(bar, contListEl.nextSibling);
    }
    // Đánh số CONT 1, CONT 2... và bật/tắt tầng chi tiết
    const multi = rows.length >= 2;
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
      bar.style.background = "var(--red-bg)";
      bar.style.color = "var(--red-text)";
      bar.style.border = "0.5px solid var(--red-border, var(--red-text))";
      bar.innerHTML = `⚠ Lệch so với tổng lô: ${bad.join(" · ")} — Kiểm tra lại trước khi lưu.`;
    } else {
      bar.style.background = "var(--green-bg)";
      bar.style.color = "var(--green-text)";
      bar.style.border = "0.5px solid var(--green-border, var(--green-text))";
      bar.innerHTML = `✓ Đã khớp tổng lô: ${r2(tCtns).toLocaleString()} ctns · ${r2(tGw).toLocaleString()} G.W · ${r2(tCbm).toLocaleString()} CBM`;
    }
  };

  const CONT_GRID_COLS = "48px 68px 136px 136px 68px 32px";
  function addContRow(c = {}) {
    const row = document.createElement("div");
    row.className = "es-cont-row";
    row.style.cssText = "border:0.5px solid var(--border-md);border-radius:var(--radius-md);padding:8px;margin-bottom:7px;background:var(--bg-card)";
    row.innerHTML = `
      <div style="display:grid;grid-template-columns:${CONT_GRID_COLS};gap:6px;align-items:end;margin-bottom:7px">
        <span class="ec-badge" style="font-size:9.5px;font-weight:700;color:var(--green-text);background:var(--green-bg);border-radius:5px;display:flex;align-items:center;justify-content:center;height:32px;overflow:hidden;white-space:nowrap;padding:0 2px">CONT</span>
        <div>
          <div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">Loại cont</div>
          <select class="form-select ec-type" style="width:100%;font-size:10.5px;padding:0 4px;height:32px">
            ${["20GP","40DC","40HC"].map(t=>`<option value="${t}" ${c.type===t?"selected":""}>${t}</option>`).join("")}
          </select>
        </div>
        <div>
          <div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">Số Cont</div>
          <input class="form-input ec-no" value="${c.no||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px">
        </div>
        <div>
          <div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">Số Seal</div>
          <input class="form-input ec-seal" value="${c.seal||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px">
        </div>
        <div>
          <div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">Tare cont</div>
          <input class="form-input ec-tare" type="number" step="any" value="${c.tare||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px" title="Trọng lượng vỏ container (kg) — luôn cần nhập để xuất VGM đúng, kể cả lô chỉ có 1 container">
        </div>
        <button type="button" class="btn btn-sm btn-danger ec-del" style="height:32px;width:32px;padding:0;display:flex;align-items:center;justify-content:center" title="Xóa container này"><i class="ti ti-trash" style="font-size:14px"></i></button>
      </div>
      <div class="field-hint ec-hint" style="padding-left:128px;margin:-3px 0 6px"></div>
      <div class="ec-detail" style="display:none;grid-template-columns:${CONT_GRID_COLS};gap:6px">
        <span></span>
        <div><div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">Số Thùng</div><input class="form-input ec-ctns" type="number" step="any" value="${c.ctns||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px" title="Số carton đóng trong cont này"></div>
        <div><div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">N.W</div><input class="form-input ec-nw" type="number" step="any" value="${c.nw||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px" title="Net weight cont này"></div>
        <div><div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">G.W</div><input class="form-input ec-gw" type="number" step="any" value="${c.gw||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px" title="Gross weight cont này"></div>
        <div><div style="font-size:10.5px;color:var(--blue-text);margin-bottom:2px;white-space:nowrap">CBM</div><input class="form-input ec-cbm" type="number" step="any" value="${c.cbm||""}" style="width:100%;padding:0 6px;height:32px;font-size:12.5px" title="Thể tích cont này"></div>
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
  const bodyHtml = cleanEmailHtml(fillEmailTemplate(bodyTpl, vars).replace(/\n/g,"<br>"));

  document.getElementById("email-body").innerHTML = `
    <div style="display:flex;flex-direction:column;gap:8px;margin-bottom:12px">
      <div style="display:flex;gap:8px;align-items:center">
        <span style="width:50px;font-size:12px;font-weight:500;color:var(--text-muted)">To:</span>
        <input class="form-input" id="em-to" value="${mailTo}" style="flex:1;font-size:12px">
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <span style="width:50px;font-size:12px;font-weight:500;color:var(--text-muted)">CC:</span>
        <input class="form-input" id="em-cc" value="${mailCc}" style="flex:1;font-size:12px">
      </div>
      <div style="display:flex;gap:8px;align-items:center">
        <span style="width:50px;font-size:12px;font-weight:500;color:var(--text-muted)">Subject:</span>
        <input class="form-input" id="em-subject" value="${subject.replace(/"/g,'&quot;')}" style="flex:1;font-size:12px">
      </div>
    </div>
    <div style="font-size:11px;color:var(--text-muted);margin-bottom:6px;display:flex;justify-content:space-between;align-items:center">
      <span>Sửa trực tiếp nội dung bên dưới nếu cần. "Copy nội dung" giữ nguyên bảng khi dán vào Gmail/Outlook; "Mở Mail" chỉ gửi được bản chữ thường (giới hạn của mailto).</span>
      <button type="button" class="btn btn-sm" onclick="cleanCurrentEditor('em-body')"><i class="ti ti-eraser"></i> Dọn khoảng trắng</button>
    </div>
    <div class="rich-edit" id="em-body" contenteditable="true">${bodyHtml}</div>`;
  setupRichEditor(document.getElementById("em-body"));

  window._emailData = { mailTo, mailCc };
  openModal("modal-email");
};
document.getElementById("btn-copy-email").addEventListener("click", async () => {
  const el = document.getElementById("em-body");
  if (!el) return;
  const html = el.innerHTML;
  const text = el.innerText;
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
      range.selectNodeContents(el);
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
document.getElementById("filter-month").addEventListener("change", () => { renderList(); syncTopbarWidgets(); });
document.getElementById("filter-customer").addEventListener("change", renderList);
document.getElementById("filter-invoice").addEventListener("input", renderList);

// ====== GÁN LC ======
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

  let body;
  if (!lcKey) {
    body = `<div style="font-size:13px;color:var(--text-muted);padding:8px 0">
      Lô này không thuộc khách hàng dùng LC (${lcCustomers.map(x=>x.key===x.linkedCustomer?x.key:`${x.key}/${x.linkedCustomer}`).join(", ")}).
    </div>
    <div class="form-footer"><button class="btn" onclick="closeModalById('modal-assign-lc')">Đóng</button></div>`;
  } else {
    const relevant = lcList.filter(x=>x.lcKey===lcKey).sort((a,b)=>(b.issueDate||"").localeCompare(a.issueDate||""));
    if (!relevant.length) {
      body = `<div style="font-size:13px;color:var(--text-muted);padding:8px 0">
        Khách <b>${lcKey}</b> chưa có LC nào. Vào trang LC để tạo trước.
      </div>
      <div class="form-footer"><button class="btn" onclick="closeModalById('modal-assign-lc')">Đóng</button></div>`;
    } else {
      const opts = relevant.map(lc => {
        const checked = s.lcId === lc.id ? "checked" : "";
        const statusTxt = lc.status==="active" ? "Đang hoạt động" : "Đã kết thúc";
        return `<label style="display:flex;align-items:center;gap:8px;padding:10px;border:0.5px solid var(--border-md);border-radius:var(--radius-md);cursor:pointer;margin-bottom:6px">
          <input type="radio" name="assign-lc" value="${lc.id}" ${checked}>
          <div><div style="font-weight:500">${lc.name} <span style="font-size:11px;color:var(--text-muted)">(${statusTxt})</span></div>
          <div style="font-size:11px;color:var(--text-muted)">Amount: ${(parseFloat(lc.amount)||0).toLocaleString()} USD · Hạn: ${formatDate(lc.expiry)||"—"}</div></div>
        </label>`;
      }).join("");
      body = `<div style="font-size:12px;color:var(--text-muted);margin-bottom:10px">Khách LC: <b>${lcKey}</b>. Chọn LC để gán lô này (số tiền INV sẽ trừ vào LC đó):</div>
        ${(() => {
          // Bảng kiểm điều kiện để INV được cộng vào LC
          const exported = (s.checklist||{})[8]==="done" || (s.checklist||{})[8]==="skip";
          const hasInv = !!s.invoiceNo, hasInvDate = !!s.invoiceDate;
          const hasPrice = (s.orders||[]).length>0 && (s.orders||[]).every(o => parseFloat(o.unitPrice)>0);
          const chk = (ok,label) => `<div style="font-size:12px;display:flex;align-items:center;gap:6px;color:${ok?'var(--green-text)':'var(--red-text)'}">
            <i class="ti ti-${ok?'circle-check':'circle-x'}"></i> ${label}</div>`;
          const allOk = exported && hasInv && hasInvDate && hasPrice;
          return `<div style="background:${allOk?'var(--green-bg)':'var(--warn-soft)'};border-radius:var(--radius-md);padding:10px 12px;margin-bottom:12px">
            <div style="font-size:11px;font-weight:500;margin-bottom:6px;color:var(--text-muted)">ĐIỀU KIỆN ĐỂ INV CỘNG VÀO LC:</div>
            ${chk(exported,"Đã làm tờ khai Hải quan (bước 8)")}
            ${chk(hasInv,"Có Số hóa đơn (Invoice No.)")}
            ${chk(hasInvDate,"Có Ngày hóa đơn")}
            ${chk(hasPrice,"Tất cả mã hàng có Giá gia công")}
            ${allOk?'<div style="font-size:11px;color:var(--green-text);margin-top:6px">✓ Đủ điều kiện — INV sẽ tự cộng vào LC</div>':'<div style="font-size:11px;color:var(--amber-text);margin-top:6px">⚠ Còn thiếu — vẫn gán được nhưng INV chưa cộng vào LC</div>'}
          </div>`;
        })()}
        ${opts}
        <label style="display:flex;align-items:center;gap:8px;padding:8px;cursor:pointer;color:var(--text-muted)">
          <input type="radio" name="assign-lc" value="" ${!s.lcId?"checked":""}> Không gán LC
        </label>
        <div class="form-footer">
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
// ====== SHIPPING MARK (ghi chú theo lô, copy được) ======
window.openShipMark = function(shipId) {
  const s = allShipments.find(x=>x.id===shipId);
  if (!s) return;
  const safe = (s.shipMark||"").replace(/&/g,"&amp;").replace(/</g,"&lt;");
  document.getElementById("shipmark-body").innerHTML = `
    <div style="font-size:12px;color:var(--text-muted);margin-bottom:8px">Gõ hoặc dán shipping mark cho lô này (giữ nguyên khoảng trắng như Excel). Bấm <b>Lưu</b> để lưu theo lô, <b>Copy</b> để chép cả khối.</div>
    <textarea id="sm-text" spellcheck="false" style="width:100%;min-height:240px;font-family:ui-monospace,Menlo,Consolas,monospace;font-size:13px;line-height:1.5;white-space:pre;padding:10px 12px;border:0.5px solid var(--border-md);border-radius:var(--radius-md);background:var(--bg-card)">${safe}</textarea>
    <div class="form-footer" style="justify-content:space-between">
      <button type="button" class="btn" id="sm-copy"><i class="ti ti-copy"></i> Copy</button>
      <div style="display:flex;gap:8px">
        <button type="button" class="btn" onclick="closeModalById('modal-shipmark')">Đóng</button>
        <button type="button" class="btn btn-primary" id="sm-save"><i class="ti ti-device-floppy"></i> Lưu</button>
      </div>
    </div>`;
  document.getElementById("sm-copy").addEventListener("click", () => {
    const ta = document.getElementById("sm-text");
    ta.select(); ta.setSelectionRange(0, ta.value.length);
    try { document.execCommand("copy"); } catch(e){}
    if (navigator.clipboard) navigator.clipboard.writeText(ta.value).catch(()=>{});
    showToast("Đã copy shipping mark!");
  });
  document.getElementById("sm-save").addEventListener("click", async () => {
    if (!await saveGuard(updateDoc(doc(db,"shipments",shipId), { shipMark: document.getElementById("sm-text").value }))) return;
    closeModal("modal-shipmark");
    showToast("Đã lưu shipping mark!");
  });
  openModal("modal-shipmark");
};

// ====== THỐNG KÊ NHIỀU THÁNG ======
window.openStats = function() {
  if (isGuest()) { showToast("Tài khoản Khách chỉ được xem, không dùng chức năng này."); return; }
  let m = document.getElementById("modal-stats");
  if (!m) {
    m = document.createElement("div");
    m.className = "modal-backdrop";
    m.id = "modal-stats";
    m.innerHTML = `<div class="modal" style="max-width:720px">
      <div class="modal-title">
        <span><i class="ti ti-chart-histogram"></i> Thống kê theo tháng</span>
        <span class="modal-close" onclick="closeModalById('modal-stats')"><i class="ti ti-x"></i></span>
      </div>
      <div id="stats-body"></div>
    </div>`;
    document.body.appendChild(m);
  }
  const now = new Date();
  const toM = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  const f = new Date(now.getFullYear(), now.getMonth()-2, 1);
  const fromM = `${f.getFullYear()}-${String(f.getMonth()+1).padStart(2,"0")}`;
  document.getElementById("stats-body").innerHTML = `
    <div class="form-row-3" style="align-items:flex-end">
      <div class="form-group"><label class="form-label">Từ tháng</label><input type="month" class="form-input" id="st-from" value="${fromM}"></div>
      <div class="form-group"><label class="form-label">Đến tháng</label><input type="month" class="form-input" id="st-to" value="${toM}"></div>
      <div class="form-group"><button type="button" class="btn btn-primary" style="width:100%" onclick="runStats()"><i class="ti ti-search"></i> Xem thống kê</button></div>
    </div>
    <div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:14px">
      <button type="button" class="btn btn-sm" onclick="statsQuick(3)">3 tháng gần nhất</button>
      <button type="button" class="btn btn-sm" onclick="statsQuick(6)">6 tháng</button>
      <button type="button" class="btn btn-sm" onclick="statsQuick(12)">12 tháng</button>
      <button type="button" class="btn btn-sm" onclick="statsYear()">Năm nay</button>
    </div>
    <div id="stats-result"></div>`;
  openModal("modal-stats");
  runStats();
};

window.statsQuick = function(n) {
  const now = new Date();
  const f = new Date(now.getFullYear(), now.getMonth()-(n-1), 1);
  document.getElementById("st-from").value = `${f.getFullYear()}-${String(f.getMonth()+1).padStart(2,"0")}`;
  document.getElementById("st-to").value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  runStats();
};
window.statsYear = function() {
  const y = new Date().getFullYear();
  document.getElementById("st-from").value = `${y}-01`;
  document.getElementById("st-to").value = `${y}-12`;
  runStats();
};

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
window.runStats = function() {
  const from = document.getElementById("st-from").value;
  const to = document.getElementById("st-to").value;
  const box = document.getElementById("stats-result");
  if (!from || !to) { box.innerHTML = ""; return; }
  const months = monthRange(from, to);
  if (!months.length) {
    box.innerHTML = `<div style="color:var(--red-text);font-size:13px">"Từ tháng" phải trước "Đến tháng".</div>`;
    return;
  }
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
    };
  });
  const sum = _statsRows.reduce((a,r) => ({
    lots:a.lots+r.lots, done:a.done+r.done, pcs:a.pcs+r.pcs, ctns:a.ctns+r.ctns, kg:a.kg+r.kg, cbm:a.cbm+r.cbm
  }), {lots:0,done:0,pcs:0,ctns:0,kg:0,cbm:0});
  const maxPcs = Math.max(1, ..._statsRows.map(r => r.pcs));
  const n0 = v => Math.round(v).toLocaleString("vi-VN");
  const n2 = v => (Math.round(v*100)/100).toLocaleString("vi-VN");

  box.innerHTML = `
    <table class="data-table" style="font-size:12.5px">
      <thead><tr>
        <th>Tháng</th><th style="text-align:right">Lô</th><th style="text-align:right">Xong</th>
        <th style="text-align:right">PCS</th><th style="text-align:right">CTNs</th>
        <th style="text-align:right">Kgs</th><th style="text-align:right">CBM</th>
        <th style="width:110px">Sản lượng</th>
      </tr></thead>
      <tbody>
        ${_statsRows.map(r => `<tr>
          <td><b>${r.month.slice(5)}/${r.month.slice(0,4)}</b></td>
          <td style="text-align:right">${r.lots}</td>
          <td style="text-align:right;color:var(--green-text)">${r.done}</td>
          <td style="text-align:right">${n0(r.pcs)}</td>
          <td style="text-align:right">${n0(r.ctns)}</td>
          <td style="text-align:right">${n0(r.kg)}</td>
          <td style="text-align:right">${n2(r.cbm)}</td>
          <td><div style="height:7px;background:var(--bg-secondary);border-radius:4px;overflow:hidden"><div style="width:${Math.round(r.pcs/maxPcs*100)}%;height:100%;background:#2E9E54;border-radius:4px"></div></div></td>
        </tr>`).join("")}
      </tbody>
      <tfoot><tr style="border-top:1.5px solid var(--border-md);font-weight:600">
        <td>Tổng ${_statsRows.length} tháng</td>
        <td style="text-align:right">${sum.lots}</td>
        <td style="text-align:right;color:var(--green-text)">${sum.done}</td>
        <td style="text-align:right">${n0(sum.pcs)}</td>
        <td style="text-align:right">${n0(sum.ctns)}</td>
        <td style="text-align:right">${n0(sum.kg)}</td>
        <td style="text-align:right">${n2(sum.cbm)}</td>
        <td></td>
      </tr></tfoot>
    </table>
    <div class="form-footer">
      <button type="button" class="btn" onclick="closeModalById('modal-stats')">Đóng</button>
      <button type="button" class="btn btn-primary" onclick="runBusy(this,()=>exportStats())"><i class="ti ti-file-spreadsheet"></i> Xuất Excel</button>
    </div>`;
};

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
document.getElementById("btn-reports").addEventListener("click", () => {
  if (isGuest()) { showToast("Tài khoản Khách chỉ được xem, không dùng chức năng này."); return; }
  const now = new Date();
  document.getElementById("rp-month").value = `${now.getFullYear()}-${String(now.getMonth()+1).padStart(2,"0")}`;
  document.getElementById("rp-asof").value = now.toISOString().slice(0,10);
  document.getElementById("rp-date-wrap").style.display = "block";
  ensureBxRange();
  openModal("modal-reports");
});

// Đặt sẵn ngày mặc định cho báo cáo Bốc xếp + 3 nút tắt (ô đã có trong index.html)
let _bxQuickBound = false;
function ensureBxRange() {
  const iso = d => `${d.getFullYear()}-${String(d.getMonth()+1).padStart(2,"0")}-${String(d.getDate()).padStart(2,"0")}`;
  const fromEl = document.getElementById("rp-bx-from");
  const toEl   = document.getElementById("rp-bx-to");
  if (!fromEl || !toEl) return;
  const now = new Date();
  fromEl.value = iso(new Date(now.getFullYear(), now.getMonth(), 1));
  toEl.value   = iso(new Date(now.getFullYear(), now.getMonth()+1, 0));
  if (_bxQuickBound) return;
  _bxQuickBound = true;
  document.querySelectorAll("[data-bxq]").forEach(b => b.addEventListener("click", () => {
    const n = new Date(); let f, t;
    if (b.dataset.bxq === "this")      { f = new Date(n.getFullYear(), n.getMonth(), 1);   t = new Date(n.getFullYear(), n.getMonth()+1, 0); }
    else if (b.dataset.bxq === "prev") { f = new Date(n.getFullYear(), n.getMonth()-1, 1); t = new Date(n.getFullYear(), n.getMonth(), 0); }
    else                               { f = new Date(n.getTime() - 6*86400000);            t = n; }
    fromEl.value = iso(f);
    toEl.value   = iso(t);
  }));
}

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

  closeModal("modal-reports");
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

  closeModal("modal-reports");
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

  const rows = items.map(({s, dt, diffH}) => {
    const cust = (s.orders||[])[0]?.customer || "—";
    const port = s.port || "";
    const overdue = diffH < 0;
    const hrs = Math.round(Math.abs(diffH));
    const pill = overdue
      ? `color:var(--red-text);background:var(--red-bg)`
      : `color:var(--amber-text);background:var(--bg-card);border:0.5px solid var(--amber-border)`;
    const icon = overdue ? "ti-clock-exclamation" : "ti-clock";
    const iconColor = overdue ? "var(--red-text)" : "var(--amber-text)";
    const dd = String(dt.getDate()).padStart(2,"0") + "/" + String(dt.getMonth()+1).padStart(2,"0");
    const tt = s.cyCutTime ? " " + s.cyCutTime : "";
    return `<div onclick="gotoShipment('${s.id}')" style="display:flex;align-items:center;gap:12px;background:var(--bg-card);border:0.5px solid var(--border);border-radius:var(--radius-md);padding:10px 12px;cursor:pointer">
      <i class="ti ${icon}" style="font-size:18px;color:${iconColor}"></i>
      <div style="min-width:0">
        <div style="font-size:14px;font-weight:500;color:var(--text)">${cust} — ${port}</div>
        <div style="font-size:12px;color:var(--text-muted)">Cắt máng ${dd}${tt} · INV ${s.invoiceNo||"—"}</div>
      </div>
      <span style="margin-left:auto;flex-shrink:0;font-size:12px;font-weight:500;padding:3px 10px;border-radius:20px;${pill}">${overdue?`Quá hạn ${hrs} giờ`:`Còn ${hrs} giờ`}</span>
    </div>`;
  }).join("");

  box.innerHTML = `<div style="background:var(--amber-bg);border:0.5px solid var(--amber-border);border-radius:var(--radius-lg);padding:14px 16px;margin-bottom:16px">
    <div style="display:flex;align-items:center;gap:8px;margin-bottom:12px">
      <i class="ti ti-alert-triangle" style="font-size:20px;color:var(--amber-text)"></i>
      <span style="font-size:15px;font-weight:500;color:var(--amber-text)">Sắp cắt máng — chưa làm tờ khai</span>
      <span style="margin-left:auto;font-size:12px;font-weight:500;color:var(--amber-text);background:var(--bg-card);border:0.5px solid var(--amber-border);padding:2px 10px;border-radius:20px">${items.length} lô</span>
    </div>
    <div style="display:flex;flex-direction:column;gap:8px">${rows}</div>
  </div>`;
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
  showCalendar();
  document.getElementById("calendar-view").scrollIntoView({ behavior: "smooth", block: "start" });
};
document.getElementById("btn-nav-list").addEventListener("click", () => showListView(calMonth));
document.getElementById("btn-back-calendar").addEventListener("click", showCalendar);

function renderCalendar() {
  const [y, m] = calMonth.split("-").map(Number);
  const box = document.getElementById("calendar-box");
  const todayStr = new Date().toISOString().slice(0,10);

  // Gom sự kiện theo ngày: đóng hàng (stuffingDate) + tàu chạy (etd)
  const events = {}; // "YYYY-MM-DD" -> [{type, ship}]
  allShipments.forEach(s => {
    if (s.stuffingDate) { (events[s.stuffingDate]=events[s.stuffingDate]||[]).push({type:"pack", s}); }
    if (s.etd)          { (events[s.etd]=events[s.etd]||[]).push({type:"ship", s}); }
  });

  const firstDay = new Date(y, m-1, 1);
  const startDow = firstDay.getDay(); // 0=CN
  const daysInMonth = new Date(y, m, 0).getDate();
  const prevDays = new Date(y, m-1, 0).getDate();

  const dows = ["CN","T2","T3","T4","T5","T6","T7"];
  let cells = "";

  // Hàm tạo nhãn sự kiện cho 1 ngày
  function tagsFor(dateStr) {
    const evs = events[dateStr] || [];
    return evs.map(e => {
      const custs = [...new Set((e.s.orders||[]).map(o=>o.customer).filter(Boolean))].join(", ") || "—";
      const inv = e.s.invoiceNo || e.s.booking || "";
      const icon = e.type==="pack" ? "package" : "ship";
      return `<div class="cal-tag ${e.type}" onclick="openShipmentPopup('${e.s.id}','${e.s.period||''}')">
        <i class="ti ti-${icon}"></i> ${custs}${inv?`<br><span style="opacity:0.85">${inv}</span>`:""}
      </div>`;
    }).join("");
  }

  // Ô tháng trước (vẫn hiện sự kiện nếu có)
  for (let i=0; i<startDow; i++) {
    const d = prevDays - startDow + i + 1;
    const pm = m-1<1 ? 12 : m-1, py = m-1<1 ? y-1 : y;
    const dateStr = `${py}-${String(pm).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
    cells += `<div class="cal-cell other"><div class="cal-daynum other">${d}</div>${tagsFor(dateStr)}</div>`;
  }
  // Ô trong tháng
  for (let d=1; d<=daysInMonth; d++) {
    const dateStr = `${y}-${String(m).padStart(2,"0")}-${String(d).padStart(2,"0")}`;
    const dow = new Date(y, m-1, d).getDay();
    const isToday = dateStr === todayStr;
    const numHTML = isToday ? `<div class="cal-today-num">${d}</div>`
                  : `<div class="cal-daynum ${dow===0?'sun':''}">${d}</div>`;
    cells += `<div class="cal-cell ${isToday?'today':''}">${numHTML}${tagsFor(dateStr)}</div>`;
  }
  // Ô tháng sau (vẫn hiện sự kiện nếu có)
  const totalCells = startDow + daysInMonth;
  const trailing = (7 - (totalCells % 7)) % 7;
  for (let i=1; i<=trailing; i++) {
    const nm = m+1>12 ? 1 : m+1, ny = m+1>12 ? y+1 : y;
    const dateStr = `${ny}-${String(nm).padStart(2,"0")}-${String(i).padStart(2,"0")}`;
    cells += `<div class="cal-cell other"><div class="cal-daynum other">${i}</div>${tagsFor(dateStr)}</div>`;
  }

  box.innerHTML = `
    <div class="cal-wrap">
      <div class="cal-header">
        <button id="cal-prev"><i class="ti ti-chevron-left"></i></button>
        <div style="text-align:center">
          <div style="font-size:22px;font-weight:500;letter-spacing:1px">THÁNG ${m}</div>
          <div style="font-size:13px;opacity:0.85">${y}</div>
        </div>
        <button id="cal-next"><i class="ti ti-chevron-right"></i></button>
      </div>
      <div class="cal-legend">
        <span><i class="ti ti-package" style="color:#BA7517"></i> Đóng hàng</span>
        <span><i class="ti ti-ship" style="color:var(--blue-text)"></i> Tàu chạy (ETD)</span>
        <button class="btn btn-sm" id="cal-today" style="margin-left:auto;padding:3px 10px">Hôm nay</button>
      </div>
      <div class="cal-grid">
        ${dows.map((dw,i)=>`<div class="cal-dow ${i===0?'sun':''}">${dw}</div>`).join("")}
        ${cells}
      </div>
    </div>`;

  document.getElementById("cal-prev").addEventListener("click", () => { calMonth = shiftMonth(calMonth,-1); renderCalendar(); });
  document.getElementById("cal-next").addEventListener("click", () => { calMonth = shiftMonth(calMonth,1); renderCalendar(); });
  document.getElementById("cal-today").addEventListener("click", () => {
    calMonth = new Date().getFullYear()+"-"+String(new Date().getMonth()+1).padStart(2,"0"); renderCalendar();
  });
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
      if (detail && !detail.classList.contains("open")) { detail.classList.add("open"); cv?.classList.add("open"); }
      card.scrollIntoView({behavior:"smooth", block:"center"});
      card.style.transition = "box-shadow .3s";
      card.style.boxShadow = "0 0 0 3px var(--blue-text)";
      setTimeout(()=>{ card.style.boxShadow = ""; }, 1600);
    } else {
      // Lô không nằm trong tháng đang lọc → bỏ lọc tháng rồi thử lại
      document.getElementById("filter-month").value = "";
      renderList();
      setTimeout(() => {
        const card2 = document.getElementById("card-"+shipId);
        if (card2) {
          card2.scrollIntoView({behavior:"smooth", block:"center"});
          card2.style.transition = "box-shadow .3s";
          card2.style.boxShadow = "0 0 0 3px var(--blue-text)";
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
  const _rank = { today: 0, tomorrow: 1, late: 2 };
  warns.sort((a,b) => _rank[a.when] - _rank[b.when]);
  updateFabWarnings(warns, (shipId) => {
    const s = allShipments.find(x => x.id === shipId);
    if (!s) return;
    const m = s.period || (s.stuffingDate||"").slice(0,7) || calMonth;
    showListView(m);
    setTimeout(() => {
      const card = document.getElementById("card-" + shipId);
      if (card) {
        card.scrollIntoView({ behavior: "smooth", block: "center" });
        card.style.outline = "2px solid var(--alert)";
        setTimeout(() => { card.style.outline = ""; }, 2500);
      }
    }, 350);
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
  }, err => { console.warn("Firestore:", err.message); });
}
function stopData() {
  if (_unsubShipments) { _unsubShipments(); _unsubShipments = null; }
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
      setTimeout(() => document.getElementById("btn-reports")?.click(), 600);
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
      setTimeout(() => openStats(), 600);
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

