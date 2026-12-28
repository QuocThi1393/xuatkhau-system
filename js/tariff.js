// ====== 4.1: BIỂU PHÍ FORWARDER + ƯỚC TÍNH CHI PHÍ LÔ HÀNG ======
// Dùng chung cho trang Forwarder (nhập biểu phí), cửa sổ Sửa lô và trang Thanh toán, để mọi nơi ra cùng 1 số.
// File này chỉ tính toán: không đọc/ghi Firestore, không đụng giao diện.
//
// Dữ liệu:
//   forwarders/{id}.tariffs = [{ from:"YYYY-MM-DD", rows:{ AIR:[phí], FCL:[], LCL:[], KNQ:[] } }]
//     phí = { name, by:"lot"|"cbm"|"kg"|"cw"|"cont", cur:"VND"|"USD", price, inc }   inc = true: price đã gồm VAT
//     FCL dùng chung cho cont 20 và 40: phí theo cont có price = giá cont 20, p40 = giá cont 40 (0 = không thu, null = chưa nhập)
//     Bản 4.1 lưu 2 bảng riêng "20F", "40F": vẫn đọc được, trang Forwarder gộp thành FCL khi mở
//   settings/payment.usdRates, vatRates = [{ from:"YYYY-MM-DD", v:số }]
//   shipments/{id}.forwarderId = forwarder của lô (chưa có thì lấy theo SI, rồi theo khách liên kết)

import { normName } from "./utils.js";

export const TARIFF_MODES = ["AIR", "FCL", "LCL", "KNQ"];
export const TARIFF_UNITS = { lot: "Theo lô", cbm: "Theo CBM", kg: "Theo G.W", cw: "Theo C.W", cont: "Theo cont" };
export const UNIT_WORD = { lot: "lô", cbm: "CBM", kg: "kg", cw: "kg C.W", cont: "cont" };
// Cách tính cho phép ở từng bảng
export const UNITS_OF = { AIR: ["lot","kg","cw","cbm"], FCL: ["lot","cont"], LCL: ["lot","cbm"], KNQ: ["lot","cbm","cont"] };
export const DEFAULT_VAT = [{ from: "2025-07-01", v: 8 }];

const COURIER = /\b(OCS|DHL|FEDEX|EMS|UPS|TNT|CPN)\b/;
const S = v => String(v == null ? "" : v).trim();
export const dmyOf = iso => S(iso).split("-").reverse().join("/");

// Mục đang áp dụng vào ngày d trong danh sách có "from" (null nếu d trước mục đầu tiên)
export function pickAt(list, d) {
  let best = null;
  (list || []).forEach(x => { if (x && x.from && x.from <= d && (!best || x.from > best.from)) best = x; });
  return best;
}
// Tỉ giá, VAT: ngày trước mốc đầu tiên thì dùng mốc đầu tiên
function valueAt(list, d) {
  const x = pickAt(list, d) || [...(list || [])].filter(r => r && r.from).sort((a, b) => a.from < b.from ? -1 : 1)[0];
  return x ? Number(x.v) : null;
}
export const usdAt = (cfg, d) => valueAt(cfg && cfg.usdRates, d);
export const vatAt = (cfg, d) => valueAt(cfg && cfg.vatRates && cfg.vatRates.length ? cfg.vatRates : DEFAULT_VAT, d);

// Các phí áp dụng cho 1 loại: AIR, LCL, KNQ, hoặc cỡ cont "20F" / "40F" lấy từ bảng FCL
function feesFor(rows, k) {
  if (!rows) return [];
  if (!k.endsWith("F") || !rows.FCL) return rows[k] || [];
  return rows.FCL.map(r => ({ ...r, price: k === "40F" && r.by === "cont" ? r.p40 : r.price }))
    .filter(r => !(r.by === "cont" && r.price === 0));
}
// Bảng FCL để sửa. Dữ liệu 4.1 còn 2 bảng riêng thì gộp theo tên phí: theo lô cùng giá → 1 giá, còn lại → 2 giá 20/40
export function fclRows(rows) {
  if (!rows) return [];
  if (rows.FCL) return rows.FCL.map(x => ({ ...x }));
  const out = [], b = (rows["40F"] || []).map(x => ({ ...x }));
  (rows["20F"] || []).forEach(x => {
    const i = b.findIndex(y => normName(y.name) === normName(x.name) && y.cur === x.cur && !!y.inc === !!x.inc && y.by === x.by);
    const y = i < 0 ? null : b.splice(i, 1)[0];
    if (y && x.by === "lot" && Number(x.price) === Number(y.price)) out.push({ ...x });
    else out.push({ ...x, by: "cont", p40: y ? y.price : 0 });
  });
  b.forEach(y => out.push({ ...y, by: "cont", price: 0, p40: y.price }));
  return out;
}

