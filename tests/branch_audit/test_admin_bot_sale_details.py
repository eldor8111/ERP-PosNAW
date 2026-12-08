"""Admin bot "Yangi sotuv" xabari: kim, qachon, har bir tovar (nomi, soni, narxi, summasi), chegirma, to'lov turlari, qarz.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_admin_bot_sale_details.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

from app.admin_tg_bot import notifications
from app.models.customer import Customer
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.user import UserRole
from tests.branch_audit.test_T0_29 import _wallet


def test_shop_sale_notification_lists_every_item(client, db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b, name="SAMIR")
    _wallet(db, c, b, 0)
    cust = Customer(name="JASUR ZARAFSHON", company_id=c.id, phone="998901234567", debt_balance=0, debt_balances={})
    db.add(cust)
    prods = []
    for name, price in (("Sement M400", "36000"), ("Mix <ko'k>", "12500")):
        p = Product(name=name, sku=name, barcode=f"B-{len(prods)}", company_id=c.id, cost_price=Decimal("1"),
                    sale_price=Decimal(price), unit="dona")
        db.add(p)
        db.flush()
        db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(100)))
        prods.append(p)
    db.flush()
    r = client.login(cashier).post("/api/sales/", json={
        "items": [
            {"product_id": prods[0].id, "quantity": 2, "unit_price": 36000, "warehouse_id": wh.id},
            {"product_id": prods[1].id, "quantity": 3, "unit_price": 12500, "discount": 2500, "warehouse_id": wh.id},
        ],
        "customer_id": cust.id, "payment_type": "mixed", "paid_amount": 80000, "paid_cash": 50000, "paid_card": 30000,
        "payments": [{"type": "cash", "amount": 50000}, {"type": "card", "amount": 30000}],
    })
    assert r.status_code == 200, r.text
    company_id, _, text = notifications._build_sale_notification(r.json()["id"])
    assert company_id == c.id
    assert "Kassir: SAMIR" in text and "Mijoz: JASUR ZARAFSHON" in text and "Vaqt: " in text
    assert "Tovarlar (2):" in text
    assert "1. Sement M400: 2 dona x 36 000 = <b>72 000</b>" in text
    assert "2. Mix &lt;ko'k&gt;: 3 dona x 12 500 = <b>35 000</b> (chegirma 2 500)" in text   # HTML xavfsiz
    assert "Jami: 107 000 so'm" in text
    assert "To'lov: Naqd 50 000, Karta 30 000" in text
    assert "Qarzga: 27 000 so'm" in text


def test_env_flag_prefers_dotenv_over_frozen_environment(tmp_path, monkeypatch):
    """Serverda systemd muhiti eski ENABLE_SCHEDULER=0 ni ushlab qoladi: deploy (HUP) .env dagi 1 ni ko'rishi kerak."""
    from app.services.background_jobs import env_flag
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("ENABLE_SCHEDULER", "0")
    assert env_flag("ENABLE_SCHEDULER") == "0"                       # .env yo'q: muhit
    (tmp_path / ".env").write_text("ENABLE_SCHEDULER=1\n", encoding="utf-8")
    assert env_flag("ENABLE_SCHEDULER") == "1"                       # .env ustun
    assert env_flag("ENABLE_ADMIN_BOT", "1") == "1"                   # hech qayerda yo'q: standart


def test_customer_shop_shows_products_when_only_main_warehouse(client, db, mk):
    """Nomida "do'kon" bo'lmagan yagona ombor ("Asosiy ombor"): mijoz botidagi do'kon bo'sh chiqmasin, rasm bilan."""
    c, b, wh, admin = mk.tenant(UserRole.admin)
    wh.name = "Asosiy ombor"
    c.tg_bot_token = "123:shop"
    p = Product(name="Kraska oq", sku="K1", barcode="KR-1", company_id=c.id, cost_price=Decimal("1"),
                sale_price=Decimal("85000"), image_url="/static/products/kraska.jpg")
    db.add(p)
    db.flush()
    db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(7)))
    db.flush()
    from app.routers.telegram import _generate_shop_token
    cust = Customer(name="Mijoz", company_id=c.id, phone="998905556677", tg_chat_id="555", debt_balance=0, debt_balances={})
    db.add(cust)
    db.flush()
    r = client.get(f"/api/shop/{c.id}/products", params={"u": "555", "t": _generate_shop_token("555", c.tg_bot_token)})
    assert r.status_code == 200, r.text
    items = r.json()
    assert [(x["name"], x["available"], x["image_url"]) for x in items] == [("Kraska oq", 7, "/static/products/kraska.jpg")]


