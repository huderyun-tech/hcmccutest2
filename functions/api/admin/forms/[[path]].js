/* 預留：表單專區的後台 API（建立／編輯表單、匯入 PDF、查看回覆）
   ※ 這支檔案刻意獨立，與 functions/api/[[path]].js 互不影響。
   Cloudflare Pages 路由「越具體的檔案優先」，所以 /api/admin/forms/* 底下的請求一律由這裡處理，
   之後開發「表單專區」只需要改這支檔案（以及 functions/_lib/ 底下新增的檔案），不必動現有報名程式。
   目前尚未啟用，一律回傳 501，不讀寫任何資料。 */
export async function onRequest() {
  return new Response(JSON.stringify({ ok: false, error: '此功能尚未啟用' }), {
    status: 501,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }
  });
}
