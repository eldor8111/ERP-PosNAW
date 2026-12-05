"""Revizya tezligi: qatorlarni saqlash va yakunlashda har qator uchun alohida so'rov yo'q.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_perf_inventory.py -q -p no:cacheprovider
"""
import itertools
import re
from contextlib import contextmanager
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import event

from app.models.inventory import StockLevel
from app.models.inventory_count import InventoryCountItem
from app.models.product import Product, ProductConversion
from app.models.product_variant import ProductVariant
from app.models.user import UserRole
from app.schemas.inventory_count import CountCreate, CountItemUpdate
from app.services.inventory_count_service import (
    create_inventory_count, finalize_inventory_count, start_inventory_count, update_count_items,
)

D = Decimal
_seq = itertools.count(1)


@contextmanager
def count_sql(db):
    stmts = []
    conn = db.get_bind()

    def _hook(conn_, cursor, statement, parameters, context, executemany):
        stmts.append(statement)

    event.listen(conn, "before_cursor_execute", _hook)
    try:
        yield stmts
    finally:
        event.remove(conn, "before_cursor_execute", _hook)


def _product_selects(stmts):
    return [s for s in stmts if s.lstrip().upper().startswith("SELECT") and re.search(r"\bFROM products\b", s)]


def _product(db, company, **kw):
    n = next(_seq)
    p = Product(name=f"PI {n}", sku=f"PI-{n}", barcode=f"PIB-{n}", company_id=company.id,
                cost_price=D("500"), sale_price=D("1000"), **kw)
    db.add(p)
    db.flush()
    return p


def _stock(db, product, warehouse, qty, variant=None):
    db.add(StockLevel(product_id=product.id, warehouse_id=warehouse.id, quantity=D(qty),
                      variant_id=variant.id if variant else None))
    db.flush()


@pytest.fixture
def w(db, mk):
    ca, ba, wha, admin = mk.tenant(UserRole.admin)
    cb, bb, whb, admin_b = mk.tenant(UserRole.admin)
    return dict(ca=ca, wha=wha, admin=admin, cb=cb)


def _open_count(db, w, n):
    prods = [_product(db, w["ca"]) for _ in range(n)]
    for p in prods:
        _stock(db, p, w["wha"], 5)
    count = create_inventory_count(db, CountCreate(warehouse_id=w["wha"].id), w["admin"].id, w["ca"].id)
    start_inventory_count(db, count.id, w["ca"].id)
    return count, prods


def test_update_items_query_count_does_not_grow_with_rows(db, w):
    count, prods = _open_count(db, w, 25)
    rows = [CountItemUpdate(product_id=p.id, counted_qty=D("5")) for p in prods]
    with count_sql(db) as stmts:
        update_count_items(db, count.id, rows, w["admin"].id, w["ca"].id)
    assert len(_product_selects(stmts)) <= 3, len(_product_selects(stmts))
    saved = db.query(InventoryCountItem).filter(InventoryCountItem.count_id == count.id,
                                                InventoryCountItem.counted_qty.isnot(None)).count()
    assert saved == 25


def test_update_items_rejects_foreign_product_and_variant(db, w):
    count, prods = _open_count(db, w, 2)
    foreign = _product(db, w["cb"])
    with pytest.raises(HTTPException) as e:
        update_count_items(db, count.id, [CountItemUpdate(product_id=prods[0].id, counted_qty=D("1")),
                                          CountItemUpdate(product_id=foreign.id, counted_qty=D("1"))],
                           w["admin"].id, w["ca"].id)
    assert e.value.status_code == 404 and str(foreign.id) in e.value.detail

    other_v = ProductVariant(product_id=prods[1].id, name="X", sku=f"PIV-{next(_seq)}")
    db.add(other_v)
    db.flush()
    with pytest.raises(HTTPException) as e:   # variant boshqa tovarniki
        update_count_items(db, count.id, [CountItemUpdate(product_id=prods[0].id, variant_id=other_v.id,
                                                          counted_qty=D("1"))], w["admin"].id, w["ca"].id)
    assert e.value.status_code == 404


def test_finalize_query_count_flat_and_composite_skipped(db, w):
    count, prods = _open_count(db, w, 20)
    sell = _product(db, w["ca"], product_type="sell")
    conv_target = _product(db, w["ca"])
    db.add(ProductConversion(source_product_id=prods[0].id, sell_product_id=conv_target.id, ratio=D("1")))
    _stock(db, sell, w["wha"], 5)
    _stock(db, conv_target, w["wha"], 5)
    db.flush()
    rows = [CountItemUpdate(product_id=p.id, counted_qty=D("5")) for p in prods]
    rows[0].counted_qty = D("2")          # bitta farq
    rows += [CountItemUpdate(product_id=conv_target.id, counted_qty=D("1"))]
    update_count_items(db, count.id, rows, w["admin"].id, w["ca"].id)
    with count_sql(db) as stmts:
        finalize_inventory_count(db, count.id, w["admin"].id, w["ca"].id)
    db.flush()
    assert len(_product_selects(stmts)) <= 2, len(_product_selects(stmts))
    qty = lambda p: db.query(StockLevel).filter(StockLevel.product_id == p.id,  # noqa: E731
                                                StockLevel.warehouse_id == w["wha"].id).one().quantity
    assert qty(prods[0]) == D("2")
    assert qty(prods[1]) == D("5")
    assert qty(conv_target) == D("5")      # konversiya natijasi revizya qilinmaydi


