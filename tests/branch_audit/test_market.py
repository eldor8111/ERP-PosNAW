"""E-code Market mijoz ilovasi (`/api/market`): kirish, do'konlar, katalog, buyurtma, bot mijozi bilan
bog'lanish, bekor qilish, push va Telegram Mini App ishlashda davom etishi."""
import itertools
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.core.limiter import limiter
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.market import MarketDevice, MarketUser
from app.models.order import Order, OrderStatus
from app.models.product import Product
from app.models.user import UserRole
from app.models.warehouse import WarehouseType

_n = itertools.count(1)
BOT_TOKEN = "123456:MARKET-bot-token"
TEST_PHONE = "998901112233"


@pytest.fixture(autouse=True)
def _env(monkeypatch):
    monkeypatch.setattr(limiter, "enabled", False)
    monkeypatch.setenv("MARKET_TEST_PHONE", TEST_PHONE)
    monkeypatch.setenv("MARKET_TEST_OTP", "4321")


@pytest.fixture
def sms(monkeypatch):
    sent = []

    async def fake_send(phone, message):
        sent.append((phone, message))
        return {"success": True}

    from app.services.eskiz_service import eskiz_service
    monkeypatch.setattr(eskiz_service, "send_sms", fake_send)
    return sent


def _product(db, company, price="1000", **kw):
    n = next(_n)
    p = Product(name=kw.pop("name", f"Tovar MK-{n}"), sku=f"MK-{n}", barcode=f"BCMK-{n:06d}",
                company_id=company.id, cost_price=Decimal("500"), sale_price=Decimal(price), **kw)
    db.add(p)
    db.flush()
    return p


@pytest.fixture
def shop(db, mk):
    c = mk.company("Baraka do'koni", market_enabled=True, delivery_fee=Decimal("10000"))
    c.tg_bot_token = BOT_TOKEN
    b = mk.branch(c, "Markaz", address="Navoiy 1")
    w = mk.warehouse(c, b, type=WarehouseType.shop, name="Do'kon")
    prod = _product(db, c)
    db.add(StockLevel(product_id=prod.id, warehouse_id=w.id, quantity=Decimal(5)))
    hidden = mk.company("Yopiq do'kon")          # market_enabled=False — ilovada ko'rinmaydi
    db.flush()
    return SimpleNamespace(c=c, b=b, w=w, prod=prod, hidden=hidden)


def _login(client, phone=TEST_PHONE, name="Ali"):
    r = client.post("/api/market/auth/send-otp", json={"phone": phone})
    assert r.status_code == 200, r.text
    r = client.post("/api/market/auth/verify", json={
        "phone": phone, "otp": "4321", "otp_session": r.json()["otp_session"], "name": name})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def _order(client, h, shop, qty=2, **kw):
    body = {"items": [{"product_id": shop.prod.id, "quantity": qty}], "delivery_type": "pickup", **kw}
    return client.post(f"/api/market/shops/{shop.c.id}/orders", json=body, headers=h)


# ───────────────────────── kirish ─────────────────────────

def test_sms_login_creates_user_and_token(client, db, sms):
    r = client.post("/api/market/auth/send-otp", json={"phone": "+998 93 555-44-33"})
    assert r.status_code == 200
    phone, text = sms[0]
    assert phone == "998935554433"
    code = "".join(ch for ch in text if ch.isdigit())[:4]
    r = client.post("/api/market/auth/verify", json={"phone": "93 555 44 33", "otp": code,
                                                      "otp_session": r.json()["otp_session"], "name": "Vali"})
    assert r.status_code == 200, r.text
    assert r.json()["is_new"] is True
    me = client.get("/api/market/me", headers={"Authorization": "Bearer " + r.json()["access_token"]})
    assert me.json() == {"id": me.json()["id"], "phone": "998935554433", "name": "Vali"}


def test_wrong_code_rejected(client, db, sms):
    r = client.post("/api/market/auth/send-otp", json={"phone": "998935554433"})
    r = client.post("/api/market/auth/verify", json={"phone": "998935554433", "otp": "0000",
                                                      "otp_session": r.json()["otp_session"]})
    assert r.status_code == 400
    assert db.query(MarketUser).count() == 0


def test_resend_within_minute_429(client, db, sms):
    assert client.post("/api/market/auth/send-otp", json={"phone": "998935554433"}).status_code == 200
    assert client.post("/api/market/auth/send-otp", json={"phone": "998935554433"}).status_code == 429
    assert len(sms) == 1


def test_bad_phone_400(client, db, sms):
    assert client.post("/api/market/auth/send-otp", json={"phone": "12345"}).status_code == 400
    assert sms == []