def test_return_notification_admin_and_customer(client, db, mk, monkeypatch):
    """Qaytarish: admin botga va mijozga (korxona boti) nima qaytdi, kimdan, kim qaytarib oldi, pul/qarz."""
    from app.models.sale import Sale
    from app.routers import sales as sales_router
    c, b, wh, admin = mk.tenant(UserRole.admin)
    c.tg_bot_token = "123:TEST"
    seller = mk.user(c, role=UserRole.cashier, branch=b, name="SAMIR")
    taker = mk.user(c, role=UserRole.cashier, branch=b, name="OZODBEK")
    _wallet(db, c, b, 1000000)
    cust = Customer(name="JASUR", company_id=c.id, phone="998901234567", debt_balance=0, debt_balances={},
                    tg_chat_id="555")
    db.add(cust)
    p = Product(name="Sement M400", sku="SM4", barcode="B-SM4", company_id=c.id, cost_price=Decimal("1"),
                sale_price=Decimal("36000"), unit="dona")
    db.add(p)
    db.flush()
    db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(100)))
    db.flush()
    r = client.login(seller).post("/api/sales/", json={
        "items": [{"product_id": p.id, "quantity": 3, "unit_price": 36000, "warehouse_id": wh.id}],
        "customer_id": cust.id, "payment_type": "cash", "paid_amount": 108000, "paid_cash": 108000,
    })
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    item_id = client.login(admin).get(f"/api/sales/{sid}").json()["items"][0]["id"]

    queued = []

    async def fake_notify(return_id, note=None):
        queued.append((return_id, note))
    monkeypatch.setattr(sales_router, "notify_sale_return", fake_notify)
    r = client.login(taker).post(f"/api/sales/{sid}/return-items", json={
        "items": [{"sale_item_id": item_id, "quantity": 2}], "payment_type": "cash", "note": "siniq qop"})
    assert r.status_code == 200, r.text
    ret = db.query(Sale).filter(Sale.original_sale_id == sid).one()
    assert queued == [(ret.id, "siniq qop")]

    built = notifications._build_return_notification(ret.id, "siniq qop")
    a = built["admin"]
    assert built["company_id"] == c.id
    assert "Qaytarish (vozvrat)" in a and f"#{ret.number}" in a and "Qaysi chekdan: #" in a
    assert "Qaytarib oldi: OZODBEK" in a and "Sotgan: SAMIR" in a and "Kimdan: JASUR (998901234567)" in a
    assert "1. Sement M400: 2 dona x 36 000 = <b>72 000</b>" in a
    assert "Jami qaytarildi: 72 000 so'm" in a and "Pul qaytarildi: Naqd 72 000 so'm" in a
    assert "Sabab: siniq qop" in a
    token, chat, text = built["customer"]
    assert (token, chat) == ("123:TEST", "555")
    assert "Hurmatli JASUR" in text and "Sement M400" in text and "Sizga qaytarildi: Naqd 72 000 so'm" in text
    assert "Qaytarib oldi: OZODBEK" in text


def test_web_sales_list_has_returns_filter():
    import os
    root = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
    src = open(os.path.join(root, "frontend/src/pages/admin/UlgurjiSotuv.jsx"), encoding="utf-8").read()
    assert '<option value="refunded">' in src and '<option value="partial_refund">' in src
    assert "filters.status === 'refunded'" in src


