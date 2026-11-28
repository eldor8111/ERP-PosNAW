"""R8.4 — Restoranda mijozlar va sodiqlik: qidiruv (telefon, karta, ism), tez qo'shish (telefon takrori), chekka
biriktirish va shaxsiy chegirma (avtomatik, almashtirilganda olib tashlanadi), tug'ilgan kun chegirmasi (muddat,
yiliga bir marta, sozlama, kattaroq chegirma), bonus (keshbek) bilan to'lov va keshbek yig'ilishi, tashriflar va
o'rtacha chek, mijozlar hisoboti, mijoz kartasida tug'ilgan sana.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R8_4.py -q -p no:cacheprovider
"""
from datetime import date, timedelta
from decimal import Decimal as D

import pytest

from app.models.customer import Customer
from app.models.restaurant_order import RestaurantOrder
from app.models.sale import Sale
from app.models.user import UserRole
from app.services import restaurant_loyalty as loy
from app.services import restaurant_orders as svc
from tests.branch_audit.test_R5 import RP

O = "/api/restaurant/orders"


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    yield


@pytest.fixture
def rp(db, mk):
    r = RP(db, mk)
    today = loy._today()
    r.ali = Customer(company_id=r.c.id, name="Ali Valiyev", phone="998901112233", card_number="2900000000017",
                     cashback_percent=D("5"), bonus_balance=D("20000"), discount_percent=D("0"), is_active=True,
                     birth_date=date(1990, today.month, today.day) if not (today.month == 2 and today.day == 29)
                     else date(1992, 2, 29))
    r.vali = Customer(company_id=r.c.id, name="Vali Karimov", phone="998935556677", discount_percent=D("5"),
                      is_active=True, birth_date=today.replace(year=1985) - timedelta(days=40))
    db.add_all([r.ali, r.vali])
    db.flush()
    return r


def _check(rp, cl, *rows, table=0):
    rows = rows or ({"product_id": rp.osh.id, "quantity": 2},)
    return rp.ready_check(cl, *rows, table=table)


def _attach(cl, oid, cid):
    r = cl.put(f"{O}/{oid}/customer", json={"customer_id": cid})
    assert r.status_code == 200, r.text
    return r.json()


def test_lookup_and_quick_create(rp, client, db):
    cl = client.login(rp.cashier)
    by_phone = cl.get("/api/restaurant/customers/lookup", params={"q": "90 111"}).json()
    assert [c["name"] for c in by_phone] == ["Ali Valiyev"]
    assert by_phone[0]["bonus_balance"] == 20000 and by_phone[0]["tier"] == "Standard" and by_phone[0]["visits"] == 0
    assert cl.get("/api/restaurant/customers/lookup", params={"q": "2900000000017"}).json()[0]["id"] == rp.ali.id
    assert cl.get("/api/restaurant/customers/lookup", params={"q": "karim"}).json()[0]["id"] == rp.vali.id
    assert cl.get("/api/restaurant/customers/lookup", params={"q": "x"}).json() == []
    r = cl.post("/api/restaurant/customers", json={"name": "Yangi Mehmon", "phone": "90 123 45 67",
                                                   "birth_date": "1995-05-20"})
    assert r.status_code == 201, r.text
    c = db.get(Customer, r.json()["id"])
    assert c.phone == "998901234567" and c.birth_date == date(1995, 5, 20) and c.company_id == rp.c.id
    dup = cl.post("/api/restaurant/customers", json={"name": "Boshqa", "phone": "+998 90 123-45-67"})
    assert dup.status_code == 409 and dup.json()["detail"]["code"] == "CUSTOMER_EXISTS"
    assert cl.post("/api/restaurant/customers", json={"name": " "}).status_code == 400


def test_attach_personal_discount_and_switch(rp, client):
    cl = client.login(rp.cashier)
    oid = _check(rp, cl)
    out = _attach(cl, oid, rp.vali.id)
    assert out["customer"]["name"] == "Vali Karimov" and out["discount_pct"] == 5
    assert out["discount_reason"] == loy.CUSTOMER_REASON and out["total"] == 104500        # 100000 - 5% + 10%
    out = _attach(cl, oid, rp.ali.id)                                                      # boshqa mijoz: chegirma ketadi
    assert out["discount_pct"] in (None, 0) and out["discount_amount"] == 0 and out["customer"]["id"] == rp.ali.id
    out = cl.put(f"{O}/{oid}/customer", json={"customer_id": None}).json()
    assert out["customer"] is None
    # qo'lda berilgan chegirma mijoz biriktirilganda o'zgarmaydi
    admin = client.login(rp.admin)
    oid2 = _check(rp, admin, table=1)
    admin.post(f"{O}/{oid2}/discount", json={"pct": 10, "reason": "aksiya"})
    out = _attach(admin, oid2, rp.vali.id)
    assert out["discount_pct"] == 10 and out["discount_reason"] == "aksiya"


