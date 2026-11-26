/**
 * Mở file tải bằng API (cần token nên không dùng link thẳng) ở tab mới.
 *
 * Tab được mở NGAY trong cú bấm, trước khi `await`: mở sau khi tải xong thì không còn là
 * thao tác của người dùng → Safari iOS và trình duyệt di động chặn popup, SV bấm mà không
 * thấy gì. Không mở được tab (popup bị chặn hẳn) thì mở ngay trong tab hiện tại.
 * Lỗi tải → đóng tab trống rồi ném lại để nơi gọi báo lỗi.
 */
export async function openBlobInNewTab(load: () => Promise<Blob>, type?: string): Promise<void> {
  const tab = window.open('', '_blank');
  try {
    const blob = await load();
    const url = URL.createObjectURL(type ? new Blob([blob], { type }) : blob);
    if (tab) tab.location.href = url; else window.location.href = url;
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (e) {
    tab?.close();
    throw e;
  }
}