# ── Tezkor tuzatish bitta atomar so'rovda (telefonda internet uzilsa ochiq revizya qolmasin) ──

def test_quick_count_one_request_adjusts_stock(client, db, w):
    from app.models.inventory_count import InventoryCount, CountStatus
    p = _product(db, w["ca"])
    other = _product(db, w["ca"])
    _stock(db, p, w["wha"], 81)
    _stock(db, other, w["wha"], 4)
    api = client.login(w["admin"])
    body = {"warehouse_id": w["wha"].id, "note": "Tezkor", "items": [{"product_id": p.id, "counted_qty": 82}]}
    r = api.post("/api/inventory-counts/quick", json=body)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "completed" and r.json()["item_count"] == 1
    db.expire_all()
    q = lambda x: db.query(StockLevel).filter(StockLevel.product_id == x.id,  # noqa: E731
                                              StockLevel.warehouse_id == w["wha"].id).one().quantity
    assert q(p) == D("82") and q(other) == D("4")
    # ketma-ket ikkinchi tuzatish ham o'tadi (ochiq revizya qolmagan)
    body["items"][0]["counted_qty"] = 80
    assert api.post("/api/inventory-counts/quick", json=body).status_code == 200
    db.expire_all()
    assert q(p) == D("80")
    assert db.query(InventoryCount).filter(InventoryCount.warehouse_id == w["wha"].id,
                                           InventoryCount.status != CountStatus.completed).count() == 0


def test_quick_count_failure_leaves_no_open_count(client, db, w):
    from app.models.inventory_count import InventoryCount
    foreign = _product(db, w["cb"])
    api = client.login(w["admin"])
    r = api.post("/api/inventory-counts/quick", json={"warehouse_id": w["wha"].id,
                                                      "items": [{"product_id": foreign.id, "counted_qty": 1}]})
    assert r.status_code == 404
    db.expire_all()
    assert db.query(InventoryCount).filter(InventoryCount.warehouse_id == w["wha"].id).count() == 0
    assert api.post("/api/inventory-counts/quick", json={"warehouse_id": w["wha"].id, "items": []}).status_code == 422


def test_quick_count_drops_abandoned_draft_but_not_fresh_one(client, db, w):
    """Eski 4 qadamli oqim (internet uzilgan) qoldirgan qoralama tezkor tuzatishni abadiy bloklamasin."""
    from datetime import datetime, timedelta
    from app.models.inventory_count import InventoryCount, CountStatus
    p = _product(db, w["ca"])
    _stock(db, p, w["wha"], 81)
    api = client.login(w["admin"])
    body = {"warehouse_id": w["wha"].id, "items": [{"product_id": p.id, "counted_qty": 82}]}

    fresh = create_inventory_count(db, CountCreate(warehouse_id=w["wha"].id), w["admin"].id, w["ca"].id)
    db.flush()
    assert api.post("/api/inventory-counts/quick", json=body).status_code == 409   # yangi qoralamaga tegilmaydi

    fresh.created_at = datetime.utcnow() - timedelta(hours=20)                     # tashlandiq
    old_number = fresh.number
    db.flush()
    r = api.post("/api/inventory-counts/quick", json=body)
    assert r.status_code == 200, r.text
    db.expire_all()
    rows = db.query(InventoryCount).filter(InventoryCount.warehouse_id == w["wha"].id).all()
    assert [c.status for c in rows] == [CountStatus.completed] and rows[0].number != old_number
    assert db.query(StockLevel).filter(StockLevel.product_id == p.id).one().quantity == D("82")


def test_quick_count_keeps_started_or_counted_draft(client, db, w):
    from datetime import datetime, timedelta
    p = _product(db, w["ca"])
    _stock(db, p, w["wha"], 5)
    c = create_inventory_count(db, CountCreate(warehouse_id=w["wha"].id), w["admin"].id, w["ca"].id)
    start_inventory_count(db, c.id, w["ca"].id)                                     # boshlangan revizya
    c.created_at = datetime.utcnow() - timedelta(days=2)
    db.flush()
    r = client.login(w["admin"]).post("/api/inventory-counts/quick", json={
        "warehouse_id": w["wha"].id, "items": [{"product_id": p.id, "counted_qty": 1}]})
    assert r.status_code == 409
