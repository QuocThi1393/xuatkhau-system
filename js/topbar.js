// ====== KHUNG GIAO DIỆN DESKTOP 4.0: THANH TRÊN + MENU TRÁI + NGĂN "CẦN XỬ LÝ" ======
// Giữ nguyên các id cũ mà main.js và các trang đang dùng:
//   btn-home, btn-nav-list, nav-customers, nav-lc, nav-forwarders, nav-dinhmuc, nav-thanhtoan,
//   btn-reports, btn-stats, tb-side-cal, tb-side-import, tb-stats, tb-search-input,
//   admin-indicator, nav-users, btn-backup, btn-restore, btn-debitnote-settings,
//   user-greeting, btn-login-toggle, login-label, btn-to-mobile.
// Hàm xuất ra giữ nguyên: initTopbar, updateWheelEvents (dải ngày đã bỏ → chỉ lưu dữ liệu),
// updateSidebarStats, updateFabWarnings (nay hiện ở chuông + ngăn "Cần xử lý").
import { isAdmin, isGuest, isLoggedIn, nickname, role, ROLE_LABELS, onAuthChange, perms, canMakeNorm, canPay } from "./auth.js";
import { toggleTheme, currentTheme } from "./utils.js";
import { initDateFields } from "./datefield.js";

const APP_VERSION = "4.3";
const COPYRIGHT = `© 2026 Nguyen Quoc Thi. All rights reserved. (Version ${APP_VERSION})`;

const GREETINGS = [
  "Xin chào", "Hello", "こんにちは", "안녕하세요", "你好",
  "Bonjour", "Hola", "Hallo", "Ciao", "สวัสดี"
];
function pickGreeting() {
  return GREETINGS[Math.floor(Math.random() * GREETINGS.length)];
}

let _active = "";
let _wheelEvents = {};          // giữ để tương thích (dải ngày đã bỏ ở bản 4.0)
const esc = t => String(t ?? "").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;").replace(/"/g,"&quot;");
const $ = id => document.getElementById(id);

// Công tắc ngày/đêm — Lucian UX/UI Prompt #447 · MIT License (c) 2026 Seokwoooo · https://lucianlabs.dev/uxui-prompt/#447
const THEME_SWITCH = `<span class="u447"><button type="button" class="u447-b" id="btn-theme" role="switch" aria-checked="false" aria-label="Chế độ tối" title="Đổi giao diện sáng/tối"><span class="u447-sky"></span><span class="u447-ngt"></span><svg class="u447-sr" viewBox="0 0 90 58" aria-hidden="true"><path d="M14 9Q14 14 19 14Q14 14 14 19Q14 14 9 14Q14 14 14 9Z"/><path d="M42 6Q42 10 46 10Q42 10 42 14Q42 10 38 10Q42 10 42 6Z"/><path d="M28 31Q28 35 32 35Q28 35 28 39Q28 35 24 35Q28 35 28 31Z"/><path d="M60 23Q60 26 63 26Q60 26 60 29Q60 26 57 26Q60 26 60 23Z"/><circle cx="7" cy="31" r="1.3"/><circle cx="50" cy="42" r="1.1"/><circle cx="68" cy="10" r="1.3"/><circle cx="36" cy="51" r="1"/><circle cx="76" cy="38" r="1"/></svg><span class="u447-halo"><i></i><i></i><i></i></span><svg class="u447-cl" viewBox="0 0 136 68" aria-hidden="true"><g fill="#CFE7FF"><circle cx="34" cy="46" r="18"/><circle cx="58" cy="36" r="20"/><circle cx="86" cy="40" r="18"/><circle cx="110" cy="28" r="21"/><circle cx="132" cy="40" r="18"/></g><g fill="#FFFFFF"><circle cx="22" cy="60" r="16"/><circle cx="46" cy="52" r="18"/><circle cx="74" cy="56" r="18"/><circle cx="98" cy="46" r="19"/><circle cx="124" cy="54" r="19"/></g></svg><span class="u447-th"><svg viewBox="0 0 62 62" aria-hidden="true"><circle cx="22" cy="24" r="6.5"/><circle cx="40" cy="38" r="8"/><circle cx="39" cy="18" r="3.6"/></svg></span></button></span>`;

