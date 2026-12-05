"""O'lchamli tovar ombor amallarida faqat o'lcham bo'yicha: o'lchamsiz kirim/revizya/tuzatish/chiqim/transfer 400.

Avval ilova (revizya, kirim) o'lcham yubormasdi: qoldiq tovarga (variant_id NULL) yozilar, sotuvda o'lchamlar 0
ko'rinardi. Tezkor tuzatish (saytdagi "Tanlangan mahsulotlar qoldig'ini tahrirlash") har o'lchamni alohida yozadi.

Ishga tushirish: python -m pytest tests/branch_audit/test_variant_stock_ops.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

from app.models.inventory import StockLevel
from tests.branch_audit.test_mobile_variants import t  # noqa: F401  (fixture)


def _qty(db, p, wh, vid):
    db.expire_all()
    r = db.query(StockLevel).filter(StockLevel.product_id == p.id, StockLevel.warehouse_id == wh.id,
                                    StockLevel.variant_id.is_(None) if vid is None else StockLevel.variant_id == vid).first()
    return r.quantity if r else Decimal(0)


def test_sized_product_without_size_rejected(client, db, t):
    cl = client.login(t["admin"])
    p, wh = t["p"], t["wh"]
    bad = [
        ("/api/inventory/receive", {"warehouse_id": wh.id, "items": [{"product_id": p.id, "quantity": 5}]}),
        ("/api/inventory/adjust", {"product_id": p.id, "warehouse_id": wh.id, "new_quantity": 3, "reason": "sanoq"}),
        ("/api/inventory-counts/quick", {"warehouse_id": wh.id, "items": [{"product_id": p.id, "counted_qty": 12}]}),
        ("/api/inventory/chiqims", {"warehouse_id": wh.id, "items": [{"product_id": p.id, "quantity": 1, "type": "brak"}]}),
    ]
    for url, body in bad:
        r = cl.post(url, json=body)
        assert r.status_code == 400, (url, r.text)
        assert "o'lchamni tanlang" in r.json()["detail"], url
    assert _qty(db, p, wh, None) == 0                         # o'lchamsiz "yetim" qoldiq paydo bo'lmadi
    # o'lchamsiz oddiy tovar avvalgidek
    r = cl.post("/api/inventory-counts/quick", json={"warehouse_id": wh.id,
                                                    "items": [{"product_id": t["plain"].id, "counted_qty": 9}]})
    assert r.status_code == 200, r.text
    assert _qty(db, t["plain"], wh, None) == 9


def test_quick_count_per_size_and_receive_per_size(client, db, t):
    cl = client.login(t["admin"])
    p, wh, v25, v27 = t["p"], t["wh"], t["v25"], t["v27"]
    r = cl.post("/api/inventory-counts/quick", json={"warehouse_id": wh.id, "note": "Sanoq", "items": [
        {"product_id": p.id, "variant_id": v25.id, "counted_qty": 12},
        {"product_id": p.id, "variant_id": v27.id, "counted_qty": 0},
    ]})
    assert r.status_code == 200, r.text
    assert (_qty(db, p, wh, v25.id), _qty(db, p, wh, v27.id)) == (12, 0)
    r = cl.post("/api/inventory/receive", json={"warehouse_id": wh.id, "items": [
        {"product_id": p.id, "variant_id": v27.id, "quantity": 5}]})
    assert r.status_code == 200, r.text
    assert _qty(db, p, wh, v27.id) == 5
    row = next(x for x in cl.get("/api/products/pos-list", params={"limit": 50}).json() if x["id"] == p.id)
    assert [v["stock"] for v in row["variants"]] == [12.0, 5.0]
    assert row["stock_quantity"] == 17.0                       # tovar umumiy qoldig'i = o'lchamlar yig'indisi
