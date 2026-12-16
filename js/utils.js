import { createSlide } from "./slideconfirm.js";
// 3.2a: toast 3 kiểu — lỗi (bắt đầu "⚠"): nền đỏ, giữ 10 giây, có nút ×;
// thành công (bắt đầu "Đã" / có "thành công"): nền xanh; còn lại: nền tối như cũ.
// Bản điện thoại (mobile.html) giữ nguyên kiểu cũ.
let _toastTimer = null;
export function showToast(msg, duration = 2500) {
  let t = document.getElementById("toast");
  if (!t) {
    t = document.createElement("div");
    t.id = "toast";
    t.className = "toast";
    document.body.appendChild(t);
  }
  clearTimeout(_toastTimer);
  const isMobile = /mobile\.html$/i.test(location.pathname);
  const text = String(msg ?? "");
  if (isMobile) {
    t.className = "toast";
    t.textContent = text;
  } else {
    const isErr = text.trim().startsWith("⚠");
    const isOk  = !isErr && (/^\s*(✓\s*)?Đã(\s|!|$)/.test(text) || /thành công/i.test(text));
    const body  = isErr ? text.trim().replace(/^⚠\s*/, "") : text;
    t.className = "toast toast-d" + (isErr ? " toast-err" : isOk ? " toast-ok" : "");
    t.innerHTML = "";
    if (isErr || isOk) {
      const ic = document.createElement("i");
      ic.className = "ti " + (isErr ? "ti-alert-triangle" : "ti-circle-check");
      t.appendChild(ic);
    }
    const sp = document.createElement("span");
    sp.textContent = body;
    t.appendChild(sp);
    if (isErr) {
      const x = document.createElement("button");
      x.type = "button"; x.className = "toast-x"; x.title = "Đóng";
      x.innerHTML = '<i class="ti ti-x"></i>';
      x.onclick = () => { clearTimeout(_toastTimer); t.classList.remove("show"); };
      t.appendChild(x);
      duration = Math.max(duration, 10000);
    } else {
      duration = Math.max(duration, 3000);
    }
  }
  // reflow để hiệu ứng chạy lại khi toast mới đè toast cũ
  void t.offsetWidth;
  t.classList.add("show");
  _toastTimer = setTimeout(() => t.classList.remove("show"), duration);
}

// 3.2a: khóa nút trong lúc chạy việc (xuất file / lưu) để không bấm 2 lần ra 2 file.
// Dùng trong onclick: runBusy(this, () => saveSI('id'))
export async function runBusy(btn, fn, label = "Đang xuất...") {
  // Bản điện thoại giữ nguyên như cũ (chưa đổi giao diện mobile)
  if (/mobile\.html$/i.test(location.pathname)) return fn();
  if (!btn || btn.dataset.busy === "1") return;
  btn.dataset.busy = "1";
  const oldHTML = btn.innerHTML;
  btn.disabled = true;
  btn.classList.add("btn-busy");
  btn.innerHTML = `<span class="btn-spin"></span> ${label}`;
  try {
    return await fn();
  } catch (e) {
    console.warn("runBusy:", e);
    showToast("⚠ Có lỗi khi thực hiện: " + (e?.message || e));
  } finally {
    btn.innerHTML = oldHTML;
    btn.disabled = false;
    btn.classList.remove("btn-busy");
    delete btn.dataset.busy;
  }
}
window.runBusy = runBusy;

export const PORT_FULLNAME = {
  "YOKO": "YOKOHAMA",
  "OSAKA": "OSAKA",
  "KOBE": "KOBE",
  "TOKYO": "TOKYO",
  "NAGOYA": "NAGOYA",
  "HAKATA": "HAKATA",
  "SHIMIZU": "SHIMIZU",
  "MOJI": "MOJI",
  "THAILAND": "THAILAND",
};

export function fullPort(port) {
  if (!port) return "—";
  const up = port.toUpperCase().trim();
  return PORT_FULLNAME[up] || up;
}

export function formatDate(str) {
  if (!str) return "—";
  const d = new Date(str);
  if (isNaN(d)) return str;
  // 4.0: hiển thị ngày/tháng (DD/MM)
  return d.getDate().toString().padStart(2,"0") + "/" + (d.getMonth()+1).toString().padStart(2,"0");
}