export function initTopbar(active) {
  _active = active;
  const host = $("topbar");
  if (!host) return;
  host.className = "topbar";
  document.documentElement.classList.add("ui4");
  // Trang bảng rộng (Định mức, Thanh toán): menu trái tự thu gọn, nhớ riêng cho trang đó
  const WIDE = ["dinhmuc", "thanhtoan"].includes(active);
  const MINI_KEY = WIDE ? "ui4-side-mini-" + active : "ui4-side-mini";
  try {
    const v = localStorage.getItem(MINI_KEY);
    if (v === "1" || (WIDE && v === null)) document.documentElement.classList.add("u4-mini");
  } catch(e){}

  const isFriday = new Date().getDay() === 5;
  const warnHTML = `<i class="ti ti-alert-triangle tb-warn" title="Thứ 6 — nhớ Backup dữ liệu!"></i>`;
  const isIndex = active === "index";

  // ---------- THANH TRÊN ----------
  host.innerHTML = `
  <div class="u4-brand">
    ${isIndex
      ? `<button type="button" class="u4-logo" id="btn-home" title="Về trang chủ (Lịch)"><span class="u4-mark">TOS</span><span class="u4-bt"><b>TOSGAMEX</b><small>Tomiya Summit Garment Export</small></span></button>`
      : `<a class="u4-logo" href="index.html" title="Về trang chủ (Lịch)"><span class="u4-mark">TOS</span><span class="u4-bt"><b>TOSGAMEX</b><small>Tomiya Summit Garment Export</small></span></a>`}
    <button type="button" class="u4-ib u4-tog" id="u4-collapse" aria-label="Thu gọn menu" title="Thu gọn / mở rộng menu"><i class="ti ti-layout-sidebar-left-collapse"></i></button>
  </div>

  <div class="tb-search" id="tb-search" style="display:none">
    <i class="ti ti-search tb-search-ico"></i>
    <input type="text" id="tb-search-input" placeholder="Tìm invoice, booking, cont, khách..." autocomplete="off" aria-label="Tìm nhanh (Ctrl K)" role="combobox" aria-expanded="false" aria-controls="tb-search-drop">
    <kbd class="u4-kbd">Ctrl K</kbd>
    <div class="tb-search-drop" id="tb-search-drop" role="listbox"></div>
  </div>

  <div class="tb-right">
    <span class="u4-sync" id="u4-sync" style="display:none" role="status"><i class="u4-dot"></i><span>Đã đồng bộ</span></span>
    <button class="btn btn-sm" id="btn-to-mobile" style="display:none" title="Chuyển về bản điện thoại"><i class="ti ti-device-mobile"></i> Bản điện thoại</button>
    <button type="button" class="u4-ib u4-bell" id="u4-bell" style="display:none" aria-label="Cần xử lý" title="Cần xử lý" aria-haspopup="dialog"><i class="ti ti-bell"></i><span class="u4-badge" id="u4-bell-badge" style="display:none">0</span></button>
    ${THEME_SWITCH}
    <div class="u4-me-wrap" id="u4-me-wrap" style="display:none">
      <button type="button" class="u4-me" id="u4-me" aria-haspopup="menu" aria-expanded="false" aria-controls="u4-me-menu">
        <span class="u4-av" id="u4-av">?</span>
        <span class="u4-who"><b id="u4-nick">—</b><small id="u4-role"></small></span>
        ${isFriday ? `<span id="u4-me-warn" style="display:none">${warnHTML}</span>` : ""}
        <i class="ti ti-chevron-down"></i>
      </button>
      <div class="tb-menu" id="u4-me-menu" role="menu">
        <div class="u4-mh"><span id="user-greeting"></span><small id="u4-role2"></small></div>
        <div id="admin-indicator" style="display:none">
          <div class="u4-ml"><i class="ti ti-shield-check"></i> Quản trị ${isFriday ? warnHTML : ""}</div>
          <a href="users.html" class="tb-menu-item" id="nav-users" role="menuitem"><i class="ti ti-user-cog"></i> Tài khoản</a>
          <button type="button" class="tb-menu-item" id="btn-backup" role="menuitem"><i class="ti ti-database-export"></i> Backup dữ liệu ${isFriday ? warnHTML : ""}</button>
          <button type="button" class="tb-menu-item" id="btn-restore" role="menuitem"><i class="ti ti-database-import"></i> Khôi phục từ backup</button>
          <button type="button" class="tb-menu-item" id="btn-debitnote-settings" role="menuitem"><i class="ti ti-file-certificate"></i> Thông tin chức vụ và con dấu</button>
        </div>
        <div id="u4-me-out"></div>
      </div>
    </div>
    <button class="btn btn-sm btn-primary" id="btn-login-toggle"><i class="ti ti-login"></i> <span id="login-label">Đăng nhập</span></button>
  </div>`;

  // ---------- MENU TRÁI: bọc .container sẵn có ----------
  const container = document.querySelector(".container");
  if (container) {
    const layout = document.createElement("div");
    layout.className = "layout";
    container.parentNode.insertBefore(layout, container);

    const side = document.createElement("aside");
    side.className = "u4-side";
    side.id = "tb-sidebar";
    side.style.display = "none";
    side.setAttribute("aria-label", "Menu chính");
    const item = (id, ic, label, href, extra = "") => href
      ? `<a class="s-item ${active===id.replace("nav-","")?"s-active":""}" id="${id}" href="${href}" title="${label}" ${extra}><i class="ti ti-${ic}"></i><span>${label}</span></a>`
      : `<button type="button" class="s-item" id="${id}" title="${label}" ${extra}><i class="ti ti-${ic}"></i><span>${label}</span></button>`;
    side.innerHTML = `
      <div class="u4-gl">Vận hành</div>
      <button type="button" class="s-item${isIndex ? " s-active" : ""}" id="tb-side-cal" title="Lịch xuất hàng"><i class="ti ti-calendar"></i><span>Lịch xuất hàng</span></button>
      ${isIndex
        ? `<button type="button" class="s-item" id="btn-nav-list" title="Lô hàng"><i class="ti ti-package"></i><span>Lô hàng</span><em id="u4-cnt-ship"></em></button>`
        : `<a class="s-item" id="btn-nav-list" href="index.html#list" title="Lô hàng"><i class="ti ti-package"></i><span>Lô hàng</span><em id="u4-cnt-ship"></em></a>`}
      ${item("nav-customers", "users", "Khách hàng", "customers.html")}
      ${item("nav-lc", "credit-card", "LC", "lc.html")}
      ${item("nav-forwarders", "truck-delivery", "Forwarder", "forwarders.html")}
      ${item("nav-dinhmuc", "file-invoice", "Định mức", "dinhmuc.html", 'style="display:none"')}
      ${item("nav-thanhtoan", "cash", "Thanh toán", "thanhtoan.html", 'style="display:none"')}
      <div class="u4-gl">Tiện ích</div>
      ${item("tb-side-import", "upload", "Nhập kế hoạch", "", 'style="display:none"')}
      ${item("btn-reports", "chart-bar", "Báo cáo", "")}
      ${item("btn-stats", "chart-histogram", "Thống kê", "")}
      <div class="s-stats" id="tb-stats" style="display:none"></div>
      <div class="u4-ft">${COPYRIGHT}</div>`;
    layout.appendChild(side);
    layout.appendChild(container);
  }

  // Dòng bản quyền khi chưa đăng nhập (menu trái đang ẩn)
  const copyFixed = document.createElement("div");
  copyFixed.className = "u4-copy-fixed";
  copyFixed.id = "u4-copy-fixed";
  copyFixed.textContent = COPYRIGHT;
  document.body.appendChild(copyFixed);

  // ---------- NGĂN "CẦN XỬ LÝ" (thay nút cảnh báo nổi) ----------
  const drw = document.createElement("div");
  drw.innerHTML = `
    <div class="u4-scrim" id="u4-scrim"></div>
    <aside class="u4-drw" id="u4-drw" role="dialog" aria-modal="true" aria-labelledby="u4-drw-title">
      <div class="u4-drh"><i class="ti ti-bell" style="font-size:20px;color:var(--muted)"></i><h2 id="u4-drw-title">Cần xử lý<small id="u4-drw-count"></small></h2>
        <button type="button" class="u4-ib" id="u4-drw-close" aria-label="Đóng"><i class="ti ti-x"></i></button></div>
      <div class="u4-drl" id="u4-drw-list"><div class="u4-empty"><i class="ti ti-circle-check"></i>Không có việc cần xử lý</div></div>
    </aside>`;
  document.body.appendChild(drw);
  let _drwReturn = null;
  const openDrawer = () => {
    _drwReturn = document.activeElement;
    document.documentElement.classList.add("u4-drw-open");
    setTimeout(() => $("u4-drw-close")?.focus(), 30);
  };
  const closeDrawer = () => {
    if (!document.documentElement.classList.contains("u4-drw-open")) return;
    document.documentElement.classList.remove("u4-drw-open");
    if (_drwReturn && document.contains(_drwReturn)) _drwReturn.focus();
  };
  $("u4-bell").addEventListener("click", openDrawer);
  $("u4-drw-close").addEventListener("click", closeDrawer);
  $("u4-scrim").addEventListener("click", closeDrawer);
  $("u4-drw").addEventListener("keydown", (e) => {
    if (e.key === "Escape") { e.stopPropagation(); closeDrawer(); }
    if (e.key === "Tab") {   // giữ focus trong ngăn
      const f = [...$("u4-drw").querySelectorAll("button")].filter(b => b.offsetParent);
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length-1].focus(); }
      else if (!e.shiftKey && document.activeElement === f[f.length-1]) { e.preventDefault(); f[0].focus(); }
    }
  });

  // ---------- TÌM KIẾM TOÀN CỤC (Ctrl K) ----------
  if (!document.getElementById("tb-search-style")) {
    const st = document.createElement("style");
    st.id = "tb-search-style";
    st.textContent = `
      .tb-search{position:relative;flex:1;min-width:160px;max-width:340px;margin:0 10px;display:flex;align-items:center}
      .tb-search-ico{position:absolute;left:10px;font-size:14px;color:var(--text-muted);pointer-events:none}
      .tb-search input{width:100%;padding:6px 10px 6px 30px;font-size:13px;border:0.5px solid var(--border-md);
        border-radius:8px;background:var(--bg-card);color:var(--text);outline:none}
      .tb-search-drop{display:none;position:absolute;top:calc(100% + 6px);left:0;width:max(100%,300px);max-height:60vh;overflow:auto;
        background:var(--bg-card);border:0.5px solid var(--border-md);border-radius:10px;
        box-shadow:0 8px 24px rgba(0,0,0,.18);z-index:500}
      .tb-search-drop.open{display:block}
      .tb-sr-head{padding:5px 12px;font-size:11px;color:var(--text-muted);background:var(--bg-secondary);position:sticky;top:0}
      .tb-sr-item{padding:9px 12px;cursor:pointer;border-bottom:0.5px solid var(--border)}
      .tb-sr-item:last-child{border-bottom:none}
      .tb-sr-item:hover{background:var(--bg-secondary)}
      .tb-sr-title{font-size:13px;font-weight:600;color:var(--text);display:flex;align-items:center;gap:6px;flex-wrap:wrap}
      .tb-sr-sub{font-size:11px;color:var(--text-muted);margin-top:2px}
      .tb-sr-tag{font-size:10px;font-weight:400;border-radius:10px;padding:1px 7px;background:var(--green-bg);color:var(--green-text)}
      .tb-sr-tag.cust{background:var(--amber-bg);color:var(--amber-text)}
      .tb-sr-empty{padding:12px;font-size:12px;color:var(--text-muted);text-align:center}
    `;
    document.head.appendChild(st);
  }

  const sInput = $("tb-search-input");
  const sDrop  = $("tb-search-drop");
  let sSel = -1;
  const sItems = () => [...sDrop.querySelectorAll(".tb-sr-item")];
  const sMark = () => sItems().forEach((el, i) => {
    el.classList.toggle("on", i === sSel);
    el.setAttribute("aria-selected", i === sSel ? "true" : "false");
    if (i === sSel) el.scrollIntoView({ block: "nearest" });
  });
  const sClose = () => { sDrop.classList.remove("open"); sInput.setAttribute("aria-expanded", "false"); sSel = -1; };
  const sOpen = () => { sDrop.classList.add("open"); sInput.setAttribute("aria-expanded", "true"); };

  function runSearch(q) {
    q = q.trim().toLowerCase();
    sSel = -1;
    if (q.length < 2) { sClose(); return; }
    const getter = window.__getAllShipments;
    if (typeof getter !== "function") {
      sDrop.innerHTML = `<div class="tb-sr-empty">Nhấn <b>Enter</b> để tìm "${esc(q)}" ở trang chủ</div>`;
      sOpen();
      return;
    }
    const all = getter() || [];
    const hitShip = [];
    for (const s of all) {
      const hay = [s.invoiceNo, s.booking, s.vessel,
        ...(s.containers||[]).map(c=>c.no),
        ...(s.orders||[]).map(o=>o.customer)].filter(Boolean).join(" ").toLowerCase();
      if (hay.includes(q)) hitShip.push(s);
      if (hitShip.length >= 30) break;
    }
    // sắp mới nhất trước
    hitShip.sort((a,b)=>(b.stuffingDate||"")<(a.stuffingDate||"")?-1:1);
    const custSet = [...new Set(all.flatMap(s=>(s.orders||[]).map(o=>o.customer)).filter(Boolean))]
      .filter(c=>c.toLowerCase().includes(q)).slice(0,3);

    let html = `<div class="tb-sr-head">Kết quả cho "${esc(q)}" · ↑↓ chọn, Enter mở</div>`;
    if (!hitShip.length && !custSet.length) {
      html += `<div class="tb-sr-empty">Không tìm thấy gì</div>`;
    } else {
      hitShip.slice(0,6).forEach(s => {
        const custs = [...new Set((s.orders||[]).map(o=>o.customer).filter(Boolean))].join(", ");
        const dateTx = s.stuffingDate ? s.stuffingDate.split("-").reverse().join("/") : "—";
        html += `<div class="tb-sr-item" role="option" data-ship="${esc(s.id)}" data-period="${esc(s.period||"")}">
          <div class="tb-sr-title">${esc(s.invoiceNo || s.booking || "(chưa có INV)")} <span class="tb-sr-tag">Lô hàng</span></div>
          <div class="tb-sr-sub">${esc(custs||"—")} · ${esc(s.port||"—")} · đóng hàng ${dateTx}</div>
        </div>`;
      });
      custSet.forEach(c => {
        html += `<div class="tb-sr-item" role="option" data-cust="${esc(c)}">
          <div class="tb-sr-title">${esc(c)} <span class="tb-sr-tag cust">Khách hàng</span></div>
          <div class="tb-sr-sub">Xem danh sách lô của khách này</div>
        </div>`;
      });
    }
    sDrop.innerHTML = html;
    sOpen();
  }
  function pickItem(item) {
    if (!item) return;
    sClose();
    if (item.dataset.ship) window.openShipmentPopup?.(item.dataset.ship, item.dataset.period);
    else if (item.dataset.cust) window.__searchOpenCustomer?.(item.dataset.cust);
  }

  let sTimer = null;
  sInput.addEventListener("input", () => { clearTimeout(sTimer); sTimer = setTimeout(()=>runSearch(sInput.value), 150); });
  sInput.addEventListener("focus", () => { if (sInput.value.trim().length>=2) runSearch(sInput.value); });
  sInput.addEventListener("keydown", (e) => {
    const items = sItems();
    if (e.key === "Escape") { sClose(); sInput.blur(); return; }
    if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length && sDrop.classList.contains("open")) {
      e.preventDefault();
      sSel = e.key === "ArrowDown" ? (sSel + 1) % items.length : (sSel <= 0 ? items.length - 1 : sSel - 1);
      sMark();
      return;
    }
    if (e.key === "Enter") {
      if (typeof window.__getAllShipments !== "function") {
        const q = sInput.value.trim();
        if (q.length >= 2) location.href = "index.html#search-" + encodeURIComponent(q);
        return;
      }
      if (sDrop.classList.contains("open") && items.length) { e.preventDefault(); pickItem(items[sSel >= 0 ? sSel : 0]); }
    }
  });
  sDrop.addEventListener("click", (e) => pickItem(e.target.closest(".tb-sr-item")));
  document.addEventListener("click", (e) => { if (!e.target.closest("#tb-search")) sClose(); });
  // Ctrl K / ⌘K: nhảy vào ô tìm
  document.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "k" || e.key === "K")) {
      if ($("tb-search").style.display === "none") return;
      e.preventDefault();
      sInput.focus(); sInput.select();
    }
  });

  // ---------- SÁNG / TỐI ----------
  const themeBtn = $("btn-theme");
  const syncTheme = () => themeBtn.setAttribute("aria-checked", String(currentTheme() === "dark"));
  syncTheme();
  themeBtn.addEventListener("click", () => { toggleTheme(); syncTheme(); });

  // ---------- THU GỌN MENU ----------
  const colBtn = $("u4-collapse");
  const syncCol = () => {
    const mini = document.documentElement.classList.contains("u4-mini");
    colBtn.setAttribute("aria-label", mini ? "Mở rộng menu" : "Thu gọn menu");
    colBtn.setAttribute("aria-pressed", String(mini));
    colBtn.querySelector("i").className = "ti " + (mini ? "ti-layout-sidebar-left-expand" : "ti-layout-sidebar-left-collapse");
  };
  syncCol();
  colBtn.addEventListener("click", () => {
    const mini = document.documentElement.classList.toggle("u4-mini");
    try { localStorage.setItem(MINI_KEY, mini ? "1" : "0"); } catch(e){}
    syncCol();
    window.dispatchEvent(new Event("resize"));   // bảng Handsontable tự co giãn theo
  });

  // ---------- MENU TÀI KHOẢN ----------
  const meBtn = $("u4-me");
  const meMenu = $("u4-me-menu");
  const setMenu = (open) => {
    meMenu.classList.toggle("open", open);
    meBtn.setAttribute("aria-expanded", String(open));
  };
  meBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const open = !meMenu.classList.contains("open");
    setMenu(open);
    if (open) setTimeout(() => meMenu.querySelector(".tb-menu-item:not([style*='display: none'])")?.focus(), 20);
  });
  meMenu.addEventListener("keydown", (e) => {
    const items = [...meMenu.querySelectorAll(".tb-menu-item")].filter(el => el.offsetParent);
    const i = items.indexOf(document.activeElement);
    if (e.key === "Escape") { e.stopPropagation(); setMenu(false); meBtn.focus(); }
    else if (e.key === "ArrowDown") { e.preventDefault(); items[(i + 1) % items.length]?.focus(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); items[i <= 0 ? items.length - 1 : i - 1]?.focus(); }
  });
  meMenu.addEventListener("click", (e) => { if (e.target.closest(".tb-menu-item")) setMenu(false); });
  document.addEventListener("click", (e) => { if (!e.target.closest("#u4-me-wrap")) setMenu(false); });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && meMenu.classList.contains("open")) { setMenu(false); meBtn.focus(); }
  });

  // ---------- MENU TRÁI: TIỆN ÍCH ----------
  const sideCal = $("tb-side-cal");
  const sideImport = $("tb-side-import");
  if (isIndex) {
    sideCal.addEventListener("click", () => $("btn-home")?.click());
    sideImport.addEventListener("click", () => $("btn-import-plan")?.click());
    // Tô sáng "Lịch xuất hàng" hay "Lô hàng" theo màn đang mở
    const lv = $("list-view");
    const rv = $("report-view");
    const syncNav = () => {
      const isList = lv && lv.style.display !== "none" && lv.offsetParent !== null;
      const rpTab = rv && rv.style.display !== "none" ? (rv.dataset.tab || "bc") : "";
      sideCal.classList.toggle("s-active", !isList && !rpTab);
      $("btn-nav-list")?.classList.toggle("s-active", !!isList);
      $("btn-reports")?.classList.toggle("s-active", rpTab === "bc");
      $("btn-stats")?.classList.toggle("s-active", rpTab === "tk");
    };
    if (lv) new MutationObserver(syncNav).observe(lv, { attributes: true, attributeFilter: ["style", "class"] });
    if (rv) new MutationObserver(syncNav).observe(rv, { attributes: true, attributeFilter: ["style", "data-tab"] });
    setTimeout(syncNav, 0);
  } else {
    sideCal.addEventListener("click", () => location.href = "index.html");
    sideImport.addEventListener("click", () => location.href = "index.html");
    $("btn-reports").addEventListener("click", () => location.href = "index.html#reports");
    $("btn-backup").addEventListener("click", () => location.href = "index.html#backup");
    $("btn-restore").addEventListener("click", () => location.href = "index.html#restore");
    $("btn-debitnote-settings").addEventListener("click", () => location.href = "index.html#debitnote-settings");
    $("btn-stats").addEventListener("click", () => location.href = "index.html#stats");
  }

  // ---------- TRẠNG THÁI KẾT NỐI ----------
  const syncNet = () => {
    const el = $("u4-sync");
    const on = navigator.onLine;
    el.classList.toggle("off", !on);
    el.querySelector("span").textContent = on ? "Đã đồng bộ" : "Mất kết nối";
    el.title = on ? "Dữ liệu đang cập nhật trực tiếp" : "Mất mạng — thay đổi sẽ lưu khi có mạng lại";
  };
  window.addEventListener("online", syncNet);
  window.addEventListener("offline", syncNet);
  syncNet();

  // Nút về mobile (chỉ hiện khi đang mở desktop trên điện thoại)
  const onPhone = /Android|iPhone/i.test(navigator.userAgent);
  const toMobileBtn = $("btn-to-mobile");
  if (onPhone && toMobileBtn) {
    toMobileBtn.style.display = "";
    toMobileBtn.addEventListener("click", () => {
      sessionStorage.removeItem("forceDesktop");
      location.href = "mobile.html";
    });
  }

  // Ô ngày / ô tháng hiện kiểu DD/MM/YYYY, MM/YYYY (thay ô của trình duyệt)
  initDateFields();

  // 4.0: chặn Chrome tự điền tên đăng nhập đã lưu vào các ô tìm kiếm (Chrome bỏ qua autocomplete="off").
  // Ô để readonly tới khi người dùng bấm/focus vào thì mới mở → trình duyệt không tự điền được.
  ["tb-search-input", "filter-invoice", "kh-q", "fw-q", "ff-cq", "tt-search"].forEach(id => {
    const el = document.getElementById(id);
    if (!el || el.dataset.noFill) return;
    el.dataset.noFill = "1";
    el.setAttribute("autocomplete", "off");
    el.setAttribute("name", "q-" + id);   // tên không giống "username/email"
    el.readOnly = true;
    const open = () => { el.readOnly = false; };
    el.addEventListener("focus", open);
    el.addEventListener("pointerdown", open);
    el.addEventListener("blur", () => { el.readOnly = true; });
  });

  // ---------- AUTH ----------
  onAuthChange(() => {
    const on = isLoggedIn();
    if (onPhone && on && !isAdmin()) {
      sessionStorage.removeItem("forceDesktop");
      location.replace("mobile.html");
      return;
    }
    const side = $("tb-sidebar");
    if (side) side.style.display = on ? "" : "none";
    $("u4-copy-fixed").style.display = on ? "none" : "";
    $("tb-search").style.display = on ? "" : "none";
    $("u4-sync").style.display = on ? "" : "none";
    $("u4-bell").style.display = on ? "" : "none";
    $("u4-me-wrap").style.display = on ? "" : "none";
    $("u4-collapse").style.display = on ? "" : "none";
    // Khách: ẩn Báo cáo; Import: theo quyền addDelete
    const rp = $("btn-reports");
    if (rp) rp.style.display = (on && !isGuest()) ? "" : "none";
    const stb = $("btn-stats");
    if (stb) stb.style.display = (on && !isGuest()) ? "" : "none";
    const im = $("tb-side-import");
    if (im) im.style.display = (on && perms().addDelete) ? "" : "none";
    const dm = $("nav-dinhmuc");
    if (dm) dm.style.display = (on && canMakeNorm()) ? "" : "none";
    const tt = $("nav-thanhtoan");
    if (tt) tt.style.display = (on && (isAdmin() || canPay())) ? "" : "none";
    $("admin-indicator").style.display = (on && isAdmin()) ? "flex" : "none";
    const mw = $("u4-me-warn");
    if (mw) mw.style.display = (on && isAdmin()) ? "" : "none";

    // Thẻ tài khoản: tên gọi + vai trò
    const nick = nickname() || "";
    const roleTx = (ROLE_LABELS[role()] || "").replace(/\s*\(.*\)\s*$/, "");
    $("u4-nick").textContent = nick || roleTx || "Tài khoản";
    $("u4-role").textContent = nick ? roleTx : "";
    $("u4-role2").textContent = ROLE_LABELS[role()] || "";
    $("u4-av").textContent = (nick || roleTx || "?").trim().charAt(0).toUpperCase();
    const g = $("user-greeting");
    g.textContent = on ? `${pickGreeting()} ${nick}!` : "";

    // Nút Đăng nhập / Đăng xuất: đăng nhập rồi thì nằm trong menu tài khoản
    const lg = $("btn-login-toggle");
    if (lg) {
      if (on) {
        lg.className = "tb-menu-item";
        lg.setAttribute("role", "menuitem");
        lg.querySelector("i").className = "ti ti-logout";
        $("u4-me-out").appendChild(lg);
      } else {
        lg.className = "btn btn-sm btn-primary";
        lg.removeAttribute("role");
        lg.querySelector("i").className = "ti ti-login";
        host.querySelector(".tb-right").appendChild(lg);
        setMenu(false);
        closeDrawer();
      }
    }
    const lbl = $("login-label");
    if (lbl) lbl.textContent = on ? "Đăng xuất" : "Đăng nhập";
  });
}