def test_birthday_discount_rules(rp, client, db):
    cl = client.login(rp.cashier)
    oid = _check(rp, cl)
    out = _attach(cl, oid, rp.ali.id)
    bd = out["customer"]["birthday"]
    assert bd["in_window"] is True and bd["available"] is False                # sozlanmagan (0%)
    assert cl.post(f"{O}/{oid}/birthday-discount").status_code == 400
    assert client.login(rp.admin).put("/api/restaurant/settings", json={"birthday_discount_pct": 15}).status_code == 200
    cl = client.login(rp.cashier)
    assert cl.get(f"{O}/{oid}").json()["customer"]["birthday"]["available"] is True
    r = cl.post(f"{O}/{oid}/birthday-discount")
    assert r.status_code == 200, r.text
    assert r.json()["discount_pct"] == 15 and r.json()["discount_reason"] == loy.BIRTHDAY_REASON
    assert cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "cash", "amount": 93500}]}).status_code == 200
    # yiliga bir marta
    oid2 = _check(rp, cl, table=1)
    out = _attach(cl, oid2, rp.ali.id)
    assert out["customer"]["birthday"]["used"] is True and out["customer"]["birthday"]["available"] is False
    r = cl.post(f"{O}/{oid2}/birthday-discount")
    assert r.status_code == 409 and "bu yil" in r.json()["detail"]
    # muddati emas (40 kun oldin o'tgan)
    oid3 = _check(rp, cl, table=2)
    _attach(cl, oid3, rp.vali.id)
    assert cl.post(f"{O}/{oid3}/birthday-discount").status_code == 409
    # mijozsiz
    oid4 = _check(rp, cl, table=3)
    assert cl.post(f"{O}/{oid4}/birthday-discount").status_code == 400


def test_birthday_delta_year_edges():
    assert loy.birthday_delta(date(1990, 1, 2), date(2026, 12, 31)) == 2
    assert loy.birthday_delta(date(1990, 12, 30), date(2027, 1, 1)) == -2
    assert loy.birthday_delta(date(1992, 2, 29), date(2027, 2, 28)) == 0
    assert loy.birthday_delta(None, date(2027, 1, 1)) is None


def test_cashback_payment_accrual_and_stats(rp, client, db):
    cl = client.login(rp.cashier)
    oid = _check(rp, cl, {"product_id": rp.cola.id, "quantity": 3})                    # 30000 + 10% = 33000
    # mijozsiz bonus bilan to'lab bo'lmaydi
    r = cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "cashback", "amount": 10000},
                                                    {"type": "cash", "amount": 23000}]})
    assert r.status_code == 400 and "mijoz" in r.json()["detail"].lower()
    _attach(cl, oid, rp.ali.id)
    r = cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "cashback", "amount": 10000},
                                                    {"type": "cash", "amount": 23000}]})
    assert r.status_code == 200, r.text
    db.refresh(rp.ali)
    sale = db.get(Sale, r.json()["sale"]["id"])
    assert sale.customer_id == rp.ali.id
    # 20000 bonusdan 10000 yechildi, keyin keshbek 5% qo'shildi
    assert rp.ali.bonus_balance == D("20000") - D("10000") + D(str(sale.cashback_earned or 0))
    assert D(str(sale.cashback_earned or 0)) > 0
    # bonusdan ko'p to'lab bo'lmaydi
    oid2 = _check(rp, cl, {"product_id": rp.osh.id, "quantity": 2}, table=1)
    _attach(cl, oid2, rp.ali.id)
    r = cl.post(f"{O}/{oid2}/pay", json={"payments": [{"type": "cashback", "amount": 110000}]})
    assert r.status_code == 400
    cl.post(f"{O}/{oid2}/pay", json={"payments": [{"type": "cash", "amount": 110000}]})
    card = cl.get("/api/restaurant/customers/lookup", params={"q": "Ali"}).json()[0]
    assert card["visits"] == 2 and card["spent"] == 143000 and card["avg_check"] == 71500 and card["last_visit"]


def test_report_and_permissions(rp, client, mk, db):
    cl = client.login(rp.admin)
    a = _check(rp, cl)
    _attach(cl, a, rp.ali.id)
    cl.post(f"{O}/{a}/pay", json={"payments": [{"type": "cash", "amount": 110000}]})
    b = _check(rp, cl, {"product_id": rp.cola.id, "quantity": 1}, table=1)
    cl.post(f"{O}/{b}/pay", json={"payments": [{"type": "cash", "amount": 11000}]})
    rep = cl.get("/api/restaurant/reports/customers").json()
    assert rep["orders"] == 2 and rep["identified_orders"] == 1 and rep["customers"] == 1
    assert rep["identified_share"] == pytest.approx(110000 / 121000 * 100, abs=0.1)
    assert rep["top"][0]["name"] == "Ali Valiyev" and rep["top"][0]["visits"] == 1
    assert rep["avg_check_identified"] == 110000 and rep["avg_check_anonymous"] == 11000
    assert [u["name"] for u in rep["upcoming_birthdays"]] == ["Ali Valiyev"]
    chef = mk.user(rp.c, role=UserRole.cashier, branch=rp.b, permissions={"restaurant": {"orders": False, "kitchen": True}})
    assert client.login(chef).get("/api/restaurant/customers/lookup", params={"q": "Ali"}).status_code == 403
    # boshqa korxona mijozi biriktirilmaydi
    other = mk.company()
    foreign = Customer(company_id=other.id, name="Begona", is_active=True)
    db.add(foreign)
    db.flush()
    c2 = _check(rp, client.login(rp.cashier), table=2)
    assert client.login(rp.cashier).put(f"{O}/{c2}/customer", json={"customer_id": foreign.id}).status_code == 404


def test_customer_birth_date_in_crm(rp, client):
    cl = client.login(rp.admin)
    r = cl.post("/api/customers", json={"name": "CRM mijoz", "phone": "998977777777", "birth_date": "2000-01-15"})
    assert r.status_code in (200, 201), r.text
    assert r.json()["birth_date"] == "2000-01-15"
    cid = r.json()["id"]
    assert cl.put(f"/api/customers/{cid}", json={"name": "CRM mijoz", "birth_date": "2001-02-03"}).json()["birth_date"] == "2001-02-03"
    assert cl.put(f"/api/customers/{cid}", json={"name": "CRM mijoz", "birth_date": "2999-01-01"}).status_code == 422