def test_market_token_not_valid_for_staff_api(client, db):
    h = _login(client)
    assert client.get("/api/orders", headers=h).status_code == 401


# ───────────────────────── do'konlar va katalog ─────────────────────────

def test_shops_lists_only_enabled_retail(client, db, mk, shop):
    mk.company("Restoran", market_enabled=True, business_type="restaurant")
    mk.company("Nofaol", market_enabled=True, is_active=False)
    r = client.get("/api/market/shops")
    assert [s["name"] for s in r.json()["items"]] == ["Baraka do'koni"]
    assert client.get(f"/api/market/shops/{shop.hidden.id}").status_code == 404
    assert client.get(f"/api/market/shops/{shop.hidden.id}/products").status_code == 404


def test_catalog_public_without_login(client, db, shop):
    info = client.get(f"/api/market/shops/{shop.c.id}").json()
    assert info["branches"][0]["name"] == "Markaz" and info["default_branch_id"] == shop.b.id
    assert info["delivery_fee"] == 10000
    rows = client.get(f"/api/market/shops/{shop.c.id}/products").json()
    assert rows[0]["id"] == shop.prod.id and rows[0]["available"] == 5


# ───────────────────────── buyurtma ─────────────────────────

def test_order_requires_login(client, db, shop):
    assert _order(client, {}, shop).status_code == 401


def test_order_creates_new_customer_and_pending_orders(client, db, shop):
    h = _login(client)
    r = _order(client, h, shop, qty=2, contact_phone="+998901112233")
    assert r.status_code == 201, r.text
    cust = db.query(Customer).filter(Customer.company_id == shop.c.id).one()
    assert cust.phone == TEST_PHONE and cust.name == "Ali" and cust.market_user_id is not None
    o = db.query(Order).filter(Order.customer_id == cust.id).one()
    assert o.status == OrderStatus.pending and o.branch_id == shop.b.id and o.total_amount == Decimal("2000")
    mine = client.get("/api/market/orders", headers=h).json()
    assert mine[0]["shop_name"] == "Baraka do'koni" and mine[0]["total"] == 2000 and mine[0]["status"] == "pending"


def test_order_links_existing_bot_customer_by_phone(client, db, shop):
    bot_cust = Customer(name="Ali aka", phone="+998 90 111-22-33", company_id=shop.c.id, tg_chat_id="555")
    db.add(bot_cust)
    db.flush()
    h = _login(client)
    assert _order(client, h, shop).status_code == 201
    assert db.query(Customer).filter(Customer.company_id == shop.c.id).count() == 1
    db.refresh(bot_cust)
    assert bot_cust.market_user_id is not None
    # Telegram Mini App shu buyurtmani ham ko'radi (bot ishlashda davom etadi)
    from app.routers.telegram import _generate_shop_token
    r = client.get(f"/api/shop/{shop.c.id}/my-orders",
                   params={"u": "555", "t": _generate_shop_token("555", BOT_TOKEN)})
    assert r.status_code == 200 and len(r.json()) == 1


def test_out_of_stock_rule_shared_with_bot(client, db, shop):
    shop.c.shop_allow_out_of_stock_orders = False
    db.flush()
    h = _login(client)
    r = _order(client, h, shop, qty=6)
    assert r.status_code == 400 and "qoldiq" in r.json()["detail"]


def test_delivery_needs_address_and_adds_fee(client, db, shop):
    h = _login(client)
    assert _order(client, h, shop, delivery_type="delivery").status_code == 400
    assert _order(client, h, shop, qty=1, delivery_type="delivery", delivery_address="Chilonzor 5").status_code == 201
    assert client.get("/api/market/orders", headers=h).json()[0]["total"] == 11000


def test_cancel_only_pending(client, db, shop):
    h = _login(client)
    gid = _order(client, h, shop).json()["group_id"]
    assert client.post(f"/api/market/orders/{gid}/cancel", headers=h).status_code == 200
    assert db.query(Order).filter(Order.order_group_id == gid).one().status == OrderStatus.cancelled

    gid2 = _order(client, h, shop).json()["group_id"]
    o = db.query(Order).filter(Order.order_group_id == gid2).one()
    o.status = OrderStatus.confirmed
    db.flush()
    assert client.post(f"/api/market/orders/{gid2}/cancel", headers=h).status_code == 400


def test_cannot_cancel_other_users_order(client, db, shop):
    h1 = _login(client)
    gid = _order(client, h1, shop).json()["group_id"]
    other = MarketUser(phone="998977777777")
    db.add(other)
    db.flush()
    from app.core.security import create_access_token
    h2 = {"Authorization": "Bearer " + create_access_token({"sub": str(other.id), "type": "market"})}
    assert client.post(f"/api/market/orders/{gid}/cancel", headers=h2).status_code == 404
    assert client.get("/api/market/orders", headers=h2).json() == []


