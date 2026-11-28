"""R8.2 — Restoran yetkazish va olib ketish (Telegram Mini App).

Qamrov: Mini App ma'lumoti va restoran menyusi (stop-list), olib ketish buyurtmasi -> qabul -> tayyor -> to'lov,
yetkazish zonalari (radius, poligon, eng kam buyurtma, bepul chegarasi, hududdan tashqari, joylashuvsiz),
kuryer biriktirish va kuryer boti (rest-{id}), yetkazish haqi Sale va fiskal savatda, avtomatik oshxonaga yuborish,
sozlamalar, bekor qilish xabari, oflayn bootstrap'dan chiqarilishi, ruxsatlar, do'kon korxonasi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R8_2.py -q -p no:cacheprovider
"""
import hashlib
import hmac
from decimal import Decimal as D

import pytest

from app.models.courier import Courier
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.restaurant_order import KitchenTicket, RestaurantOrder
from app.models.sale import SaleItem
from app.models.user import UserRole
from app.services import restaurant_delivery as dlv
from app.services import restaurant_orders as svc
from tests.branch_audit.test_R5 import RP

BOT = "123456:TEST-BOT"
CBOT = "654321:COURIER-BOT"
CHAT = "777000111"
D_API = "/api/restaurant/delivery"
O = "/api/restaurant/orders"
CENTER = (41.311, 69.279)


@pytest.fixture(autouse=True)
def _sent(monkeypatch):
    svc._PIN_FAILS.clear()
    box = []
    monkeypatch.setattr(dlv, "_send", lambda token, chat, text: box.append((token, chat, text)))
    yield box


@pytest.fixture
def rp(db, mk):
    r = RP(db, mk)
    r.c.tg_bot_token = BOT
    r.c.courier_bot_token = CBOT
    r.cust = Customer(company_id=r.c.id, name="Ali Valiyev", phone="998901112233", tg_chat_id=CHAT, is_active=True)
    db.add(r.cust)
    db.flush()
    return r


def _tok(chat=CHAT, bot=BOT):
    return hmac.new(bot.encode(), chat.encode(), hashlib.sha256).hexdigest()[:24]


def _shop(rp):
    return f"/api/shop/{rp.c.id}", {"u": CHAT, "t": _tok()}


def _order(client, rp, **kw):
    base, auth = _shop(rp)
    body = {"order_type": "takeaway", "items": [{"product_id": rp.osh.id, "quantity": 2},
                                                {"product_id": rp.cola.id, "quantity": 1}], "pay_method": "cash"}
    body.update(kw)
    return client.post(f"{base}/restaurant/order", params=auth, json=body)


def _zone(cl, rp, **kw):
    body = {"branch_id": rp.b.id, "name": "Markaz", "kind": "radius", "center_lat": CENTER[0],
            "center_lng": CENTER[1], "radius_km": 3, "fee": 15000, "min_order": 50000, "free_from": 200000}
    body.update(kw)
    r = cl.post(f"{D_API}/zones", json=body)
    assert r.status_code == 201, r.text
    return r.json()


# ───────────────────────── Mini App ─────────────────────────

def test_info_and_menu(rp, client, db):
    base, auth = _shop(rp)
    info = client.get(f"{base}/info").json()
    assert info["restaurant"] is True and info["delivery_enabled"] and info["takeaway_enabled"]
    assert [b["id"] for b in info["restaurant_branches"]] == [rp.b.id]
    from app.services.restaurant_stops import upsert
    upsert(db, rp.admin, rp.c.id, rp.b.id, rp.salad, {"stopped": True})
    db.flush()
    menu = client.get(f"{base}/restaurant/menu", params=auth).json()
    items = {i["name"]: i for i in menu["items"]}
    assert items["Osh"]["price"] == 50000 and items["Osh"]["available"] is True
    assert items["Achchiq-chuchuk"]["available"] is False and "Guruch" not in items
    assert menu["branch_id"] == rp.b.id and menu["categories"] is not None
    # imzosiz so'rov rad etiladi
    assert client.get(f"{base}/restaurant/menu", params={"u": CHAT, "t": "x"}).status_code == 401
    # stopdagi taomga buyurtma berib bo'lmaydi
    r = _order(client, rp, items=[{"product_id": rp.salad.id, "quantity": 1}])
    assert r.status_code in (400, 409), r.text


