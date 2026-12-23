"""Uzum Market Seller OpenAPI integratsiyasi routeri (/api/uzum-market/*)."""
from __future__ import annotations

from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, Response
from sqlalchemy.orm import Session

from app.core.dependencies import require_roles
from app.core.features import require_feature
from app.database import get_db
from app.models.product import Product
from app.models.user import User, UserRole
from app.models.uzum_market import (
    UzumMarketConnection,
    UzumMarketFbsInvoice,
    UzumMarketOrder,
    UzumMarketReturn,
    UzumMarketSkuMap,
    UzumMarketSyncLog,
)
from app.models.warehouse import Warehouse
from app.schemas.uzum_market import (
    UzumAutoSlotIn,
    UzumBindIdentifiersIn,
    UzumConnectionCreateIn,
    UzumConnectionUpdateIn,
    UzumCreateInvoiceIn,
    UzumPrintSkuBarcodesIn,
    UzumPullFinanceIn,
    UzumPullOrdersIn,
    UzumPushPricesIn,
    UzumPushStocksIn,
    UzumRestockReturnIn,
    UzumSkuMapUpdateIn,
    UzumUpdateInvoiceContentIn,
    UzumUpdateInvoiceTimeSlotIn,
)
from app.services import uzum_market_service as svc
from app.services.uzum_market_client import UzumApiError

_feature = require_feature("uzum_market")

router = APIRouter(
    prefix="/uzum-market",
    tags=["Uzum Market Seller API"],
    dependencies=[Depends(_feature)],
)

_mgmt = require_roles(UserRole.admin, UserRole.director, UserRole.manager, UserRole.super_admin)


def _conn_or_404(db: Session, user: User, conn_id: int) -> UzumMarketConnection:
    conn = (
        db.query(UzumMarketConnection)
        .filter(
            UzumMarketConnection.id == conn_id,
            UzumMarketConnection.company_id == user.company_id,
        )
        .first()
    )
    if not conn:
        raise HTTPException(status_code=404, detail="Uzum Market ulanishi topilmadi")
    return conn


def _conn_out(conn: UzumMarketConnection) -> dict:
    return {
        "id": conn.id,
        "name": conn.name,
        "token_hint": conn.token_hint,
        "is_active": conn.is_active,
        "is_sandbox": conn.is_sandbox,
        "default_warehouse_id": conn.default_warehouse_id,
        "price_source": conn.price_source,
        "auto_sync_stocks": conn.auto_sync_stocks,
        "auto_pull_orders": conn.auto_pull_orders,
        "auto_confirm_orders": conn.auto_confirm_orders,
        "auto_create_sale": bool(getattr(conn, "auto_create_sale", False)),
        "notify_tg_orders": bool(getattr(conn, "notify_tg_orders", True)),
        "notify_tg_defects": bool(getattr(conn, "notify_tg_defects", True)),
        "auto_hunt_timeslots": bool(getattr(conn, "auto_hunt_timeslots", True)),
        "shops_cache": conn.shops_cache or [],
        "selected_shop_ids": conn.selected_shop_ids or [],
        "last_sync_at": conn.last_sync_at.isoformat() if conn.last_sync_at else None,
        "last_error": conn.last_error,
        "created_at": conn.created_at.isoformat() if conn.created_at else None,
    }


