"""O'lchamli (variantli) tovar chekda o'lchami bilan chiqadi: GET /sales/{id}, /sales/{id}/receipt,
admin bot sotuv xabari, mijozga rasm chek.

Ishga tushirish: python -m pytest tests/branch_audit/test_variant_receipt_name.py -q -p no:cacheprovider
"""
from decimal import Decimal

from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.models.sale import PaymentType, Sale, SaleItem, SaleStatus
from app.models.user import UserRole


def _setup(db, mk):
    c, b, wh, cashier = mk.tenant(UserRole.cashier)
    paint = Product(name="OCKEAN KRASKA EMAL", sku="VR-1", barcode="VR-1", company_id=c.id,
                    cost_price=Decimal("50000"), sale_price=Decimal("80000"))
    bread = Product(name="Non oq", sku="VR-2", barcode="VR-2", company_id=c.id,
                    cost_price=Decimal("3000"), sale_price=Decimal("4000"))
    db.add_all([paint, bread])
    db.flush()
    # sayt variant nomini "Tovar (o'lcham)" ko'rinishida saqlaydi
    v3 = ProductVariant(product_id=paint.id, name="OCKEAN KRASKA EMAL (2.4 kg QIZIL )")
    v5 = ProductVariant(product_id=paint.id, name="5 kg")
    db.add_all([v3, v5])
    db.flush()
    s = Sale(number="S-VR-1", cashier_id=cashier.id, company_id=c.id, branch_id=b.id, warehouse_id=wh.id,
             total_amount=Decimal("264000"), paid_amount=Decimal("264000"), paid_cash=Decimal("264000"),
             payment_type=PaymentType.cash, status=SaleStatus.completed)
    db.add(s)
    db.flush()
    for p, v, price in ((paint, v3, 80000), (paint, v5, 180000), (bread, None, 4000)):
        db.add(SaleItem(sale_id=s.id, product_id=p.id, variant_id=v.id if v else None, warehouse_id=wh.id,
                        quantity=Decimal("1"), unit_price=Decimal(price), cost_price=p.cost_price,
                        discount=Decimal("0"), subtotal=Decimal(price), returned_quantity=Decimal("0")))
    db.flush()
    return c, cashier, s, v3


EXPECTED = ["OCKEAN KRASKA EMAL · 2.4 kg QIZIL", "OCKEAN KRASKA EMAL · 5 kg", "Non oq"]


def test_sale_detail_and_receipt_show_variant(client, db, mk):
    c, cashier, s, v3 = _setup(db, mk)
    api = client.login(cashier)
    d = api.get(f"/api/sales/{s.id}")
    assert d.status_code == 200, d.text
    items = sorted(d.json()["items"], key=lambda i: i["id"])
    assert [i["product_name"] for i in items] == EXPECTED
    assert items[0]["variant_id"] == v3.id and items[2]["variant_id"] is None

    r = api.get(f"/api/sales/{s.id}/receipt")
    assert r.status_code == 200, r.text
    assert [i["name"] for i in r.json()["items"]] == EXPECTED


def test_admin_bot_sale_text_shows_variant(db, mk):
    c, cashier, s, _ = _setup(db, mk)
    from app.admin_tg_bot.notifications import _shop_sale_text
    txt = _shop_sale_text(db, s, cashier, None, None)
    assert "OCKEAN KRASKA EMAL · 2.4 kg QIZIL" in txt and "OCKEAN KRASKA EMAL · 5 kg" in txt


def test_helper_labels():
    from app.services.sale_item_names import variant_label, with_variant
    assert variant_label("Linoleum", "Linoleum (25 m )") == "25 m"
    assert variant_label("Linoleum", "27 m") == "27 m"
    assert with_variant("Non", None) == "Non" and with_variant("Linoleum", "25 m") == "Linoleum · 25 m"