def test_takeaway_flow_accept_ready_pay(rp, client, db, _sent):
    r = _order(client, rp, comment="tezroq")
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["status"] == "new" and out["total"] == 110000 and out["delivery_fee"] == 0
    o = db.get(RestaurantOrder, out["id"])
    assert o.source == "telegram" and o.order_type == "takeaway" and o.customer_id == rp.cust.id
    assert o.waiter_id is None and o.service_amount == 0 and all(i.status == "draft" for i in o.items)
    assert o.contact_phone == "998901112233" and o.comment == "tezroq"
    assert _sent and _sent[-1][0] == BOT and _sent[-1][1] == CHAT and "qabul qilindi" in _sent[-1][2]

    cl = client.login(rp.cashier)
    board = cl.get(D_API, params={"branch_id": rp.b.id}).json()
    row = next(x for x in board["orders"] if x["id"] == o.id)
    assert row["delivery_status"] == "new" and row["customer_name"] == "Ali Valiyev" and row["source"] == "telegram"
    assert board["bot_connected"] is True

    res = cl.post(f"{D_API}/{o.id}/accept")
    assert res.status_code == 200, res.text
    assert res.json()["delivery_status"] == "accepted"
    assert all(i["status"] == "sent" for i in res.json()["items"])
    assert db.query(KitchenTicket).filter(KitchenTicket.order_id == o.id).count() >= 1
    assert "tayyorlanmoqda" in _sent[-1][2]
    assert cl.post(f"{D_API}/{o.id}/accept").status_code == 409
    assert cl.post(f"{D_API}/{o.id}/status", json={"status": "on_way"}).status_code == 400   # olib ketish
    assert cl.post(f"{D_API}/{o.id}/status", json={"status": "ready"}).json()["delivery_status"] == "ready"
    assert "olib ketishingiz mumkin" in _sent[-1][2]

    pay = cl.post(f"{O}/{o.id}/pay", json={"payments": [{"type": "cash", "amount": 110000}]})
    assert pay.status_code == 200, pay.text
    db.refresh(o)
    assert o.status == "paid" and o.delivery_status == "delivered"
    base, auth = _shop(rp)
    mine = client.get(f"{base}/restaurant/orders", params=auth).json()
    assert mine[0]["id"] == o.id and mine[0]["paid"] is True and mine[0]["status"] == "paid"
    assert o.id not in [x["id"] for x in cl.get(D_API, params={"branch_id": rp.b.id}).json()["orders"]]
    assert o.id in [x["id"] for x in cl.get(D_API, params={"branch_id": rp.b.id, "done": True}).json()["orders"]]


# ───────────────────────── zonalar va narx ─────────────────────────

def test_zones_quote_rules(rp, client):
    cl = client.login(rp.admin)
    _zone(cl, rp)
    base, auth = _shop(rp)
    q = lambda **kw: client.post(f"{base}/restaurant/quote", params=auth,  # noqa: E731
                                 json={"order_type": "delivery", **kw}).json()
    inside = (41.315, 69.285)
    ok = q(lat=inside[0], lng=inside[1], subtotal=60000)
    assert ok["ok"] is True and ok["fee"] == 15000 and ok["zone_name"] == "Markaz"
    assert q(lat=inside[0], lng=inside[1], subtotal=250000)["fee"] == 0             # bepul chegarasi
    low = q(lat=inside[0], lng=inside[1], subtotal=30000)
    assert low["ok"] is False and "eng kam" in low["reason"]
    far = q(lat=41.5, lng=69.6, subtotal=60000)
    assert far["ok"] is False and far.get("outside")
    assert q(subtotal=60000).get("need_location")
    # poligon zona: radiusdan tashqaridagi nuqta poligon ichida bo'lsa uning narxi
    _zone(cl, rp, name="Chilonzor", kind="polygon", polygon=[[41.40, 69.50], [41.40, 69.70], [41.60, 69.70],
                                                              [41.60, 69.50]], fee=25000, min_order=0,
          center_lat=None, center_lng=None, radius_km=None, free_from=None)
    pol = q(lat=41.5, lng=69.6, subtotal=60000)
    assert pol["ok"] is True and pol["fee"] == 25000 and pol["zone_name"] == "Chilonzor"
    # takeaway narxsiz
    assert q(order_type="takeaway", subtotal=1000)["fee"] == 0
    # noto'g'ri zona
    assert cl.post(f"{D_API}/zones", json={"branch_id": rp.b.id, "name": "X", "kind": "polygon",
                                           "polygon": [[1, 2], [3, 4]]}).status_code == 400
    assert cl.post(f"{D_API}/zones", json={"branch_id": rp.b.id, "name": "X", "kind": "radius",
                                           "center_lat": 41, "center_lng": 69}).status_code == 400
    zones = cl.get(f"{D_API}/zones", params={"branch_id": rp.b.id}).json()
    assert [z["name"] for z in zones] == ["Markaz", "Chilonzor"]
    upd = cl.put(f"{D_API}/zones/{zones[0]['id']}", json={"fee": 12000, "is_active": False}).json()
    assert upd["fee"] == 12000 and upd["is_active"] is False
    assert q(lat=inside[0], lng=inside[1], subtotal=60000)["ok"] is False            # nofaol zona hisobga olinmaydi
    assert cl.delete(f"{D_API}/zones/{zones[1]['id']}").status_code == 200