def test_sale_detail_shows_returns(client, db, mk):
    """Sotuv oynasi: qaysi tovar qaytgani (returned_quantity) va qaytarish hujjatlari (raqam, kim, summa, tovarlar)."""
    c, b, wh, admin = mk.tenant(UserRole.admin)
    taker = mk.user(c, role=UserRole.cashier, branch=b, name="OZODBEK")
    _wallet(db, c, b, 1000000)
    prods = []
    for name in ("Duymovka", "Gipsakarton"):
        p = Product(name=name, sku=name, barcode="B-" + name, company_id=c.id, cost_price=Decimal("1"),
                    sale_price=Decimal("40000"), unit="dona")
        db.add(p)
        db.flush()
        db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(100)))
        prods.append(p)
    db.flush()
    cl = client.login(admin)
    r = cl.post("/api/sales/", json={"items": [
        {"product_id": prods[0].id, "quantity": 12, "unit_price": 40000, "warehouse_id": wh.id},
        {"product_id": prods[1].id, "quantity": 4, "unit_price": 45000, "warehouse_id": wh.id}],
        "payment_type": "cash", "paid_amount": 660000, "paid_cash": 660000})
    assert r.status_code == 200, r.text
    sid = r.json()["id"]
    items = cl.get(f"/api/sales/{sid}").json()["items"]
    duy = next(i for i in items if i["product_name"] == "Duymovka")
    assert client.login(taker).post(f"/api/sales/{sid}/return-items", json={
        "items": [{"sale_item_id": duy["id"], "quantity": 12}], "payment_type": "cash"}).status_code == 200
    d = cl.get(f"/api/sales/{sid}").json()
    q = {i["product_name"]: float(i["returned_quantity"]) for i in d["items"]}
    assert q == {"Duymovka": 12.0, "Gipsakarton": 0.0}
    assert len(d["returns"]) == 1
    ret = d["returns"][0]
    assert ret["cashier_name"] == "OZODBEK" and ret["total_amount"] == 480000 and ret["number"].startswith("R")
    assert ret["items"] == [{"product_id": prods[0].id, "product_name": "Duymovka", "quantity": 12.0, "subtotal": 480000.0}]
    st = db.query(StockLevel).filter(StockLevel.product_id == prods[0].id, StockLevel.warehouse_id == wh.id).one()
    db.refresh(st)
    assert float(st.quantity) == 100      # sotilgan 12 ta to'liq omborga qaytdi


def test_fully_returned_sale_stays_in_list(client, db, mk):
    """To'liq qaytarilgan sotuv ro'yxatda qoladi (refunded), qaytarish hujjati (R...) yo'q; jamiga qo'shilmaydi."""
    c, b, wh, admin = mk.tenant(UserRole.admin)
    _wallet(db, c, b, 1000000)
    p = Product(name="Shurup", sku="SH", barcode="B-SH", company_id=c.id, cost_price=Decimal("1"),
                sale_price=Decimal("130000"), unit="dona")
    db.add(p)
    db.flush()
    db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(10)))
    db.flush()
    cl = client.login(admin)
    ids = []
    for _ in range(2):
        r = cl.post("/api/sales/", json={"items": [{"product_id": p.id, "quantity": 1, "unit_price": 130000, "warehouse_id": wh.id}],
                                         "payment_type": "cash", "paid_amount": 130000, "paid_cash": 130000})
        assert r.status_code == 200, r.text
        ids.append(r.json()["id"])
    item = cl.get(f"/api/sales/{ids[0]}").json()["items"][0]
    assert cl.post(f"/api/sales/{ids[0]}/return-items", json={
        "items": [{"sale_item_id": item["id"], "quantity": 1}], "payment_type": "cash"}).status_code == 200
    page = cl.get("/api/sales/", params={"with_total": True}).json()
    by = {s["id"]: s for s in page["items"]}
    assert set(by) == set(ids)                       # qaytarish hujjati ro'yxatda yo'q
    assert by[ids[0]]["status"] == "refunded"        # to'liq qaytarilgan sotuv ko'rinadi
    assert page["sum_total"] == 130000               # jamiga faqat qaytarilmagan sotuv
    docs = cl.get("/api/sales/", params={"status": "refunded"}).json()
    assert len(docs) == 2 and any(d["number"].startswith("R") for d in docs)
