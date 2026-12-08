"""Uzum Market Seller OpenAPI HTTP klienti va lokal Sandbox klienti.

Rasmiy OpenAPI spetsifikatsiya:
  Base URL: https://api-seller.uzum.uz/api/seller-openapi/
  Auth:     Authorization: API_TOKEN  (Bearer prefiksisiz)
"""
from __future__ import annotations

import base64
import logging
import time
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

import httpx

logger = logging.getLogger(__name__)

UZUM_SELLER_BASE_URL = "https://api-seller.uzum.uz/api/seller-openapi"


class UzumApiError(Exception):
    """Uzum Market API so'rovi xatosi."""

    def __init__(
        self,
        message: str,
        *,
        status_code: Optional[int] = None,
        request_id: Optional[str] = None,
        response_body: Optional[str] = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.request_id = request_id
        self.response_body = response_body


def _build_pdf_base64(lines: List[str], *, sticker: bool = False) -> str:
    """Sandbox rejimida haqiqiy PDF (stiker 58x40mm yoki A4 akt) hosil qilib Base64 qaytaradi."""
    from fpdf import FPDF

    pdf = FPDF(unit="mm", format=(58, 40) if sticker else "A4")
    pdf.set_auto_page_break(auto=False)
    pdf.add_page()
    pdf.set_margins(3 if sticker else 15, 3 if sticker else 15)
    pdf.set_font("Helvetica", "B", 9 if sticker else 14)
    if lines:
        safe_head = lines[0].encode("latin-1", "replace").decode("latin-1")
        pdf.cell(0, 5 if sticker else 8, safe_head, new_x="LMARGIN", new_y="NEXT")
    pdf.set_font("Helvetica", "", 7 if sticker else 10)
    for line in lines[1:]:
        safe = line.encode("latin-1", "replace").decode("latin-1")
        pdf.cell(0, 4 if sticker else 6, safe, new_x="LMARGIN", new_y="NEXT")
    raw_bytes = bytes(pdf.output())
    return base64.b64encode(raw_bytes).decode("ascii")


class UzumMarketClient:
    """Uzum Market Seller OpenAPI bilan ishlovchi sinxron HTTP klient."""

    def __init__(
        self,
        api_token: str,
        base_url: str = UZUM_SELLER_BASE_URL,
        timeout: float = 20.0,
        transport: Optional[httpx.BaseTransport] = None,
        max_retries: int = 2,
    ) -> None:
        self.api_token = (api_token or "").strip()
        self.base_url = base_url.rstrip("/")
        self.timeout = timeout
        self.transport = transport
        self.max_retries = max(0, int(max_retries))
        self._http: Optional[httpx.Client] = None

    def _get_http(self) -> httpx.Client:
        if self._http is None or self._http.is_closed:
            self._http = httpx.Client(timeout=self.timeout, transport=self.transport)
        return self._http

    def close(self) -> None:
        if self._http is not None and not self._http.is_closed:
            self._http.close()

    def _headers(self, request_id: str) -> Dict[str, str]:
        return {
            "Authorization": self.api_token,
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Accept-Language": "uz",
            "X-Request-Id": request_id,
        }

    def _send_raw(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Any] = None,
        json_body: Optional[Dict[str, Any]] = None,
        accept: str = "application/json",
    ) -> tuple[httpx.Response, str]:
        request_id = str(uuid.uuid4())
        url = f"{self.base_url}{path}"
        headers = self._headers(request_id)
        headers["Accept"] = accept
        client = self._get_http()

        resp: Optional[httpx.Response] = None
        last_exc: Optional[Exception] = None
        for attempt in range(self.max_retries + 1):
            try:
                resp = client.request(
                    method,
                    url,
                    headers=headers,
                    params=params,
                    json=json_body,
                )
            except (httpx.TimeoutException, httpx.ConnectError) as exc:
                last_exc = exc
                if attempt < self.max_retries:
                    time.sleep(0.4 * (2 ** attempt))
                    continue
                raise UzumApiError(
                    f"Uzum API tarmoq/timeout xatosi: {exc}",
                    status_code=504,
                    request_id=request_id,
                ) from exc

            if resp.status_code in (429, 502, 503, 504) and attempt < self.max_retries:
                retry_after = resp.headers.get("Retry-After")
                try:
                    delay = min(3.0, max(0.3, float(retry_after))) if retry_after else 0.4 * (2 ** attempt)
                except ValueError:
                    delay = 0.4 * (2 ** attempt)
                time.sleep(delay)
                continue
            break

        assert resp is not None
        if resp.status_code >= 400:
            body_preview = (resp.text or "")[:1000]
            if resp.status_code == 401:
                msg = "Uzum API: 401 — Authorization token yaroqsiz yoki bo'sh"
            elif resp.status_code == 403:
                msg = "Uzum API: 403 — Token ruxsatlari (do'kon yoki tahrirlash huquqi) yetarli emas"
            elif resp.status_code == 429:
                msg = "Uzum API: 429 — So'rovlar limiti oshib ketdi"
            else:
                msg = f"Uzum API xatosi ({resp.status_code}): {body_preview}"
            raise UzumApiError(
                msg,
                status_code=resp.status_code,
                request_id=request_id,
                response_body=body_preview,
            )
        return resp, request_id

    def _request(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Any] = None,
        json_body: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        resp, request_id = self._send_raw(method, path, params=params, json_body=json_body)
        data: Any = {}
        if resp.content:
            try:
                data = resp.json()
            except ValueError:
                data = {"raw": resp.text}
        return {
            "data": data,
            "request_id": request_id,
            "status_code": resp.status_code,
        }

    def _request_bytes(
        self,
        method: str,
        path: str,
        *,
        params: Optional[Any] = None,
        json_body: Optional[Dict[str, Any]] = None,
    ) -> Dict[str, Any]:
        resp, request_id = self._send_raw(
            method, path, params=params, json_body=json_body, accept="application/pdf"
        )
        return {
            "content": resp.content,
            "request_id": request_id,
            "status_code": resp.status_code,
        }

    # ── Do'kon va Katalog ──────────────────────────────────────────────────

    def get_shops(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/shops")

    def get_shop_products(
        self,
        shop_id: int,
        *,
        page: int = 0,
        size: int = 50,
        search_query: Optional[str] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"page": page, "size": size}
        if search_query:
            params["searchQuery"] = search_query
        return self._request("GET", f"/v1/product/shop/{int(shop_id)}", params=params)

    def get_fbs_stocks(
        self,
        *,
        page: int = 0,
        size: int = 100,
        sku_id_from: Optional[int] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {"size": size}
        if sku_id_from is not None:
            params["skuIdFrom"] = int(sku_id_from)
        else:
            params["page"] = page
        return self._request("GET", "/v3/fbs/sku/stocks", params=params)

    def update_fbs_stocks(self, sku_amount_list: List[Dict[str, Any]]) -> Dict[str, Any]:
        return self._request(
            "POST",
            "/v2/fbs/sku/stocks",
            json_body={"skuAmountList": sku_amount_list},
        )

    def update_prices(
        self,
        shop_id: int,
        product_id: int,
        sku_list: List[Dict[str, Any]],
    ) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/v1/product/{int(shop_id)}/sendPriceData",
            json_body={"productId": int(product_id), "skuList": sku_list},
        )

    # ── Buyurtmalar va Qadoqlash (Etiketka + Nakladnoy + DOP) ──────────────

    def get_fbs_orders(
        self,
        shop_ids: List[int],
        *,
        status: Optional[str] = None,
        scheme: Optional[str] = None,
        date_from: Optional[int] = None,
        date_to: Optional[int] = None,
        page: int = 0,
        size: int = 20,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {
            "shopIds": ",".join(str(int(s)) for s in shop_ids),
            "page": page,
            "size": size,
        }
        if status:
            params["status"] = status
        if scheme:
            params["scheme"] = scheme
        if date_from is not None:
            params["dateFrom"] = int(date_from)
        if date_to is not None:
            params["dateTo"] = int(date_to)
        return self._request("GET", "/v2/fbs/orders", params=params)

    def confirm_fbs_order(self, order_id: int) -> Dict[str, Any]:
        return self._request("POST", f"/v1/fbs/order/{int(order_id)}/confirm")

    def cancel_fbs_order(self, order_id: int, reason: Optional[str] = None) -> Dict[str, Any]:
        body = {"reason": reason} if reason else None
        return self._request("POST", f"/v1/fbs/order/{int(order_id)}/cancel", json_body=body)

    def get_order_label(self, order_id: int, size: str = "LARGE") -> Dict[str, Any]:
        label_size = size if size in ("LARGE", "BIG") else "LARGE"
        return self._request(
            "GET",
            f"/v1/fbs/order/{int(order_id)}/labels/print",
            params={"size": label_size},
        )

    def get_drop_off_points(self, order_ids: List[int]) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/v1/fbs/invoice/dop/drop-off-points",
            params={"customerOrderIds": ",".join(str(int(oid)) for oid in order_ids)},
        )

    def get_time_slots(self, dop_uuid: str, order_ids: List[int]) -> Dict[str, Any]:
        return self._request(
            "GET",
            "/v1/fbs/invoice/dop/time-slot",
            params={
                "dopId": dop_uuid,
                "sellerOrderIds": ",".join(str(int(oid)) for oid in order_ids),
            },
        )

    def get_fbs_invoices(
        self,
        statuses: Optional[List[str]] = None,
        *,
        page: int = 0,
        size: int = 20,
    ) -> Dict[str, Any]:
        st_list = statuses or ["CREATED", "ACCEPTANCE_IN_PROGRESS", "ACCEPTED"]
        return self._request(
            "GET",
            "/v1/fbs/invoice",
            params={"statuses": ",".join(st_list), "page": page, "size": min(size, 20)},
        )

    def create_fbs_invoice(
        self,
        order_ids: List[int],
        *,
        drop_off_uuid: Optional[str] = None,
        time_slot_uuid: Optional[str] = None,
        seller_id: Optional[int] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "orderIds": [int(x) for x in order_ids],
            "idempotencyKey": idempotency_key or str(uuid.uuid4()),
        }
        if drop_off_uuid:
            body["dropOffPointUuid"] = drop_off_uuid
        if time_slot_uuid:
            body["timeSlotUuid"] = time_slot_uuid
        if seller_id is not None:
            body["sellerId"] = int(seller_id)
        return self._request("POST", "/v1/fbs/invoice", json_body=body)

    def print_fbs_invoice(self, invoice_id: int) -> Dict[str, Any]:
        return self._request("GET", f"/v1/fbs/invoice/{int(invoice_id)}/print")

    # ── Vozvratlar (Qaytarishlar) ──────────────────────────────────────────

    def get_shop_returns(self, shop_id: int, *, page: int = 0, size: int = 20) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/v1/shop/{int(shop_id)}/return",
            params={"page": page, "size": size},
        )

    def get_shop_return_detail(self, shop_id: int, return_id: int) -> Dict[str, Any]:
        return self._request("GET", f"/v1/shop/{int(shop_id)}/return/{int(return_id)}")

    # ── Moliya va Xarajatlar ───────────────────────────────────────────────

    def get_finance_orders(
        self,
        shop_ids: List[int],
        *,
        page: int = 0,
        size: int = 50,
        date_from: Optional[int] = None,
        date_to: Optional[int] = None,
        statuses: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {
            "shopIds": ",".join(str(int(s)) for s in shop_ids),
            "page": page,
            "size": size,
        }
        if date_from is not None:
            params["dateFrom"] = int(date_from)
        if date_to is not None:
            params["dateTo"] = int(date_to)
        if statuses:
            params["statuses"] = ",".join(statuses)
        return self._request("GET", "/v1/finance/orders", params=params)

    def get_finance_expenses(
        self,
        shop_ids: List[int],
        *,
        page: int = 0,
        size: int = 50,
        date_from: Optional[int] = None,
        date_to: Optional[int] = None,
    ) -> Dict[str, Any]:
        params: Dict[str, Any] = {
            "shopIds": ",".join(str(int(s)) for s in shop_ids),
            "page": page,
            "size": size,
        }
        if date_from is not None:
            params["dateFrom"] = int(date_from)
        if date_to is not None:
            params["dateTo"] = int(date_to)
        return self._request("GET", "/v1/finance/expenses", params=params)

    # ── FBO Nakladnoylari ──────────────────────────────────────────────────

    def get_fbo_invoices(self, shop_id: int, *, page: int = 0, size: int = 20) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/v1/shop/{int(shop_id)}/invoice",
            params={"page": page, "size": size},
        )

    def get_fbo_invoice_products(self, shop_id: int, invoice_id: int) -> Dict[str, Any]:
        return self._request(
            "GET",
            f"/v1/shop/{int(shop_id)}/invoice/products",
            params={"invoiceId": int(invoice_id)},
        )

    # ── Tovar SKU stikerlari (QR/Shtrixkod pechati) ────────────────────────

    def get_barcode_types(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/product/barcodes/types")

    def print_sku_barcodes(self, shop_id: int, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        return self._request_bytes(
            "POST",
            f"/v1/product/shop/{int(shop_id)}/barcodes/print",
            json_body={"data": items},
        )

    # ── FBS Nakladnoy qo'shimcha amallari va qabul akti ────────────────────

    def get_fbs_invoice_orders(self, invoice_id: int) -> Dict[str, Any]:
        return self._request("GET", f"/v1/fbs/invoice/{int(invoice_id)}/orders")

    def get_fbs_invoice_closing_docs(self, invoice_id: int) -> Dict[str, Any]:
        return self._request("GET", f"/v1/fbs/invoice/{int(invoice_id)}/closing-documents")

    def update_fbs_invoice_content(self, invoice_id: int, seller_id: int, customer_order_id: int) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/v1/fbs/invoice/{int(invoice_id)}/update-content",
            json_body={
                "sellerId": int(seller_id),
                "invoiceId": int(invoice_id),
                "customerOrderId": int(customer_order_id),
                "idempotencyKey": str(uuid.uuid4()),
            },
        )

    def cancel_fbs_invoice(self, invoice_id: int) -> Dict[str, Any]:
        return self._request("POST", f"/v1/fbs/invoice/{int(invoice_id)}/cancel")

    def update_fbs_invoice_timeslot(
        self,
        order_ids: List[int],
        drop_off_uuid: str,
        *,
        time_slot_uuid: Optional[str] = None,
    ) -> Dict[str, Any]:
        body: Dict[str, Any] = {
            "orderIds": [int(x) for x in order_ids],
            "dropOffPointUuid": drop_off_uuid,
            "idempotencyKey": str(uuid.uuid4()),
        }
        if time_slot_uuid:
            body["timeSlotUuid"] = time_slot_uuid
        return self._request("POST", "/v1/fbs/invoice/dop/time-slot", json_body=body)

    # ── Buyurtmalar soni, Markirovka/IMEI va DBS sikli ─────────────────────

    def get_fbs_orders_count(self, shop_ids: List[int], *, status: Optional[str] = None) -> Dict[str, Any]:
        params: Dict[str, Any] = {"shopIds": ",".join(str(int(s)) for s in shop_ids)}
        if status:
            params["status"] = status
        return self._request("GET", "/v2/fbs/orders/count", params=params)

    def get_fbs_order_detail(self, order_id: int) -> Dict[str, Any]:
        return self._request("GET", f"/v1/fbs/order/{int(order_id)}")

    def bind_order_identifiers(self, order_id: int, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        return self._request(
            "POST",
            f"/v1/fbs/order/{int(order_id)}/identifier",
            json_body={"items": items},
        )

    def get_return_reasons(self) -> Dict[str, Any]:
        return self._request("GET", "/v1/fbs/order/return-reasons")

    def dbs_delivering(self, order_id: int) -> Dict[str, Any]:
        return self._request("POST", f"/v1/dbs/order/{int(order_id)}/delivering")

    def dbs_completed(self, order_id: int) -> Dict[str, Any]:
        return self._request("POST", f"/v1/dbs/order/{int(order_id)}/completed")

    def dbs_refund(self, order_id: int) -> Dict[str, Any]:
        return self._request("POST", f"/v1/dbs/order/{int(order_id)}/refund")


class SandboxUzumMarketClient(UzumMarketClient):
    """Lokal testlash uchun Uzum OpenAPI javoblarini simulyatsiya qiluvchi klient."""

    def __init__(self, api_token: str = "sandbox-token", sample_products: Optional[List[Dict[str, Any]]] = None) -> None:
        super().__init__(api_token=api_token)
        self._sample_products = sample_products or []

    def _effective_products(self) -> List[Dict[str, Any]]:
        if self._sample_products:
            return self._sample_products
        return [
            {
                "productId": 500001,
                "title": "Demo Mahsulot 1 (Sandbox)",
                "status": "IN_STOCK",
                "commission": 15,
                "skuList": [
                    {
                        "skuId": 700001,
                        "skuTitle": "Demo Mahsulot 1",
                        "productTitle": "Demo Mahsulot 1 (Sandbox)",
                        "barcode": 4780000000011,
                        "article": "DEMO-001",
                        "price": 220000,
                        "quantityFbs": 10,
                        "commission": 15,
                        "quantitySold": 18,
                        "quantityReturned": 1,
                        "returnedPercentage": 5.5,
                        "avgdsales": 1.6,
                        "turnover": 9.4,
                    }
                ],
            }
        ]

    def get_shops(self) -> Dict[str, Any]:
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": [{"id": 90001, "name": "E-Code Demo Do'kon (Sandbox)"}],
        }

    def get_shop_products(
        self,
        shop_id: int,
        *,
        page: int = 0,
        size: int = 50,
        search_query: Optional[str] = None,
    ) -> Dict[str, Any]:
        if page > 0:
            return {
                "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
                "status_code": 200,
                "data": {"productList": [], "totalProductsAmount": 0},
            }
        product_list = self._effective_products()
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"productList": product_list, "totalProductsAmount": len(product_list)},
        }

    def get_fbs_stocks(
        self,
        *,
        page: int = 0,
        size: int = 100,
        sku_id_from: Optional[int] = None,
    ) -> Dict[str, Any]:
        if sku_id_from or page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"skuAmountList": []}}}
        items = []
        for p in self._effective_products():
            for sku in p.get("skuList") or []:
                items.append({
                    "skuId": sku["skuId"],
                    "skuTitle": sku.get("skuTitle") or "",
                    "productTitle": p.get("title") or "",
                    "barcode": str(sku.get("barcode") or ""),
                    "amount": int(sku.get("quantityFbs") or 0),
                    "fbsLinked": True,
                    "dbsLinked": False,
                })
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"payload": {"skuAmountList": items}},
        }

    def update_fbs_stocks(self, sku_amount_list: List[Dict[str, Any]]) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": None, "errors": []}}

    def update_prices(self, shop_id: int, product_id: int, sku_list: List[Dict[str, Any]]) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"status": "OK"}}

    def get_fbs_orders(
        self,
        shop_ids: List[int],
        *,
        status: Optional[str] = None,
        scheme: Optional[str] = None,
        date_from: Optional[int] = None,
        date_to: Optional[int] = None,
        page: int = 0,
        size: int = 20,
    ) -> Dict[str, Any]:
        if page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"orders": [], "totalAmount": 2}}}
        prods = self._effective_products()
        sku1 = prods[0]["skuList"][0]
        sku2 = prods[min(1, len(prods) - 1)]["skuList"][0]
        now_ms = int(time.time() * 1000)
        shop_val = shop_ids[0] if shop_ids else 90001
        all_orders = [
            {
                "id": 880001,
                "shopId": shop_val,
                "status": "CREATED",
                "scheme": "FBS",
                "price": int(sku1.get("price") or 220000),
                "dateCreated": str(now_ms - 1800 * 1000),
                "acceptUntil": str(now_ms + 3600 * 1000 * 5),
                "deliverUntil": str(now_ms + 3600 * 1000 * 22),
                "orderItems": [
                    {
                        "skuId": sku1["skuId"],
                        "amount": 1,
                        "price": int(sku1.get("price") or 220000),
                        "title": sku1.get("skuTitle") or "Tovar 1",
                    }
                ],
            },
            {
                "id": 880002,
                "shopId": shop_val,
                "status": "PACKING",
                "scheme": "FBS",
                "price": int(sku2.get("price") or 119000) * 2,
                "dateCreated": str(now_ms - 3600 * 1000 * 2),
                "acceptUntil": str(now_ms + 3600 * 1000 * 3),
                "deliverUntil": str(now_ms + 3600 * 1000 * 18),
                "orderItems": [
                    {
                        "skuId": sku2["skuId"],
                        "amount": 2,
                        "price": int(sku2.get("price") or 119000),
                        "title": sku2.get("skuTitle") or "Tovar 2",
                    }
                ],
            },
        ]
        if status:
            all_orders = [o for o in all_orders if o["status"] == status]
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"payload": {"totalAmount": len(all_orders), "orders": all_orders}},
        }

    def confirm_fbs_order(self, order_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"status": "CONFIRMED"}}

    def cancel_fbs_order(self, order_id: int, reason: Optional[str] = None) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"status": "CANCELED"}}

    def get_order_label(self, order_id: int, size: str = "LARGE") -> Dict[str, Any]:
        b64 = _build_pdf_base64(
            [
                "UZUM MARKET FBS",
                f"Buyurtma: #{order_id}",
                f"Razmer: {size}",
                f"Sana: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
                "E-Code ERP Sandbox Stiker",
            ],
            sticker=True,
        )
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"payload": {"document": [b64]}},
        }

    def get_drop_off_points(self, order_ids: List[int]) -> Dict[str, Any]:
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": {
                    "dropOffPoints": [
                        {
                            "uuid": "dop-tashkent-chilonzor-01",
                            "address": "Toshkent sh., Chilonzor tumani, Bunyodkor shoh ko'chasi, 15 (DOP)",
                            "type": "DOP",
                            "dimensionalGroupIsLarge": True,
                        },
                        {
                            "uuid": "dop-tashkent-yunusobod-02",
                            "address": "Toshkent sh., Yunusobod tumani, Amir Temur ko'chasi, 108 (PVZ)",
                            "type": "PVZ",
                            "dimensionalGroupIsLarge": False,
                        },
                    ]
                }
            },
        }

    def get_time_slots(self, dop_uuid: str, order_ids: List[int]) -> Dict[str, Any]:
        tomorrow = (datetime.now(timezone.utc) + timedelta(days=1)).strftime("%Y-%m-%d")
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": {
                    "timeSlots": [
                        {"uuid": f"ts-{tomorrow}-morning", "timeFrom": f"{tomorrow}T10:00:00+05:00", "timeTo": f"{tomorrow}T14:00:00+05:00"},
                        {"uuid": f"ts-{tomorrow}-afternoon", "timeFrom": f"{tomorrow}T14:00:00+05:00", "timeTo": f"{tomorrow}T18:00:00+05:00"},
                    ]
                }
            },
        }

    def get_fbs_invoices(self, statuses: Optional[List[str]] = None, *, page: int = 0, size: int = 20) -> Dict[str, Any]:
        if page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": []}}
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": [
                    {
                        "id": 500101,
                        "number": "FBS-2026-501",
                        "status": {"value": "ACCEPTED"},
                        "numberOrders": 5,
                        "numberAcceptedOrders": 4,
                        "fullPrice": 1100000,
                        "acceptedPrice": 880000,
                        "dropOffPoint": {
                            "uuid": "dop-tashkent-chilonzor-01",
                            "address": "Toshkent, Chilonzor DOP",
                        },
                    }
                ]
            },
        }

    def create_fbs_invoice(
        self,
        order_ids: List[int],
        *,
        drop_off_uuid: Optional[str] = None,
        time_slot_uuid: Optional[str] = None,
        seller_id: Optional[int] = None,
        idempotency_key: Optional[str] = None,
    ) -> Dict[str, Any]:
        inv_id = int(time.time()) % 1000000 + 500000
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": {
                    "id": inv_id,
                    "number": inv_id,
                    "status": {"value": "CREATED"},
                    "numberOrders": len(order_ids),
                    "fullPrice": 220000 * len(order_ids),
                    "dropOffPoint": {"uuid": drop_off_uuid or "dop-tashkent-chilonzor-01", "address": "Toshkent, Chilonzor DOP"},
                }
            },
        }

    def print_fbs_invoice(self, invoice_id: int) -> Dict[str, Any]:
        b64 = _build_pdf_base64(
            [
                f"UZUM MARKET - FBS NAKLADNOY (AKT) #{invoice_id}",
                f"Sana: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
                "Do'kon: E-Code Demo Do'kon (Sandbox)",
                "Topshirish punkti: Toshkent sh., Chilonzor DOP",
                "Holati: CREATED (Topshirishga tayyor)",
                "Imzo (Topshiruvchi): ____________________",
                "Imzo (Qabul qiluvchi): __________________",
            ],
            sticker=False,
        )
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"payload": {"document": b64}},
        }

    def get_shop_returns(self, shop_id: int, *, page: int = 0, size: int = 20) -> Dict[str, Any]:
        if page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": []}
        now_iso = datetime.now(timezone.utc).isoformat()
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": [
                {
                    "id": 91001,
                    "externalNumber": "RET-2026-0091",
                    "type": "CUSTOMER_RETURN",
                    "status": "COMPLETED",
                    "dateCreated": now_iso,
                    "completedDate": now_iso,
                }
            ],
        }

    def get_shop_return_detail(self, shop_id: int, return_id: int) -> Dict[str, Any]:
        prods = self._effective_products()
        sku1 = prods[0]["skuList"][0]
        now_iso = datetime.now(timezone.utc).isoformat()
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": {
                    "id": return_id,
                    "externalNumber": "RET-2026-0091",
                    "type": "CUSTOMER_RETURN",
                    "status": "COMPLETED",
                    "dateCreated": now_iso,
                    "completedDate": now_iso,
                    "totalAmount": 1,
                    "returnItems": [
                        {
                            "id": 1,
                            "skuId": sku1["skuId"],
                            "skuTitle": sku1.get("skuTitle") or "Tovar",
                            "productTitle": prods[0].get("title") or "Tovar",
                            "amount": 1,
                            "packedAmount": 1,
                            "purchasePrice": int(sku1.get("price") or 220000),
                        }
                    ],
                }
            },
        }

    def get_finance_orders(
        self,
        shop_ids: List[int],
        *,
        page: int = 0,
        size: int = 50,
        date_from: Optional[int] = None,
        date_to: Optional[int] = None,
        statuses: Optional[List[str]] = None,
    ) -> Dict[str, Any]:
        if page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"orderItems": [], "totalElements": 0}}
        shop_val = shop_ids[0] if shop_ids else 90001
        now_ms = int(time.time() * 1000)
        items: List[Dict[str, Any]] = []
        sample_qtys = [5, 8, 4]
        for idx, p in enumerate(self._effective_products()[:3]):
            sku = p["skuList"][0]
            qty = sample_qtys[idx % len(sample_qtys)]
            unit_price = int(sku.get("price") or 150000)
            gross = unit_price * qty
            comm = int(gross * 0.15)  # 15% komissiya
            logistics = 8000 * qty
            items.append({
                "id": 600100 + idx,
                "orderId": 870100 + idx,
                "shopId": shop_val,
                "skuId": sku["skuId"],
                "skuTitle": sku.get("skuTitle") or p.get("title"),
                "status": "TO_WITHDRAW" if idx < 2 else "PROCESSING",
                "amount": qty,
                "sellPrice": unit_price,
                "commission": comm,
                "logisticDeliveryFee": logistics,
                "sellerProfit": gross - comm - logistics,
                "date": now_ms - idx * 86400 * 1000,
            })
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"orderItems": items, "totalElements": len(items)},
        }

    def get_finance_expenses(
        self,
        shop_ids: List[int],
        *,
        page: int = 0,
        size: int = 50,
        date_from: Optional[int] = None,
        date_to: Optional[int] = None,
    ) -> Dict[str, Any]:
        if page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"payments": []}}}
        shop_val = shop_ids[0] if shop_ids else 90001
        now_iso = datetime.now(timezone.utc).isoformat()
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": {
                    "payments": [
                        {
                            "id": 44001,
                            "shopId": shop_val,
                            "name": "Pullik saqlash va ombor xizmati",
                            "source": "STORAGE",
                            "status": "CONFIRMED",
                            "paymentPrice": 35000,
                            "amount": 1,
                            "type": "OUTCOME",
                            "dateCreated": now_iso,
                        },
                        {
                            "id": 44002,
                            "shopId": shop_val,
                            "name": "Uzum Boost reklama kampaniyasi",
                            "source": "MARKETING",
                            "status": "CONFIRMED",
                            "paymentPrice": 50000,
                            "amount": 1,
                            "type": "OUTCOME",
                            "dateCreated": now_iso,
                        },
                    ]
                }
            },
        }

    def get_fbo_invoices(self, shop_id: int, *, page: int = 0, size: int = 20) -> Dict[str, Any]:
        if page > 0:
            return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": []}
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": [
                {
                    "id": 31001,
                    "invoiceNumber": "FBO-2026-031",
                    "invoiceStatus": "ACCEPTED",
                    "stock": "Toshkent Logistika Markazi",
                    "createDate": (datetime.now(timezone.utc) - timedelta(days=5)).isoformat(),
                    "totalAmount": 25,
                }
            ],
        }

    def get_fbo_invoice_products(self, shop_id: int, invoice_id: int) -> Dict[str, Any]:
        prods = self._effective_products()
        items = []
        for idx, p in enumerate(prods[:2]):
            sku = p["skuList"][0]
            items.append({
                "skuId": sku["skuId"],
                "skuTitle": sku.get("skuTitle") or p.get("title"),
                "barcode": str(sku.get("barcode") or ""),
                "amount": 12,
                "acceptedAmount": 10 if (idx == 1 or len(prods) == 1) else 12,  # FBO qabul kamomadi namunasi
            })
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": items,
        }

    def get_barcode_types(self) -> Dict[str, Any]:
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "barcodeLabelTypes": [
                    {"id": 1, "title": "30x20 mm (Termo)", "printType": "THERMAL", "length": 30.0, "width": 20.0},
                    {"id": 2, "title": "43x25 mm (Standart)", "printType": "THERMAL", "length": 43.0, "width": 25.0},
                    {"id": 3, "title": "58x40 mm (Katta)", "printType": "THERMAL", "length": 58.0, "width": 40.0},
                ]
            },
        }

    def print_sku_barcodes(self, shop_id: int, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        from fpdf import FPDF

        prods = self._effective_products()
        sku_lookup: Dict[int, Dict[str, Any]] = {}
        for p in prods:
            for s in p.get("skuList") or []:
                sku_lookup[int(s["skuId"])] = {
                    "title": str(p.get("title") or s.get("skuTitle") or f"SKU {s['skuId']}"),
                    "barcode": str(s.get("barcode") or s["skuId"]),
                }

        btypes = {int(t["id"]): t for t in self.get_barcode_types()["data"]["barcodeLabelTypes"]}
        first_bt = btypes.get(int(items[0].get("barcodeTypeId") or 1)) if items else None
        w_mm = max(30, float((first_bt or {}).get("length") or 58))
        h_mm = max(20, float((first_bt or {}).get("width") or 40))

        pdf = FPDF(unit="mm", format=(w_mm, h_mm))
        pdf.set_auto_page_break(auto=False)

        for it in items:
            sid = int(it.get("skuId") or 0)
            amt = max(1, min(100, int(it.get("amount") or 1)))
            info = sku_lookup.get(sid, {"title": f"Uzum SKU #{sid}", "barcode": str(sid)})
            title_safe = info["title"].encode("latin-1", "replace").decode("latin-1")[:34]
            code_str = info["barcode"]

            pdf.add_page()
            pdf.set_margins(2, 2, 2)
            # Sarlavha (Sandbox belgisi va mahsulot nomi)
            pdf.set_font("Helvetica", "B", 6.5 if w_mm < 45 else 8)
            pdf.set_xy(2, 2)
            pdf.cell(w_mm - 4, 3.5, "UZUM MARKET (SANDBOX)", new_x="LMARGIN", new_y="NEXT")

            pdf.set_font("Helvetica", "", 5.5 if w_mm < 45 else 7)
            pdf.set_x(2)
            pdf.cell(w_mm - 4, 3.2, title_safe, new_x="LMARGIN", new_y="NEXT")

            # Vektor shtrixkod va mini QR chizish
            bar_y = 9.5
            bar_h = max(6.0, h_mm - 16.5)
            qr_size = min(bar_h, 11.0)
            bar_area_w = max(12.0, w_mm - qr_size - 6)

            seed = sum(ord(ch) * (idx + 1) for idx, ch in enumerate(f"{sid}-{code_str}"))
            x_cur = 2.0
            i = 0
            while x_cur < 2.0 + bar_area_w:
                bw = 0.45 if ((seed + i * 7) % 3) else 0.9
                if (seed + i * 11) % 2 == 0 and x_cur + bw <= 2.0 + bar_area_w:
                    pdf.rect(x_cur, bar_y, bw, bar_h, style="F")
                x_cur += bw + (0.35 if i % 2 == 0 else 0.6)
                i += 1

            # Mini QR namunasi o'ng tomonda
            qr_x = w_mm - qr_size - 2.0
            pdf.rect(qr_x, bar_y, qr_size, qr_size, style="D")
            cell = qr_size / 5.0
            for r in range(5):
                for c in range(5):
                    if ((seed + r * 5 + c * 3) % 2 == 0) or (r in (0, 4) and c in (0, 4)):
                        pdf.rect(qr_x + c * cell + 0.15, bar_y + r * cell + 0.15, max(0.3, cell - 0.3), max(0.3, cell - 0.3), style="F")

            pdf.set_font("Helvetica", "", 5.5 if w_mm < 45 else 6.5)
            pdf.set_xy(2, h_mm - 5.2)
            pdf.cell(w_mm - 4, 3.2, f"{code_str}  (SKU {sid} x{amt})", new_x="LMARGIN", new_y="NEXT")

        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "content": bytes(pdf.output()),
        }

    def get_fbs_invoice_orders(self, invoice_id: int) -> Dict[str, Any]:
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": [
                    {
                        "orderId": 880001,
                        "status": "ACCEPTED",
                        "price": 220000,
                        "orderItems": [{"skuTitle": "Sandbox namunaviy tovar", "amount": 1}],
                    }
                ]
            },
        }

    def get_fbs_invoice_closing_docs(self, invoice_id: int) -> Dict[str, Any]:
        b64 = _build_pdf_base64(
            [
                f"UZUM MARKET - QABUL QILISH AKTI #{invoice_id}",
                f"Sana: {datetime.now().strftime('%Y-%m-%d %H:%M')}",
                "Topshirildi: 1 ta buyurtma | Qabul qilindi: 1 ta buyurtma",
                "Kamomad: 0 ta",
            ],
            sticker=False,
        )
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {"payload": {"document": b64}},
        }

    def update_fbs_invoice_content(self, invoice_id: int, seller_id: int, customer_order_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"status": "UPDATED"}}

    def cancel_fbs_invoice(self, invoice_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"status": "CANCELLED"}}

    def update_fbs_invoice_timeslot(
        self,
        order_ids: List[int],
        drop_off_uuid: str,
        *,
        time_slot_uuid: Optional[str] = None,
    ) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"id": 990001}}}

    def get_fbs_orders_count(self, shop_ids: List[int], *, status: Optional[str] = None) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": 2}}

    def get_fbs_order_detail(self, order_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"id": order_id}}}

    def bind_order_identifiers(self, order_id: int, items: List[Dict[str, Any]]) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": items}}

    def get_return_reasons(self) -> Dict[str, Any]:
        return {
            "request_id": f"sandbox-{uuid.uuid4().hex[:8]}",
            "status_code": 200,
            "data": {
                "payload": {
                    "reasons": [
                        {"reason": "OUT_OF_STOCK"},
                        {"reason": "OUT_OF_PACKAGE"},
                        {"reason": "RETURNED_BY_CUSTOMER"},
                    ]
                }
            },
        }

    def dbs_delivering(self, order_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"id": order_id, "status": "DELIVERING"}}}

    def dbs_completed(self, order_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": {"id": order_id, "status": "COMPLETED"}}}

    def dbs_refund(self, order_id: int) -> Dict[str, Any]:
        return {"request_id": f"sandbox-{uuid.uuid4().hex[:8]}", "status_code": 200, "data": {"payload": None}}