@router.get("/connections")
def list_connections(
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conns = (
        db.query(UzumMarketConnection)
        .filter(UzumMarketConnection.company_id == user.company_id)
        .order_by(UzumMarketConnection.id.desc())
        .all()
    )
    warehouses = (
        db.query(Warehouse)
        .filter(Warehouse.company_id == user.company_id, Warehouse.is_active.is_(True))
        .order_by(Warehouse.name.asc())
        .all()
    )
    return {
        "items": [_conn_out(c) for c in conns],
        "warehouses": [{"id": w.id, "name": w.name} for w in warehouses],
    }


@router.post("/connections")
def create_connection(
    data: UzumConnectionCreateIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    if not user.company_id:
        raise HTTPException(status_code=400, detail="Korxona biriktirilmagan")

    if data.default_warehouse_id is not None:
        wh = (
            db.query(Warehouse)
            .filter(Warehouse.id == data.default_warehouse_id, Warehouse.company_id == user.company_id)
            .first()
        )
        if not wh:
            raise HTTPException(status_code=404, detail="Ombor topilmadi")

    conn = UzumMarketConnection(
        company_id=user.company_id,
        name=data.name.strip(),
        api_token_encrypted=svc.encrypt_token(data.api_token),
        token_hint=svc.make_token_hint(data.api_token),
        is_sandbox=data.is_sandbox,
        default_warehouse_id=data.default_warehouse_id,
        price_source=data.price_source,
        auto_sync_stocks=data.auto_sync_stocks,
        auto_pull_orders=data.auto_pull_orders,
        auto_confirm_orders=data.auto_confirm_orders,
        auto_create_sale=data.auto_create_sale,
        notify_tg_orders=data.notify_tg_orders,
        notify_tg_defects=data.notify_tg_defects,
        auto_hunt_timeslots=data.auto_hunt_timeslots,
        selected_shop_ids=data.selected_shop_ids,
    )
    db.add(conn)
    db.commit()
    db.refresh(conn)

    try:
        svc.sync_shops(db, conn)
        db.refresh(conn)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))


    return _conn_out(conn)


