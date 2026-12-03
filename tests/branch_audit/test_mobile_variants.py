"""Do'kon ilovasi: o'lchamli tovarlar (variantlar) — linoleum 25 m / 27 m, bo'yoq 0,8 kg / 2,5 kg.

pos-list variantlarni (nomi, narxi, qoldig'i, shtrix-kodi) qaytaradi, variant shtrix-kodi bo'yicha qidiruv
tovarni topadi (scanned_variant_id), kassir variantni o'z narxida sotadi va qoldiq aynan shu variantdan ayriladi.

Ishga tushirish: python -m pytest tests/branch_audit/test_mobile_variants.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

import pytest

from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.models.user import UserRole
from tests.branch_audit.test_T0_29 import _wallet


@pytest.fixture
def t(db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b, permissions={"sales": {"change_price": False}})
    _wallet(db, c, b, 0)
    p = Product(name="Linoleum 4.0", sku="LIN40", barcode="LIN40", company_id=c.id, cost_price=Decimal("1"),
                sale_price=Decimal("90000"), product_type="parent", unit="m2",
                image_url="/static/uploads/products/lin.jpg")
    plain = Product(name="Oddiy tovar", sku="ODD", barcode="ODD1", company_id=c.id, cost_price=Decimal("1"),
                    sale_price=Decimal("5000"))
    db.add_all([p, plain])
    db.flush()
    # sayt shunday saqlaydi: "Tovar (o'lcham rang)"
    v25 = ProductVariant(product_id=p.id, name="Linoleum 4.0 (25 m )", sku="LIN40-1", barcode="2000000000251",
                         sale_price=Decimal("120000"), cost_price=Decimal("1"))
    v27 = ProductVariant(product_id=p.id, name="Linoleum 4.0 (27 m )", sku="LIN40-2", barcode="2000000000275",
                         sale_price=None, cost_price=Decimal("1"))
    db.add_all([v25, v27])
    db.flush()
    db.add_all([StockLevel(product_id=p.id, variant_id=v25.id, warehouse_id=wh.id, quantity=Decimal(10)),
                StockLevel(product_id=p.id, variant_id=v27.id, warehouse_id=wh.id, quantity=Decimal(4)),
                StockLevel(product_id=plain.id, warehouse_id=wh.id, quantity=Decimal(7))])
    db.flush()
    return dict(c=c, wh=wh, admin=admin, cashier=cashier, p=p, plain=plain, v25=v25, v27=v27)


def _row(rows, pid):
    return next(r for r in rows if r["id"] == pid)


def test_pos_list_returns_variants_with_price_stock_and_image(client, db, t):
    r = client.login(t["cashier"]).get("/api/products/pos-list", params={"limit": 50})
    assert r.status_code == 200, r.text
    row = _row(r.json(), t["p"].id)
    assert row["image_url"] == "/static/uploads/products/lin.jpg"
    assert [(v["name"], v["sale_price"], v["stock"], v["barcode"]) for v in row["variants"]] == [
        ("25 m", 120000.0, 10.0, "2000000000251"),
        ("27 m", 90000.0, 4.0, "2000000000275"),          # variant narxi yo'q -> tovar narxi
    ]
    assert "variants" not in _row(r.json(), t["plain"].id)   # variantsiz tovar javobi o'zgarmaydi


def test_search_by_variant_barcode_marks_scanned_variant(client, db, t):
    r = client.login(t["cashier"]).get("/api/products/pos-list", params={"search": "2000000000275"})
    assert r.status_code == 200, r.text
    rows = r.json()
    assert [x["id"] for x in rows] == [t["p"].id]
    assert rows[0]["scanned_variant_id"] == t["v27"].id


def test_cashier_sells_variant_at_its_price_and_stock_from_variant(client, db, t):
    body = {"items": [{"product_id": t["p"].id, "variant_id": t["v25"].id, "quantity": 2, "unit_price": 120000,
                       "discount": 0, "warehouse_id": t["wh"].id}],
            "payment_type": "cash", "paid_amount": 240000, "paid_cash": 240000, "paid_card": 0, "paid_click": 0,
            "paid_payme": 0, "payments": [{"type": "cash", "amount": 240000}], "discount_amount": 0}
    r = client.login(t["cashier"]).post("/api/sales/", json=body)
    assert r.status_code == 200, r.text
    assert float(r.json()["total_amount"]) == pytest.approx(240000)
    db.expire_all()
    left = {s.variant_id: float(s.quantity) for s in db.query(StockLevel).filter_by(product_id=t["p"].id)}
    assert left == {t["v25"].id: 8.0, t["v27"].id: 4.0}


def test_simple_product_converted_to_variants_keeps_stock(client, db, t):
    """Oddiy qo'shilgan tovarni o'chirmasdan variantliga o'tkazish: o'lchamlar saqlanadi, qoldiq birinchi o'lchamga."""
    from app.models.batch import Batch
    p = t["plain"]
    db.add(Batch(product_id=p.id, warehouse_id=t["wh"].id, lot_number="old", initial_quantity=Decimal(7),
                 quantity=Decimal(7), purchase_price=Decimal(1), company_id=t["c"].id))
    db.flush()
    r = client.login(t["admin"]).put(f"/api/products/{p.id}", json={
        "product_type": "variant",
        "variants": [{"size": "25 m", "sale_price": 6000, "sku": "ODD-25", "barcode": "2000000000301"},
                     {"size": "27 m", "sale_price": 6500, "sku": "ODD-27", "barcode": "2000000000302"}],
    })
    assert r.status_code == 200, r.text
    db.expire_all()
    assert db.get(Product, p.id).product_type == "parent"
    vs = db.query(ProductVariant).filter_by(product_id=p.id).order_by(ProductVariant.id).all()
    assert [v.name for v in vs] == ["Oddiy tovar (25 m )", "Oddiy tovar (27 m )"]
    levels = db.query(StockLevel).filter_by(product_id=p.id).all()
    assert [(s.variant_id, float(s.quantity)) for s in levels] == [(vs[0].id, 7.0)]      # yetim qoldiq yo'q
    assert db.query(Batch).filter_by(product_id=p.id, variant_id=None).count() == 0

    rows = client.login(t["cashier"]).get("/api/products/pos-list", params={"search": "Oddiy"}).json()
    row = _row(rows, p.id)
    assert [(v["name"], v["sale_price"], v["stock"]) for v in row["variants"]] == [("25 m", 6000.0, 7.0), ("27 m", 6500.0, 0.0)]

    # Keyingi tahrirda qoldiq qayta ko'chmaydi, yangi o'lcham qo'shiladi
    r = client.login(t["admin"]).put(f"/api/products/{p.id}", json={
        "product_type": "parent",
        "variants": [{"id": vs[0].id, "size": "25 m", "sale_price": 6000, "sku": "ODD-25", "barcode": "2000000000301"},
                     {"id": vs[1].id, "size": "27 m", "sale_price": 6500, "sku": "ODD-27", "barcode": "2000000000302"},
                     {"size": "30 m", "sale_price": 7000, "sku": "ODD-30", "barcode": "2000000000303"}],
    })
    assert r.status_code == 200, r.text
    db.expire_all()
    assert db.query(ProductVariant).filter_by(product_id=p.id).count() == 3
    assert [(s.variant_id, float(s.quantity)) for s in db.query(StockLevel).filter_by(product_id=p.id)] == [(vs[0].id, 7.0)]