def test_no_zones_uses_flat_fee_and_address_required(rp, client, db):
    rp.c.delivery_fee = D("12000")
    db.flush()
    r = _order(client, rp, order_type="delivery")
    assert r.status_code == 400 and "manzil" in r.json()["detail"].lower()
    r = _order(client, rp, order_type="delivery", address="Yunusobod 4-12")
    assert r.status_code == 201, r.text
    assert r.json()["delivery_fee"] == 12000 and r.json()["total"] == 122000


def test_delivery_with_zone_courier_bot_and_payment(rp, client, db, _sent):
    cl = client.login(rp.admin)
    _zone(cl, rp)
    # joylashuvsiz: zona bor bo'lsa rad etiladi
    r = _order(client, rp, order_type="delivery", address="Amir Temur 1")
    assert r.status_code == 400 and r.json()["detail"]["code"] == "DELIVERY_QUOTE"
    r = _order(client, rp, order_type="delivery", address="Amir Temur 1", lat=41.315, lng=69.285,
               items=[{"product_id": rp.osh.id, "quantity": 1}, {"product_id": rp.cola.id, "quantity": 1}],
               pay_method="card")
    assert r.status_code == 201, r.text
    oid = r.json()["id"]
    assert r.json()["delivery_fee"] == 15000 and r.json()["total"] == 75000
    o = db.get(RestaurantOrder, oid)
    assert o.zone_id and float(o.delivery_lat) == pytest.approx(41.315) and o.pay_method == "card"

    courier = Courier(company_id=rp.c.id, name="Sardor", phone="998935554433", tg_chat_id="555", is_active=True)
    db.add(courier)
    db.flush()
    cl.post(f"{D_API}/{oid}/accept")
    res = cl.post(f"{D_API}/{oid}/courier", json={"courier_id": courier.id})
    assert res.status_code == 200 and res.json()["courier_name"] == "Sardor"
    assert _sent[-1][0] == CBOT and _sent[-1][1] == "555" and "Amir Temur 1" in _sent[-1][2]

    # kuryer boti
    ct = hmac.new(CBOT.encode(), b"555", hashlib.sha256).hexdigest()[:24]
    my = client.get(f"/api/courier-bot/{rp.c.id}/my-orders", params={"u": "555", "t": ct})
    assert my.status_code == 200, my.text
    g = next(x for x in my.json()["orders"] if x["group_id"] == f"rest-{oid}")
    assert g["total_amount"] == 75000 and g["collect_amount"] == 75000 and g["delivery_address"] == "Amir Temur 1"
    assert {i["product_name"] for i in g["items"]} == {"Osh", "Cola"}
    st = client.put(f"/api/courier-bot/{rp.c.id}/orders/rest-{oid}/status", params={"u": "555", "t": ct},
                    json={"status": "on_way"})
    assert st.status_code == 200, st.text
    db.refresh(o)
    assert o.delivery_status == "on_way" and "yo'lda" in _sent[-1][2]
    client.put(f"/api/courier-bot/{rp.c.id}/orders/rest-{oid}/status", params={"u": "555", "t": ct},
               json={"status": "delivered"})
    db.refresh(o)
    assert o.delivery_status == "delivered" and o.status == "open"
    assert client.get(f"/api/courier-bot/{rp.c.id}/my-orders", params={"u": "555", "t": ct}).json()["delivered_today"] >= 1
    # boshqa kuryer o'zgartira olmaydi
    other = Courier(company_id=rp.c.id, name="B", phone="998900000001", tg_chat_id="556", is_active=True)
    db.add(other)
    db.flush()
    ct2 = hmac.new(CBOT.encode(), b"556", hashlib.sha256).hexdigest()[:24]
    assert client.put(f"/api/courier-bot/{rp.c.id}/orders/rest-{oid}/status", params={"u": "556", "t": ct2},
                      json={"status": "delivered"}).status_code == 404

    # kassada to'lov: yetkazish haqi alohida qator, fiskal savatda ham
    cl = client.login(rp.cashier)
    pay = cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "card", "amount": 75000}]})
    assert pay.status_code == 200, pay.text
    sale_id = pay.json()["sale"]["id"]
    lines = {si.product_id: si for si in db.query(SaleItem).filter(SaleItem.sale_id == sale_id)}
    dp = db.query(Product).filter(Product.company_id == rp.c.id, Product.sku == "RM-DELIVERY").one()
    assert float(lines[dp.id].unit_price) == 15000 and dp.item_kind == "service"
    cart = pay.json()["fiscal"]["cart"]
    assert next(x for x in cart if x["name"] == "Yetkazib berish")["unit_price"] == 15000
    assert sum(x["unit_price"] * x["quantity"] - x["discount"] for x in cart) == 75000
    # yetkazish mahsuloti xizmat haqi deb olinmaydi
    from app.services.restaurant_payment import find_service_product
    sp = find_service_product(db, rp.c.id)
    assert sp is None or sp.id != dp.id