@router.patch("/connections/{conn_id}")
def update_connection(
    conn_id: int,
    data: UzumConnectionUpdateIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    if data.name is not None:
        conn.name = data.name.strip()
    if data.api_token is not None:
        conn.api_token_encrypted = svc.encrypt_token(data.api_token)
        conn.token_hint = svc.make_token_hint(data.api_token)
    if data.is_active is not None:
        conn.is_active = data.is_active
    if data.is_sandbox is not None:
        conn.is_sandbox = data.is_sandbox
    if data.default_warehouse_id is not None:
        wh = (
            db.query(Warehouse)
            .filter(Warehouse.id == data.default_warehouse_id, Warehouse.company_id == user.company_id)
            .first()
        )
        if not wh:
            raise HTTPException(status_code=404, detail="Ombor topilmadi")
        conn.default_warehouse_id = data.default_warehouse_id
    if data.price_source is not None:
        conn.price_source = data.price_source
    if data.auto_sync_stocks is not None:
        conn.auto_sync_stocks = data.auto_sync_stocks
    if data.auto_pull_orders is not None:
        conn.auto_pull_orders = data.auto_pull_orders
    if data.auto_confirm_orders is not None:
        conn.auto_confirm_orders = data.auto_confirm_orders
    if data.auto_create_sale is not None:
        conn.auto_create_sale = data.auto_create_sale
    if data.notify_tg_orders is not None:
        conn.notify_tg_orders = data.notify_tg_orders
    if data.notify_tg_defects is not None:
        conn.notify_tg_defects = data.notify_tg_defects
    if data.auto_hunt_timeslots is not None:
        conn.auto_hunt_timeslots = data.auto_hunt_timeslots
    if data.selected_shop_ids is not None:
        conn.selected_shop_ids = [int(s) for s in data.selected_shop_ids]
    db.commit()
    db.refresh(conn)
    return _conn_out(conn)


@router.delete("/connections/{conn_id}")
def delete_connection(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    db.delete(conn)
    db.commit()
    return {"ok": True}


@router.post("/connections/{conn_id}/test")
def test_connection(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        shops = svc.sync_shops(db, conn)
        return {"ok": True, "shops": shops}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/connections/{conn_id}/sync-catalog")
def sync_catalog(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.sync_catalog_and_automap(db, conn)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/sku-maps")
def list_sku_maps(
    conn_id: int,
    q: Optional[str] = Query(None, max_length=120),
    mapped: Optional[bool] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    query = db.query(UzumMarketSkuMap).filter(UzumMarketSkuMap.connection_id == conn.id)
    if mapped is True:
        query = query.filter(UzumMarketSkuMap.product_id.isnot(None))
    elif mapped is False:
        query = query.filter(UzumMarketSkuMap.product_id.is_(None))
    if q and q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            UzumMarketSkuMap.uzum_product_title.ilike(like)
            | UzumMarketSkuMap.uzum_sku_title.ilike(like)
            | UzumMarketSkuMap.uzum_barcode.ilike(like)
            | UzumMarketSkuMap.uzum_article.ilike(like)
        )

    total = query.count()
    rows = (
        query.order_by(UzumMarketSkuMap.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
        .all()
    )

    reserved = svc._reserved_qty_by_sku(db, conn.company_id)
    items = []
    for m in rows:
        prod = m.product
        ecode_stock = svc.compute_available_stock(db, conn, m, reserved) if prod else None
        items.append({
            "id": m.id,
            "shop_id": m.shop_id,
            "uzum_product_id": m.uzum_product_id,
            "uzum_sku_id": m.uzum_sku_id,
            "uzum_product_title": m.uzum_product_title,
            "uzum_sku_title": m.uzum_sku_title,
            "uzum_barcode": m.uzum_barcode,
            "uzum_article": m.uzum_article,
            "uzum_preview_image": m.uzum_preview_image,
            "uzum_price": float(m.uzum_price) if m.uzum_price is not None else None,
            "uzum_stock_fbs": m.uzum_stock_fbs,
            "uzum_qty_missing": m.uzum_qty_missing or 0,
            "uzum_qty_defected": m.uzum_qty_defected or 0,
            "uzum_qty_photostudio": m.uzum_qty_photostudio or 0,
            "uzum_blocked": bool(m.uzum_blocked),
            "uzum_paid_storage_amount": float(m.uzum_paid_storage_amount or 0),
            "fbs_linked": m.fbs_linked,
            "dbs_linked": m.dbs_linked,
            "product_id": m.product_id,
            "variant_id": m.variant_id,
            "product_name": prod.name if prod else None,
            "product_sku": prod.sku if prod else None,
            "product_barcode": prod.barcode if prod else None,
            "product_sale_price": float(prod.sale_price) if prod and prod.sale_price is not None else None,
            "ecode_available_stock": ecode_stock,
            "sync_stock": m.sync_stock,
            "sync_price": m.sync_price,
            "last_stock_pushed": m.last_stock_pushed,
            "last_price_pushed": m.last_price_pushed,
            "last_synced_at": m.last_synced_at.isoformat() if m.last_synced_at else None,
        })
    return {"items": items, "total": total, "page": page, "page_size": page_size}


@router.patch("/sku-maps/{map_id}")
def update_sku_map(
    map_id: int,
    data: UzumSkuMapUpdateIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    m = (
        db.query(UzumMarketSkuMap)
        .filter(UzumMarketSkuMap.id == map_id, UzumMarketSkuMap.company_id == user.company_id)
        .first()
    )
    if not m:
        raise HTTPException(status_code=404, detail="SKU bog'lanishi topilmadi")

    fields = data.model_fields_set
    if "product_id" in fields:
        if data.product_id is not None:
            p = (
                db.query(Product)
                .filter(Product.id == data.product_id, Product.company_id == user.company_id, Product.is_deleted.is_(False))
                .first()
            )
            if not p:
                raise HTTPException(status_code=404, detail="Mahsulot topilmadi")
        m.product_id = data.product_id
    if "variant_id" in fields:
        m.variant_id = data.variant_id
    if data.sync_stock is not None:
        m.sync_stock = data.sync_stock
    if data.sync_price is not None:
        m.sync_price = data.sync_price

    db.commit()
    return {"ok": True, "id": m.id, "product_id": m.product_id}


@router.post("/connections/{conn_id}/push-stocks")
def push_stocks(
    conn_id: int,
    data: Optional[UzumPushStocksIn] = None,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.push_stocks(db, conn, sku_map_ids=(data.sku_map_ids if data else None))
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/connections/{conn_id}/push-prices")
def push_prices(
    conn_id: int,
    data: Optional[UzumPushPricesIn] = None,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.push_prices(db, conn, sku_map_ids=(data.sku_map_ids if data else None))
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/connections/{conn_id}/pull-orders")
def pull_orders(
    conn_id: int,
    data: Optional[UzumPullOrdersIn] = None,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.pull_orders(
            db,
            conn,
            status=(data.status if data else None),
            scheme=(data.scheme if data else None),
            days_back=(data.days_back if data else 7),
        )
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/orders")
def list_orders(
    conn_id: int,
    status: Optional[str] = None,
    page: int = Query(1, ge=1),
    page_size: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    q = db.query(UzumMarketOrder).filter(UzumMarketOrder.connection_id == conn.id)
    if status:
        q = q.filter(UzumMarketOrder.status == status)
    total = q.count()
    rows = q.order_by(UzumMarketOrder.id.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [
            {
                "id": o.id,
                "uzum_order_id": o.uzum_order_id,
                "shop_id": o.shop_id,
                "scheme": o.scheme,
                "status": o.status,
                "total_price": float(o.total_price or 0),
                "date_created": o.date_created.isoformat() if o.date_created else None,
                "accept_until": o.accept_until.isoformat() if o.accept_until else None,
                "deliver_until": o.deliver_until.isoformat() if o.deliver_until else None,
                "identifier_required": bool(getattr(o, "identifier_required", False)),
                "identifiers": o.identifiers_json or [],
                "items": o.items_json or [],
            }
            for o in rows
        ],
        "total": total,
        "page": page,
        "page_size": page_size,
    }


@router.post("/orders/{order_id}/confirm")
def confirm_order(
    order_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    row = (
        db.query(UzumMarketOrder)
        .filter(UzumMarketOrder.id == order_id, UzumMarketOrder.company_id == user.company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    conn = _conn_or_404(db, user, row.connection_id)
    try:
        updated = svc.confirm_order(db, conn, row)
        return {"ok": True, "status": updated.status}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/orders/{order_id}/cancel")
def cancel_order(
    order_id: int,
    reason: Optional[str] = Query(None, max_length=255),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    row = (
        db.query(UzumMarketOrder)
        .filter(UzumMarketOrder.id == order_id, UzumMarketOrder.company_id == user.company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    conn = _conn_or_404(db, user, row.connection_id)
    try:
        updated = svc.cancel_order(db, conn, row, reason=reason)
        return {"ok": True, "status": updated.status}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/logs")
def list_logs(
    conn_id: int,
    limit: int = Query(50, ge=1, le=200),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    rows = (
        db.query(UzumMarketSyncLog)
        .filter(UzumMarketSyncLog.connection_id == conn.id)
        .order_by(UzumMarketSyncLog.id.desc())
        .limit(limit)
        .all()
    )
    return {
        "items": [
            {
                "id": l.id,
                "action": l.action,
                "status": l.status,
                "request_id": l.request_id,
                "http_status": l.http_status,
                "items_count": l.items_count,
                "message": l.message,
                "created_at": l.created_at.isoformat() if l.created_at else None,
            }
            for l in rows
        ]
    }


@router.get("/products-search")
def search_company_products(
    q: str = Query("", max_length=100),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    query = db.query(Product).filter(
        Product.company_id == user.company_id,
        Product.is_deleted.is_(False),
    )
    if q.strip():
        like = f"%{q.strip()}%"
        query = query.filter(
            Product.name.ilike(like) | Product.sku.ilike(like) | Product.barcode.ilike(like)
        )
    rows = query.order_by(Product.id.desc()).limit(25).all()
    return {
        "items": [
            {
                "id": p.id,
                "name": p.name,
                "sku": p.sku,
                "barcode": p.barcode,
                "sale_price": float(p.sale_price or 0),
            }
            for p in rows
        ]
    }


# ─── 2-faza: Qadoqlash (Etiketka + DOP + Nakladnoy) ─────────────────────────


@router.get("/orders/{order_id}/label")
def download_order_label(
    order_id: int,
    size: str = Query("LARGE", pattern="^(LARGE|BIG)$"),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    row = (
        db.query(UzumMarketOrder)
        .filter(UzumMarketOrder.id == order_id, UzumMarketOrder.company_id == user.company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    conn = _conn_or_404(db, user, row.connection_id)
    try:
        pdf_bytes = svc.get_order_label_pdf(db, conn, row, size=size)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="uzum-label-{row.uzum_order_id}.pdf"'},
        )
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/connections/{conn_id}/dop-points")
def get_dop_points(
    conn_id: int,
    order_ids: List[int] = Body(..., embed=True),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return {"items": svc.list_drop_off_points(db, conn, order_ids)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/connections/{conn_id}/time-slots")
def get_dop_time_slots(
    conn_id: int,
    dop_uuid: str = Body(...),
    order_ids: List[int] = Body(...),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return {"items": svc.list_time_slots(db, conn, dop_uuid, order_ids)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/invoices")
def list_fbs_invoices(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    rows = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.connection_id == conn.id)
        .order_by(UzumMarketFbsInvoice.id.desc())
        .limit(50)
        .all()
    )
    return {
        "items": [
            {
                "id": inv.id,
                "uzum_invoice_id": inv.uzum_invoice_id,
                "invoice_number": inv.invoice_number,
                "status": inv.status,
                "drop_off_uuid": inv.drop_off_uuid,
                "drop_off_address": inv.drop_off_address,
                "time_from": inv.time_from,
                "time_to": inv.time_to,
                "auto_earlier_slot": bool(getattr(inv, "auto_earlier_slot", False)),
                "target_before": getattr(inv, "target_before", None),
                "slot_watch_status": getattr(inv, "slot_watch_status", None),
                "slot_moved_from": getattr(inv, "slot_moved_from", None),
                "slot_last_checked_at": inv.slot_last_checked_at.isoformat() if getattr(inv, "slot_last_checked_at", None) else None,
                "orders_count": inv.orders_count,
                "orders_accepted_count": inv.orders_accepted_count,
                "full_price": float(inv.full_price or 0),
                "accepted_price": float(inv.accepted_price or 0),
                "order_ids": inv.order_ids_json or [],
                "created_at": inv.created_at.isoformat() if inv.created_at else None,
            }
            for inv in rows
        ]
    }


@router.post("/connections/{conn_id}/invoices")
def create_fbs_invoice(
    conn_id: int,
    data: UzumCreateInvoiceIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        inv = svc.create_fbs_invoice(
            db,
            conn,
            data.uzum_order_ids,
            drop_off_uuid=data.drop_off_uuid,
            drop_off_address=data.drop_off_address,
            time_slot_uuid=data.time_slot_uuid,
            time_from=data.time_from,
            time_to=data.time_to,
        )
        return {
            "id": inv.id,
            "uzum_invoice_id": inv.uzum_invoice_id,
            "invoice_number": inv.invoice_number,
            "status": inv.status,
            "orders_count": inv.orders_count,
        }
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/invoices/{invoice_id}/print")
def download_invoice_pdf(
    invoice_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    conn = _conn_or_404(db, user, inv.connection_id)
    try:
        pdf_bytes = svc.print_fbs_invoice_pdf(db, conn, inv)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="uzum-invoice-{inv.invoice_number}.pdf"'},
        )
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



# ─── 2-faza: Vozvratlar (Qaytarishlar) ──────────────────────────────────────


@router.post("/connections/{conn_id}/sync-returns")
def sync_returns(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.sync_returns(db, conn)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/returns")
def list_returns(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    rows = (
        db.query(UzumMarketReturn)
        .filter(UzumMarketReturn.connection_id == conn.id)
        .order_by(UzumMarketReturn.id.desc())
        .limit(100)
        .all()
    )
    return {
        "items": [
            {
                "id": r.id,
                "uzum_return_id": r.uzum_return_id,
                "shop_id": r.shop_id,
                "external_number": r.external_number,
                "return_type": r.return_type,
                "status": r.status,
                "total_amount": r.total_amount,
                "date_created": r.date_created.isoformat() if r.date_created else None,
                "completed_date": r.completed_date.isoformat() if r.completed_date else None,
                "items": r.items_json or [],
                "restocked_at": r.restocked_at.isoformat() if r.restocked_at else None,
                "restocked_warehouse_id": r.restocked_warehouse_id,
            }
            for r in rows
        ]
    }


@router.post("/returns/{return_id}/restock")
def restock_return(
    return_id: int,
    data: Optional[UzumRestockReturnIn] = None,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    ret = (
        db.query(UzumMarketReturn)
        .filter(UzumMarketReturn.id == return_id, UzumMarketReturn.company_id == user.company_id)
        .first()
    )
    if not ret:
        raise HTTPException(status_code=404, detail="Vozvrat topilmadi")
    conn = _conn_or_404(db, user, ret.connection_id)
    try:
        return svc.restock_return_to_warehouse(
            db,
            conn,
            ret,
            user_id=user.id,
            warehouse_id=(data.warehouse_id if data else None),
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# ─── 2-faza: Moliya va P&L Analitika ────────────────────────────────────────


@router.post("/connections/{conn_id}/sync-finance")
def sync_finance(
    conn_id: int,
    data: Optional[UzumPullFinanceIn] = None,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.sync_finance(db, conn, days_back=(data.days_back if data else 30))
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/analytics")
def get_analytics(
    conn_id: int,
    days_back: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    return svc.compute_analytics_summary(db, conn, days_back=days_back)


# ─── 3-faza: FBO Nakladnoylari va Kartochka tayyorlovchi ────────────────────


@router.get("/connections/{conn_id}/fbo-invoices")
def list_fbo_invoices(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return {"items": svc.list_fbo_invoices(db, conn)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/fbo-invoices/{invoice_id}/products")
def get_fbo_invoice_products(
    conn_id: int,
    invoice_id: int,
    shop_id: int = Query(...),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return {"items": svc.get_fbo_invoice_products(db, conn, shop_id, invoice_id)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/products/{product_id}/card-prep")
def get_uzum_card_prep(
    product_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    try:
        return svc.prepare_uzum_card_payload(db, user.company_id, product_id)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


# ─── 4-faza: SKU QR/Stiker, Sverka, FBS hayot sikli, Markirovka, DBS ───────


@router.get("/connections/{conn_id}/barcode-types")
def list_barcode_types(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return {"items": svc.get_barcode_types(db, conn)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/connections/{conn_id}/print-barcodes")
def print_sku_barcodes(
    conn_id: int,
    data: UzumPrintSkuBarcodesIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        pdf_bytes = svc.print_sku_barcodes_pdf(
            db,
            conn,
            data.shop_id,
            [
                {
                    "sku_id": it.sku_id,
                    "amount": it.amount,
                    "barcode_type_id": it.barcode_type_id,
                }
                for it in data.items
            ],
        )
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="uzum-sku-barcodes-{data.shop_id}.pdf"'},
        )
    except (UzumApiError, ValueError) as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/connections/{conn_id}/sync-invoices")
def sync_fbs_invoices(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.sync_fbs_invoices(db, conn)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/invoices/{invoice_id}/closing-documents")
def download_fbs_closing_docs(
    invoice_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    conn = _conn_or_404(db, user, inv.connection_id)
    try:
        pdf_bytes = svc.print_fbs_closing_docs_pdf(db, conn, inv)
        return Response(
            content=pdf_bytes,
            media_type="application/pdf",
            headers={"Content-Disposition": f'inline; filename="uzum-act-{inv.invoice_number}.pdf"'},
        )
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/invoices/{invoice_id}/cancel")
def cancel_fbs_invoice(
    invoice_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    conn = _conn_or_404(db, user, inv.connection_id)
    try:
        updated = svc.cancel_fbs_invoice(db, conn, inv)
        return {"id": updated.id, "status": updated.status}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/invoices/{invoice_id}/time-slot")
def update_fbs_invoice_timeslot(
    invoice_id: int,
    data: UzumUpdateInvoiceTimeSlotIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    conn = _conn_or_404(db, user, inv.connection_id)
    try:
        updated = svc.update_fbs_invoice_timeslot(
            db,
            conn,
            inv,
            data.drop_off_uuid,
            time_slot_uuid=data.time_slot_uuid,
            time_from=data.time_from,
            time_to=data.time_to,
        )
        return {"id": updated.id, "status": updated.status, "time_from": updated.time_from, "time_to": updated.time_to}
    except (UzumApiError, ValueError) as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/invoices/{invoice_id}/auto-slot")
def toggle_fbs_invoice_auto_slot(
    invoice_id: int,
    data: UzumAutoSlotIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    inv.auto_earlier_slot = bool(data.enabled)
    inv.target_before = data.target_before.strip() if data.target_before else None
    inv.slot_watch_status = "hunting" if data.enabled else "paused"
    db.commit()
    db.refresh(inv)
    return {
        "id": inv.id,
        "auto_earlier_slot": inv.auto_earlier_slot,
        "slot_watch_status": inv.slot_watch_status,
        "target_before": inv.target_before,
    }


@router.post("/connections/{conn_id}/hunt-timeslots")
def run_auto_hunt_timeslots(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.hunt_earlier_timeslots_for_connection(db, conn)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/orders/{order_id}/identifier")
def bind_order_identifier(
    order_id: int,
    data: UzumBindIdentifiersIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    row = (
        db.query(UzumMarketOrder)
        .filter(UzumMarketOrder.id == order_id, UzumMarketOrder.company_id == user.company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    conn = _conn_or_404(db, user, row.connection_id)
    try:
        updated = svc.bind_order_identifiers(
            db,
            conn,
            row,
            [{"order_item_id": it.order_item_id, "values": it.values} for it in data.items],
        )
        return {"id": updated.id, "identifiers": updated.identifiers_json or []}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/orders/{order_id}/dbs/{action}")
def perform_dbs_action(
    order_id: int,
    action: str,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    row = (
        db.query(UzumMarketOrder)
        .filter(UzumMarketOrder.id == order_id, UzumMarketOrder.company_id == user.company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    conn = _conn_or_404(db, user, row.connection_id)
    try:
        updated = svc.dbs_order_action(db, conn, row, action)
        return {"id": updated.id, "status": updated.status}
    except (UzumApiError, ValueError) as e:
        raise HTTPException(status_code=400, detail=str(e))


@router.get("/connections/{conn_id}/discrepancies")
def get_discrepancies(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    return svc.compute_discrepancy_report(db, conn)


@router.get("/connections/{conn_id}/orders-count")
def get_orders_count(
    conn_id: int,
    status: Optional[str] = None,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.get_orders_count(db, conn, status=status)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/return-reasons")
def get_return_reasons(
    conn_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return {"items": svc.get_return_reasons(db, conn)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/invoices/{invoice_id}/orders")
def list_fbs_invoice_orders(
    invoice_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    conn = _conn_or_404(db, user, inv.connection_id)
    try:
        return {"items": svc.get_fbs_invoice_orders(db, conn, inv)}
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.post("/invoices/{invoice_id}/update-content")
def update_fbs_invoice_content(
    invoice_id: int,
    data: UzumUpdateInvoiceContentIn,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    inv = (
        db.query(UzumMarketFbsInvoice)
        .filter(UzumMarketFbsInvoice.id == invoice_id, UzumMarketFbsInvoice.company_id == user.company_id)
        .first()
    )
    if not inv:
        raise HTTPException(status_code=404, detail="Nakladnoy topilmadi")
    conn = _conn_or_404(db, user, inv.connection_id)
    try:
        return svc.update_fbs_invoice_content(db, conn, inv, data.seller_id, data.customer_order_id)
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/orders/{order_id}/detail")
def get_order_detail(
    order_id: int,
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    row = (
        db.query(UzumMarketOrder)
        .filter(UzumMarketOrder.id == order_id, UzumMarketOrder.company_id == user.company_id)
        .first()
    )
    if not row:
        raise HTTPException(status_code=404, detail="Buyurtma topilmadi")
    conn = _conn_or_404(db, user, row.connection_id)
    try:
        o = svc.refresh_order_detail(db, conn, row)
        return {
            "id": o.id,
            "uzum_order_id": o.uzum_order_id,
            "shop_id": o.shop_id,
            "scheme": o.scheme,
            "status": o.status,
            "total_price": float(o.total_price or 0),
            "date_created": o.date_created.isoformat() if o.date_created else None,
            "accept_until": o.accept_until.isoformat() if o.accept_until else None,
            "deliver_until": o.deliver_until.isoformat() if o.deliver_until else None,
            "identifier_required": bool(getattr(o, "identifier_required", False)),
            "identifiers": o.identifiers_json or [],
            "items": o.items_json or [],
            "raw_payload": o.raw_payload or {},
        }
    except UzumApiError as e:
        raise HTTPException(status_code=400, detail=str(e))



@router.get("/connections/{conn_id}/analytics/sku/{uzum_sku_id}")
def get_sku_analytics_detail(
    conn_id: int,
    uzum_sku_id: int,
    days_back: int = Query(30, ge=1, le=365),
    db: Session = Depends(get_db),
    user: User = Depends(_mgmt),
):
    conn = _conn_or_404(db, user, conn_id)
    try:
        return svc.get_sku_analytics_detail(db, conn, uzum_sku_id, days_back=days_back)
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))