export function calcCBM(d, w, h) {
  const v = (parseFloat(d)||0) * (parseFloat(w)||0) * (parseFloat(h)||0) / 1000000;
  return Math.round(v * 100) / 100;
}

// LƯU Ý: bước cuối giữ id 11 (không đổi thành 10) để dữ liệu các lô cũ trong
// Firebase vẫn khớp; chỉ số hiển thị (short) là 10. Bước id 10 cũ đã bỏ.
export const CHECKLIST_STEPS = [
  { id: 1,  label: "Nhập đơn hàng",                       short: "1",  skippable: false },
  { id: 2,  label: "Nhập Kích thước - trọng lượng",       short: "2",  skippable: false },
  { id: 3,  label: "Request booking + HS Code/CO form",   short: "3",  skippable: false },
  { id: 4,  label: "Đã có Booking",                       short: "4",  skippable: false },
  { id: 5,  label: "Đã có thông tin HS code + CO form",   short: "5",  skippable: false },
  { id: 6,  label: "Tạo định mức",                        short: "6",  skippable: false },
  { id: 7,  label: "Gửi SI + VGM / Làm Bill",             short: "7",  skippable: false },
  { id: 8,  label: "Tờ khai hải quan",                    short: "8",  skippable: false },
  { id: 9,  label: "Gửi chứng từ nháp",                   short: "9",  skippable: false },
  { id: 11, label: "Gửi chứng từ gốc + hoàn tất lô hàng", short: "10", skippable: false },
];

export function getProgress(checklist = {}) {
  let done = 0;
  CHECKLIST_STEPS.forEach(s => {
    if (checklist[s.id] === "done" || checklist[s.id] === "skip") done++;
  });
  return { done, total: CHECKLIST_STEPS.length, pct: Math.round(done / CHECKLIST_STEPS.length * 100) };
}

export function getStatus(checklist = {}) {
  const { done, total } = getProgress(checklist);
  if (done === 0) return { label: "Chờ xử lý", cls: "badge-gray" };
  if (done === total) return { label: "Hoàn tất", cls: "badge-green" };
  const step3 = checklist[3];
  if (!step3 || step3 === "pending") return { label: "Chờ booking", cls: "badge-blue" };
  return { label: "Đang xử lý", cls: "badge-amber" };
}

export function progColor(pct) {
  if (pct === 100) return "#639922";
  if (pct >= 50)  return "#EF9F27";
  return "#378ADD";
}

