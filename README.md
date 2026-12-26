# Hệ thống Xuất Khẩu — TOSGAMEX

Web quản lý lô hàng xuất khẩu của bộ phận XNK: lịch xuất hàng, đơn hàng, checklist chứng từ, LC, định mức, thanh toán và in chứng từ.

- **Địa chỉ web:** https://quocthi1393.github.io/xuatkhau-system/
- **Phiên bản hiện tại:** 3.3 (ghi ở góc dưới trang chủ)
- **Chạy trên:** GitHub Pages (nhánh `main`) + Firebase project `dulieuxuatkhau` (Firestore + Đăng nhập email/mật khẩu)

---

## Các trang

| Trang | File | Nội dung |
|---|---|---|
| Trang chủ | `index.html` + `js/main.js` | Lịch xuất hàng, thẻ lô hàng, checklist 10 bước, import đơn từ Excel, sửa đơn kiểu Excel, email booking, gán LC, shipping mark, thống kê, báo cáo Excel, backup/khôi phục |
| Chứng từ | `js/exports.js` | Menu "Chứng từ" trên thẻ lô: SI/Draft B/L, Draft CO, Packing list, VGM, Commercial Invoice, Debit Note |
| Khách hàng | `customers.html` | Consignee, C/O form, mẫu SI... |
| Forwarder | `forwarders.html` | Danh sách forwarder |
| LC | `lc.html` | LC, tu chỉnh (amendment), invoice thủ công |
| Định mức | `dinhmuc.html` | Tạo định mức / mã khai báo hải quan |
| Thanh toán | `thanhtoan.html` | Thanh toán chi phí, Thanh lý + Nâng hạ, Phí CO |
| Tài khoản | `users.html` | Admin tạo tài khoản và gán vai trò |
| Bản điện thoại | `mobile.html` + `js/mobile.js` + `css/mobile4.css` | Trang chủ tự chuyển sang khi màn hình nhỏ |
| Backup dự phòng | `backup.html` | Tải backup khi trang chủ bị lỗi (mở trực tiếp `.../backup.html`) |

File dùng chung: `js/topbar.js` (thanh trên + menu trái), `js/utils.js` (hàm chung, các bước checklist), `js/auth.js` (đăng nhập + phân quyền), `js/firebase-config.js`, `css/style.css`. Ảnh: icon `*.png`, `sidebar-map.jpg`, `debit-stamp.png` (ảnh gốc con dấu). `manifest.json` cho phép cài web như ứng dụng (PWA).

---

## Đăng nhập và vai trò

Đăng nhập bằng email/mật khẩu (Firebase Authentication). Admin gốc là email chủ, khai báo ở `ADMIN_EMAIL` trong `js/auth.js`, luôn có toàn quyền. Các tài khoản khác do Admin tạo ở trang **Tài khoản**.

| Vai trò | Quyền |
|---|---|
| Admin | Toàn quyền, quản lý tài khoản, backup/khôi phục |
| Sửa giá | Xem + sửa đơn giá |
| Sửa Dimension | Xem + sửa dimension, trọng lượng thùng |
| Tạo định mức | Xem + dùng trang Định mức |
| Thanh toán | Xem + dùng trang Thanh toán |
| Chỉ xem | Chỉ xem |
| Khách | Chỉ xem, không xuất báo cáo |

---

## Dữ liệu (Firestore)

| Collection | Nội dung |
|---|---|
| `shipments` | Lô hàng: ngày đóng hàng, ETD/ETA, cảng, container, booking, invoice, tờ khai, LC, checklist, danh sách đơn (`orders`) |
| `customers` | Khách hàng |
| `forwarders` | Forwarder |
| `lc` | LC |
| `declarations` | Định mức (mỗi lô một bản, ID = ID lô hàng) |
| `payments` | Thanh toán |
| `settings` | Cài đặt: `payment` (thanh toán), `debitNote` (người ký + chức vụ dùng cho Debit Note và Packing List, ảnh con dấu), `lcCustomers` (danh sách khách dùng LC, thêm ở trang LC) |
| `users` | Vai trò và nickname của từng tài khoản |

Lưu ý: checklist bước cuối có id `11` (hiển thị là bước 10). Không đổi id các bước, dữ liệu cũ đang dùng.

Lưu ý: file `firestore.rules` trong repo là bản cũ, không phải rules đang áp dụng thật trên Firebase. Rules thật xem và sửa ở Firebase Console → Firestore Database → Rules.

---

## Backup và khôi phục

**Backup:** đăng nhập Admin → menu → **Backup dữ liệu**. Web tải về file `backup-xuatkhau-YYYY-MM-DD.json` gồm toàn bộ 8 nhóm dữ liệu ở trên. Web nhắc backup mỗi thứ 6. Nếu trang chủ lỗi, mở `backup.html` để tải backup.

**Khôi phục:** menu → **Khôi phục từ backup** → chọn file `.json`. Web cho xem số lượng từng nhóm trước khi chạy.
- Tick chọn nhóm muốn khôi phục. **Cài đặt** và **Tài khoản** mặc định không tick.
- **Chỉ thêm mục còn thiếu** (an toàn): không đụng tới dữ liệu đang có.
- **Ghi đè**: thay mục trùng ID bằng bản trong file, phải gõ `GHI DE` để xác nhận.
- Tài khoản chỉ khôi phục vai trò/nickname. Email và mật khẩu đăng nhập nằm ở Firebase Authentication, không có trong file backup.
- File backup cũ (chỉ có lô hàng, khách hàng, LC, forwarder) vẫn khôi phục được.

**Backup code:** trước mỗi lần sửa, bản đang chạy được đánh tag `backup-<phiên bản>` trên GitHub (ví dụ `backup-3.1.0`), giữ 3 tag gần nhất. Muốn lấy lại bản cũ: GitHub → Tags → chọn tag → tải về.

---

## Cập nhật web

Web không cần build. Sửa file rồi đưa lên nhánh `main`:

1. Vào https://github.com/QuocThi1393/xuatkhau-system
2. **Add file → Upload files**, kéo thả file đã sửa (file trong thư mục `js/` hoặc `css/` thì vào thư mục đó trước rồi upload)
3. Bấm **Commit changes**
4. Chờ 1–3 phút, mở web và bấm Ctrl+F5 để tải bản mới

Thư viện dùng qua CDN (không cần cài): Firebase 10.12, Handsontable 13.1, SheetJS 0.18.5, ExcelJS 4.4, Tabler Icons.
