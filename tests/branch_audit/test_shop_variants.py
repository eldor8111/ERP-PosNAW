"""Mijoz Mini App'i: o'lchamli tovar katalogda o'lchamlar bilan, buyurtma o'lcham bilan, sotuv shu o'lchamdan.

Ishga tushirish: python -m pytest tests/branch_audit/test_shop_variants.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.order import Order
from app.routers.telegram import _generate_shop_token
from app.services.shop_variants import order_size_suffix
from tests.branch_audit.test_mobile_variants import t  # noqa: F401  (fixture)

TOKEN = "777002:shop-sizes"


def _ctx(db, t):
    t["c"].tg_bot_token = TOKEN
    cust = Customer(name="Mijoz", company_id=t["c"].id, tg_chat_id="5151")
    db.add(cust)
    # o'lchamsiz "yetim" qoldiq katalogda hisobga olinmaydi
    db.add(StockLevel(product_id=t["p"].id, variant_id=None, warehouse_id=t["wh"].id, quantity=Decimal(50)))
    db.flush()
    return cust, {"u": "5151", "t": _generate_shop_token("5151", TOKEN)}


def test_catalog_returns_sizes_with_price_and_stock(client, db, t):
    _, auth = _ctx(db, t)
    r = client.get(f"/api/shop/{t['c'].id}/products", params=auth)
    assert r.status_code == 200, r.text
    row = next(x for x in r.json() if x["id"] == t["p"].id)
    assert [(v["name"], v["price"], v["available"]) for v in row["variants"]] == [("25 m", 120000.0, 10), ("27 m", 90000.0, 4)]
    assert row["available"] == 14 and row["price"] == 90000.0          # yig'indi va eng arzon o'lcham
    plain = next(x for x in r.json() if x["id"] == t["plain"].id)
    assert plain["variants"] is None and plain["available"] == 7


def test_order_requires_size_and_uses_size_price(client, db, t):
    cust, auth = _ctx(db, t)
    url = f"/api/shop/{t['c'].id}/order"
    r = client.post(url, params=auth, json={"items": [{"product_id": t["p"].id, "quantity": 1}]})
    assert r.status_code == 400 and "o'lchamni tanlang" in r.json()["detail"]
    r = client.post(url, params=auth, json={"items": [
        {"product_id": t["p"].id, "variant_id": t["v25"].id, "quantity": 2},
        {"product_id": t["plain"].id, "quantity": 1}]})
    assert r.status_code == 200, r.text
    orders = db.query(Order).filter(Order.id.in_(r.json()["order_ids"])).order_by(Order.id).all()
    assert [(o.variant_id, float(o.unit_price), float(o.total_amount)) for o in orders] == [
        (t["v25"].id, 120000.0, 240000.0), (None, 5000.0, 5000.0)]
    assert order_size_suffix(db, orders) == {orders[0].id: " · 25 m"}
    mine = client.get(f"/api/shop/{t['c'].id}/my-orders", params=auth).json()
    assert {"Linoleum 4.0 · 25 m", "Oddiy tovar"} <= {o["product_name"] for o in mine}


def test_out_of_stock_size_rejected_when_setting_off(client, db, t):
    _, auth = _ctx(db, t)
    t["c"].shop_allow_out_of_stock_orders = False
    db.flush()
    r = client.post(f"/api/shop/{t['c'].id}/order", params=auth,
                    json={"items": [{"product_id": t["p"].id, "variant_id": t["v27"].id, "quantity": 5}]})
    assert r.status_code == 400 and "4 m2 bor" in r.json()["detail"]   # o'lchamsiz 50 hisobga olinmaydi; m2 kasr birlik