def test_delete_account_keeps_shop_customer(client, db, shop):
    h = _login(client)
    assert _order(client, h, shop).status_code == 201
    client.post("/api/market/devices", json={"device_id": "d1", "fcm_token": "t"}, headers=h)
    assert client.delete("/api/market/me", headers=h).status_code == 200
    assert db.query(MarketUser).count() == 0 and db.query(MarketDevice).count() == 0
    cust = db.query(Customer).filter(Customer.company_id == shop.c.id).one()
    assert cust.market_user_id is None and db.query(Order).filter(Order.customer_id == cust.id).count() == 1
    assert client.get("/api/market/me", headers=h).status_code == 401


def test_open_page_and_privacy(client, db, shop):
    r = client.get(f"/api/market/open/{shop.c.id}")
    assert r.status_code == 200 and "Baraka do&#x27;koni" in r.text and "ecodemarket" in r.text
    assert client.get(f"/api/market/open/{shop.hidden.id}").status_code == 404
    assert "maxfiylik" in client.get("/api/market/privacy").text.lower()


# ───────────────────────── push va sozlama ─────────────────────────

def test_status_change_pushes_to_app_devices(client, db, shop, monkeypatch):
    h = _login(client)
    assert client.post("/api/market/devices", json={"device_id": "d1", "fcm_token": "tok1"}, headers=h).status_code == 200
    gid = _order(client, h, shop).json()["group_id"]
    sent = []
    from app.services import fcm_service
    monkeypatch.setattr(fcm_service, "send_multicast_notification",
                        lambda tokens, title, body, data=None: sent.append((tokens, title, body, data)) or {})
    from app.routers import orders as orders_mod
    orders = db.query(Order).filter(Order.order_group_id == gid).all()
    orders_mod._notify_customer_status(db, orders, OrderStatus.confirmed)
    assert sent and sent[0][0] == ["tok1"] and sent[0][1] == "Baraka do'koni"
    assert "tasdiqlandi" in sent[0][2] and sent[0][3]["group_id"] == gid


def test_admin_can_toggle_market_setting(client, db, mk):
    c, b, w, u = mk.tenant(role=UserRole.admin)
    r = client.login(u).put(f"/api/companies/{c.id}", json={"market_enabled": True})
    assert r.status_code == 200, r.text
    assert r.json()["market_enabled"] is True
    c.business_type = "restaurant"
    c.market_enabled = False
    db.flush()
    assert client.put(f"/api/companies/{c.id}", json={"market_enabled": True}).status_code == 400


# ───────────────────────── brendli ilova (ASILBEK MARKET) ─────────────────────────

@pytest.fixture
def brand(db, mk):
    """O'z ilovasi bor do'kon: umumiy ro'yxatda yo'q (market_enabled=False), lekin id bo'yicha ochiladi."""
    from app.models.category import Category
    c = mk.company("OZOD MARKET", market_app_name="ASILBEK MARKET", shop_allow_out_of_stock_orders=False)
    b = mk.branch(c, "Markaz")
    w = mk.warehouse(c, b, type=WarehouseType.shop, name="Zal")
    sut = Category(name="Sut mahsulotlari", company_id=c.id)
    non = Category(name="Non", company_id=c.id)
    db.add_all([sut, non])
    db.flush()
    milk = _product(db, c, price="12000", name="Sut Musaffo 1 l", category_id=sut.id, image_url="/static/m.jpg")
    kefir = _product(db, c, price="9000", name="Kefir Musaffo", category_id=sut.id)
    bread = _product(db, c, price="4000", name="Non oq", category_id=non.id)
    empty = _product(db, c, price="5000", name="Sut quruq", category_id=sut.id)   # qoldiq yo'q
    for p, q in ((milk, 10), (kefir, 3), (bread, 50)):
        db.add(StockLevel(product_id=p.id, warehouse_id=w.id, quantity=Decimal(q)))
    cashier = mk.user(c)
    db.flush()
    return SimpleNamespace(c=c, b=b, w=w, milk=milk, kefir=kefir, bread=bread, empty=empty, cashier=cashier,
                           sut=sut, non=non)


