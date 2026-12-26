// Xếp dòng hàng trong lô theo HS code (quy luật giống Draft CO) và giữ mã khai báo Định mức đi theo đúng dòng.
// Ở trang Định mức, mã chỉ gõ ở dòng đầu nhóm, các dòng dưới kế thừa theo VỊ TRÍ, nên đổi thứ tự thì phải ghi lại mã.
const S = v => String(v ?? "").trim();
export const declKey = o => `${S(o.index)}|${S(o.items)}`;   // giống lineKey ở dinhmuc.html

// Mã + giá khai báo thực tế của từng dòng (đã tính kế thừa)
function effective(orders, lines) {
  const byKey = {};
  (lines || []).forEach(l => { if (l && l.k) byKey[l.k] = l; });
  let code = "", price = "";
  return orders.map(o => {
    const l = byKey[declKey(o)];
    if (l && S(l.declCode)) { code = S(l.declCode); price = l.declPrice; }
    return { code, price, line: l };
  });
}
const same = (a, b) => a.code === b.code && S(a.price) === S(b.price);

// oldOrders: thứ tự đang lưu. newOrders: thứ tự mới, _i = vị trí cũ (dòng mới thêm không có _i).
// Trả về lines mới cho declarations; bad = các dòng không giữ được mã cũ.
// mixed = mã đang nằm ở nhiều HS code (sai quy tắc: mỗi mã khai báo chỉ ứng với 1 HS code): [{code, hs:[{hs, rows}]}]
export function remapDecl(oldOrders, newOrders, oldLines) {
  const old = effective(oldOrders, oldLines);
  const want = [], byKey = new Map();
  let prev = { code: "", price: "" };
  newOrders.forEach(o => {
    const e = old[o._i] || prev;
    want.push(e);
    const first = !!e.code && !same(e, prev);
    const k = declKey(o), had = byKey.get(k), l = e.line || {};
    if (!had || (first && !had.declCode)) byKey.set(k, {
      k, declCode: first ? e.code : "", declPrice: first ? (e.price ?? "") : "",
      invName1: l.invName1 || "", invName2: l.invName2 || l.invName || "", note: l.note || "",
    });
    prev = e;
  });
  const lines = [...byKey.values()].filter(l => l.declCode || l.declPrice !== "" || l.invName1 || l.invName2 || l.note);
  const got = effective(newOrders, lines);
  const hsOf = {};
  want.forEach((w, i) => { const h = S(newOrders[i].hsCode); if (w.code) { hsOf[w.code] ??= {}; if (h) (hsOf[w.code][h] ??= []).push(newOrders[i]); } });
  return {
    lines,
    codes: Object.keys(hsOf).length,
    bad: newOrders.filter((o, i) => !same(want[i], got[i])),
    mixed: Object.keys(hsOf).filter(c => Object.keys(hsOf[c]).length > 1)
      .map(code => ({ code, hs: Object.entries(hsOf[code]).map(([hs, rows]) => ({ hs, rows })) })),
  };
}
