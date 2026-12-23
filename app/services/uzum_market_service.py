"""Uzum Market Seller integratsiyasi biznes-logikasi.

Vazifalari:
1. API tokenni shifrlash / shifrdan chiqarish (Fernet + SECRET_KEY)
2. Do'konlar va katalog (SKU) sinxronizatsiyasi + shtrixkod/SKU bo'yicha avto-bog'lash
3. EcodeWeb ombor qoldig'i (rezervni ayirgan holda) -> Uzum FBS qoldiqlarini yangilash
4. EcodeWeb narxlari -> Uzum narxlarini yangilash
5. Uzum FBS/DBS buyurtmalarini tortib olish va tasdiqlash/bekor qilish
"""
from __future__ import annotations

import base64
import hashlib
import html
import logging
import threading
import uuid
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Dict, List, Optional, Tuple

from cryptography.fernet import Fernet, InvalidToken
from sqlalchemy import func
from sqlalchemy.orm import Session

from app.config import settings
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.models.uzum_market import (
    UzumMarketConnection,
    UzumMarketExpense,
    UzumMarketFbsInvoice,
    UzumMarketFinanceOrder,
    UzumMarketOrder,
    UzumMarketReturn,
    UzumMarketSkuMap,
    UzumMarketSyncLog,
)
from app.services.uzum_market_client import (
    SandboxUzumMarketClient,
    UzumApiError,
    UzumMarketClient,
)

logger = logging.getLogger(__name__)

# Buyurtma zaxirasi (rezerv) ushlab turiladigan Uzum statuslari
RESERVE_ORDER_STATUSES = ("CREATED", "PACKING", "PENDING_DELIVERY")