// [giá chưa VAT, giá đã VAT]
export function bothPrices(fee, vat) {
  const k = 1 + vat / 100, p = Number(fee.price) || 0;
  return fee.inc ? [p / k, p] : [p, p * k];
}

// Đọc ô "Phương thức vận chuyển": 20F*1, 1x20GP, 40HC*2, 20F*1 + 40HC*1, LCL, AIR, KNQ, OCS...
//   { q:{ "20F":1, "40F":1 } } | { skip:"DHL" } | { why:"lý do" }
export function readMode(raw, containers = []) {
  const t = S(raw).toUpperCase().replace(/×/g, "X");
  if (!t) return { why: "Chưa có hình thức xuất" };
  const bad = { why: `Sai định dạng hình thức "${S(raw)}"` };
  const cp = t.match(COURIER);
  if (cp) return { skip: cp[1] };
  const n = {};
  const rest = t.replace(/(?:(?<!\d)(\d{1,2})\s*[X*]\s*)?(?<!\d)(20|40)(?!\d)\s*(?:'|[A-WYZ]{1,4})?(?:\s*[X*]\s*(\d{1,2})(?!\d))?/g, (_, a, size, b) => {
    n[size + "F"] = (n[size + "F"] || 0) + Number(a || b || 1);
    return " ";
  });
  const conts = Object.values(n);
  if (conts.includes(0)) return bad;
  const has = ["AIR", "LCL", "KNQ"].filter(k => rest.includes(k));
  if (has.length > 1) return bad;
  // KNQ: số cont lấy trong ô phương thức ("KNQ 40HC*1"), không có thì theo danh sách container
  if (has[0] === "KNQ") return { q: { KNQ: conts.reduce((x, y) => x + y, 0) || (containers || []).length } };
  if (conts.length) return rest.replace(/[\s+,;/&]/g, "") ? bad : { q: n };
  return has.length ? { q: { [has[0]]: 1 } } : bad;
}
export function modeText(q) {
  return Object.entries(q || {}).map(([k, v]) => k.endsWith("F") ? `${v} cont ${k}` : k).join(" + ");
}

// Khách của lô → các forwarder đã liên kết (theo tên, giống SI)
export function linkedForwarders(ship, fwds) {
  const names = new Set((ship.orders || []).map(o => normName(o.customer)).filter(Boolean));
  return (fwds || []).filter(f => (f.customers || []).some(c => names.has(normName(c))));
}
// Forwarder của lô: { fwd, linked, auto }. auto = tự nhận vì khách chỉ có 1 forwarder
export function forwarderOf(ship, fwds) {
  const byId = id => id ? (fwds || []).find(f => f.id === id) : null;
  const linked = linkedForwarders(ship, fwds);
  const fwd = byId(ship.forwarderId) || byId(ship.si && ship.si.forwarderId);
  if (fwd) return { fwd, linked, auto: false };
  return { fwd: linked.length === 1 ? linked[0] : null, linked, auto: linked.length === 1 };
}

export const monthOf = s => S(s.period) || S(s.stuffingDate || s.etd).slice(0, 7);
export const cbmOf = s => Math.round((s.orders || []).reduce((a, o) => a + (parseFloat(o.cbm) || 0), 0) * 100) / 100;

export const kgOf = s => Math.round((s.orders || []).reduce((a, o) => a + (parseFloat(o.kgTotal) || 0), 0) * 100) / 100;   // G.W cả lô
// C.W (hàng AIR) = số lớn hơn giữa G.W và trọng lượng thể tích (CBM × 1.000.000 / 6000 = 166,67 kg/CBM), làm tròn lên 0,5 kg
export const cwOf = (kg, cbm) => Math.ceil(Math.max(kg, cbm * 1000 / 6) * 2 - 1e-6) / 2;
// Giá USD: phí theo kg thường rất nhỏ (0.03), giữ 4 số lẻ để không bị làm tròn mất
export const usdText = n => (+n.toFixed(Math.abs(n) < 1 ? 4 : 2)).toLocaleString("en-US", { maximumFractionDigits: 4 });