def _sale(db, shop, customer, items, number, **kw):
    from app.models.sale import PaymentType, Sale, SaleItem, SaleStatus
    total = sum(Decimal(str(q)) * p.sale_price for p, q in items)
    s = Sale(number=number, cashier_id=shop.cashier.id, company_id=shop.c.id, warehouse_id=shop.w.id,
             customer_id=customer.id if customer else None, total_amount=total, paid_amount=total,
             paid_cash=total, payment_type=PaymentType.cash, status=kw.pop("status", SaleStatus.completed), **kw)
    db.add(s)
    db.flush()
    for p, q in items:
        db.add(SaleItem(sale_id=s.id, product_id=p.id, quantity=Decimal(str(q)), unit_price=p.sale_price, cost_price=p.cost_price,
                        subtotal=Decimal(str(q)) * p.sale_price))
    db.flush()
    return s


def test_brand_shop_hidden_from_list_but_opens_by_id(client, db, brand):
    assert brand.c.id not in [s["id"] for s in client.get("/api/market/shops").json()["items"]]
    r = client.get(f"/api/market/shops/{brand.c.id}")
    assert r.status_code == 200 and r.json()["app_name"] == "ASILBEK MARKET"


def test_catalog_paging_search_and_stock_rule(client, db, brand):
    url = f"/api/market/shops/{brand.c.id}/catalog"
    r = client.get(url, params={"limit": 2})
    body = r.json()
    assert r.status_code == 200 and body["total"] == 3          # qoldiqsiz "Sut quruq" chiqmaydi
    assert body["items"][0]["name"] == "Sut Musaffo 1 l"          # rasmli tovar oldin
    assert len(body["items"]) == 2
    assert client.get(url, params={"skip": 2}).json()["items"][0]["id"] in (brand.kefir.id, brand.bread.id)
    found = client.get(url, params={"q": "musaffo sut"}).json()
    assert [i["id"] for i in found["items"]] == [brand.milk.id]
    assert client.get(url, params={"q": brand.bread.barcode}).json()["items"][0]["id"] == brand.bread.id
    cat = client.get(url, params={"category_id": brand.non.id}).json()
    assert cat["total"] == 1 and cat["items"][0]["category"] == "Non" and cat["items"][0]["available"] == 50
    cheap = client.get(url, params={"sort": "price_asc"}).json()["items"]
    assert [i["id"] for i in cheap] == [brand.bread.id, brand.kefir.id, brand.milk.id]
    picked = client.get(url, params={"ids": f"{brand.kefir.id},{brand.milk.id}"}).json()["items"]
    assert [i["id"] for i in picked] == [brand.kefir.id, brand.milk.id]


def test_home_categories_and_popular(client, db, brand):
    _sale(db, brand, None, [(brand.kefir, 7), (brand.bread, 2)], "S-MKH-1")
    from app.services import market_catalog
    market_catalog._popular_cache.clear()
    h = client.get(f"/api/market/shops/{brand.c.id}/home").json()
    assert h["popular"][0]["id"] == brand.kefir.id
    tiles = {t["name"]: t for t in h["categories"]}
    assert tiles["Sut mahsulotlari"]["count"] == 3 and tiles["Sut mahsulotlari"]["image_url"] == "/static/m.jpg"
    assert h["fresh"] and h["total"] == 3


def test_card_registers_new_customer_once(client, db, brand):
    h = _login(client, name="Dilshod")
    r = client.get(f"/api/market/shops/{brand.c.id}/card", headers=h)
    assert r.status_code == 200, r.text
    card = r.json()
    cust = db.query(Customer).filter(Customer.company_id == brand.c.id, Customer.phone == TEST_PHONE).all()
    assert len(cust) == 1 and cust[0].name == "Dilshod" and card["card_number"] == cust[0].card_number
    assert client.get(f"/api/market/shops/{brand.c.id}/card", headers=h).json()["customer_id"] == card["customer_id"]
    assert client.get(f"/api/market/shops/{brand.c.id}/card").status_code == 401


def test_card_links_existing_store_customer_with_debt_and_history(client, db, brand):
    old = Customer(name="Dilshod aka", phone="+998 90 111 22 33", company_id=brand.c.id,
                   debt_balance=Decimal("150000"), card_number="2000000000017")
    other = Customer(name="Boshqa", phone="998907777777", company_id=brand.c.id)
    db.add_all([old, other])
    db.flush()
    from app.models.sale import SaleStatus
    _sale(db, brand, old, [(brand.milk, 2), (brand.bread, 1)], "S-MK-1")
    _sale(db, brand, old, [(brand.kefir, 1)], "R-MK-1", status=SaleStatus.refunded, note="Vazvrat: eski")
    _sale(db, brand, other, [(brand.bread, 5)], "S-MK-2")
    h = _login(client)
    card = client.get(f"/api/market/shops/{brand.c.id}/card", headers=h).json()
    assert card["customer_id"] == old.id and card["debt_balance"] == 150000 and card["card_number"] == "2000000000017"
    assert card["purchases_count"] == 1 and card["purchases_total"] == 28000
    rows = client.get(f"/api/market/shops/{brand.c.id}/purchases", headers=h).json()
    assert [r["number"] for r in rows] == ["S-MK-1"]
    assert {i["name"] for i in rows[0]["items"]} == {"Sut Musaffo 1 l", "Non oq"} and rows[0]["total"] == 28000