def test_auto_send_kitchen_setting(rp, client, db):
    cl = client.login(rp.admin)
    assert cl.put("/api/restaurant/settings", json={"delivery_auto_send_kitchen": True}).status_code == 200
    r = _order(client, rp)
    assert r.status_code == 201, r.text
    o = db.get(RestaurantOrder, r.json()["id"])
    assert o.delivery_status == "accepted" and all(i.status == "sent" for i in o.items)
    assert db.query(KitchenTicket).filter(KitchenTicket.order_id == o.id).count() >= 1


def test_disabled_modes(rp, client):
    cl = client.login(rp.admin)
    cl.put("/api/restaurant/settings", json={"takeaway_enabled": False, "delivery_enabled": False})
    base, _ = _shop(rp)
    info = client.get(f"{base}/info").json()
    assert info["takeaway_enabled"] is False and info["delivery_enabled"] is False
    r = _order(client, rp)
    assert r.status_code == 400 and "Olib ketish" in r.json()["detail"]["message"]
    r = _order(client, rp, order_type="delivery", address="x")
    assert r.status_code == 400 and "Yetkazib berish" in r.json()["detail"]["message"]


def test_cancel_notifies_and_offline_bootstrap_excludes(rp, client, db, _sent):
    oid = _order(client, rp).json()["id"]
    cl = client.login(rp.cashier)
    boot = cl.get("/api/restaurant/offline/bootstrap", params={"branch_id": rp.b.id}).json()
    assert oid not in [x["id"] for x in boot["open_orders"]]
    res = cl.post(f"{O}/{oid}/cancel", json={})
    assert res.status_code == 200, res.text
    assert "bekor qilindi" in _sent[-1][2]
    assert cl.post(f"{D_API}/{oid}/accept").status_code == 409


def test_permissions_and_retail_company(rp, client, mk, db):
    oid = _order(client, rp).json()["id"]
    chef = mk.user(rp.c, role=UserRole.cashier, branch=rp.b,
                   permissions={"restaurant": {"orders": False, "kitchen": True}})
    assert client.login(chef).get(D_API, params={"branch_id": rp.b.id}).status_code == 403
    assert client.login(chef).post(f"{D_API}/{oid}/accept").status_code == 403
    assert client.login(rp.cashier).post(f"{D_API}/zones", json={"branch_id": rp.b.id, "name": "Z", "kind": "radius",
                                                                 "center_lat": 41, "center_lng": 69,
                                                                 "radius_km": 2}).status_code == 403
    # oddiy (kassa) chek onlayn amallarga tushmaydi
    cl = client.login(rp.cashier)
    pos = rp.open(cl)["id"]
    assert cl.post(f"{D_API}/{pos}/accept").status_code == 400
    # do'kon korxonasi
    c = mk.company(tg_bot_token=BOT)
    mk.branch(c)
    cust = Customer(company_id=c.id, name="X", phone="998900000009", tg_chat_id=CHAT, is_active=True)
    db.add(cust)
    db.flush()
    assert client.get(f"/api/shop/{c.id}/info").json()["restaurant"] is False
    assert client.get(f"/api/shop/{c.id}/restaurant/menu", params={"u": CHAT, "t": _tok()}).status_code == 404


def test_geometry_helpers():
    assert dlv.haversine_km(41.311, 69.279, 41.311, 69.279) == 0
    assert 1.0 < dlv.haversine_km(41.311, 69.279, 41.320, 69.279) < 1.1
    sq = [[0, 0], [0, 10], [10, 10], [10, 0]]
    assert dlv.point_in_polygon(5, 5, sq) and not dlv.point_in_polygon(11, 5, sq)


def test_full_refund_of_delivery_order(rp, client, db):
    rp.c.delivery_fee = D("12000")
    db.flush()
    oid = _order(client, rp, order_type="delivery", address="Yunusobod").json()["id"]
    cl = client.login(rp.admin)
    cl.post(f"{D_API}/{oid}/accept")
    assert cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "cash", "amount": 122000}]}).status_code == 200
    r = cl.post(f"{O}/{oid}/refund", json={"reason": "quality"})
    assert r.status_code == 200, r.text
    # taomlar qaytariladi, yetkazish haqi (xizmat ko'rsatilgan) qaytarilmaydi
    assert r.json()["refund"]["amount"] == 110000
