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