def test_web_edit_form_gets_sizes_and_resave_keeps_variants(client, db, t):
    """Saytdagi tahrirlash: tovar ochilganda o'lcham/rang keladi, forma qaytarganini saqlash o'lchamlarni o'chirmaydi."""
    cl = client.login(t["admin"])
    r = cl.post("/api/products", json={
        "name": "Plintus", "sku": "PL-1", "barcode": "2000000000401", "cost_price": 1, "sale_price": 18000,
        "product_type": "variant", "initial_warehouse_id": t["wh"].id,
        "variants": [{"color": "Oq", "sale_price": 18000, "quantity": 5, "sku": "PL-1-1", "barcode": "2000000000402"},
                     {"size": "3 m", "color": "Kulrang", "sale_price": 19000, "quantity": 0, "sku": "PL-1-2", "barcode": "2000000000403"}],
    })
    assert r.status_code in (200, 201), r.text
    pid = r.json()["id"]
    full = cl.get(f"/api/products/{pid}").json()
    got = sorted((v["color"], v["size"], float(v["sale_price"])) for v in full["variants"])
    assert got == [("Kulrang", "3 m", 19000.0), ("Oq", None, 18000.0)]
    # forma (fillFormFromProduct) shu ma'lumotni qaytarib yuboradi
    payload = [{"id": v["id"], "size": v["size"] or "", "color": v["color"] or "", "sku": v["sku"], "barcode": v["barcode"],
                "sale_price": v["sale_price"], "cost_price": v["cost_price"], "wholesale_price": v["wholesale_price"]}
               for v in full["variants"]]
    r = cl.put(f"/api/products/{pid}", json={"product_type": full["product_type"], "variants": payload})
    assert r.status_code == 200, r.text
    db.expire_all()
    assert db.query(ProductVariant).filter_by(product_id=pid).count() == 2


def test_product_detail_shows_stock_per_size_and_warehouse_rows_named(client, db, t):
    full = client.login(t["admin"]).get(f"/api/products/{t['p'].id}").json()
    assert {v["id"]: float(v["stock_quantity"]) for v in full["variants"]} == {t["v25"].id: 10.0, t["v27"].id: 4.0}
    rows = [(w["warehouse_name"], w["variant_id"], float(w["quantity"])) for w in full["warehouse_stocks"]]
    assert rows == [(t["wh"].name, t["v25"].id, 10.0), (t["wh"].name, t["v27"].id, 4.0)]
    assert [w["variant_name"] for w in full["warehouse_stocks"]] == ["Linoleum 4.0 (25 m )", "Linoleum 4.0 (27 m )"]