def _fernet() -> Fernet:
    digest = hashlib.sha256((settings.SECRET_KEY or "ecode-uzum-key").encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_token(plain_token: str) -> str:
    return _fernet().encrypt(plain_token.strip().encode("utf-8")).decode("utf-8")


def decrypt_token(encrypted_token: str) -> str:
    try:
        return _fernet().decrypt(encrypted_token.encode("utf-8")).decode("utf-8")
    except InvalidToken:
        # Agar eski yoki test yozuv bo'lsa xato berish o'rniga bo'sh qaytarilmaydi
        raise ValueError("Uzum API tokenni shifrdan chiqarib bo'lmadi (SECRET_KEY o'zgargan bo'lishi mumkin)")


def make_token_hint(plain_token: str) -> str:
    tok = (plain_token or "").strip()
    if len(tok) <= 6:
        return "***"
    return f"{tok[:3]}...{tok[-4:]}"


def build_client(conn: UzumMarketConnection, db: Optional[Session] = None) -> UzumMarketClient:
    if conn.is_sandbox:
        sample_products: List[Dict[str, Any]] = []
        if db is not None:
            # Sandbox rejimida korxonaning real tovarlaridan bir nechta namunaviy SKU yasab beramiz,
            # shunda lokal testda avto-bog'lash va qoldiq sinxronizatsiyasi real ko'rinadi.
            prods = (
                db.query(Product)
                .filter(Product.company_id == conn.company_id, Product.is_deleted.is_(False))
                .order_by(Product.id.asc())
                .limit(5)
                .all()
            )
            for idx, p in enumerate(prods):
                sample_products.append({
                    "productId": 500000 + p.id,
                    "title": p.name,
                    "status": "IN_STOCK",
                    "skuList": [
                        {
                            "skuId": 700000 + p.id,
                            "skuTitle": p.name,
                            "productTitle": p.name,
                            "barcode": p.barcode,
                            "article": p.sku,
                            "price": int(Decimal(str(p.sale_price or 0))),
                            "quantityFbs": 0,
                            "quantityActive": 8 if idx == 0 else 10,
                            "quantityDefected": 1 if idx == 0 else 0,
                            "quantityOnPhotoStudio": 1 if idx == 0 else 0,
                            "quantityPending": 0,
                            "quantityMissing": 0,
                            "pstorage": idx == 0,
                            "paidStorageAmount": 18500 if idx == 0 else 0,
                        }
                    ],
                })
        return SandboxUzumMarketClient(sample_products=sample_products)
    return UzumMarketClient(api_token=decrypt_token(conn.api_token_encrypted))


def _record_log(
    db: Session,
    conn: UzumMarketConnection,
    action: str,
    *,
    status: str = "ok",
    request_id: Optional[str] = None,
    http_status: Optional[int] = None,
    items_count: int = 0,
    message: Optional[str] = None,
) -> None:
    db.add(
        UzumMarketSyncLog(
            company_id=conn.company_id,
            connection_id=conn.id,
            action=action,
            status=status,
            request_id=request_id,
            http_status=http_status,
            items_count=items_count,
            message=(message or "")[:2000] if message else None,
        )
    )


def _parse_uzum_ts(raw: Any) -> Optional[datetime]:
    if raw in (None, "", 0):
        return None
    try:
        val = int(raw)
        if val > 10_000_000_000:  # milliseconds
            val = val / 1000.0
        return datetime.fromtimestamp(val, tz=timezone.utc)
    except (TypeError, ValueError):
        try:
            return datetime.fromisoformat(str(raw).replace("Z", "+00:00"))
        except ValueError:
            return None


def _build_product_lookup(db: Session, company_id: int) -> Tuple[Dict[str, Tuple[int, Optional[int]]], Dict[str, Tuple[int, Optional[int]]]]:
    """Korxona mahsulot va variantlari uchun barcode -> (product_id, variant_id) va sku -> (...) lug'ati."""
    by_barcode: Dict[str, Tuple[int, Optional[int]]] = {}
    by_sku: Dict[str, Tuple[int, Optional[int]]] = {}

    products = (
        db.query(Product)
        .filter(Product.company_id == company_id, Product.is_deleted.is_(False))
        .all()
    )
    for p in products:
        if p.barcode:
            by_barcode[p.barcode.strip()] = (p.id, None)
        if p.extra_barcodes:
            for extra in str(p.extra_barcodes).replace(";", ",").split(","):
                code = extra.strip()
                if code and code not in by_barcode:
                    by_barcode[code] = (p.id, None)
        if p.sku:
            by_sku[p.sku.strip().lower()] = (p.id, None)
        if p.product_code:
            by_sku.setdefault(p.product_code.strip().lower(), (p.id, None))

    variants = (
        db.query(ProductVariant)
        .join(Product, ProductVariant.product_id == Product.id)
        .filter(Product.company_id == company_id, Product.is_deleted.is_(False))
        .all()
    )
    for v in variants:
        if v.barcode:
            by_barcode[v.barcode.strip()] = (v.product_id, v.id)
        if v.sku:
            by_sku[v.sku.strip().lower()] = (v.product_id, v.id)

    return by_barcode, by_sku


def sync_shops(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    try:
        res = cli.get_shops()
        raw_shops = res["data"] if isinstance(res["data"], list) else []
        shops = [{"id": int(s["id"]), "name": str(s.get("name") or f"Shop #{s['id']}")} for s in raw_shops if "id" in s]
        conn.shops_cache = shops
        if not conn.selected_shop_ids and shops:
            conn.selected_shop_ids = [s["id"] for s in shops]
        conn.last_error = None
        conn.last_sync_at = datetime.now(timezone.utc)
        _record_log(
            db, conn, "sync_shops",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=len(shops), message=f"{len(shops)} ta do'kon yuklandi",
        )
        db.commit()
        return shops
    except UzumApiError as e:
        conn.last_error = str(e)
        _record_log(
            db, conn, "sync_shops", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def sync_catalog_and_automap(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, int]:
    """Tanlangan do'konlardagi barcha Uzum SKU'larni tortib, EcodeWeb tovarlari bilan avto-bog'laydi."""
    cli = client or build_client(conn, db)
    shop_ids = [int(s) for s in (conn.selected_shop_ids or [])]
    if not shop_ids:
        shops = sync_shops(db, conn, cli)
        shop_ids = [s["id"] for s in shops]
    if not shop_ids:
        return {"fetched": 0, "auto_mapped": 0}

    # 1) Avval /v3/fbs/sku/stocks orqali fbsLinked/dbsLinked va joriy FBS qoldiqlarni olamiz
    stocks_by_sku: Dict[int, Dict[str, Any]] = {}
    sku_id_from: Optional[int] = None
    try:
        for _ in range(50):  # xavfsiz chegara (5000 SKU gacha)
            st_res = cli.get_fbs_stocks(size=100, sku_id_from=sku_id_from)
            payload = (st_res.get("data") or {}).get("payload") or {}
            chunk = payload.get("skuAmountList") or []
            if not chunk:
                break
            for item in chunk:
                sid = int(item["skuId"])
                stocks_by_sku[sid] = item
            last_id = int(chunk[-1]["skuId"])
            if len(chunk) < 100 or last_id == sku_id_from:
                break
            sku_id_from = last_id
    except UzumApiError as e:
        logger.warning("[Uzum] /v3/fbs/sku/stocks o'qishda ogohlantirish: %s", e)

    by_barcode, by_sku = _build_product_lookup(db, conn.company_id)
    now = datetime.now(timezone.utc)
    fetched = 0
    auto_mapped = 0
    defect_alerts: List[Dict[str, Any]] = []

    try:
        for shop_id in shop_ids:
            page = 0
            while page < 50:
                res = cli.get_shop_products(shop_id, page=page, size=50)
                data = res.get("data") or {}
                products = data.get("productList") or []
                if not products:
                    break

                for prod in products:
                    uzum_pid = int(prod["productId"])
                    prod_title = str(prod.get("title") or "")[:255]
                    preview = prod.get("previewImg") or prod.get("image")
                    for sku in prod.get("skuList") or []:
                        uzum_sid = int(sku["skuId"])
                        fetched += 1
                        barcode_str = str(sku.get("barcode") or "").strip() or None
                        article_str = str(sku.get("article") or "").strip() or None
                        st_info = stocks_by_sku.get(uzum_sid) or {}
                        if not barcode_str and st_info.get("barcode"):
                            barcode_str = str(st_info["barcode"]).strip()

                        existing = (
                            db.query(UzumMarketSkuMap)
                            .filter(
                                UzumMarketSkuMap.connection_id == conn.id,
                                UzumMarketSkuMap.shop_id == shop_id,
                                UzumMarketSkuMap.uzum_sku_id == uzum_sid,
                            )
                            .first()
                        )
                        if not existing:
                            existing = UzumMarketSkuMap(
                                company_id=conn.company_id,
                                connection_id=conn.id,
                                shop_id=shop_id,
                                uzum_product_id=uzum_pid,
                                uzum_sku_id=uzum_sid,
                            )
                            db.add(existing)

                        existing.uzum_product_id = uzum_pid
                        existing.uzum_product_title = prod_title
                        existing.uzum_sku_title = str(sku.get("skuTitle") or sku.get("skuFullTitle") or prod_title)[:255]
                        existing.uzum_barcode = barcode_str
                        existing.uzum_article = article_str
                        existing.uzum_preview_image = sku.get("previewImage") or preview
                        if sku.get("price") is not None:
                            existing.uzum_price = Decimal(str(sku["price"]))
                        existing.uzum_stock_fbs = int(
                            st_info.get("amount")
                            if st_info.get("amount") is not None
                            else (sku.get("quantityFbs") or 0)
                        )
                        if st_info:
                            existing.fbs_linked = bool(st_info.get("fbsLinked", False))
                            existing.dbs_linked = bool(st_info.get("dbsLinked", False))
                        # Analitika metrikalari (SkuForTable)
                        comm_val = sku.get("commission") if sku.get("commission") is not None else prod.get("commission")
                        if comm_val is not None:
                            existing.uzum_commission_pct = Decimal(str(comm_val))
                        if sku.get("quantitySold") is not None:
                            existing.uzum_sold_qty = int(sku.get("quantitySold") or 0)
                        if sku.get("quantityReturned") is not None:
                            existing.uzum_returned_qty = int(sku.get("quantityReturned") or 0)
                        if sku.get("returnedPercentage") is not None:
                            existing.uzum_return_pct = Decimal(str(sku["returnedPercentage"]))
                        if sku.get("avgdsales") is not None:
                            existing.uzum_avg_daily_sales = Decimal(str(sku["avgdsales"]))
                        if sku.get("turnover") is not None:
                            existing.uzum_turnover = Decimal(str(sku["turnover"]))
                        # 4-faza: Sverka / Yo'qolish va pullik saqlash maydonlari (SkuForTable)
                        if sku.get("quantityActive") is not None:
                            existing.uzum_qty_active = int(sku.get("quantityActive") or 0)
                        if sku.get("quantityCreated") is not None:
                            existing.uzum_qty_created = int(sku.get("quantityCreated") or 0)
                        if sku.get("quantityMissing") is not None:
                            existing.uzum_qty_missing = int(sku.get("quantityMissing") or 0)
                        if sku.get("quantityDefected") is not None:
                            existing.uzum_qty_defected = int(sku.get("quantityDefected") or 0)
                        if sku.get("quantityPending") is not None:
                            existing.uzum_qty_pending = int(sku.get("quantityPending") or 0)
                        if sku.get("quantityOnPhotoStudio") is not None:
                            existing.uzum_qty_photostudio = int(sku.get("quantityOnPhotoStudio") or 0)
                        if sku.get("quantityArchived") is not None:
                            existing.uzum_qty_archived = int(sku.get("quantityArchived") or 0)
                        existing.uzum_blocked = bool(sku.get("blocked") or prod.get("blocked") or False)
                        b_reason = sku.get("blockingReason") or prod.get("blockingReason")
                        existing.uzum_blocking_reason = str(b_reason)[:500] if b_reason else None
                        existing.uzum_pstorage = bool(sku.get("pstorage") or False)
                        if sku.get("paidStorageAmount") is not None:
                            existing.uzum_paid_storage_amount = Decimal(str(sku.get("paidStorageAmount") or 0))

                        # Yangi brak yoki yo'qolgan tovar delta nazorati (Admin TG ogohlantirish uchun)
                        cur_def = int(existing.uzum_qty_defected or 0)
                        prev_def = int(getattr(existing, "last_notified_defected", 0) or 0)
                        cur_miss = int(existing.uzum_qty_missing or 0)
                        prev_miss = int(getattr(existing, "last_notified_missing", 0) or 0)
                        if cur_def > prev_def or cur_miss > prev_miss:
                            defect_alerts.append({
                                "sku_id": uzum_sid,
                                "title": existing.uzum_sku_title or existing.uzum_product_title or f"SKU {uzum_sid}",
                                "defected_total": cur_def,
                                "defected_delta": max(0, cur_def - prev_def),
                                "missing_total": cur_miss,
                                "missing_delta": max(0, cur_miss - prev_miss),
                            })
                        existing.last_notified_defected = cur_def
                        existing.last_notified_missing = cur_miss
                        existing.last_synced_at = now

                        if existing.product_id is None:
                            match = None
                            if barcode_str and barcode_str in by_barcode:
                                match = by_barcode[barcode_str]
                            elif article_str and article_str.lower() in by_sku:
                                match = by_sku[article_str.lower()]
                            if match:
                                existing.product_id, existing.variant_id = match
                                auto_mapped += 1

                if len(products) < 50:
                    break
                page += 1

        conn.last_sync_at = now
        conn.last_error = None
        _record_log(
            db, conn, "sync_catalog",
            items_count=fetched,
            message=f"{fetched} ta SKU sinxronlandi, {auto_mapped} tasi avtomatik bog'landi",
        )
        db.commit()
        if defect_alerts and getattr(conn, "notify_tg_defects", True):
            _notify_defects_tg(db, conn, defect_alerts)
        return {"fetched": fetched, "auto_mapped": auto_mapped}
    except UzumApiError as e:
        conn.last_error = str(e)
        _record_log(
            db, conn, "sync_catalog", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def _reserved_qty_by_sku(db: Session, company_id: int) -> Dict[int, int]:
    """Hali yakunlanmagan Uzum buyurtmalaridagi rezerv miqdor (uzum_sku_id -> qty)."""
    reserved: Dict[int, int] = {}
    open_orders = (
        db.query(UzumMarketOrder)
        .filter(
            UzumMarketOrder.company_id == company_id,
            UzumMarketOrder.status.in_(RESERVE_ORDER_STATUSES),
        )
        .all()
    )
    for ord_row in open_orders:
        for item in ord_row.items_json or []:
            sid = item.get("skuId")
            qty = int(item.get("amount") or item.get("quantity") or 0)
            if sid and qty > 0:
                reserved[int(sid)] = reserved.get(int(sid), 0) + qty
    return reserved


def compute_available_stock(
    db: Session,
    conn: UzumMarketConnection,
    sku_map: UzumMarketSkuMap,
    reserved_map: Optional[Dict[int, int]] = None,
) -> int:
    """EcodeWeb omboridagi mavjud qoldiq (manfiy bo'lsa 0, rezervni ayirgan holda)."""
    if not sku_map.product_id:
        return 0
    q = db.query(func.coalesce(func.sum(StockLevel.quantity), 0)).filter(
        StockLevel.product_id == sku_map.product_id
    )
    if sku_map.variant_id:
        q = q.filter(StockLevel.variant_id == sku_map.variant_id)
    if conn.default_warehouse_id:
        q = q.filter(StockLevel.warehouse_id == conn.default_warehouse_id)
    raw_qty = Decimal(str(q.scalar() or 0))
    res_qty = (reserved_map or {}).get(int(sku_map.uzum_sku_id), 0)
    avail = int(raw_qty) - res_qty
    return max(0, avail)


def push_stocks(
    db: Session,
    conn: UzumMarketConnection,
    sku_map_ids: Optional[List[int]] = None,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    """Bog'langan SKU'lar qoldig'ini Uzum Market'ga yuboradi (POST /v2/fbs/sku/stocks)."""
    cli = client or build_client(conn, db)
    q = db.query(UzumMarketSkuMap).filter(
        UzumMarketSkuMap.connection_id == conn.id,
        UzumMarketSkuMap.product_id.isnot(None),
        UzumMarketSkuMap.sync_stock.is_(True),
    )
    if sku_map_ids:
        q = q.filter(UzumMarketSkuMap.id.in_(sku_map_ids))
    maps = q.all()
    if not maps:
        return {"pushed": 0, "skipped": 0}

    reserved = _reserved_qty_by_sku(db, conn.company_id)
    payload_items: List[Dict[str, Any]] = []
    updated_maps: List[Tuple[UzumMarketSkuMap, int]] = []

    for m in maps:
        amount = compute_available_stock(db, conn, m, reserved)
        payload_items.append({
            "skuId": int(m.uzum_sku_id),
            "skuTitle": m.uzum_sku_title or "",
            "productTitle": m.uzum_product_title or "",
            "barcode": m.uzum_barcode or "",
            "amount": amount,
            "fbsLinked": bool(m.fbs_linked or not m.dbs_linked),
            "dbsLinked": bool(m.dbs_linked),
        })
        updated_maps.append((m, amount))

    now = datetime.now(timezone.utc)
    try:
        last_req_id = None
        last_status = None
        for i in range(0, len(payload_items), 100):
            batch = payload_items[i:i + 100]
            res = cli.update_fbs_stocks(batch)
            last_req_id = res.get("request_id")
            last_status = res.get("status_code")

        for m, amount in updated_maps:
            m.last_stock_pushed = amount
            m.uzum_stock_fbs = amount
            m.last_synced_at = now
        conn.last_sync_at = now
        conn.last_error = None
        _record_log(
            db, conn, "push_stocks",
            request_id=last_req_id, http_status=last_status,
            items_count=len(updated_maps),
            message=f"{len(updated_maps)} ta SKU qoldig'i Uzum'ga yuborildi",
        )
        db.commit()
        return {"pushed": len(updated_maps), "skipped": 0}
    except UzumApiError as e:
        conn.last_error = str(e)
        _record_log(
            db, conn, "push_stocks", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def _resolve_price(db: Session, conn: UzumMarketConnection, sku_map: UzumMarketSkuMap) -> int:
    price_val: Optional[Decimal] = None
    if sku_map.variant_id:
        v = db.query(ProductVariant).filter(ProductVariant.id == sku_map.variant_id).first()
        if v:
            price_val = v.wholesale_price if conn.price_source == "wholesale_price" else v.sale_price
    if price_val is None and sku_map.product_id:
        p = db.query(Product).filter(Product.id == sku_map.product_id).first()
        if p:
            price_val = p.wholesale_price if conn.price_source == "wholesale_price" else p.sale_price
            if price_val is None:
                price_val = p.sale_price
    return max(0, int(Decimal(str(price_val or 0))))


def push_prices(
    db: Session,
    conn: UzumMarketConnection,
    sku_map_ids: Optional[List[int]] = None,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    """Bog'langan SKU'lar narxini Uzum Market'ga yuboradi (POST /v1/product/{shopId}/sendPriceData)."""
    cli = client or build_client(conn, db)
    q = db.query(UzumMarketSkuMap).filter(
        UzumMarketSkuMap.connection_id == conn.id,
        UzumMarketSkuMap.product_id.isnot(None),
        UzumMarketSkuMap.sync_price.is_(True),
    )
    if sku_map_ids:
        q = q.filter(UzumMarketSkuMap.id.in_(sku_map_ids))
    maps = q.all()
    if not maps:
        return {"pushed": 0, "skipped": 0}

    grouped: Dict[Tuple[int, int], List[Tuple[UzumMarketSkuMap, int]]] = {}
    skipped = 0
    for m in maps:
        price = _resolve_price(db, conn, m)
        if price <= 0:
            skipped += 1
            continue
        grouped.setdefault((int(m.shop_id), int(m.uzum_product_id)), []).append((m, price))

    now = datetime.now(timezone.utc)
    pushed = 0
    last_req_id = None
    last_status = None
    try:
        for (shop_id, uzum_pid), pairs in grouped.items():
            sku_list = [
                {
                    "skuId": int(m.uzum_sku_id),
                    "skuTitle": m.uzum_sku_title or "",
                    "sellPrice": price,
                    "fullPrice": price,
                }
                for m, price in pairs
            ]
            res = cli.update_prices(shop_id, uzum_pid, sku_list)
            last_req_id = res.get("request_id")
            last_status = res.get("status_code")
            for m, price in pairs:
                m.last_price_pushed = price
                m.uzum_price = Decimal(price)
                m.last_synced_at = now
                pushed += 1

        conn.last_sync_at = now
        conn.last_error = None
        _record_log(
            db, conn, "push_prices",
            request_id=last_req_id, http_status=last_status,
            items_count=pushed,
            message=f"{pushed} ta SKU narxi yuborildi (o'tkazib yuborildi: {skipped})",
        )
        db.commit()
        return {"pushed": pushed, "skipped": skipped}
    except UzumApiError as e:
        conn.last_error = str(e)
        _record_log(
            db, conn, "push_prices", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def pull_orders(
    db: Session,
    conn: UzumMarketConnection,
    *,
    status: Optional[str] = None,
    scheme: Optional[str] = None,
    days_back: int = 7,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, int]:
    """Uzum Market FBS/DBS buyurtmalarini tortib oladi va bazaga idempotent yozadi."""
    cli = client or build_client(conn, db)
    shop_ids = [int(s) for s in (conn.selected_shop_ids or [])]
    if not shop_ids:
        shops = sync_shops(db, conn, cli)
        shop_ids = [s["id"] for s in shops]
    if not shop_ids:
        return {"fetched": 0, "created": 0, "updated": 0}

    now = datetime.now(timezone.utc)
    date_from = int((now - timedelta(days=days_back)).timestamp() * 1000)
    date_to = int(now.timestamp() * 1000)

    fetched = 0
    created = 0
    updated = 0
    new_orders_for_tg: List[UzumMarketOrder] = []
    completed_for_sale: List[UzumMarketOrder] = []
    auto_confirm_targets: List[UzumMarketOrder] = []
    try:
        page = 0
        last_req_id = None
        last_status = None
        while page < 20:
            res = cli.get_fbs_orders(
                shop_ids,
                status=status,
                scheme=scheme,
                date_from=date_from,
                date_to=date_to,
                page=page,
                size=50,
            )
            last_req_id = res.get("request_id")
            last_status = res.get("status_code")
            payload = (res.get("data") or {}).get("payload") or {}
            orders = payload.get("orders") or []
            if not orders:
                break

            for ord_data in orders:
                fetched += 1
                uzum_oid = int(ord_data["id"])
                row = (
                    db.query(UzumMarketOrder)
                    .filter(
                        UzumMarketOrder.connection_id == conn.id,
                        UzumMarketOrder.uzum_order_id == uzum_oid,
                    )
                    .first()
                )
                is_new = False
                if not row:
                    row = UzumMarketOrder(
                        company_id=conn.company_id,
                        connection_id=conn.id,
                        uzum_order_id=uzum_oid,
                        shop_id=int(ord_data.get("shopId") or shop_ids[0]),
                    )
                    db.add(row)
                    created += 1
                    is_new = True
                else:
                    updated += 1

                row.shop_id = int(ord_data.get("shopId") or row.shop_id)
                row.scheme = str(ord_data.get("scheme") or "FBS")[:16]
                row.status = str(ord_data.get("status") or "CREATED")[:64]
                row.total_price = Decimal(str(ord_data.get("price") or 0))
                row.date_created = _parse_uzum_ts(ord_data.get("dateCreated"))
                row.accept_until = _parse_uzum_ts(ord_data.get("acceptUntil"))
                row.deliver_until = _parse_uzum_ts(ord_data.get("deliverUntil"))
                row.items_json = ord_data.get("orderItems") or []
                row.identifier_required = bool(ord_data.get("identifierRequired", False))
                row.raw_payload = ord_data

                if is_new and row.status in ("CREATED", "PACKING"):
                    new_orders_for_tg.append(row)
                if getattr(conn, "auto_confirm_orders", False) and row.status == "CREATED":
                    auto_confirm_targets.append(row)
                if getattr(conn, "auto_create_sale", False) and row.status == "COMPLETED" and not getattr(row, "sale_id", None):
                    completed_for_sale.append(row)

            if len(orders) < 50:
                break
            page += 1

        conn.last_sync_at = now
        conn.last_error = None
        _record_log(
            db, conn, "pull_orders",
            request_id=last_req_id, http_status=last_status,
            items_count=fetched,
            message=f"{fetched} ta buyurtma olindi (yangi: {created}, yangilandi: {updated})",
        )
        db.commit()

        # Yangi buyurtma haqida Telegram bildirishnomasi (bloklamaydi)
        if new_orders_for_tg and getattr(conn, "notify_tg_orders", True):
            _notify_new_orders_tg(conn, new_orders_for_tg)

        # COMPLETED buyurtma uchun E-Code Sale yaratish (idempotent)
        for comp_ord in completed_for_sale:
            try:
                create_sale_for_uzum_order(db, conn, comp_ord)
            except Exception as e:
                logger.warning("[Uzum] Avto-sotuv yaratishda ogohlantirish (order=%s): %s", comp_ord.uzum_order_id, e)

        # Yangi CREATED buyurtmalarni avtomatik tasdiqlash (agar yoqilgan bo'lsa)
        for ac_ord in auto_confirm_targets:
            try:
                confirm_order(db, conn, ac_ord, client=cli)
            except Exception as e:
                logger.warning("[Uzum] Avto-tasdiqlash xatosi (order=%s): %s", ac_ord.uzum_order_id, e)

        return {"fetched": fetched, "created": created, "updated": updated}
    except UzumApiError as e:
        conn.last_error = str(e)
        _record_log(
            db, conn, "pull_orders", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def confirm_order(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketOrder:
    cli = client or build_client(conn, db)
    try:
        res = cli.confirm_fbs_order(int(order_row.uzum_order_id))
        order_row.status = "PACKING"
        _record_log(
            db, conn, "confirm_order",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"Buyurtma #{order_row.uzum_order_id} tasdiqlandi",
        )
        db.commit()
        return order_row
    except UzumApiError as e:
        _record_log(
            db, conn, "confirm_order", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def cancel_order(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
    reason: Optional[str] = None,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketOrder:
    cli = client or build_client(conn, db)
    try:
        res = cli.cancel_fbs_order(int(order_row.uzum_order_id), reason=reason)
        order_row.status = "CANCELED"
        _record_log(
            db, conn, "cancel_order",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"Buyurtma #{order_row.uzum_order_id} bekor qilindi",
        )
        db.commit()
        return order_row
    except UzumApiError as e:
        _record_log(
            db, conn, "cancel_order", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


# ─── 2-faza: Qadoqlash (Etiketka + DOP + Nakladnoy) ─────────────────────────


def get_order_label_pdf(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
    size: str = "LARGE",
    client: Optional[UzumMarketClient] = None,
) -> bytes:
    """Buyurtma stikerini (58x40mm LARGE yoki 43x25mm BIG) PDF baytlari sifatida qaytaradi."""
    cli = client or build_client(conn, db)
    try:
        res = cli.get_order_label(int(order_row.uzum_order_id), size=size)
        payload = (res.get("data") or {}).get("payload") or {}
        docs = payload.get("document") or []
        if isinstance(docs, str):
            docs = [docs]
        if not docs:
            raise UzumApiError("Uzum etiketka PDF bo'sh qaytdi", status_code=404, request_id=res.get("request_id"))
        pdf_bytes = base64.b64decode(docs[0])
        _record_log(
            db, conn, "print_label",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"Buyurtma #{order_row.uzum_order_id} etiketkasi ({size})",
        )
        db.commit()
        return pdf_bytes
    except UzumApiError as e:
        _record_log(
            db, conn, "print_label", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def list_drop_off_points(
    db: Session,
    conn: UzumMarketConnection,
    order_ids: List[int],
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    res = cli.get_drop_off_points(order_ids)
    payload = (res.get("data") or {}).get("payload") or {}
    return payload.get("dropOffPoints") or []


def list_time_slots(
    db: Session,
    conn: UzumMarketConnection,
    dop_uuid: str,
    order_ids: List[int],
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    res = cli.get_time_slots(dop_uuid, order_ids)
    payload = (res.get("data") or {}).get("payload") or {}
    return payload.get("timeSlots") or []


def create_fbs_invoice(
    db: Session,
    conn: UzumMarketConnection,
    order_ids: List[int],
    *,
    drop_off_uuid: Optional[str] = None,
    drop_off_address: Optional[str] = None,
    time_slot_uuid: Optional[str] = None,
    time_from: Optional[str] = None,
    time_to: Optional[str] = None,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketFbsInvoice:
    """Tanlangan FBS buyurtmalar uchun topshirish nakladnoyini yaratadi."""
    cli = client or build_client(conn, db)
    try:
        res = cli.create_fbs_invoice(
            order_ids,
            drop_off_uuid=drop_off_uuid,
            time_slot_uuid=time_slot_uuid,
            idempotency_key=str(uuid.uuid4()),
        )
        payload = (res.get("data") or {}).get("payload") or {}
        uzum_inv_id = int(payload.get("id") or 0)
        if not uzum_inv_id:
            raise UzumApiError("Uzum nakladnoy ID qaytmadi", status_code=500, request_id=res.get("request_id"))

        st_obj = payload.get("status")
        inv_status = st_obj.get("value") if isinstance(st_obj, dict) else (st_obj or "CREATED")
        dop_obj = payload.get("dropOffPoint") or {}

        row = (
            db.query(UzumMarketFbsInvoice)
            .filter(
                UzumMarketFbsInvoice.connection_id == conn.id,
                UzumMarketFbsInvoice.uzum_invoice_id == uzum_inv_id,
            )
            .first()
        )
        if not row:
            row = UzumMarketFbsInvoice(
                company_id=conn.company_id,
                connection_id=conn.id,
                uzum_invoice_id=uzum_inv_id,
            )
            db.add(row)

        row.invoice_number = str(payload.get("number") or uzum_inv_id)
        row.status = str(inv_status)[:64]
        row.drop_off_uuid = dop_obj.get("uuid") or drop_off_uuid
        row.drop_off_address = dop_obj.get("address") or drop_off_address
        row.time_from = time_from
        row.time_to = time_to
        row.orders_count = int(payload.get("numberOrders") or len(order_ids))
        row.full_price = Decimal(str(payload.get("fullPrice") or 0))
        row.order_ids_json = [int(x) for x in order_ids]
        row.raw_payload = payload

        # Buyurtmalarni PENDING_DELIVERY holatiga o'tkazamiz
        db.query(UzumMarketOrder).filter(
            UzumMarketOrder.connection_id == conn.id,
            UzumMarketOrder.uzum_order_id.in_([int(x) for x in order_ids]),
        ).update({"status": "PENDING_DELIVERY"}, synchronize_session=False)

        _record_log(
            db, conn, "create_invoice",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=len(order_ids),
            message=f"Nakladnoy #{row.invoice_number} yaratildi ({len(order_ids)} ta buyurtma)",
        )
        db.commit()
        db.refresh(row)
        return row
    except UzumApiError as e:
        _record_log(
            db, conn, "create_invoice", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def print_fbs_invoice_pdf(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    client: Optional[UzumMarketClient] = None,
) -> bytes:
    cli = client or build_client(conn, db)
    try:
        res = cli.print_fbs_invoice(int(invoice_row.uzum_invoice_id))
        payload = (res.get("data") or {}).get("payload") or {}
        b64 = payload.get("document")
        if not b64:
            raise UzumApiError("Nakladnoy PDF bo'sh qaytdi", status_code=404, request_id=res.get("request_id"))
        _record_log(
            db, conn, "print_invoice",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"Nakladnoy #{invoice_row.invoice_number} PDF yuklandi",
        )
        db.commit()
        return base64.b64decode(b64)
    except UzumApiError as e:
        _record_log(
            db, conn, "print_invoice", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


# ─── 2-faza: Vozvratlar (Qaytarishlar va omborga qayta kirim) ───────────────


def sync_returns(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, int]:
    """Tanlangan do'konlardagi vozvratlarni tortib bazaga yozadi."""
    cli = client or build_client(conn, db)
    shop_ids = [int(s) for s in (conn.selected_shop_ids or [])]
    if not shop_ids:
        shops = sync_shops(db, conn, cli)
        shop_ids = [s["id"] for s in shops]
    if not shop_ids:
        return {"fetched": 0, "created": 0}

    fetched = 0
    created = 0
    new_returns: List[UzumMarketReturn] = []
    try:
        for shop_id in shop_ids:
            res = cli.get_shop_returns(shop_id, page=0, size=50)
            raw = res.get("data")
            ret_list = raw if isinstance(raw, list) else (raw.get("payload") if isinstance(raw, dict) else []) or []
            if isinstance(ret_list, dict):
                ret_list = [ret_list]

            for r in ret_list:
                ret_id = int(r["id"])
                fetched += 1
                detail_items: List[Dict[str, Any]] = []
                total_amt = 0
                try:
                    det_res = cli.get_shop_return_detail(shop_id, ret_id)
                    det_payload = (det_res.get("data") or {}).get("payload") or {}
                    detail_items = det_payload.get("returnItems") or []
                    total_amt = int(det_payload.get("totalAmount") or sum(int(x.get("amount") or 0) for x in detail_items))
                except UzumApiError:
                    detail_items = []

                row = (
                    db.query(UzumMarketReturn)
                    .filter(
                        UzumMarketReturn.connection_id == conn.id,
                        UzumMarketReturn.uzum_return_id == ret_id,
                    )
                    .first()
                )
                if not row:
                    row = UzumMarketReturn(
                        company_id=conn.company_id,
                        connection_id=conn.id,
                        uzum_return_id=ret_id,
                        shop_id=shop_id,
                    )
                    db.add(row)
                    created += 1
                    new_returns.append(row)

                row.shop_id = shop_id
                row.external_number = str(r.get("externalNumber") or f"RET-{ret_id}")[:64]
                row.return_type = str(r.get("type") or "CUSTOMER_RETURN")[:50]
                row.status = str(r.get("status") or "COMPLETED")[:50]
                row.total_amount = total_amt
                row.date_created = _parse_uzum_ts(r.get("dateCreated"))
                row.completed_date = _parse_uzum_ts(r.get("completedDate"))
                if detail_items:
                    row.items_json = detail_items

        _record_log(
            db, conn, "sync_returns",
            items_count=fetched, message=f"{fetched} ta vozvrat olindi (yangi: {created})",
        )
        db.commit()
        if new_returns and getattr(conn, "notify_tg_defects", True):
            _notify_new_returns_tg(db, conn, new_returns)
        return {"fetched": fetched, "created": created}
    except UzumApiError as e:
        _record_log(
            db, conn, "sync_returns", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def restock_return_to_warehouse(
    db: Session,
    conn: UzumMarketConnection,
    return_row: UzumMarketReturn,
    *,
    user_id: int,
    warehouse_id: Optional[int] = None,
) -> Dict[str, Any]:
    """Vozvrat tarkibidagi bog'langan SKU'larni E-Code omboriga qayta kirim qiladi (idempotent)."""
    if return_row.restocked_at is not None:
        raise ValueError("Ushbu vozvrat allaqachon omborga kirim qilingan")

    from app.services.inventory_service import first_active_warehouse_id, receive_stock

    target_wh = warehouse_id or conn.default_warehouse_id or first_active_warehouse_id(db, conn.company_id)
    if not target_wh:
        raise ValueError("Kirim qilish uchun faol ombor topilmadi")

    restocked_items = 0
    skipped_unmapped = 0
    for item in return_row.items_json or []:
        sku_id = item.get("skuId")
        qty = int(item.get("packedAmount") or item.get("amount") or 0)
        if not sku_id or qty <= 0:
            continue
        sku_map = (
            db.query(UzumMarketSkuMap)
            .filter(
                UzumMarketSkuMap.connection_id == conn.id,
                UzumMarketSkuMap.uzum_sku_id == int(sku_id),
            )
            .first()
        )
        if not sku_map or not sku_map.product_id:
            skipped_unmapped += 1
            continue

        receive_stock(
            db,
            product_id=sku_map.product_id,
            variant_id=sku_map.variant_id,
            quantity=Decimal(str(qty)),
            user_id=user_id,
            warehouse_id=target_wh,
            reason=f"Uzum vozvrat #{return_row.external_number or return_row.uzum_return_id}",
            reference_type="uzum_return",
            reference_id=return_row.id,
            company_id=conn.company_id,
        )
        restocked_items += 1

    if restocked_items == 0 and skipped_unmapped > 0:
        raise ValueError("Vozvratdagi SKU'lar E-Code tovarlariga bog'lanmagan — avval katalogda bog'lang")

    return_row.restocked_at = datetime.now(timezone.utc)
    return_row.restocked_warehouse_id = target_wh
    _record_log(
        db, conn, "restock_return",
        items_count=restocked_items,
        message=f"Vozvrat #{return_row.external_number} omborga (wh={target_wh}) kirim qilindi: {restocked_items} ta SKU",
    )
    db.commit()
    return {"restocked_items": restocked_items, "skipped_unmapped": skipped_unmapped, "warehouse_id": target_wh}


# ─── 2-faza: Moliya va P&L Analitika ────────────────────────────────────────


def sync_finance(
    db: Session,
    conn: UzumMarketConnection,
    *,
    days_back: int = 30,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, int]:
    """Uzum Market moliyaviy sotuvlar (/v1/finance/orders) va xarajatlarni (/v1/finance/expenses) tortadi."""
    cli = client or build_client(conn, db)
    shop_ids = [int(s) for s in (conn.selected_shop_ids or [])]
    if not shop_ids:
        shops = sync_shops(db, conn, cli)
        shop_ids = [s["id"] for s in shops]
    if not shop_ids:
        return {"finance_orders": 0, "expenses": 0}

    now = datetime.now(timezone.utc)
    date_from = int((now - timedelta(days=days_back)).timestamp() * 1000)
    date_to = int(now.timestamp() * 1000)

    fin_count = 0
    exp_count = 0
    try:
        # 1) /v1/finance/orders
        page = 0
        while page < 20:
            res = cli.get_finance_orders(shop_ids, page=page, size=50, date_from=date_from, date_to=date_to)
            data = res.get("data") or {}
            items = data.get("orderItems") or (data.get("payload") or {}).get("orderItems") or []
            if not items:
                break

            for idx, it in enumerate(items):
                fin_count += 1
                ext_key = str(
                    it.get("id")
                    or f"{it.get('orderId', '0')}-{it.get('skuId', '0')}-{it.get('date', page * 100 + idx)}"
                )[:80]
                row = (
                    db.query(UzumMarketFinanceOrder)
                    .filter(
                        UzumMarketFinanceOrder.connection_id == conn.id,
                        UzumMarketFinanceOrder.ext_key == ext_key,
                    )
                    .first()
                )
                if not row:
                    row = UzumMarketFinanceOrder(
                        company_id=conn.company_id,
                        connection_id=conn.id,
                        ext_key=ext_key,
                    )
                    db.add(row)

                qty = int(it.get("amount") or 1)
                sell_price = Decimal(str(it.get("sellPrice") or 0))
                commission = Decimal(str(it.get("commission") or 0))
                logistics = Decimal(str(it.get("logisticDeliveryFee") or it.get("logisticsFee") or 0))
                seller_profit = it.get("sellerProfit")
                if seller_profit is None:
                    seller_profit = (sell_price * qty) - commission - logistics

                row.order_id = int(it["orderId"]) if it.get("orderId") else None
                row.shop_id = int(it["shopId"]) if it.get("shopId") else shop_ids[0]
                row.uzum_sku_id = int(it["skuId"]) if it.get("skuId") else None
                row.sku_title = str(it.get("skuTitle") or "")[:255] or None
                row.status = str(it.get("status") or "TO_WITHDRAW")[:40]
                row.amount = qty
                row.sell_price = sell_price
                row.commission = commission
                row.logistics_fee = logistics
                row.seller_profit = Decimal(str(seller_profit))
                row.date_time = _parse_uzum_ts(it.get("date") or it.get("dateCreated"))
                row.raw_payload = it

            if len(items) < 50:
                break
            page += 1

        # 2) /v1/finance/expenses
        page = 0
        while page < 20:
            exp_res = cli.get_finance_expenses(shop_ids, page=page, size=50, date_from=date_from, date_to=date_to)
            payload = (exp_res.get("data") or {}).get("payload") or {}
            payments = payload.get("payments") or []
            if not payments:
                break

            for p in payments:
                exp_id = int(p["id"])
                exp_count += 1
                row = (
                    db.query(UzumMarketExpense)
                    .filter(
                        UzumMarketExpense.connection_id == conn.id,
                        UzumMarketExpense.uzum_expense_id == exp_id,
                    )
                    .first()
                )
                if not row:
                    row = UzumMarketExpense(
                        company_id=conn.company_id,
                        connection_id=conn.id,
                        uzum_expense_id=exp_id,
                    )
                    db.add(row)

                row.shop_id = int(p["shopId"]) if p.get("shopId") else shop_ids[0]
                row.name = str(p.get("name") or "")[:255] or None
                row.source = str(p.get("source") or "")[:100] or None
                row.status = str(p.get("status") or "CONFIRMED")[:40]
                row.payment_price = Decimal(str(p.get("paymentPrice") or 0))
                row.amount = int(p.get("amount") or 1)
                row.expense_type = str(p.get("type") or "OUTCOME")[:20]
                row.date_created = _parse_uzum_ts(p.get("dateCreated") or p.get("dateService"))

            if len(payments) < 50:
                break
            page += 1

        _record_log(
            db, conn, "sync_finance",
            items_count=fin_count + exp_count,
            message=f"Moliya yuklandi: {fin_count} ta sotuv qatori, {exp_count} ta xarajat",
        )
        db.commit()
        return {"finance_orders": fin_count, "expenses": exp_count}
    except UzumApiError as e:
        _record_log(
            db, conn, "sync_finance", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def _delta_pct(cur: float, prev: float) -> Optional[float]:
    if not prev:
        return None
    return round((cur - prev) / abs(prev) * 100.0, 1)


def compute_analytics_summary(db: Session, conn: UzumMarketConnection, days_back: int = 30) -> Dict[str, Any]:
    """MARGN uslubidagi P&L, Marja, ROI, Xarajatlar tarkibi va ABC x XYZ analitikasi."""
    import math

    now = datetime.now(timezone.utc)
    since = now - timedelta(days=days_back)
    prev_since = since - timedelta(days=days_back)

    sku_maps = (
        db.query(UzumMarketSkuMap)
        .filter(UzumMarketSkuMap.connection_id == conn.id)
        .all()
    )
    reserved_map = _reserved_qty_by_sku(db, conn.company_id)
    cost_by_sku: Dict[int, Decimal] = {}
    map_by_sku: Dict[int, UzumMarketSkuMap] = {}
    stock_by_sku: Dict[int, int] = {}
    for m in sku_maps:
        sid_key = int(m.uzum_sku_id)
        map_by_sku[sid_key] = m
        if m.product and m.product.cost_price is not None:
            cost_by_sku[sid_key] = Decimal(str(m.product.cost_price))
        if m.product_id:
            stock_by_sku[sid_key] = compute_available_stock(db, conn, m, reserved_map)
        else:
            stock_by_sku[sid_key] = int(m.uzum_qty_active or m.uzum_stock_fbs or 0)

    fin_rows = (
        db.query(UzumMarketFinanceOrder)
        .filter(UzumMarketFinanceOrder.connection_id == conn.id)
        .all()
    )
    exp_rows = (
        db.query(UzumMarketExpense)
        .filter(UzumMarketExpense.connection_id == conn.id)
        .all()
    )

    gross_revenue = Decimal("0")
    total_commission = Decimal("0")
    total_logistics = Decimal("0")
    total_cogs = Decimal("0")
    to_withdraw = Decimal("0")
    processing_amount = Decimal("0")
    sold_units = 0

    prev_revenue = Decimal("0")
    prev_profit_gross = Decimal("0")
    prev_units = 0

    sku_agg: Dict[int, Dict[str, Any]] = {}
    sku_daily_qty: Dict[int, Dict[str, int]] = {}
    daily_agg: Dict[str, Dict[str, Any]] = {}
    for r in fin_rows:
        if r.status == "CANCELED":
            continue
        qty = int(r.amount or 1)
        rev = Decimal(str(r.sell_price or 0)) * qty
        comm = Decimal(str(r.commission or 0))
        logi = Decimal(str(r.logistics_fee or 0))
        unit_cost = cost_by_sku.get(int(r.uzum_sku_id or 0), Decimal("0"))
        cogs = unit_cost * qty
        payout = Decimal(str(r.seller_profit or 0))

        day_dt = None
        if r.date_time:
            dt = r.date_time.replace(tzinfo=timezone.utc) if r.date_time.tzinfo is None else r.date_time
            if dt < prev_since:
                continue
            if dt < since:
                prev_revenue += rev
                prev_profit_gross += rev - comm - logi - cogs
                prev_units += qty
                continue
            day_dt = dt.strftime("%Y-%m-%d")

        gross_revenue += rev
        total_commission += comm
        total_logistics += logi
        total_cogs += cogs
        sold_units += qty

        if day_dt:
            dbuck = daily_agg.setdefault(
                day_dt,
                {"date": day_dt, "revenue": 0.0, "expenses": 0.0, "net_profit": 0.0, "qty": 0},
            )
            dbuck["revenue"] += float(rev)
            dbuck["expenses"] += float(comm + logi + cogs)
            dbuck["net_profit"] += float(rev - comm - logi - cogs)
            dbuck["qty"] += qty

        if r.status == "TO_WITHDRAW":
            to_withdraw += payout
        elif r.status == "PROCESSING":
            processing_amount += payout

        sid = int(r.uzum_sku_id or 0)
        if day_dt:
            dmap = sku_daily_qty.setdefault(sid, {})
            dmap[day_dt] = dmap.get(day_dt, 0) + qty

        if sid not in sku_agg:
            m = map_by_sku.get(sid)
            sku_agg[sid] = {
                "uzum_sku_id": sid,
                "title": (m.uzum_product_title if m else None) or r.sku_title or f"SKU #{sid}",
                "barcode": m.uzum_barcode if m else None,
                "price": float(m.uzum_price) if m and m.uzum_price is not None else float(r.sell_price or 0),
                "current_stock": stock_by_sku.get(sid, 0),
                "qty": 0,
                "revenue": Decimal("0"),
                "commission": Decimal("0"),
                "logistics": Decimal("0"),
                "cogs": Decimal("0"),
                "return_pct": float(m.uzum_return_pct) if m and m.uzum_return_pct is not None else 0.0,
                "avg_daily_sales": float(m.uzum_avg_daily_sales) if m and m.uzum_avg_daily_sales is not None else 0.0,
            }
        bucket = sku_agg[sid]
        bucket["qty"] += qty
        bucket["revenue"] += rev
        bucket["commission"] += comm
        bucket["logistics"] += logi
        bucket["cogs"] += cogs

    other_expenses = Decimal("0")
    expense_items = []
    for e in exp_rows:
        if e.status == "CANCELED":
            continue
        amt = Decimal(str(e.payment_price or 0))
        if e.expense_type == "OUTCOME":
            other_expenses += amt
        else:
            other_expenses -= amt
        expense_items.append({
            "id": e.id,
            "name": e.name,
            "source": e.source,
            "status": e.status,
            "type": e.expense_type,
            "amount": float(amt),
            "date_created": e.date_created.isoformat() if e.date_created else None,
        })

    net_profit = gross_revenue - total_commission - total_logistics - other_expenses - total_cogs
    returns_count = db.query(UzumMarketReturn).filter(UzumMarketReturn.connection_id == conn.id).count()

    # SKU ro'yxati + Marja, ROI, Tugash prognozi va XYZ barqarorlik
    top_skus: List[Dict[str, Any]] = []
    for sid, b in sku_agg.items():
        sku_rev = float(b["revenue"])
        sku_cogs = float(b["cogs"])
        sku_profit = float(b["revenue"] - b["commission"] - b["logistics"] - b["cogs"])
        sku_margin = round(sku_profit / sku_rev * 100.0, 1) if sku_rev > 0 else 0.0
        sku_roi = round(sku_profit / sku_cogs * 100.0, 1) if sku_cogs > 0 else 0.0

        # XYZ koeffitsiyent variatsiyasi
        dvals = list((sku_daily_qty.get(sid) or {}).values())
        if len(dvals) >= 2:
            mean_q = sum(dvals) / len(dvals)
            var_q = sum((x - mean_q) ** 2 for x in dvals) / len(dvals)
            cv = (math.sqrt(var_q) / mean_q) if mean_q > 0 else 1.0
            xyz_cls = "X" if cv < 0.25 else ("Y" if cv < 0.50 else "Z")
        else:
            xyz_cls = "Z"

        # Qoldiq tugash prognozi
        cur_stock = int(b["current_stock"])
        rate = b["avg_daily_sales"] if b["avg_daily_sales"] > 0 else (b["qty"] / max(1, days_back))
        if rate > 0 and cur_stock > 0:
            days_left = int(round(cur_stock / rate))
            stockout_date = (now + timedelta(days=days_left)).strftime("%Y-%m-%d")
        elif cur_stock <= 0:
            days_left = 0
            stockout_date = now.strftime("%Y-%m-%d")
        else:
            days_left = None
            stockout_date = None

        top_skus.append({
            "uzum_sku_id": sid,
            "title": b["title"],
            "barcode": b["barcode"],
            "price": round(b["price"], 2),
            "current_stock": cur_stock,
            "qty": b["qty"],
            "revenue": sku_rev,
            "commission": float(b["commission"]),
            "logistics": float(b["logistics"]),
            "cogs": sku_cogs,
            "net_profit": sku_profit,
            "margin_pct": sku_margin,
            "roi_pct": sku_roi,
            "return_pct": b["return_pct"],
            "avg_daily_sales": round(b["avg_daily_sales"], 2),
            "days_left": days_left,
            "stockout_date": stockout_date,
            "xyz_class": xyz_cls,
        })

    # ABC tasnifi (tushum ulushi bo'yicha: A<=80%, B<=95%, C>95%)
    total_sku_rev = sum(x["revenue"] for x in top_skus)
    top_skus.sort(key=lambda x: x["revenue"], reverse=True)
    cum_rev = 0.0
    matrix: Dict[str, Dict[str, Any]] = {
        f"{a}{x}": {"code": f"{a}{x}", "count": 0, "revenue": 0.0}
        for a in ("A", "B", "C")
        for x in ("X", "Y", "Z")
    }
    abc_totals = {g: {"grade": g, "count": 0, "revenue": 0.0} for g in ("A", "B", "C")}
    xyz_totals = {g: {"grade": g, "count": 0, "revenue": 0.0} for g in ("X", "Y", "Z")}

    for idx, item in enumerate(top_skus):
        prev_share = (cum_rev / total_sku_rev * 100.0) if total_sku_rev > 0 else 100.0
        cum_rev += item["revenue"]
        if idx == 0 and item["revenue"] > 0:
            abc_cls = "A"
        elif prev_share < 80.0:
            abc_cls = "A"
        elif prev_share < 95.0:
            abc_cls = "B"
        else:
            abc_cls = "C"
        item["abc_class"] = abc_cls
        code = f"{abc_cls}{item['xyz_class']}"
        item["abc_xyz"] = code

        matrix[code]["count"] += 1
        matrix[code]["revenue"] = round(matrix[code]["revenue"] + item["revenue"], 2)
        abc_totals[abc_cls]["count"] += 1
        abc_totals[abc_cls]["revenue"] = round(abc_totals[abc_cls]["revenue"] + item["revenue"], 2)
        xyz_totals[item["xyz_class"]]["count"] += 1
        xyz_totals[item["xyz_class"]]["revenue"] = round(xyz_totals[item["xyz_class"]]["revenue"] + item["revenue"], 2)

    total_items = max(1, len(top_skus))
    abc_summary = [
        {
            **v,
            "share_pct": round(v["revenue"] / total_sku_rev * 100.0, 1) if total_sku_rev > 0 else 0.0,
        }
        for v in abc_totals.values()
    ]
    xyz_summary = [
        {
            **v,
            "share_pct": round(v["count"] / total_items * 100.0, 1) if top_skus else 0.0,
        }
        for v in xyz_totals.values()
    ]

    top_skus.sort(key=lambda x: x["net_profit"], reverse=True)

    daily_series = [
        {
            "date": k,
            "revenue": round(v["revenue"], 2),
            "expenses": round(v["expenses"], 2),
            "net_profit": round(v["net_profit"], 2),
            "qty": v["qty"],
        }
        for k, v in sorted(daily_agg.items())
    ]

    gross_f = float(gross_revenue)
    net_f = float(net_profit)
    cogs_f = float(total_cogs)
    total_exp_f = float(total_commission + total_logistics + other_expenses + total_cogs)

    expense_breakdown = [
        {
            "key": "commission",
            "label": "Uzum komissiyasi",
            "amount": round(float(total_commission), 2),
            "share_pct": round(float(total_commission) / gross_f * 100.0, 1) if gross_f > 0 else 0.0,
        },
        {
            "key": "logistics",
            "label": "Logistika va yetkazish",
            "amount": round(float(total_logistics), 2),
            "share_pct": round(float(total_logistics) / gross_f * 100.0, 1) if gross_f > 0 else 0.0,
        },
        {
            "key": "cogs",
            "label": "Tovar tannarxi (COGS)",
            "amount": round(cogs_f, 2),
            "share_pct": round(cogs_f / gross_f * 100.0, 1) if gross_f > 0 else 0.0,
        },
        {
            "key": "storage_ads",
            "label": "Saqlash, reklama va boshqa",
            "amount": round(float(other_expenses), 2),
            "share_pct": round(float(other_expenses) / gross_f * 100.0, 1) if gross_f > 0 else 0.0,
        },
    ]

    # Sxema bo'yicha buyurtmalar ulushi (FBS vs DBS)
    scheme_rows = (
        db.query(UzumMarketOrder.scheme, func.count(UzumMarketOrder.id), func.coalesce(func.sum(UzumMarketOrder.total_price), 0))
        .filter(UzumMarketOrder.connection_id == conn.id)
        .group_by(UzumMarketOrder.scheme)
        .all()
    )
    scheme_breakdown = [
        {"scheme": str(sc or "FBS"), "orders": int(cnt or 0), "amount": float(amt or 0)}
        for sc, cnt, amt in scheme_rows
    ]

    low_stock_skus = sum(1 for x in top_skus if x["days_left"] is not None and x["days_left"] <= 7)

    return {
        "days_back": days_back,
        "sold_units": sold_units,
        "returns_count": returns_count,
        "gross_revenue": gross_f,
        "total_commission": float(total_commission),
        "total_logistics": float(total_logistics),
        "other_expenses": float(other_expenses),
        "total_cogs": cogs_f,
        "total_expenses": round(total_exp_f, 2),
        "net_profit": net_f,
        "margin_pct": round(net_f / gross_f * 100.0, 1) if gross_f > 0 else 0.0,
        "roi_pct": round(net_f / cogs_f * 100.0, 1) if cogs_f > 0 else 0.0,
        "revenue_delta_pct": _delta_pct(gross_f, float(prev_revenue)),
        "profit_delta_pct": _delta_pct(net_f, float(prev_profit_gross)),
        "units_delta_pct": _delta_pct(float(sold_units), float(prev_units)),
        "low_stock_skus": low_stock_skus,
        "to_withdraw": float(to_withdraw),
        "processing_amount": float(processing_amount),
        "expense_breakdown": expense_breakdown,
        "scheme_breakdown": scheme_breakdown,
        "abc_xyz": {
            "matrix": matrix,
            "abc_summary": abc_summary,
            "xyz_summary": xyz_summary,
        },
        "top_skus": top_skus,
        "expenses": expense_items[:30],
        "daily_series": daily_series,
    }


def get_sku_analytics_detail(
    db: Session,
    conn: UzumMarketConnection,
    uzum_sku_id: int,
    days_back: int = 30,
) -> Dict[str, Any]:
    """Bitta SKU kesimida sotuv, foyda, qoldiq tugash prognozi va kunlik dinamika."""
    summary = compute_analytics_summary(db, conn, days_back=days_back)
    sku_info = next((x for x in summary["top_skus"] if int(x["uzum_sku_id"]) == int(uzum_sku_id)), None)
    m = (
        db.query(UzumMarketSkuMap)
        .filter(
            UzumMarketSkuMap.connection_id == conn.id,
            UzumMarketSkuMap.uzum_sku_id == int(uzum_sku_id),
        )
        .first()
    )
    if not sku_info and not m:
        raise ValueError("SKU analitikasi topilmadi")

    since = datetime.now(timezone.utc) - timedelta(days=days_back)
    fin_rows = (
        db.query(UzumMarketFinanceOrder)
        .filter(
            UzumMarketFinanceOrder.connection_id == conn.id,
            UzumMarketFinanceOrder.uzum_sku_id == int(uzum_sku_id),
        )
        .order_by(UzumMarketFinanceOrder.date_time.asc())
        .all()
    )
    unit_cost = float(m.product.cost_price) if m and m.product and m.product.cost_price is not None else 0.0
    daily_map: Dict[str, Dict[str, Any]] = {}
    for r in fin_rows:
        if r.status == "CANCELED":
            continue
        dt = r.date_time
        if dt is not None:
            dt_u = dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt
            if dt_u < since:
                continue
            d_key = dt_u.strftime("%Y-%m-%d")
        else:
            d_key = datetime.now(timezone.utc).strftime("%Y-%m-%d")
        qty = int(r.amount or 1)
        rev = float(r.sell_price or 0) * qty
        comm = float(r.commission or 0)
        logi = float(r.logistics_fee or 0)
        prof = rev - comm - logi - unit_cost * qty
        b = daily_map.setdefault(d_key, {"date": d_key, "qty": 0, "revenue": 0.0, "net_profit": 0.0})
        b["qty"] += qty
        b["revenue"] = round(b["revenue"] + rev, 2)
        b["net_profit"] = round(b["net_profit"] + prof, 2)

    sorted_days = sorted(daily_map.values(), key=lambda x: x["date"])
    cur_stock = int(sku_info["current_stock"]) if sku_info else int((m.uzum_qty_active or m.uzum_stock_fbs or 0) if m else 0)
    # Qoldiq dinamikasini oxirgi kundan orqaga hisoblaymiz (grafikda sotuv bilan qoldiq kamayishi ko'rinishi uchun)
    running = cur_stock
    for row in reversed(sorted_days):
        row["est_stock"] = running
        running += int(row["qty"])

    return {
        "sku": sku_info or {
            "uzum_sku_id": int(uzum_sku_id),
            "title": (m.uzum_product_title or m.uzum_sku_title) if m else f"SKU #{uzum_sku_id}",
            "barcode": m.uzum_barcode if m else None,
            "price": float(m.uzum_price) if m and m.uzum_price is not None else 0.0,
            "current_stock": cur_stock,
            "qty": 0,
            "revenue": 0.0,
            "net_profit": 0.0,
            "margin_pct": 0.0,
            "roi_pct": 0.0,
            "return_pct": float(m.uzum_return_pct) if m and m.uzum_return_pct is not None else 0.0,
            "avg_daily_sales": float(m.uzum_avg_daily_sales) if m and m.uzum_avg_daily_sales is not None else 0.0,
            "days_left": None,
            "stockout_date": None,
            "abc_xyz": "CZ",
        },
        "daily_series": sorted_days,
    }


# ─── 3-faza: TG xabarnoma, Avto-sotuv, FBO nakladnoy, AI kartochka, Real-time sync ──


def _notify_new_orders_tg(conn: UzumMarketConnection, orders: List[UzumMarketOrder]) -> None:
    try:
        from app.admin_tg_bot.notifications import trigger_instant_notification

        lines = [f"🛍️ <b>Uzum Market: {len(orders)} ta yangi buyurtma!</b>"]
        for o in orders[:5]:
            lines.append(f"• #{o.uzum_order_id} ({o.scheme}) — {float(o.total_price or 0):,.0f} so'm [{o.status}]")
        if len(orders) > 5:
            lines.append(f"... va yana {len(orders) - 5} ta buyurtma.")
        trigger_instant_notification(conn.company_id, "\n".join(lines), "sale")
    except Exception as e:
        logger.debug("[Uzum] TG bildirishnoma yuborilmadi: %s", e)


def create_sale_for_uzum_order(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
):
    """COMPLETED Uzum buyurtmasi uchun E-Code'da idempotent Sale yaratadi (ombor chiqimi + tushum)."""
    if getattr(order_row, "sale_id", None):
        return None

    from app.models.branch import Branch
    from app.models.user import User, UserRole, UserStatus
    from app.models.warehouse import Warehouse
    from app.schemas.sale import SaleCreate, SaleItemCreate
    from app.services.sale_create import create_sale

    items_in: List[SaleItemCreate] = []
    for it in order_row.items_json or []:
        sid = it.get("skuId")
        qty = int(it.get("amount") or it.get("quantity") or 0)
        if not sid or qty <= 0:
            continue
        sku_map = (
            db.query(UzumMarketSkuMap)
            .filter(
                UzumMarketSkuMap.connection_id == conn.id,
                UzumMarketSkuMap.uzum_sku_id == int(sid),
            )
            .first()
        )
        if not sku_map or not sku_map.product_id:
            continue
        unit_price = Decimal(str(it.get("price") or 0))
        if unit_price <= 0 and sku_map.product:
            unit_price = Decimal(str(sku_map.product.sale_price or 0))
        items_in.append(
            SaleItemCreate(
                product_id=sku_map.product_id,
                variant_id=sku_map.variant_id,
                quantity=Decimal(str(qty)),
                unit_price=unit_price,
                discount=Decimal("0"),
            )
        )
    if not items_in:
        return None

    acting_user = (
        db.query(User)
        .filter(
            User.company_id == conn.company_id,
            User.status == UserStatus.active,
            User.role.in_([UserRole.admin, UserRole.director, UserRole.manager]),
        )
        .order_by(User.id.asc())
        .first()
    )
    if not acting_user:
        return None

    wh_id = conn.default_warehouse_id
    if not wh_id:
        wh = (
            db.query(Warehouse)
            .filter(Warehouse.company_id == conn.company_id, Warehouse.is_active.is_(True))
            .order_by(Warehouse.id.asc())
            .first()
        )
        wh_id = wh.id if wh else None
    if not wh_id:
        return None

    # Branch aniqligi
    if not acting_user.branch_id:
        br = (
            db.query(Branch)
            .filter(Branch.company_id == conn.company_id, Branch.is_active.is_(True))
            .order_by(Branch.id.asc())
            .first()
        )
        if br:
            acting_user.branch_id = br.id

    total_sum = sum(i.quantity * i.unit_price for i in items_in)
    sale_data = SaleCreate(
        items=items_in,
        payment_type="card",
        paid_amount=total_sum,
        paid_cash=Decimal("0"),
        paid_card=total_sum,
        discount_amount=Decimal("0"),
        warehouse_id=wh_id,
        note=f"Uzum Market #{order_row.uzum_order_id} ({order_row.scheme})",
    )
    sale = create_sale(db=db, data=sale_data, current_user=acting_user)
    order_row.sale_id = sale.id
    _record_log(
        db, conn, "auto_sale",
        items_count=len(items_in),
        message=f"Buyurtma #{order_row.uzum_order_id} uchun E-Code sotuv #{sale.number} yaratildi",
    )
    db.commit()
    return sale


def list_fbo_invoices(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    shop_ids = [int(s) for s in (conn.selected_shop_ids or [])]
    if not shop_ids:
        shops = sync_shops(db, conn, cli)
        shop_ids = [s["id"] for s in shops]
    out: List[Dict[str, Any]] = []
    for sid in shop_ids:
        res = cli.get_fbo_invoices(sid, page=0, size=20)
        raw = res.get("data")
        items = raw if isinstance(raw, list) else (raw.get("payload") if isinstance(raw, dict) else []) or []
        for inv in items:
            out.append({
                "shop_id": sid,
                "id": inv.get("id"),
                "invoice_number": inv.get("invoiceNumber") or str(inv.get("id") or ""),
                "status": inv.get("invoiceStatus") or inv.get("status") or "UNKNOWN",
                "stock": inv.get("stock") or "",
                "create_date": inv.get("createDate"),
                "total_amount": inv.get("totalAmount") or 0,
            })
    return out


def get_fbo_invoice_products(
    db: Session,
    conn: UzumMarketConnection,
    shop_id: int,
    invoice_id: int,
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    res = cli.get_fbo_invoice_products(shop_id, invoice_id)
    raw = res.get("data")
    if isinstance(raw, list):
        return raw
    if isinstance(raw, dict):
        return raw.get("payload") or raw.get("items") or []
    return []


def prepare_uzum_card_payload(db: Session, company_id: int, product_id: int) -> Dict[str, Any]:
    """E-Code tovarini seller.uzum.uz da kartochka ochishga tayyorlab beradi (UZ/RU matn, MXIK, barkod, rasm)."""
    p = (
        db.query(Product)
        .filter(Product.id == product_id, Product.company_id == company_id, Product.is_deleted.is_(False))
        .first()
    )
    if not p:
        raise ValueError("Mahsulot topilmadi")

    title_uz = p.name.strip()
    title_ru = (p.name_ru or p.name).strip()
    specs = []
    if p.brand:
        specs.append(f"Brend: {p.brand}")
    if p.weight:
        specs.append(f"Og'irligi: {p.weight} kg")
    if p.dimensions:
        specs.append(f"O'lchami: {p.dimensions}")
    if p.unit:
        specs.append(f"Birlik: {p.unit}")
    spec_line = " | ".join(specs) if specs else "Yuqori sifatli mahsulot"

    desc_uz = (
        f"{title_uz}\n\n"
        f"{spec_line}.\n"
        f"• Barkod: {p.barcode}\n"
        f"• Artikul: {p.sku}\n"
        f"• Ishonchli qadoqlash va tezkor yetkazib berish."
    )
    desc_ru = (
        f"{title_ru}\n\n"
        f"{spec_line}.\n"
        f"• Штрихкод: {p.barcode}\n"
        f"• Артикул: {p.sku}\n"
        f"• Надёжная упаковка и быстрая доставка."
    )

    checklist = [
        {"label": "Barkod mavjud", "ok": bool(p.barcode)},
        {"label": "MXIK (IKPU) kodi kiritilgan", "ok": bool(p.mxik_code)},
        {"label": "Narx belgilangan", "ok": float(p.sale_price or 0) > 0},
        {"label": "Rasm biriktirilgan (1080×1440 tavsiya)", "ok": bool(p.image_url)},
    ]

    return {
        "product_id": p.id,
        "title_uz": title_uz,
        "title_ru": title_ru,
        "description_uz": desc_uz,
        "description_ru": desc_ru,
        "barcode": p.barcode,
        "sku": p.sku,
        "mxik_code": p.mxik_code or "",
        "sale_price": float(p.sale_price or 0),
        "image_url": p.image_url,
        "checklist": checklist,
    }


def sync_dirty_products(db: Session, product_ids: List[int]) -> int:
    """Ombor qoldig'i o'zgargan mahsulotlarni darhol bog'langan Uzum SKU'larga sinxronlaydi."""
    if not product_ids:
        return 0
    pids = list({int(x) for x in product_ids if x})
    maps = (
        db.query(UzumMarketSkuMap)
        .join(UzumMarketConnection, UzumMarketSkuMap.connection_id == UzumMarketConnection.id)
        .filter(
            UzumMarketSkuMap.product_id.in_(pids),
            UzumMarketSkuMap.sync_stock.is_(True),
            UzumMarketConnection.is_active.is_(True),
            UzumMarketConnection.auto_sync_stocks.is_(True),
        )
        .all()
    )
    if not maps:
        return 0

    by_conn: Dict[int, List[int]] = {}
    for m in maps:
        by_conn.setdefault(m.connection_id, []).append(m.id)

    total_pushed = 0
    for conn_id, map_ids in by_conn.items():
        conn = db.query(UzumMarketConnection).filter(UzumMarketConnection.id == conn_id).first()
        if not conn:
            continue
        try:
            res = push_stocks(db, conn, sku_map_ids=map_ids)
            total_pushed += int(res.get("pushed") or 0)
        except Exception as e:
            logger.warning("[Uzum] Real-time qoldiq yuborishda xato (conn=%s): %s", conn_id, e)
    return total_pushed


_HOOKS_REGISTERED = False
_DIRTY_PRODUCTS_LOCK = threading.Lock()
_DIRTY_PRODUCTS_BUF: set[int] = set()
_DIRTY_PRODUCTS_TIMER: Optional[threading.Timer] = None


def _schedule_dirty_products_sync(product_ids: List[int], delay_sec: float = 2.0) -> None:
    """Tez-tez o'zgaradigan ombor qoldiqlarini 2 soniyalik debounce bilan bitta oqimda yuboradi."""
    global _DIRTY_PRODUCTS_TIMER
    from app.database import SessionLocal

    def _flush() -> None:
        global _DIRTY_PRODUCTS_TIMER
        with _DIRTY_PRODUCTS_LOCK:
            pids = list(_DIRTY_PRODUCTS_BUF)
            _DIRTY_PRODUCTS_BUF.clear()
            _DIRTY_PRODUCTS_TIMER = None
        if not pids:
            return
        db_bg = SessionLocal()
        try:
            sync_dirty_products(db_bg, pids)
        except Exception as e:
            logger.debug("[Uzum] bg stock sync skip: %s", e)
        finally:
            db_bg.close()

    with _DIRTY_PRODUCTS_LOCK:
        for pid in product_ids:
            if pid:
                _DIRTY_PRODUCTS_BUF.add(int(pid))
        if _DIRTY_PRODUCTS_TIMER is not None:
            _DIRTY_PRODUCTS_TIMER.cancel()
        _DIRTY_PRODUCTS_TIMER = threading.Timer(delay_sec, _flush)
        _DIRTY_PRODUCTS_TIMER.daemon = True
        _DIRTY_PRODUCTS_TIMER.start()


def register_uzum_stock_sync_hooks() -> None:
    """POS sotuv, ombor kirimi/chiqimi va ko'chirishlardan keyin Uzum'ga darhol qoldiq yuborish hooki."""
    global _HOOKS_REGISTERED
    if _HOOKS_REGISTERED:
        return
    _HOOKS_REGISTERED = True

    from sqlalchemy import event
    from sqlalchemy.orm import Session as _SASession
    from app.database import engine

    @event.listens_for(_SASession, "after_flush")
    def _track_stock_changes(session, flush_context):
        if session.bind is not engine:
            return
        dirty = session.info.setdefault("uzum_dirty_products", set())
        for obj in list(session.new) + list(session.dirty):
            if isinstance(obj, StockLevel) and getattr(obj, "product_id", None):
                dirty.add(int(obj.product_id))

    @event.listens_for(_SASession, "after_commit")
    def _push_after_commit(session):
        if session.bind is not engine:
            return
        dirty = session.info.pop("uzum_dirty_products", None)
        if not dirty:
            return
        _schedule_dirty_products_sync(list(dirty))

    @event.listens_for(_SASession, "after_rollback")
    def _clear_on_rollback(session):
        session.info.pop("uzum_dirty_products", None)


# ─── 4-faza: SKU QR/Stiker, Sverka, FBS hayot sikli, Markirovka, DBS ───────


def get_barcode_types(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    res = cli.get_barcode_types()
    data = res.get("data") or {}
    return data.get("barcodeLabelTypes") or data.get("payload") or []


def print_sku_barcodes_pdf(
    db: Session,
    conn: UzumMarketConnection,
    shop_id: int,
    items: List[Dict[str, int]],
    client: Optional[UzumMarketClient] = None,
) -> bytes:
    """Qadoqlashdan oldin SKU lar uchun Uzum shtrixkod/QR stiker PDFini chiqaradi."""
    cli = client or build_client(conn, db)
    if not items:
        raise ValueError("Kamida 1 ta SKU tanlang")
    if len(items) > 100:
        raise ValueError("Bir martada ko'pi bilan 100 ta SKU chop etiladi")
    payload_items = [
        {
            "skuId": int(it["sku_id"]),
            "amount": max(1, min(100, int(it["amount"]))),
            "barcodeTypeId": int(it["barcode_type_id"]),
        }
        for it in items
    ]
    try:
        res = cli.print_sku_barcodes(int(shop_id), payload_items)
        pdf_bytes = res.get("content") or b""
        if not pdf_bytes:
            raise UzumApiError("SKU shtrixkod PDF bo'sh qaytdi", status_code=404, request_id=res.get("request_id"))
        _record_log(
            db, conn, "print_sku_barcodes",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=sum(x["amount"] for x in payload_items),
            message=f"Do'kon {shop_id}: {len(payload_items)} SKU uchun stiker PDF chop etildi",
        )
        db.commit()
        return pdf_bytes
    except UzumApiError as e:
        _record_log(
            db, conn, "print_sku_barcodes", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def sync_fbs_invoices(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, int]:
    """Uzum'dan FBS nakladnoylarini tortib qabul qilingan miqdorlarni yangilaydi."""
    cli = client or build_client(conn, db)
    fetched = 0
    created = 0
    updated = 0
    try:
        res = cli.get_fbs_invoices(page=0, size=50)
        raw = res.get("data")
        inv_list = raw if isinstance(raw, list) else (raw.get("payload") if isinstance(raw, dict) else []) or []
        for inv in inv_list:
            uzum_inv_id = int(inv.get("id") or 0)
            if not uzum_inv_id:
                continue
            fetched += 1
            st_obj = inv.get("status")
            inv_status = st_obj.get("value") if isinstance(st_obj, dict) else (st_obj or "CREATED")
            dop_obj = inv.get("dropOffPoint") or {}

            row = (
                db.query(UzumMarketFbsInvoice)
                .filter(
                    UzumMarketFbsInvoice.connection_id == conn.id,
                    UzumMarketFbsInvoice.uzum_invoice_id == uzum_inv_id,
                )
                .first()
            )
            if not row:
                row = UzumMarketFbsInvoice(
                    company_id=conn.company_id,
                    connection_id=conn.id,
                    uzum_invoice_id=uzum_inv_id,
                )
                db.add(row)
                created += 1
            else:
                updated += 1

            row.invoice_number = str(inv.get("number") or uzum_inv_id)
            row.status = str(inv_status)[:64]
            if dop_obj.get("uuid"):
                row.drop_off_uuid = dop_obj.get("uuid")
            if dop_obj.get("address"):
                row.drop_off_address = dop_obj.get("address")
            if inv.get("numberOrders") is not None:
                row.orders_count = int(inv.get("numberOrders") or 0)
            if inv.get("numberAcceptedOrders") is not None:
                row.orders_accepted_count = int(inv.get("numberAcceptedOrders") or 0)
            if inv.get("fullPrice") is not None:
                row.full_price = Decimal(str(inv.get("fullPrice") or 0))
            if inv.get("acceptedPrice") is not None:
                row.accepted_price = Decimal(str(inv.get("acceptedPrice") or 0))
            row.raw_payload = inv

        _record_log(
            db, conn, "sync_fbs_invoices",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=fetched,
            message=f"{fetched} ta FBS nakladnoy sinxronlandi (+{created}, yangilandi {updated})",
        )
        db.commit()
        return {"fetched": fetched, "created": created, "updated": updated}
    except UzumApiError as e:
        _record_log(
            db, conn, "sync_fbs_invoices", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def print_fbs_closing_docs_pdf(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    client: Optional[UzumMarketClient] = None,
) -> bytes:
    """FBS nakladnoyining yopilish (qabul) akti PDFini qaytaradi."""
    cli = client or build_client(conn, db)
    try:
        res = cli.get_fbs_invoice_closing_docs(int(invoice_row.uzum_invoice_id))
        payload = (res.get("data") or {}).get("payload") or {}
        b64 = payload.get("document")
        if not b64:
            raise UzumApiError("Yopilish akti PDF bo'sh qaytdi", status_code=404, request_id=res.get("request_id"))
        _record_log(
            db, conn, "print_closing_docs",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"Nakladnoy #{invoice_row.invoice_number} qabul akti yuklandi",
        )
        db.commit()
        return base64.b64decode(b64)
    except UzumApiError as e:
        _record_log(
            db, conn, "print_closing_docs", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def cancel_fbs_invoice(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketFbsInvoice:
    cli = client or build_client(conn, db)
    try:
        res = cli.cancel_fbs_invoice(int(invoice_row.uzum_invoice_id))
        invoice_row.status = "CANCELED"
        _record_log(
            db, conn, "cancel_fbs_invoice",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"Nakladnoy #{invoice_row.invoice_number} bekor qilindi",
        )
        db.commit()
        db.refresh(invoice_row)
        return invoice_row
    except UzumApiError as e:
        _record_log(
            db, conn, "cancel_fbs_invoice", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def update_fbs_invoice_timeslot(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    drop_off_uuid: str,
    *,
    time_slot_uuid: Optional[str] = None,
    time_from: Optional[str] = None,
    time_to: Optional[str] = None,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketFbsInvoice:
    cli = client or build_client(conn, db)
    order_ids = [int(x) for x in (invoice_row.order_ids_json or [])]
    if not order_ids:
        raise ValueError("Nakladnoy ichida buyurtma ID lari mavjud emas")
    try:
        res = cli.update_fbs_invoice_timeslot(
            order_ids,
            drop_off_uuid,
            time_slot_uuid=time_slot_uuid,
        )
        invoice_row.drop_off_uuid = drop_off_uuid
        if time_from:
            invoice_row.time_from = time_from
        if time_to:
            invoice_row.time_to = time_to
        _record_log(
            db, conn, "update_invoice_timeslot",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=len(order_ids),
            message=f"Nakladnoy #{invoice_row.invoice_number} vaqt oynasi yangilandi",
        )
        db.commit()
        db.refresh(invoice_row)
        return invoice_row
    except UzumApiError as e:
        _record_log(
            db, conn, "update_invoice_timeslot", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def bind_order_identifiers(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
    items: List[Dict[str, Any]],
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketOrder:
    """Buyurtma pozitsiyalariga IMEI / ASL_BELGISI markirovka kodlarini biriktiradi."""
    cli = client or build_client(conn, db)
    payload_items = [
        {"orderItemId": int(it["order_item_id"]), "values": [str(v) for v in (it.get("values") or [])]}
        for it in items
    ]
    try:
        res = cli.bind_order_identifiers(int(order_row.uzum_order_id), payload_items)
        order_row.identifiers_json = payload_items
        _record_log(
            db, conn, "bind_identifiers",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=len(payload_items),
            message=f"Buyurtma #{order_row.uzum_order_id} uchun markirovka/IMEI biriktirildi",
        )
        db.commit()
        db.refresh(order_row)
        return order_row
    except UzumApiError as e:
        _record_log(
            db, conn, "bind_identifiers", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def dbs_order_action(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
    action: str,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketOrder:
    """DBS buyurtmani delivering / completed / refund bosqichiga o'tkazadi."""
    if action not in ("delivering", "completed", "refund"):
        raise ValueError("Noto'g'ri DBS amali")
    cli = client or build_client(conn, db)
    status_map = {"delivering": "DELIVERING", "completed": "COMPLETED", "refund": "RETURNED"}
    try:
        if action == "delivering":
            res = cli.dbs_delivering(int(order_row.uzum_order_id))
        elif action == "completed":
            res = cli.dbs_completed(int(order_row.uzum_order_id))
        else:
            res = cli.dbs_refund(int(order_row.uzum_order_id))

        order_row.status = status_map[action]
        _record_log(
            db, conn, f"dbs_{action}",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1, message=f"DBS #{order_row.uzum_order_id} -> {order_row.status}",
        )
        db.commit()
        if action == "completed":
            try:
                create_sale_for_uzum_order(db, conn, order_row)
            except Exception as se:
                logger.warning("[Uzum DBS] Avto-sotuv xatosi (#%s): %s", order_row.uzum_order_id, se)
        db.refresh(order_row)
        return order_row
    except UzumApiError as e:
        _record_log(
            db, conn, f"dbs_{action}", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def get_orders_count(
    db: Session,
    conn: UzumMarketConnection,
    status: Optional[str] = None,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    cli = client or build_client(conn, db)
    shop_ids = [int(s) for s in (conn.selected_shop_ids or [])]
    if not shop_ids:
        return {"count": 0}
    res = cli.get_fbs_orders_count(shop_ids, status=status)
    payload = (res.get("data") or {}).get("payload")
    return {"count": int(payload or 0), "status": status}


def get_return_reasons(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    res = cli.get_return_reasons()
    payload = (res.get("data") or {}).get("payload") or {}
    return payload.get("reasons") or []


def compute_discrepancy_report(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    """Yo'qolgan, brak, fotostudiyadagi tovarlar, FBO/FBS kamomadlar va kechikkan buyurtmalar sverkasi."""
    sku_rows = (
        db.query(UzumMarketSkuMap)
        .filter(UzumMarketSkuMap.connection_id == conn.id)
        .all()
    )
    sku_anomalies: List[Dict[str, Any]] = []
    total_missing_qty = 0
    total_defected_qty = 0
    total_photostudio_qty = 0
    total_pending_qty = 0
    total_blocked = 0
    total_paid_storage = 0.0

    for m in sku_rows:
        missing = int(m.uzum_qty_missing or 0)
        defected = int(m.uzum_qty_defected or 0)
        photostudio = int(m.uzum_qty_photostudio or 0)
        pending = int(m.uzum_qty_pending or 0)
        blocked = bool(m.uzum_blocked)
        pstorage = bool(m.uzum_pstorage)
        p_amt = float(m.uzum_paid_storage_amount or 0)

        total_missing_qty += missing
        total_defected_qty += defected
        total_photostudio_qty += photostudio
        total_pending_qty += pending
        if blocked:
            total_blocked += 1
        total_paid_storage += p_amt

        if missing > 0 or defected > 0 or photostudio > 0 or pending > 0 or blocked or pstorage or p_amt > 0:
            sku_anomalies.append({
                "id": m.id,
                "shop_id": m.shop_id,
                "uzum_sku_id": m.uzum_sku_id,
                "title": m.uzum_product_title or m.uzum_sku_title,
                "barcode": m.uzum_barcode,
                "qty_active": int(m.uzum_qty_active or 0),
                "qty_missing": missing,
                "qty_defected": defected,
                "qty_photostudio": photostudio,
                "qty_pending": pending,
                "blocked": blocked,
                "blocking_reason": m.uzum_blocking_reason,
                "pstorage": pstorage,
                "paid_storage_amount": round(p_amt, 2),
            })

    # FBO nakladnoy kamomadlari (yuborilgan amount vs qabul qilingan acceptedAmount)
    fbo_shortages: List[Dict[str, Any]] = []
    fbo_shortage_qty = 0
    try:
        cli = client or build_client(conn, db)
        fbo_list = list_fbo_invoices(db, conn, client=cli)[:15]
        valid_fbo = [inv for inv in fbo_list if inv.get("id") and inv.get("shop_id")]

        def _fetch_one(inv: Dict[str, Any]) -> Tuple[Dict[str, Any], List[Dict[str, Any]]]:
            try:
                res = cli.get_fbo_invoice_products(int(inv["shop_id"]), int(inv["id"]))
                raw = res.get("data")
                prods = raw if isinstance(raw, list) else ((raw.get("payload") or raw.get("items") or []) if isinstance(raw, dict) else [])
                return inv, prods
            except UzumApiError:
                return inv, []

        if len(valid_fbo) > 1 and not isinstance(cli, SandboxUzumMarketClient):
            from concurrent.futures import ThreadPoolExecutor

            with ThreadPoolExecutor(max_workers=5) as pool:
                fbo_results = list(pool.map(_fetch_one, valid_fbo))
        else:
            fbo_results = [_fetch_one(inv) for inv in valid_fbo]

        for inv, prods in fbo_results:
            inv_id = inv.get("id")
            sid = inv.get("shop_id")
            for p in prods:
                sent = int(p.get("amount") or p.get("quantity") or 0)
                acc = p.get("acceptedAmount")
                if acc is None:
                    continue
                acc_i = int(acc)
                diff = sent - acc_i
                if diff > 0:
                    fbo_shortage_qty += diff
                    fbo_shortages.append({
                        "invoice_id": inv_id,
                        "invoice_number": inv.get("invoice_number") or str(inv_id),
                        "shop_id": sid,
                        "sku_id": p.get("skuId"),
                        "title": p.get("skuTitle") or p.get("title") or f"SKU {p.get('skuId')}",
                        "barcode": p.get("barcode"),
                        "sent_amount": sent,
                        "accepted_amount": acc_i,
                        "shortage_qty": diff,
                    })
    except UzumApiError as e:
        logger.debug("[Uzum Sverka] FBO tekshiruv o'tkazib yuborildi: %s", e)

    # FBS nakladnoy kamomadlari
    fbs_invoices = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.connection_id == conn.id)
        .order_by(UzumMarketFbsInvoice.id.desc())
        .limit(50)
        .all()
    )
    fbs_shortages: List[Dict[str, Any]] = []
    for inv in fbs_invoices:
        if inv.orders_accepted_count is not None and inv.orders_count > inv.orders_accepted_count:
            fbs_shortages.append({
                "id": inv.id,
                "uzum_invoice_id": inv.uzum_invoice_id,
                "invoice_number": inv.invoice_number,
                "status": inv.status,
                "orders_count": inv.orders_count,
                "orders_accepted_count": inv.orders_accepted_count,
                "shortage_orders": inv.orders_count - inv.orders_accepted_count,
            })

    # Omborga qaytarilmagan vozvratlar
    unrestocked_returns = (
        db.query(UzumMarketReturn)
        .filter(
            UzumMarketReturn.connection_id == conn.id,
            UzumMarketReturn.restocked_at.is_(None),
        )
        .order_by(UzumMarketReturn.id.desc())
        .limit(50)
        .all()
    )
    pending_returns = [
        {
            "id": r.id,
            "uzum_return_id": r.uzum_return_id,
            "shop_id": r.shop_id,
            "status": r.status,
            "total_amount": r.total_amount,
            "date_created": r.date_created.isoformat() if r.date_created else None,
        }
        for r in unrestocked_returns
    ]

    # Muddati o'tib ketgan buyurtmalar
    now = datetime.now(timezone.utc)
    active_orders = (
        db.query(UzumMarketOrder)
        .filter(
            UzumMarketOrder.connection_id == conn.id,
            UzumMarketOrder.status.in_(("CREATED", "PACKING", "PENDING_DELIVERY")),
            UzumMarketOrder.deliver_until.isnot(None),
        )
        .all()
    )
    overdue_orders = []
    for o in active_orders:
        du = o.deliver_until
        if du is not None:
            if du.tzinfo is None:
                du = du.replace(tzinfo=timezone.utc)
            if du < now:
                overdue_orders.append({
                    "id": o.id,
                    "uzum_order_id": o.uzum_order_id,
                    "shop_id": o.shop_id,
                    "scheme": o.scheme,
                    "status": o.status,
                    "deliver_until": o.deliver_until.isoformat(),
                    "total_price": float(o.total_price or 0),
                })

    return {
        "summary": {
            "missing_qty": total_missing_qty,
            "defected_qty": total_defected_qty,
            "photostudio_qty": total_photostudio_qty,
            "pending_qty": total_pending_qty,
            "blocked_skus": total_blocked,
            "paid_storage_total": round(total_paid_storage, 2),
            "fbo_shortage_qty": fbo_shortage_qty,
            "fbs_shortage_invoices": len(fbs_shortages),
            "unrestocked_returns": len(pending_returns),
            "overdue_orders": len(overdue_orders),
        },
        "sku_anomalies": sku_anomalies,
        "fbo_shortages": fbo_shortages,
        "fbs_shortages": fbs_shortages,
        "pending_returns": pending_returns,
        "overdue_orders": overdue_orders,
    }


def get_fbs_invoice_orders(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    client: Optional[UzumMarketClient] = None,
) -> List[Dict[str, Any]]:
    cli = client or build_client(conn, db)
    res = cli.get_fbs_invoice_orders(int(invoice_row.uzum_invoice_id))
    raw = res.get("data")
    if isinstance(raw, list):
        return raw
    if isinstance(raw, dict):
        return raw.get("payload") or raw.get("orders") or []
    return []


def update_fbs_invoice_content(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    seller_id: int,
    customer_order_id: int,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    cli = client or build_client(conn, db)
    try:
        res = cli.update_fbs_invoice_content(
            int(invoice_row.uzum_invoice_id),
            int(seller_id),
            int(customer_order_id),
        )
        # Lokal order_ids_json dan ham chiqarib yangilaymiz (agar mavjud bo'lsa)
        cur_ids = [int(x) for x in (invoice_row.order_ids_json or [])]
        if int(customer_order_id) in cur_ids:
            invoice_row.order_ids_json = [x for x in cur_ids if x != int(customer_order_id)]
            invoice_row.orders_count = max(0, int(invoice_row.orders_count or 1) - 1)
        _record_log(
            db, conn, "update_invoice_content",
            request_id=res.get("request_id"), http_status=res.get("status_code"),
            items_count=1,
            message=f"Nakladnoy #{invoice_row.invoice_number} tarkibi yangilandi (order={customer_order_id})",
        )
        db.commit()
        return {"ok": True, "invoice_id": invoice_row.id, "orders_count": invoice_row.orders_count}
    except UzumApiError as e:
        _record_log(
            db, conn, "update_invoice_content", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


def refresh_order_detail(
    db: Session,
    conn: UzumMarketConnection,
    order_row: UzumMarketOrder,
    client: Optional[UzumMarketClient] = None,
) -> UzumMarketOrder:
    cli = client or build_client(conn, db)
    try:
        res = cli.get_fbs_order_detail(int(order_row.uzum_order_id))
        payload = (res.get("data") or {}).get("payload") or {}
        if payload.get("status"):
            order_row.status = str(payload["status"])[:64]
        if payload.get("orderItems"):
            order_row.items_json = payload["orderItems"]
        if payload.get("identifierRequired") is not None:
            order_row.identifier_required = bool(payload["identifierRequired"])
        if payload.get("price") is not None:
            order_row.total_price = Decimal(str(payload["price"]))
        if payload:
            order_row.raw_payload = payload
        db.commit()
        db.refresh(order_row)
        return order_row
    except UzumApiError as e:
        _record_log(
            db, conn, "order_detail", status="error",
            request_id=e.request_id, http_status=e.status_code, message=str(e),
        )
        db.commit()
        raise


# ─── 5-faza: Brak/Vozvrat Telegram ogohlantirishlari & Avto-Taym-Slot Ovchisi ─


def _send_uzum_tg_alert(db: Session, conn: UzumMarketConnection, html_text: str, notif_type: str = "sale") -> None:
    """Faol sessiya bilan Admin Telegram botiga xavfsiz xabar yuboradi."""
    try:
        from app.admin_tg_bot.notifications import trigger_notification_with_db

        trigger_notification_with_db(db, conn.company_id, html_text, notif_type)
    except Exception as e:
        logger.debug("[Uzum] TG alert yuborilmadi: %s", e)


def _notify_defects_tg(db: Session, conn: UzumMarketConnection, alerts: List[Dict[str, Any]]) -> None:
    lines = [f"⚠️ <b>Uzum Ombor: {len(alerts)} ta tovarda brak / yo'qolish aniqlandi!</b>"]
    for it in alerts[:8]:
        parts = []
        if it.get("defected_delta"):
            parts.append(f"Brak: <b>{it['defected_total']} dona</b> (+{it['defected_delta']})")
        if it.get("missing_delta"):
            parts.append(f"Yo'qolgan: <b>{it['missing_total']} dona</b> (+{it['missing_delta']})")
        lines.append(f"• {html.escape(str(it.get('title') or ''))} — {', '.join(parts)}")
    if len(alerts) > 8:
        lines.append(f"... va yana {len(alerts) - 8} ta SKU.")
    lines.append("\n<i>E-Code ERP → Uzum Market → Yo'qolish va Sverka bo'limidan tekshiring.</i>")
    _send_uzum_tg_alert(db, conn, "\n".join(lines), "sale")


def _notify_new_returns_tg(db: Session, conn: UzumMarketConnection, returns: List[UzumMarketReturn]) -> None:
    lines = [f"🔄 <b>Uzum Market: {len(returns)} ta yangi qaytarish (vozvrat / brak)!</b>"]
    for r in returns[:6]:
        num = html.escape(str(r.external_number or f"#{r.uzum_return_id}"))
        rtype = html.escape(str(r.return_type or "RETURN"))
        items = r.items_json or []
        summary = ", ".join(
            f"{html.escape(str(x.get('productTitle') or x.get('skuTitle') or x.get('skuId') or 'Tovar'))} × {x.get('packedAmount') or x.get('amount') or 1}"
            for x in items[:3]
        )
        line = f"• <b>{num}</b> ({rtype})"
        if summary:
            line += f": {summary}"
        lines.append(line)
    if len(returns) > 6:
        lines.append(f"... va yana {len(returns) - 6} ta vozvrat.")
    lines.append("\n<i>Omborga qayta kirim qilish uchun Uzum Market → Vozvratlar bo'limini oching.</i>")
    _send_uzum_tg_alert(db, conn, "\n".join(lines), "sale")


def _parse_iso_dt(val: Optional[str]) -> Optional[datetime]:
    if not val:
        return None
    s = str(val).strip()
    if not s:
        return None
    if s.endswith("Z"):
        s = s[:-1] + "+00:00"
    try:
        dt = datetime.fromisoformat(s)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc)
    except ValueError:
        return None


def _fmt_slot_short(time_from: Optional[str], time_to: Optional[str]) -> str:
    if not time_from:
        return "—"
    start = str(time_from).replace("T", " ")[:16]
    end = str(time_to).replace("T", " ")[11:16] if time_to and len(str(time_to)) >= 16 else ""
    return f"{start}–{end}" if end else start


def hunt_earlier_timeslot_for_invoice(
    db: Session,
    conn: UzumMarketConnection,
    invoice_row: UzumMarketFbsInvoice,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    """FBS nakladnoy uchun hozirgidan ertaroq bo'sh taym-slot qidiradi va topsa avtomatik ko'chiradi."""
    cli = client or build_client(conn, db)
    now = datetime.now(timezone.utc)
    order_ids = [int(x) for x in (invoice_row.order_ids_json or [])]
    if not order_ids:
        invoice_row.slot_last_checked_at = now
        return {"moved": False, "reason": "no_orders"}

    dop_uuid = invoice_row.drop_off_uuid
    if not dop_uuid:
        dops = list_drop_off_points(db, conn, order_ids, client=cli)
        if dops:
            dop_uuid = dops[0].get("uuid")
            invoice_row.drop_off_uuid = dop_uuid
            if not invoice_row.drop_off_address:
                invoice_row.drop_off_address = dops[0].get("address")
    if not dop_uuid:
        invoice_row.slot_last_checked_at = now
        return {"moved": False, "reason": "no_dop"}

    slots = list_time_slots(db, conn, dop_uuid, order_ids, client=cli)
    invoice_row.slot_last_checked_at = now
    if not slots:
        return {"moved": False, "reason": "no_slots"}

    cur_dt = _parse_iso_dt(invoice_row.time_from)
    target_dt = _parse_iso_dt(getattr(invoice_row, "target_before", None))

    candidates: List[Tuple[datetime, Dict[str, Any]]] = []
    for sl in slots:
        sl_dt = _parse_iso_dt(sl.get("timeFrom"))
        if sl_dt is None:
            continue
        if sl_dt < now - timedelta(minutes=5):
            continue
        if cur_dt is not None and sl_dt >= cur_dt:
            continue
        if cur_dt is None and target_dt is not None and sl_dt > target_dt:
            continue
        candidates.append((sl_dt, sl))

    if not candidates:
        return {"moved": False, "reason": "no_earlier_slot"}

    candidates.sort(key=lambda x: x[0])
    best_dt, best_slot = candidates[0]
    old_from = invoice_row.time_from
    old_to = invoice_row.time_to
    new_from = best_slot.get("timeFrom")
    new_to = best_slot.get("timeTo")
    new_uuid = best_slot.get("uuid")

    cli.update_fbs_invoice_timeslot(order_ids, dop_uuid, time_slot_uuid=new_uuid)
    invoice_row.slot_moved_from = _fmt_slot_short(old_from, old_to) if old_from else None
    invoice_row.time_from = new_from
    invoice_row.time_to = new_to
    invoice_row.slot_watch_status = "moved"

    old_label = _fmt_slot_short(old_from, old_to)
    new_label = _fmt_slot_short(new_from, new_to)
    _record_log(
        db, conn, "auto_hunt_timeslot",
        items_count=len(order_ids),
        message=f"Nakladnoy #{invoice_row.invoice_number} vaqti oldinroqqa ko'chirildi: {old_label} -> {new_label}",
    )

    msg = (
        f"🎯 <b>Uzum Avto-Slot: Vaqt oldinroqqa ko'chirildi!</b>\n"
        f"Nakladnoy: <b>#{html.escape(str(invoice_row.invoice_number or invoice_row.uzum_invoice_id))}</b>\n"
        f"Punkti: {html.escape(str(invoice_row.drop_off_address or dop_uuid))}\n"
        f"Eski vaqt: <s>{html.escape(old_label)}</s>\n"
        f"Yangi vaqt: <b>{html.escape(new_label)}</b>"
    )
    _send_uzum_tg_alert(db, conn, msg, "sale")
    return {"moved": True, "old": old_label, "new": new_label}


def hunt_earlier_timeslots_for_connection(
    db: Session,
    conn: UzumMarketConnection,
    client: Optional[UzumMarketClient] = None,
) -> Dict[str, Any]:
    """Ulanishdagi kuzatuvda turgan barcha FBS nakladnoylar uchun ertaroq taym-slot qidiradi."""
    cli = client or build_client(conn, db)
    rows = (
        db.query(UzumMarketFbsInvoice)
        .filter(
            UzumMarketFbsInvoice.connection_id == conn.id,
            UzumMarketFbsInvoice.auto_earlier_slot.is_(True),
            UzumMarketFbsInvoice.status.notin_(["CANCELED", "CANCELLED", "ACCEPTED"]),
        )
        .order_by(UzumMarketFbsInvoice.id.desc())
        .all()
    )
    checked = 0
    moved = 0
    details: List[Dict[str, Any]] = []
    for inv in rows:
        checked += 1
        try:
            res = hunt_earlier_timeslot_for_invoice(db, conn, inv, client=cli)
            if res.get("moved"):
                moved += 1
            details.append({"invoice_id": inv.id, "invoice_number": inv.invoice_number, **res})
        except UzumApiError as e:
            logger.warning("[Uzum Avto-Slot] Nakladnoy #%s xatosi: %s", inv.invoice_number, e)
            details.append({"invoice_id": inv.id, "invoice_number": inv.invoice_number, "moved": False, "error": str(e)})
    db.commit()
    return {"checked": checked, "moved": moved, "details": details}
