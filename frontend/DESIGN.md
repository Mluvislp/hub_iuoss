# IUOSS Hub — Design System

Phong cách: **cổng dịch vụ sinh viên của trường đại học** — chuyên nghiệp, rõ ràng,
mature, institutional. Có điểm nhấn thương hiệu (xanh) và thân thiện, **không** phải
"AI SaaS dashboard". Đây là nguồn chuẩn; mọi UI mới trong Hub phải theo.

## Nguyên tắc cốt lõi
- **Border-first, shadow tối thiểu.** Dùng `border border-line` để phân tách; shadow chỉ `shadow-card` (0 1px 2px) nếu cần.
- **Màu có kiểm soát.** Trắng/xám là nền; màu (blue/emerald/amber/red) chỉ để: CTA, active menu, link/action, badge trạng thái, accent icon nhỏ theo section. KHÔNG phủ màu diện rộng.
- **Radius 8px** (`rounded-lg`) cho card/input/button. Không bo 16–20px đại trà.
- **Một màu hành động** = primary blue. Không dùng 2 màu CTA khác nhau.
- **Hierarchy bằng typography/spacing + accent nhỏ**, không bằng nhiều màu/shadow.
- **1 icon nhỏ (16px) tối đa cho mỗi title section, màu trung tính `text-muted`** (#64748b; `accentIcon.*` giờ đều trỏ về màu này). Không icon nền pastel nhiều màu, không mỗi section một màu.
- **Không tô nền màu cho khối nội dung** (16/10/2026). Hộp thông báo/ghi chú = nền trắng + viền xám + vạch trái 3px theo ngữ nghĩa (`notice.*` + `noticeIcon.*`). Ô số liệu/khối phụ = `subtle` (xám rất nhạt). Nền đỏ nhạt chỉ còn cho lỗi chặn thao tác (`notice.error`) và khối "bị từ chối".

## Design tokens (nguồn: code, KHÔNG hardcode màu rời rạc)
- **`tailwind.config.ts`** — color system:
  - `primary` (#2563eb / hover #1d4ed8 / text #1d4ed8 / soft #eff6ff / line #bfdbfe)
  - `success` emerald · `warning` amber · `danger` red — mỗi cái có `soft`/`line`/`text`
  - neutral: `ink #111827`, `muted #64748b`, `line #e5e7eb`, `line2 #eef1f5`, `canvas #f6f8fb`, `sidebar #f8fafc`
  - `shadow-card`, `max-w-content` (1120px)
- **`lib/ui.ts`** — className tái sử dụng: `ui.card`, `ui.cardHeader`, `ui.sectionTitle`, `ui.input`, `ui.textarea`, `ui.btnPrimary`, `ui.btnSecondary`, `ui.btnGhost`, `ui.btnOutline`, `ui.dtRow/dtLabel/dtValue`; `badge.{base,success,warning,danger,info,neutral}`; `accentIcon.*` (icon tiêu đề, trung tính); `notice.{base,info,warning,success,neutral,error}` + `noticeIcon.*`; `subtle`.
- **`lib/types.ts`** — `REQUEST_STATUS_STYLES` map trạng thái → token semantic.

> Thêm UI mới: dùng token có sẵn. Cần biến thể mới thì thêm vào `lib/ui.ts` / `tailwind.config.ts`, đừng rải class/màu ad-hoc.

## Khuôn mẫu component
- **Card**: `ui.card` + header `ui.cardHeader` (title `ui.sectionTitle` kèm 1 icon `accentIcon[...]`). KHÔNG thêm dải màu trên đỉnh card (`border-t-primary` đã bỏ 16/10/2026).
- **Badge trạng thái**: `cn(badge.base, badge.<variant>)`. pending=warning, processing=info, done=success, rejected=danger, "Đang học"=success.
- **Gửi form bị thiếu / sai** (mẫu: `thong-tin-ca-nhan`): cụm có lỗi viền `border-danger` + số mục cần bổ sung ở đầu cụm; ô lỗi `ui.inputError` + câu lỗi ngay dưới ô; thanh gửi vạch trái đỏ, liệt kê tên mục, bấm tên thì cuộn tới ô. Đỏ chỉ hiện sau khi bấm gửi, nhập đủ mục nào tự hết mục đó.
- **Trang hồ sơ hai tầng** (mẫu: `thong-tin-ca-nhan`): cụm quan trọng mở đầy đủ, viền `border-line-strong`, tiêu đề `text-title` + 1 icon trung tính + badge tình trạng, phía trên có thanh tình trạng (một card chia cột, mỗi cột icon + tên cụm + "Đã đủ" / "Còn thiếu: …", bấm thì tới cụm). Mục ít quan trọng = một card `divide-y`, mỗi mục một dòng nhãn · giá trị · nút, bấm mới mở. Phân cấp bằng cỡ chữ và độ thoáng, không thêm màu.
- **Button**: chính = `ui.btnPrimary` (blue, h-40, radius 8); phụ = `ui.btnSecondary` (viền, chữ blue) / `ui.btnGhost` (text). Action phụ trong bảng dùng `btnSecondary` (có viền), không để text trần.
- **Bảng**: header `bg-[#f8fafc]` + `text-muted` label thường (không uppercase tracking-widest); row `border-b border-line2` + `hover:bg-[#f9fafb]`; mục đích dài `line-clamp-2` + `title`.
- **Definition list** (thông tin hành chính): `ui.dtRow`; giá trị trống → `italic text-slate-400` "Chưa cập nhật" / "—".
- **Hero/greeting**: tiêu đề trang đặt thẳng trên nền canvas (không khung tô màu), subtitle + CTA primary bên phải — giống đầu trang danh sách. Không emoji, không gradient.
- **Nhãn sự kiện trong trao đổi**: màu theo nghĩa (hoàn thành/đã trả = success, từ chối = danger, cần bổ sung = warning, đang xử lý = info, ghi chú = neutral). Bong bóng của SV nền `#f8fafc`, của Phòng CTSV nền trắng.
- **Sidebar**: nền `bg-sidebar` (#f8fafc), dải accent `h-1 bg-primary` trên đỉnh, brand IU. Active = `bg-primary-soft text-primary-text` + `border-l-[3px] border-primary`. Không sidebar navy full.
- **Form**: card viền, header chữ + mô tả, breadcrumb nhỏ, option = tile (`border`, active `border-primary bg-primary-soft ring-primary-line`), `*` bắt buộc tinh tế, counter dưới input, footer căn phải, alert note `border-l-2 border-primary`.
- **Ô hỗ trợ nổi** (`components/support-widget.tsx`, mount ở `app/layout.tsx` nên có trên mọi trang kể cả login): nút tròn 48px `bg-primary` góc dưới-phải, `z-30` (thấp hơn overlay z-40 / sidebar z-50 để không đè menu mobile). Bấm mới mở, KHÔNG tự bật/không nhắc lại. Panel mở lên trên, rộng `min(330px, 100vw-2.5rem)`, đóng bằng X / Esc / bấm ra ngoài. Giá trị liên hệ là link thật (`tel:`, `mailto:`, `zalo.me`) kèm nút chép — trên desktop `tel:` vô dụng nên phải chép được.
- **Nút đổi ngôn ngữ** (`components/language-switcher.tsx`): nút viền h-8, icon + mã ngôn ngữ SẼ chuyển sang (EN / VI), góc phải đầu trang. Bản tiếng Anh thường dài hơn: không đặt chiều rộng cố định cho nhãn. Trên thanh đầu trang: dưới 400px ẩn icon của nút, dưới 360px ẩn MSSV (đã có ở chân sidebar) để tiêu đề không quá hai dòng. Quy ước: `docs/I18N.md`.
- **Trang chờ / tính năng chưa mở** (`components/coming-soon.tsx`): card căn giữa `max-w-[560px]`, ô icon 56px `bg-primary-soft` + `border-primary-line`, tên tính năng, badge `badge.info` "Đang phát triển", một câu giải thích, divider `border-line2`, nút `btnSecondary` quay lại. Không minh hoạ lớn, không đồng hồ đếm ngược, không hứa mốc thời gian cụ thể. Ở sidebar, mục chưa mở chỉ mang **một chấm 6px** `bg-warning-line` + `title` — đánh dấu cái bất thường, không dán nhãn dài lên mọi mục.

## Học từ các design system lớn (đợt 16/10/2026)
- **Summary list (GOV.UK):** nhãn và giá trị căn TRÁI theo 2 cột tỉ lệ 2:3 (`ui.dtRow`), không đẩy giá trị sang phải.
- **Trang chi tiết 2/3 + 1/3 (Shopify Polaris):** nội dung chính trái, cột "Tóm tắt" ~320px phải (mã, trạng thái, ngày, mã Portal, file). Điện thoại: cột tóm tắt lên trước. Mẫu: `requests/[id]`.
- **Đầu trang chi tiết:** link quay lại dạng chữ nhỏ màu muted (không phải nút viền), tiêu đề + badge trạng thái cùng hàng, dòng phụ thời gian.
- **Resource list (Polaris/GitHub):** danh sách bản ghi = MỘT card có `divide-y`, không chồng card rời.
- **Bộ lọc:** pill đang chọn = `bg-primary-soft text-primary-text border-primary`, không tô đặc xanh.
- **Chữ:** giữ nguyên Inter mặc định — KHÔNG ép letter-spacing h1/h2, KHÔNG tabular-nums toàn cục, không hạ font-bold xuống semibold (người dùng chê "font xấu" 16/10/2026, đã hoàn lại).
- **Trang đăng nhập:** panel thương hiệu = ảnh bìa trường (`public/img/login-cover.*`, 19/10/2026) phủ navy `#0f2a5c` làm scrim (đậm ở đỉnh và đáy, nhạt giữa); điện thoại có dải ảnh h-36 thay logo. Không quầng sáng/lưới chấm. Cùng ảnh với trang đăng nhập Dashboard.

## Mobile (rà 16/10/2026 ở 320 / 375 / 768px)
- `tailwind.config.ts` PHẢI quét `lib/**` — token className nằm ở `lib/ui.ts`; thiếu là class không được sinh CSS.
- Ô lưới chứa chữ dài: thêm `min-w-0` cho item (nếu không chữ kéo giãn cột → tràn ngang).
- Badge `whitespace-nowrap` (đã có trong `badge.base`). Bảng nhiều cột → trên điện thoại đổi sang danh sách dòng (`sm:hidden` / `hidden sm:block`) hoặc ẩn cột phụ. Bảng ≥6 cột trong trang có sidebar: chỉ hiện bảng từ `xl` (md/lg còn ~720px nội dung, cột bị ép) — mẫu: lịch sử đơn MGHP.
- `lib/ui.ts` không viết mã màu rời: vạch/icon hộp thông báo dùng `success-accent` / `warning-accent` trong `tailwind.config.ts`.
- Mở file tải qua API ở tab mới: dùng `lib/open-blob.ts` (mở tab trước khi `await`, nếu không Safari di động chặn popup).
- Vùng chạm tối thiểu ~32px: nút icon nhỏ dùng padding + margin âm (`-m-2.5 p-2.5`) để không làm to bố cục.
- Nút hỗ trợ nổi chiếm góc dưới phải: `main` có `pb-24` trên điện thoại; thanh dính đáy chừa `pr-16`.

## Tuyệt đối tránh
Gradient đậm · glassmorphism (`backdrop-blur`) · shadow dày · icon nền pastel nhiều màu · nhiều card metric kiểu SaaS · sidebar navy đậm full · emoji trong UI chính · copywriting kiểu marketing · phủ màu diện rộng · bo góc quá mức.

## Accessibility
Contrast đủ; `:focus-visible` outline rõ (đã set globals); trạng thái luôn có **text**, không chỉ dùng màu; click target ~40px.