def test_edit_form_size_quantity_adjusts_stock_with_movement(client, db, t):
    """Tovar oynasidagi o'lcham "Qoldiq" maydoni: o'zgarsa qoldiqni tuzatish (StockMovement) yoziladi."""
    from app.models.inventory import StockMovement
    full = client.login(t["admin"]).get(f"/api/products/{t['p'].id}").json()
    base = [{"id": v["id"], "size": "25 m" if v["id"] == t["v25"].id else "27 m", "sku": v["sku"], "barcode": v["barcode"],
             "sale_price": v["sale_price"]} for v in full["variants"]]
    before = db.query(StockMovement).filter_by(product_id=t["p"].id).count()
    # 25 m: 10 -> 12, 27 m o'zgarmaydi (4)
    payload = [dict(b, quantity=12 if b["id"] == t["v25"].id else 4) for b in base]
    r = client.login(t["admin"]).put(f"/api/products/{t['p'].id}", json={"product_type": "parent", "variants": payload})
    assert r.status_code == 200, r.text
    db.expire_all()
    left = {s.variant_id: float(s.quantity) for s in db.query(StockLevel).filter_by(product_id=t["p"].id)}
    assert left == {t["v25"].id: 12.0, t["v27"].id: 4.0}
    moves = db.query(StockMovement).filter_by(product_id=t["p"].id).all()
    assert len(moves) == before + 1 and moves[-1].variant_id == t["v25"].id
    # manfiy qoldiq rad etiladi
    payload = [dict(b, quantity=-1 if b["id"] == t["v25"].id else None) for b in base]
    r = client.login(t["admin"]).put(f"/api/products/{t['p'].id}", json={"product_type": "parent", "variants": payload})
    assert r.status_code == 400


def test_shared_or_main_barcode_calls_product_without_variant(client, db, t):
    """Asosiy shtrix-kod yoki bir nechta o'lchamda bir xil kod: tovar topiladi, o'lcham tanlanadi (scanned yo'q)."""
    t["v27"].barcode = t["v25"].barcode     # ikki o'lchamda bir xil kod
    db.flush()
    cl = client.login(t["cashier"])
    rows = cl.get("/api/products/pos-list", params={"search": t["v25"].barcode}).json()
    assert [r["id"] for r in rows] == [t["p"].id] and "scanned_variant_id" not in rows[0]
    assert len(rows[0]["variants"]) == 2
    rows = cl.get("/api/products/pos-list", params={"search": "LIN40"}).json()   # asosiy shtrix-kod
    assert rows[0]["id"] == t["p"].id and "scanned_variant_id" not in rows[0]


def test_variant_image_saved_listed_and_editable(client, db, t):
    cl = client.login(t["admin"])
    r = cl.post("/api/products", json={
        "name": "Bo'yoq", "sku": "BY-1", "barcode": "2000000000501", "cost_price": 1, "sale_price": 30000,
        "product_type": "variant", "image_url": "/static/uploads/products/main.png",
        "variants": [{"size": "0,8 kg", "sale_price": 30000, "sku": "BY-1-1", "barcode": "2000000000502",
                      "image_url": "/static/uploads/products/small.png"},
                     {"size": "2,5 kg", "sale_price": 80000, "sku": "BY-1-2", "barcode": "2000000000503"}],
    })
    assert r.status_code in (200, 201), r.text
    pid = r.json()["id"]
    row = _row(client.login(t["cashier"]).get("/api/products/pos-list", params={"search": "BY-1"}).json(), pid)
    assert row["image_url"] == "/static/uploads/products/main.png"
    assert [(v["name"], v["image_url"]) for v in row["variants"]] == [("0,8 kg", "/static/uploads/products/small.png"), ("2,5 kg", None)]
    cl = client.login(t["admin"])
    full = cl.get(f"/api/products/{pid}").json()
    assert [v["image_url"] for v in full["variants"]] == ["/static/uploads/products/small.png", None]
    # tahrirlash: birinchisidan rasm olib tashlanadi, ikkinchisiga qo'yiladi; image_url yuborilmasa o'zgarmaydi
    vs = full["variants"]
    payload = [{"id": vs[0]["id"], "size": "0,8 kg", "sku": vs[0]["sku"], "barcode": vs[0]["barcode"], "image_url": ""},
               {"id": vs[1]["id"], "size": "2,5 kg", "sku": vs[1]["sku"], "barcode": vs[1]["barcode"], "image_url": "/static/uploads/products/big.png"}]
    assert cl.put(f"/api/products/{pid}", json={"product_type": "parent", "variants": payload}).status_code == 200
    db.expire_all()
    assert [v.image_url for v in db.query(ProductVariant).filter_by(product_id=pid).order_by(ProductVariant.id)] == [None, "/static/uploads/products/big.png"]
    payload = [{k: v for k, v in x.items() if k != "image_url"} for x in payload]
    assert cl.put(f"/api/products/{pid}", json={"product_type": "parent", "variants": payload}).status_code == 200
    db.expire_all()
    assert [v.image_url for v in db.query(ProductVariant).filter_by(product_id=pid).order_by(ProductVariant.id)] == [None, "/static/uploads/products/big.png"]