// ====== 3.3a: HỘP THOẠI TRONG WEB (thay confirm / alert / prompt của trình duyệt) ======
// Bản điện thoại (mobile.html) vẫn dùng hộp thoại cũ của trình duyệt.
const _isMobilePage = () => /mobile\.html$/i.test(location.pathname);
const _escHtml = t => String(t ?? "").replace(/[&<>"]/g, c => ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;" }[c]));
// opts: { title, message, html, icon, tone: red|amber|blue|green, buttons:[{label,value,cls,icon}], focus (index),
//         input: { value, placeholder, match } }  → Promise trả về value của nút bấm (hoặc null nếu Esc/đóng)
export function uiDialog(opts = {}) {
  return new Promise(resolve => {
    const prevFocus = document.activeElement;
    const wrap = document.createElement("div");
    wrap.className = "ui-dlg-backdrop";
    const tone = opts.tone || "amber";
    const btns = opts.buttons || [{ label: "OK", value: true, cls: "btn-primary" }];
    const inp = opts.input;
    wrap.innerHTML = `
      <div class="ui-dlg" role="alertdialog" aria-modal="true">
        <div class="ui-dlg-hd">
          <div class="ui-dlg-ic ${tone}"><i class="ti ti-${opts.icon || "alert-triangle"}"></i></div>
          <div class="ui-dlg-body">
            ${opts.title ? `<div class="ui-dlg-title">${_escHtml(opts.title)}</div>` : ""}
            <div class="ui-dlg-msg">${opts.html != null ? opts.html : _escHtml(opts.message || "").replace(/\n/g, "<br>")}</div>
            ${inp ? `<input class="form-input ui-dlg-input" value="${_escHtml(inp.value || "")}" placeholder="${_escHtml(inp.placeholder || "")}">` : ""}
          </div>
        </div>
        <div class="ui-dlg-ft${btns.some(b => b.slide) ? " has-slide" : ""}">${btns.map((b, i) => b.slide
          ? `<span class="ui-dlg-slide" data-i="${i}"></span>`
          : `<button type="button" class="btn ${b.cls || ""}" data-i="${i}">${b.icon ? `<i class="ti ti-${b.icon}"></i> ` : ""}${_escHtml(b.label)}</button>`).join("")}</div>
      </div>`;
    document.body.appendChild(wrap);
    const input = wrap.querySelector(".ui-dlg-input");
    const btnEls = [...wrap.querySelectorAll(".ui-dlg-ft .btn")];
    // 4.0: nút "trượt để xác nhận" (thao tác xóa) thay cho nút bấm
    const slideEls = [];
    wrap.querySelectorAll(".ui-dlg-slide").forEach(ph => {
      const i = +ph.dataset.i;
      const sl = createSlide({ label: btns[i].label, doneText: btns[i].doneText || "Đã xác nhận", onDone: () => done(btns[i].value) });
      ph.replaceWith(sl.el);
      slideEls.push(sl.thumb);
    });
    // Nút cần gõ đúng chữ mới bấm được (vd: GHI DE)
    const gated = btns.map((b, i) => b.needMatch ? btnEls[i] : null).filter(Boolean);
    const checkMatch = () => {
      if (!inp || !inp.match) return;
      const ok = (input.value || "").trim().toUpperCase() === inp.match.toUpperCase();
      gated.forEach(b => b.disabled = !ok);
    };
    const done = (val) => {
      document.removeEventListener("keydown", onKey, true);
      wrap.remove();
      try { prevFocus && prevFocus.focus && prevFocus.focus(); } catch (e) {}
      resolve(val);
    };
    const onKey = (e) => {
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); done(null); }
      else if (e.key === "Enter" && input && document.activeElement === input) {
        e.preventDefault(); e.stopPropagation();
        const main = btnEls.findIndex(b => b.classList.contains("btn-primary") || b.classList.contains("btn-red"));
        const b = btnEls[main >= 0 ? main : btnEls.length - 1];
        if (b && !b.disabled) b.click();
      }
      else if (e.key === "Tab") {           // giữ Tab trong hộp thoại
        const f = [input, ...btnEls, ...slideEls].filter(x => x && !x.disabled);
        const i = f.indexOf(document.activeElement);
        if (e.shiftKey && i <= 0) { e.preventDefault(); f[f.length - 1].focus(); }
        else if (!e.shiftKey && i === f.length - 1) { e.preventDefault(); f[0].focus(); }
      }
    };
    document.addEventListener("keydown", onKey, true);
    btnEls.forEach((b, i) => b.addEventListener("click", () => {
      done(inp ? (btns[i].value === null ? null : { value: btns[i].value, text: input.value }) : btns[i].value);
    }));
    if (input) { input.addEventListener("input", checkMatch); checkMatch(); }
    setTimeout(() => {
      if (input) { input.focus(); input.select(); }
      else (btnEls[opts.focus ?? (btnEls.length - 1)] || btnEls[0])?.focus();
    }, 0);
  });
}
// Hỏi Có/Không → true/false. danger: nút đỏ, Hủy được chọn sẵn.
export async function uiConfirm(message, o = {}) {
  if (_isMobilePage()) return confirm(message);
  const v = await uiDialog({
    title: o.title, message, html: o.html, icon: o.icon || (o.danger ? "trash" : "alert-triangle"),
    tone: o.tone || (o.danger ? "red" : "amber"),
    // Thao tác xóa (danger): phải trượt hết thanh mới xác nhận
    buttons: [{ label: o.cancelText || "Hủy", value: false }, o.danger
      ? { slide: true, label: "Trượt để " + ((t => t.charAt(0).toLowerCase() + t.slice(1))(String(o.okText || "xác nhận"))), value: true }
      : { label: o.okText || "Đồng ý", value: true, cls: "btn-primary", icon: o.okIcon }],
    focus: o.danger ? 0 : 1,
  });
  return v === true;
}
export async function uiAlert(message, o = {}) {
  if (_isMobilePage()) { alert(message); return; }
  await uiDialog({ title: o.title, message, html: o.html, icon: o.icon || "alert-circle", tone: o.tone || "red",
    buttons: [{ label: o.okText || "Đã hiểu", value: true, cls: "btn-primary" }] });
}
// Nhập chữ → chuỗi (hoặc null nếu hủy). match: chỉ bấm được khi gõ đúng chữ này.
export async function uiPrompt(message, o = {}) {
  if (_isMobilePage()) return prompt(message, o.value || "");
  const r = await uiDialog({ title: o.title, message, html: o.html, icon: o.icon || "pencil", tone: o.tone || "blue",
    input: { value: o.value || "", placeholder: o.placeholder || "", match: o.match },
    buttons: [{ label: "Hủy", value: null }, { label: o.okText || "Đồng ý", value: true, cls: o.danger ? "btn-red" : "btn-primary", needMatch: !!o.match }] });
  return r ? r.text : null;
}