// ---------- DẢI NGÀY (đã bỏ ở bản 4.0) ----------
// main.js vẫn gọi hàm này; giữ lại để không lỗi, chỉ lưu dữ liệu.
export function updateWheelEvents(evMap) {
  _wheelEvents = evMap || {};
}

// ---------- KHỐI TIẾN ĐỘ THÁNG (cuối menu trái) ----------
// stats = { monthLabel, total, rows: [{label, count, last}] }
export function updateSidebarStats(stats) {
  const cnt = $("u4-cnt-ship");
  if (cnt) {
    cnt.textContent = stats && stats.total ? stats.total : "";
    cnt.title = stats && stats.total ? `${stats.total} lô tháng ${stats.monthLabel}` : "";
  }
  const el = $("tb-stats");
  if (!el) return;
  if (!stats || !stats.total) { el.style.display = "none"; return; }
  el.style.display = "";
  const rowsHTML = (stats.rows || []).map(r => {
    const pct = stats.total ? Math.round(r.count / stats.total * 100) : 0;
    return `<div class="u4-pr" title="${esc(r.label)}: ${r.count}/${stats.total} lô (${pct}%)">
      <span>${esc(r.label)}</span><b>${r.count}/${stats.total}</b>
      <div class="u4-br"><i style="width:${pct}%"></i></div>
    </div>`;
  }).join("");
  el.innerHTML = `<div class="u4-pgh">Tiến độ tháng ${esc(stats.monthLabel)}<span>${stats.total} lô</span></div>${rowsHTML}`;
}