def test_brand_order_goes_to_shop_orders(client, db, brand):
    h = _login(client)
    r = client.post(f"/api/market/shops/{brand.c.id}/orders", headers=h, json={
        "items": [{"product_id": brand.milk.id, "quantity": 2}], "delivery_type": "delivery",
        "delivery_address": "Payariq, Mustaqillik 5", "payment_type": "card"})
    assert r.status_code == 201, r.text
    o = db.query(Order).filter(Order.company_id == brand.c.id).one()
    assert o.status == OrderStatus.pending and o.payment_type == "card" and o.quantity == 2


def test_fractional_qty_for_kg_and_metr_but_not_pieces(client, db, brand):
    """kg/metr tovar kasr miqdorda (summa bo'yicha) buyurtma qilinadi; donali tovar faqat butun son."""
    candy = _product(db, brand.c, price="50000", name="Konfet Alpen Gold", unit="kg")
    board = _product(db, brand.c, price="20000", name="Taxta 2 sm", unit="metr")
    db.add(StockLevel(product_id=candy.id, warehouse_id=brand.w.id, quantity=Decimal("0.75")))
    db.add(StockLevel(product_id=board.id, warehouse_id=brand.w.id, quantity=Decimal("12")))
    db.commit()

    # katalogda kasr qoldiq ko'rinadi (0,75 kg butunga kesilib 0 bo'lib yashirinmaydi) va belgi bor
    cat = client.get(f"/api/market/shops/{brand.c.id}/catalog", params={"q": "Konfet"}).json()
    it = cat["items"][0]
    assert it["available"] == 0.75 and it["unit"] == "kg" and it["fractional"] is True

    h = _login(client)
    r = client.post(f"/api/market/shops/{brand.c.id}/orders", headers=h, json={
        "items": [{"product_id": candy.id, "quantity": 0.4}, {"product_id": board.id, "quantity": 0.5}],
        "delivery_type": "pickup", "payment_type": "cash"})
    assert r.status_code == 201, r.text
    rows = {o.product_id: o for o in db.query(Order).filter(Order.company_id == brand.c.id).all()}
    assert rows[candy.id].quantity == Decimal("0.4") and rows[candy.id].total_amount == Decimal("20000")
    assert rows[board.id].quantity == Decimal("0.5") and rows[board.id].total_amount == Decimal("10000")

    mine = client.get("/api/market/orders", headers=h).json()
    items = {i["product_id"]: i for g in mine for i in g["items"]}
    assert items[candy.id]["quantity"] == 0.4 and items[candy.id]["unit"] == "kg"

    # qoldiq cheklovi kasrda ham ishlaydi: 0,75 kg bor, 0,8 kg so'raldi
    r = client.post(f"/api/market/shops/{brand.c.id}/orders", headers=h, json={
        "items": [{"product_id": candy.id, "quantity": 0.8}], "delivery_type": "pickup"})
    assert r.status_code == 400 and "0.75 kg" in r.json()["detail"]

    # donali tovar yarimta buyurtma qilinmaydi
    r = client.post(f"/api/market/shops/{brand.c.id}/orders", headers=h, json={
        "items": [{"product_id": brand.milk.id, "quantity": 1.5}], "delivery_type": "pickup"})
    assert r.status_code == 400 and "butun" in r.json()["detail"]


def test_units_helper():
    from app.utils.units import clean_qty, is_fractional_unit, qty_json
    assert is_fractional_unit("KG") and is_fractional_unit("кг") and is_fractional_unit("метр") and is_fractional_unit("m.")
    assert not is_fractional_unit("dona") and not is_fractional_unit("шт") and not is_fractional_unit(None)
    assert clean_qty(0.3333, "kg") == Decimal("0.333") and clean_qty(2, "dona") == Decimal("2")
    assert clean_qty(1.5, "dona") is None and clean_qty(0, "kg") is None and clean_qty(-1, "kg") is None
    assert qty_json(Decimal("2.000")) == 2 and isinstance(qty_json(Decimal("2.000")), int) and qty_json(Decimal("0.400")) == 0.4
