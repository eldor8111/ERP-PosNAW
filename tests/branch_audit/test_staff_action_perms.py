"""Xodim amal ruxsatlari (E-Code Do'kon "Xodimlar" -> "Ruxsatlar"): `can_*` = False bo'lsa server 403 qaytaradi,
kalit yo'q bo'lsa avvalgidek; egasi (admin) cheklanmaydi."""
import itertools
from decimal import Decimal as D

from app.models.inventory import StockLevel
from app.models.moliya import Wallet
from app.models.product import Product
from app.models.user import UserRole, UserWallet

_n = itertools.count(1)


def _product(db, c, price=1000):
    n = next(_n)
    p = Product(name=f"Tovar AP{n}", sku=f"AP-{n}", barcode=f"BAP{n:07d}", company_id=c.id,
                cost_price=D(500), sale_price=D(price))
    db.add(p)
    db.flush()
    return p


def _setup(db, mk, cashier_perms=None, keeper_perms=None):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b, permissions=cashier_perms or {})
    keeper = mk.user(c, role=UserRole.warehouse, branch=b, permissions=keeper_perms or {})
    w = Wallet(name=f"Kassa {next(_n)}", type="cash", balance=D(0), company_id=c.id, branch_id=b.id, is_active=True, is_open=True)
    db.add(w)
    db.flush()
    for u in (admin, cashier):
        db.add(UserWallet(user_id=u.id, wallet_id=w.id, is_default=True, company_id=c.id))
    p = _product(db, c)
    db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=D(50)))
    db.flush()
    return dict(c=c, b=b, wh=wh, admin=admin, cashier=cashier, keeper=keeper, p=p)


def _sale(t, **extra):
    body = {"items": [{"product_id": t["p"].id, "quantity": 1, "unit_price": 1000}], "payment_type": "cash",
            "paid_amount": 1000, "paid_cash": 1000, "payments": [{"type": "cash", "amount": 1000}],
            "warehouse_id": t["wh"].id}
    body.update(extra)
    return body


def test_cashier_without_sell_permission_gets_403(client, db, mk):
    t = _setup(db, mk, cashier_perms={"can_sell": False})
    r = client.login(t["cashier"]).post("/api/sales/", json=_sale(t))
    assert r.status_code == 403 and "sotish" in r.json()["detail"]
    # egasi uchun ruxsat kalitlari ta'sir qilmaydi
    t["admin"].permissions = {"can_sell": False}
    db.flush()
    assert client.login(t["admin"]).post("/api/sales/", json=_sale(t)).status_code == 200


def test_default_permissions_unchanged(client, db, mk):
    t = _setup(db, mk)
    r = client.login(t["cashier"]).post("/api/sales/", json=_sale(t))
    assert r.status_code == 200, r.text


def test_discount_and_debt_permissions(client, db, mk):
    t = _setup(db, mk, cashier_perms={"can_discount": False, "can_debt_sale": False})
    cl = client.login(t["cashier"])
    r = cl.post("/api/sales/", json=_sale(t, discount_amount=100, paid_amount=900, paid_cash=900,
                                          payments=[{"type": "cash", "amount": 900}]))
    assert r.status_code == 403 and "chegirma" in r.json()["detail"]
    cust = client.login(t["admin"]).post("/api/customers", json={"name": "Qarzdor"}).json()
    r = client.login(t["cashier"]).post("/api/sales/", json=_sale(t, customer_id=cust["id"], payment_type="debt",
                                                                    paid_amount=0, paid_cash=0, payments=[]))
    assert r.status_code == 403 and "qarzga" in r.json()["detail"]
    # chegirmasiz, to'liq to'langan sotuv o'tadi
    assert client.login(t["cashier"]).post("/api/sales/", json=_sale(t)).status_code == 200


def test_return_and_debt_payment_permissions(client, db, mk):
    t = _setup(db, mk, cashier_perms={"can_return": False, "can_take_debt_payment": False})
    sale = client.login(t["admin"]).post("/api/sales/", json=_sale(t)).json()
    cl = client.login(t["cashier"])
    r = cl.post(f"/api/sales/{sale['id']}/return-items", json={"items": [{"sale_item_id": 1, "quantity": 1}]})
    assert r.status_code == 403 and "qaytarish" in r.json()["detail"]
    cust = client.login(t["admin"]).post("/api/customers", json={"name": "Mijoz"}).json()
    r = client.login(t["cashier"]).post(f"/api/customers/{cust['id']}/pay-debt", json={"amount": 100, "reason": "test"})
    assert r.status_code == 403 and "qarzini" in r.json()["detail"]


def test_sale_cash_context(client, db, mk):
    t = _setup(db, mk)
    r = client.login(t["cashier"]).get("/api/sales/cash-context")
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["company_has_wallets"] is True and j["wallet_id"] is not None and j["is_open"] is True
    # biriktirilgan kassa yopilsa — yopiq deb qaytadi (sotuv puli yopiq kassaga yoziladi, qaytarish ishlamaydi)
    w = db.query(Wallet).filter(Wallet.id == j["wallet_id"]).one()
    w.is_open = False
    db.flush()
    j = client.login(t["cashier"]).get("/api/sales/cash-context").json()
    assert j["wallet_id"] == w.id and j["is_open"] is False
    # kassasiz korxona: ogohlantirish kerak emas
    c2, b2, wh2, admin2 = mk.tenant()
    j = client.login(admin2).get("/api/sales/cash-context").json()
    assert j == {"company_has_wallets": False, "wallet_id": None, "wallet_name": None, "is_open": False}
    # omborchi POS roli emas
    assert client.login(t["keeper"]).get("/api/sales/cash-context").status_code == 403


def test_keeper_stock_permissions(client, db, mk):
    t = _setup(db, mk, keeper_perms={"can_adjust_stock": False, "can_edit_products": False, "can_receive": False,
                                     "can_transfer": False})
    cl = client.login(t["keeper"])
    r = cl.post("/api/inventory/adjust", json={"product_id": t["p"].id, "warehouse_id": t["wh"].id, "new_quantity": 1, "reason": "test"})
    assert r.status_code == 403
    r = cl.post("/api/inventory/chiqims", json={"warehouse_id": t["wh"].id, "items": [{"product_id": t["p"].id, "quantity": 1, "type": "brak"}]})
    assert r.status_code == 403
    r = cl.post("/api/products/", json={"name": "Yangi", "barcode": "", "sale_price": 1000})
    assert r.status_code == 403 and "tovar" in r.json()["detail"]
    r = cl.post("/api/inventory/receive", json={"warehouse_id": t["wh"].id, "items": [{"product_id": t["p"].id, "quantity": 1}]})
    assert r.status_code == 403 and "kirim" in r.json()["detail"]
    wh2 = mk.warehouse(t["c"], t["b"])
    r = cl.post("/api/transfers", json={"from_warehouse_id": t["wh"].id, "to_warehouse_id": wh2.id,
                                         "items": [{"product_id": t["p"].id, "quantity": 1}]})
    assert r.status_code == 403
    q = db.query(StockLevel).filter(StockLevel.product_id == t["p"].id, StockLevel.warehouse_id == t["wh"].id).one()
    db.refresh(q)
    assert float(q.quantity) == 50.0