// ---------- CẢNH BÁO: chuông + ngăn "Cần xử lý" ----------
// warns = [{ id, title, sub, when: "today"|"tomorrow"|"late" }], onClick(id)
export function updateFabWarnings(warns, onClick) {
  const bell = $("u4-bell");
  const badge = $("u4-bell-badge");
  const list = $("u4-drw-list");
  if (!bell || !list) return;
  warns = warns || [];
  const n = warns.length;
  badge.style.display = n ? "" : "none";
  badge.textContent = n > 99 ? "99+" : n;
  bell.setAttribute("aria-label", n ? `Cần xử lý: ${n} việc` : "Cần xử lý: không có việc");
  bell.title = bell.getAttribute("aria-label");
  bell.classList.toggle("ring", warns.some(w => w.when === "today"));
  $("u4-drw-count").textContent = n ? ` · ${n} việc` : "";
  if (!n) {
    list.innerHTML = `<div class="u4-empty"><i class="ti ti-circle-check"></i>Không có việc cần xử lý</div>`;
    return;
  }
  const GROUPS = [
    { when:"today",    ic:"alert-triangle", cls:"u4-t-today", head:"Cắt máng hôm nay · chưa tờ khai", tag:"Hôm nay" },
    { when:"tomorrow", ic:"clock",          cls:"u4-t-tmr",   head:"Cắt máng ngày mai · chưa tờ khai", tag:"Ngày mai" },
    { when:"lc",       ic:"credit-card",    cls:"u4-t-today", head:"LC không đủ tiền cho lô sắp xuất",  tag:"Thiếu tiền" },
    { when:"nolc",     ic:"credit-card-off", cls:"u4-t-today", head:"Lô sắp xuất, khách chưa có LC",     tag:"Chưa có LC" },
    { when:"nolink",   ic:"link-off",       cls:"u4-t-tmr",   head:"Lô chưa liên kết khách hàng",       tag:"Cần sửa" },
    { when:"late",     ic:"package-off",    cls:"u4-t-late",  head:"Tàu đã chạy, lô chưa hoàn tất",     tag:"Chưa xong" },
  ];
  let html = "";
  GROUPS.forEach(g => {
    const items = warns.map((w, i) => ({ w, i })).filter(x => (x.w.when || "late") === g.when);
    if (!items.length) return;
    html += `<div class="u4-wg"><i class="ti ti-${g.ic} ${g.cls}"></i>${g.head} <em>${items.length}</em></div>`;
    html += items.map(({ w, i }) => `<button type="button" class="u4-wi" data-i="${i}">
      <i class="ti ti-${g.ic} ${g.cls}"></i>
      <div><b>${esc(w.title)}</b><small>${esc(w.sub)}</small></div>
      <span class="u4-tg ${g.cls}">${g.tag}</span>
    </button>`).join("");
  });
  list.innerHTML = html;
  list.querySelectorAll(".u4-wi").forEach(el => {
    el.addEventListener("click", () => {
      document.documentElement.classList.remove("u4-drw-open");
      if (onClick) onClick(warns[parseInt(el.dataset.i)].id);
    });
  });
}