export function openModal(id) {
  const el = document.getElementById(id);
  el?.classList.add("open");
  // 3.3b (chỉ trang chính bật __kbdModals): reset cờ "đã sửa", con trỏ vào ô nhập đầu tiên
  if (el && window.__kbdModals) {
    delete el.dataset.dirty;
    if (!el.querySelector(".handsontable")) setTimeout(() => {
      const f = [...el.querySelectorAll("input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([disabled]):not([readonly]), select:not([disabled]), textarea:not([disabled]):not([readonly])")]
        .find(x => x.offsetParent !== null);
      if (f && !el.contains(document.activeElement)) f.focus();
    }, 30);
  }
}
export function closeModal(id) {
  document.getElementById(id)?.classList.remove("open");
}

export function renderChecklist(container, checklist = {}, onChange) {
  container.innerHTML = "";
  container.className = "checklist";
  CHECKLIST_STEPS.forEach(s => {
    const state = checklist[s.id] || "pending";
    const dot = document.createElement("div");
    dot.className = "ck" + (state === "done" ? " done" : state === "skip" ? " skip" : state === "active" ? " active" : "");
    dot.title = s.label + (s.skippable ? " (có thể bỏ qua)" : "");
    dot.innerHTML = state === "done" ? '<i class="ti ti-check" style="font-size:11px"></i>' : s.short;

    if (onChange) {
      dot.addEventListener("click", () => {
        let next;
        if (state === "pending") next = "done";
        else if (state === "done" && s.skippable) next = "skip";
        else if (state === "done") next = "pending";
        else next = "pending";
        onChange(s.id, next);
      });
    }
    container.appendChild(dot);
  });
}

