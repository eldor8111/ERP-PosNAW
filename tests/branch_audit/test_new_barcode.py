"""Shtrix-kod bo'sh qoldirilsa server o'zi beradi (EAN-8, korxonada takrorlanmaydi); ilova uchun /products/new-barcode.

Avval bo'sh "" saqlanar va ikkinchi shunday tovar "Shtrix kod '' allaqachon mavjud" xatosini berardi.

Ishga tushirish: python -m pytest tests/branch_audit/test_new_barcode.py -q -p no:cacheprovider -p no:xdist
"""
from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.models.user import UserRole
from app.services.barcodes import ean8


def _valid(code):
    return len(code) == 8 and code.isdigit() and ean8(code[:7]) == code


def test_empty_barcode_gets_unique_ean8(client, db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cl = client.login(admin)
    codes = []
    for i in range(2):
        r = cl.post("/api/products/", json={"name": f"Kodsiz tovar {i}", "barcode": "", "sale_price": 1000, "cost_price": 500})
        assert r.status_code in (200, 201), r.text
        codes.append(db.get(Product, r.json()["id"]).barcode)
    assert all(_valid(x) for x in codes) and codes[0] != codes[1]


def test_new_barcode_endpoint_and_sizes(client, db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cl = client.login(admin)
    r = cl.get("/api/products/new-barcode", params={"count": 3})
    assert r.status_code == 200, r.text
    got = r.json()["barcodes"]
    assert len(set(got)) == 3 and all(_valid(x) for x in got) and r.json()["barcode"] == got[0]
    r = cl.post("/api/products/", json={
        "name": "Bo'yoq", "barcode": "", "sale_price": 50000, "cost_price": 30000, "product_type": "variant",
        "initial_warehouse_id": wh.id,
        "variants": [{"size": "0,8 kg", "sale_price": 50000, "quantity": 5},
                     {"size": "2,5 kg", "sale_price": 140000, "barcode": "", "quantity": 2}]})
    assert r.status_code in (200, 201), r.text
    p = db.get(Product, r.json()["id"])
    vs = db.query(ProductVariant).filter(ProductVariant.product_id == p.id).order_by(ProductVariant.id).all()
    assert p.product_type == "parent" and len(vs) == 2
    assert len({p.barcode, vs[0].barcode, vs[1].barcode}) == 3 and all(_valid(v.barcode) for v in vs)
