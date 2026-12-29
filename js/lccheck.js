// ====== CẢNH BÁO LC KHÔNG ĐỦ TIỀN (4.3) ======
// Dùng chung cho trang chủ, trang LC và điện thoại để ba nơi luôn ra cùng một kết quả. Chỉ tính, không ghi dữ liệu.
// Lô được xét: có khách dùng LC, CHƯA gán LC và CHƯA xong bước cuối (id 11, hiển thị "10").
// Lô nào có Ngày đóng hàng sớm hơn thì tính trước; chỉ báo khi còn từ LC_WARN_DAYS ngày trở xuống.
import { normName } from "./utils.js";
export const LC_WARN_DAYS = 15;
const num = v => parseFloat(v) || 0, r2 = n => Math.round(n * 100) / 100;
const step = (s, id) => { const v = (s.checklist||{})[id]; return v === "done" || v === "skip"; };
const midnight = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso||""); return m ? new Date(+m[1], +m[2]-1, +m[3]) : null; };
export const lotValue = s => r2((s.orders||[]).reduce((a,o) => a + r2(num(o.qty) * num(o.unitPrice)), 0));
export const lotPriced = s => (s.orders||[]).length > 0 && s.orders.every(o => num(o.unitPrice) > 0);
export const fmtUsd = n => r2(num(n)).toLocaleString("en-US", { minimumFractionDigits:2, maximumFractionDigits:2 });

// Trả về Map: key khách LC → { lc, tol, avail, held, rows:[{s, days, value, priced, left, miss, warn}], miss, short, noLc, noPrice }
//   avail: số dùng được = còn lại + dung sai − lô đã gán mà chưa tờ khai;  miss: số tiền thiếu;  warn: có báo hay không
export function checkLc(shipments, lcs, lcCustomers) {
  const today = new Date(); today.setHours(0,0,0,0);
  const out = new Map();
  (lcCustomers||[]).forEach(c => {
    const link = normName(c.linkedCustomer);
    const mine = (shipments||[]).filter(s => (s.orders||[]).some(o => normName(o.customer) === link));
    const lc = (lcs||[]).filter(x => {
      if (x.lcKey !== c.key || x.status === "ended") return false;
      let exp = x.expiry; (x.amendments||[]).forEach(a => { if (a.expiry) exp = a.expiry; });
      return !(exp && midnight(exp) < today);
    }).sort((a,b) => (b.issueDate||"").localeCompare(a.issueDate||""))[0] || null;
    let avail = 0, tol = 0, held = 0;
    if (lc) {
      const total = num(lc.amount) + (lc.amendments||[]).reduce((a,x) => a + num(x.addAmount), 0);
      tol = r2(total * num(lc.tolerance) / 100);
      const on = mine.filter(s => s.lcId === lc.id);
      held = r2(on.filter(s => !step(s, 8)).reduce((a,s) => a + lotValue(s), 0));
      avail = r2(total + tol - on.reduce((a,s) => a + lotValue(s), 0) - (lc.manualInvoices||[]).reduce((a,i) => a + num(i.amount), 0));
    }
    let left = avail;
    const rows = mine.filter(s => !s.lcId && !step(s, 11))
      .sort((a,b) => (a.stuffingDate||"9999").localeCompare(b.stuffingDate||"9999"))
      .map(s => {
        const d = midnight(s.stuffingDate), days = d ? Math.round((d - today) / 864e5) : null;
        const priced = lotPriced(s), value = lotValue(s), near = days !== null && days <= LC_WARN_DAYS;
        let miss = 0;
        if (priced && lc) { miss = r2(Math.min(value, Math.max(0, value - left))); left = r2(left - value); }
        return { s, days, value, priced, left, miss, near, warn: near && (lc ? miss > 0 : true) };
      });
    out.set(c.key, { c, lc, tol, avail, held, rows, warns: rows.filter(r => r.warn),
      miss: r2(rows.filter(r => r.warn).reduce((a,r) => a + r.miss, 0)) });
  });
  return out;
}
const dmy = iso => { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso||""); return m ? `${m[3]}/${m[2]}` : "—"; };
// Danh sách phẳng cho chuông "Cần xử lý": [{ s, kind:"lc"|"nolc", text }]
export function lcWarnings(shipments, lcs, lcCustomers) {
  const r = [];
  checkLc(shipments, lcs, lcCustomers).forEach(g => g.warns.forEach(w => r.push({ s: w.s, kind: g.lc ? "lc" : "nolc",
    text: `Đóng hàng ${dmy(w.s.stuffingDate)}${w.priced ? ` · trị giá ${fmtUsd(w.value)} USD` : ""}` + (g.lc ? ` · LC số ${g.lc.name} thiếu ${fmtUsd(w.miss)} USD` : " · khách không có LC đang hoạt động") })));
  return r;
}
// Lô của khách LC, chưa gán, chưa hoàn tất mà chưa đủ giá
export function lcNoPrice(s, lcCustomers) {
  if (s.lcId || step(s, 11) || lotPriced(s)) return false;
  const names = new Set((s.orders||[]).map(o => normName(o.customer)));
  return (lcCustomers||[]).some(c => names.has(normName(c.linkedCustomer)));
}