// ====== HÀM DÙNG CHUNG CHO XUẤT CHỨNG TỪ ======
// Tên file PDF: đổi "/" và "-" thành khoảng trắng, bỏ ký tự cấm. VD "485/26-TOYOTA" -> "Packing list 485 26 TOYOTA"
export function pdfFileName(prefix, inv) {
  const clean = (inv||"").replace(/\//g," ").replace(/-/g," ").replace(/[\\:*?"<>|]/g,"").replace(/\s+/g," ").trim();
  return clean ? `${prefix} ${clean}` : prefix;
}

// Khách hàng chính của lô (khách của đơn hàng đầu tiên)
export function siCustomerName(s) { return (s.orders||[])[0]?.customer || ""; }

// Chuẩn hóa tên để so khớp "mềm": bỏ khoảng trắng thừa, không phân biệt hoa thường
export function normName(x) { return (x||"").trim().toUpperCase().replace(/\s+/g," "); }

// Tìm khách hàng theo tên (so khớp mềm) - trả về data object hoặc {}
export async function findCustomerByName(db, custName) {
  if (!custName) return {};
  try {
    const { collection, getDocs } = await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js");
    const snap = await getDocs(collection(db, "customers"));
    const target = normName(custName);
    const found = snap.docs.find(d => normName(d.data().name) === target);
    return found ? found.data() : {};
  } catch(e) { return {}; }
}

// ====== KHÁCH HÀNG DÙNG LC (3.1.2) ======
// Danh sách lưu ở Firestore settings/lcCustomers { list:[{key,color,linkedCustomer,match?}] }.
// Chưa có thì dùng 4 khách mặc định như các bản trước.
// match: chữ dùng để nhận diện tên khách khi so "có chứa" (mặc định = linkedCustomer).
export const DEFAULT_LC_CUSTOMERS = [
  { key:"MITSUWA",   color:"#E15554", linkedCustomer:"MITSUWA" },
  { key:"SANMARINO", color:"#3BB273", linkedCustomer:"SANMARINO" },
  { key:"NPT",       color:"#4D9DE0", linkedCustomer:"HEMD (OGITA)", match:"HEMD" },
  { key:"ACROS",     color:"#E1A731", linkedCustomer:"ACROS" },
];
export async function loadLcCustomers(db) {
  try {
    const { doc, getDoc } = await import("https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js");
    const snap = await getDoc(doc(db, "settings", "lcCustomers"));
    const list = snap.exists() ? snap.data().list : null;
    if (Array.isArray(list) && list.length) return list;
  } catch(e) {}
  return DEFAULT_LC_CUSTOMERS.map(x => ({ ...x }));
}
// Tên khách có "chứa" chữ nhận diện của một khách LC không (dùng cho SI / Packing List)
export function isLcCustomerName(list, custName) {
  const U = (custName||"").toUpperCase();
  if (!U) return false;
  return (list||[]).some(x => { const m = (x.match || x.linkedCustomer || "").toUpperCase().trim(); return m && U.includes(m); });
}

// ====== GIAO DIỆN SÁNG / TỐI ======
export function currentTheme() {
  return document.documentElement.dataset.theme === "dark" ? "dark" : "light";
}
export function toggleTheme() {
  const next = currentTheme() === "dark" ? "light" : "dark";
  document.documentElement.dataset.theme = next;
  localStorage.setItem("theme", next);
  return next;
}
// Cập nhật icon nút toggle (mặt trăng khi đang sáng, mặt trời khi đang tối)
export function themeIcon(el) {
  if (!el) return;
  el.className = currentTheme() === "dark" ? "ti ti-sun" : "ti ti-moon";
}

// ====== BẢO VỆ THAO TÁC LƯU ======
// Bọc mọi lệnh ghi Firestore: thành công -> toast xanh; thất bại (mất mạng, hết quyền...)
// -> toast cảnh báo, KHÔNG im lặng nuốt lỗi.
// Dùng: if (!await saveGuard(updateDoc(...), "Đã lưu!")) return;
export async function saveGuard(promise, okMsg) {
  try {
    await promise;
    if (okMsg) showToast(okMsg);
    return true;
  } catch (e) {
    const msg = String(e?.code || e?.message || e);
    let human = "Lưu thất bại — chưa ghi được lên hệ thống.";
    if (msg.includes("permission-denied")) human = "Lưu thất bại: tài khoản không có quyền sửa mục này.";
    else if (msg.includes("unavailable") || msg.includes("network") || msg.includes("offline")) human = "Lưu thất bại: mất kết nối mạng. Kiểm tra mạng rồi thử lại!";
    showToast("⚠ " + human);
    console.warn("saveGuard:", e);
    return false;
  }
}

// 4.0: phím tắt cửa sổ cho các trang máy tính khác ngoài trang chính (Khách hàng, Forwarder, LC...)
// Giống trang chính: Esc đóng cửa sổ trên cùng (đã sửa → hỏi trước), Ctrl+Enter bấm nút chính duy nhất.
export function enableModalKeys() {
  if (window.__kbdModals) return;
  window.__kbdModals = true;
  const top = () => { const l = [...document.querySelectorAll(".modal-backdrop.open")]; return l.length ? l[l.length - 1] : null; };
  const mark = e => { const m = e.target.closest && e.target.closest(".modal-backdrop.open"); if (m) m.dataset.dirty = "1"; };
  document.addEventListener("input", mark, true);
  document.addEventListener("change", mark, true);
  document.addEventListener("keydown", async e => {
    if (document.querySelector(".ui-dlg-backdrop")) return;
    const m = top();
    if (!m || m.querySelector(".handsontable")) return;
    if (e.key === "Escape") {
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
      const prim = [...m.querySelectorAll(".btn-primary")].filter(b => b.offsetParent !== null && !b.disabled);
      if (prim.length !== 1) return;
      e.preventDefault();
      prim[0].click();
    }
  });
}