// Ước tính 1 lô, tiền VND đã gồm VAT.
//   { total, lines, ... } | { skip, ... } | { whys:[lý do], miss, ... } — thiếu dữ liệu thì báo, không bao giờ tính là 0 đồng
export function estimate(ship, fwds, cfg) {
  const mode = readMode(ship.container, ship.containers), who = forwarderOf(ship, fwds), cbm = cbmOf(ship), kg = kgOf(ship);
  const date = S(ship.stuffingDate || ship.etd);
  const out = { mode, ...who, cbm, kg, date, vat: vatAt(cfg, date) };
  if (mode.skip) return { ...out, skip: mode.skip };
  const miss = [], whys = [], q = mode.q || {}, keys = Object.keys(q);
  // miss: lý do kèm loại (mode, fwd, fee, data) để cửa sổ Sửa lô đặt đúng dòng
  const need = (kind, text) => { if (whys.includes(text)) return; miss.push({ kind, text }); whys.push(text); };
  if (mode.why) need("mode", mode.why);
  if (!who.fwd) need("fwd", who.linked.length > 1 ? `Khách có ${who.linked.length} forwarder, cần chọn 1` : "Chưa liên kết forwarder");
  if (!date) need("data", "Chưa có ngày đóng hàng và ETD");
  const lines = [];
  if (who.fwd && date && keys.length) {
    const name = who.fwd.name, all = who.fwd.tariffs || [], ver = pickAt(all, date);
    const rowsOf = k => feesFor(ver && ver.rows, k);
    const none = keys.filter(k => !rowsOf(k).length);
    out.from = ver ? ver.from : "";
    if (none.length) need("fee", !ver && all.length
      ? `${name} chưa có bảng giá cho ngày ${dmyOf(date)}`
      : `${name} chưa có biểu phí ${[...new Set(none.map(k => k.endsWith("F") ? "FCL" : k))].join(", ")}`);
    const fees = keys.flatMap(k => rowsOf(k).map(r => ({ ...r, k })));
    const usd = usdAt(cfg, date);
    fees.filter(r => !(Number(r.price) > 0)).forEach(r => need("fee", `${name} ${!r.k.endsWith("F") ? r.k : r.by === "cont" ? "FCL cont " + r.k : "FCL"}: "${r.name}" chưa có giá`));
    if (fees.some(r => r.by === "cbm") && !(cbm > 0)) need("data", "Chưa có CBM");
    if (fees.some(r => r.by === "kg") && !(kg > 0)) need("data", "Chưa có số kg (G.W)");
    if (fees.some(r => r.by === "cw") && !(kg > 0 && cbm > 0)) need("data", "Chưa đủ G.W và CBM để tính C.W");
    if (fees.some(r => r.by === "cont" && !(q[r.k] > 0))) need("data", "Chưa rõ số cont");
    if (fees.some(r => r.cur === "USD") && !(usd > 0)) need("data", "Chưa nhập tỉ giá USD");
    if (!whys.length) fees.forEach(r => {
      const n = r.by === "cbm" ? cbm : r.by === "kg" ? kg : r.by === "cw" ? cwOf(kg, cbm) : r.by === "cont" ? q[r.k] : 1;
      const [net, gross] = bothPrices(r, out.vat);
      const ln = { name: r.name, k: r.k, by: r.by, cur: r.cur, n, net, amount: Math.round(gross * n * (r.cur === "USD" ? usd : 1)) };
      // Lô có cả 20F và 40F: phí theo lô trùng tên (Bill, AFR...) chỉ tính 1 lần, lấy mức cao hơn
      const i = r.by === "lot" ? lines.findIndex(x => x.by === "lot" && x.k !== r.k && normName(x.name) === normName(r.name)) : -1;
      if (i < 0) lines.push(ln); else if (ln.amount > lines[i].amount) lines[i] = ln;
    });
  }
  if (whys.length) return { ...out, whys, miss };
  return { ...out, lines, total: lines.reduce((a, l) => a + l.amount, 0) };
}
