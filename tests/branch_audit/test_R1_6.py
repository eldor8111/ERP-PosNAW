"""R1.6 — Vaqtga bog'liq menyu va narx: davr hisoblash (hafta kuni, yarim tundan o'tish, butun kun), "faqat shu
vaqtda" cheklovi (chekka qo'shish, stop-list, oflayn sinxronlash cheklanmaydi), maxsus narx va foiz chegirma (taom
va kategoriya, eng arzoni), filial narxi, mijoz menyusi va desktop bootstrap narxi, qoidalar tekshiruvi,
oldindan ko'rish, ruxsatlar.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R1_6.py -q -p no:cacheprovider
"""
from datetime import datetime, time, timedelta, timezone
from decimal import Decimal as D

import pytest

from app.models.branch_price import BranchProductPrice
from app.models.category import Category
from app.models.restaurant import RestaurantMenuPeriod
from app.models.restaurant_order import RestaurantOrder
from app.services import restaurant_orders as svc
from app.services import restaurant_pricing as pricing
from tests.branch_audit.test_R5 import RP

O = "/api/restaurant/orders"
MP = "/api/restaurant/menu-periods"
MON_9 = datetime(2026, 11, 30, 9, 0)      # dushanba 09:00
MON_15 = datetime(2026, 11, 30, 15, 0)
SAT_9 = datetime(2026, 12, 5, 9, 0)        # shanba


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    yield


@pytest.fixture
def rp(db, mk):
    r = RP(db, mk)
    r.drinks = Category(company_id=r.c.id, name="Ichimliklar")
    db.add(r.drinks)
    db.flush()
    r.cola.category_id = r.drinks.id
    db.flush()
    return r


def _at(monkeypatch, when):
    monkeypatch.setattr(pricing, "local_now", lambda: when)


def _period(cl, **kw):
    body = {"name": "Nonushta", "start_time": "08:00", "end_time": "11:00", "weekdays": [1, 2, 3, 4, 5], "rules": []}
    body.update(kw)
    r = cl.post(MP, json=body)
    assert r.status_code == 201, r.text
    return r.json()


def _add(cl, rp, pid, table=0):
    oid = rp.open(cl, table)["id"]
    return oid, cl.post(f"{O}/{oid}/items", json={"items": [{"product_id": pid, "quantity": 1}]})


def test_period_active_rules():
    p = RestaurantMenuPeriod(name="N", start_time=time(8), end_time=time(11), weekdays=[1, 2, 3, 4, 5], is_active=True)
    assert pricing.period_active(p, MON_9) and not pricing.period_active(p, MON_15)
    assert not pricing.period_active(p, SAT_9)
    assert not pricing.period_active(p, datetime(2026, 11, 30, 11, 0))            # tugash vaqti kirmaydi
    night = RestaurantMenuPeriod(name="T", start_time=time(22), end_time=time(2), weekdays=[5], is_active=True)
    assert pricing.period_active(night, datetime(2026, 12, 4, 23, 0))              # juma 23:00
    assert pricing.period_active(night, datetime(2026, 12, 5, 1, 30))              # shanba 01:30 (juma kechasi)
    assert not pricing.period_active(night, datetime(2026, 12, 6, 1, 30))          # yakshanba 01:30
    allday = RestaurantMenuPeriod(name="A", start_time=time(0), end_time=time(0), weekdays=[], is_active=True)
    assert pricing.period_active(allday, SAT_9)
    allday.is_active = False
    assert not pricing.period_active(allday, SAT_9)


def test_only_rule_blocks_outside_window(rp, client, db, monkeypatch):
    admin = client.login(rp.admin)
    _period(admin, rules=[{"product_id": rp.salad.id, "mode": "only"}])
    cl = client.login(rp.cashier)
    _at(monkeypatch, MON_15)
    _, r = _add(cl, rp, rp.salad.id)
    assert r.status_code == 409 and r.json()["detail"]["code"] == "TIME_OFF" and "08:00-11:00" in r.json()["detail"]["message"]
    st = cl.get("/api/restaurant/stop-list", params={"branch_id": rp.b.id}).json()
    assert rp.salad.id in st["unavailable"] and "Nonushta" in st["time_off"][str(rp.salad.id)]
    _at(monkeypatch, MON_9)
    _, r = _add(cl, rp, rp.salad.id, table=1)
    assert r.status_code == 200, r.text
    assert cl.get("/api/restaurant/stop-list", params={"branch_id": rp.b.id}).json()["active_periods"] == ["Nonushta"]
    # oflayn sotilgan taom sinxronlashda rad etilmaydi
    _at(monkeypatch, MON_15)
    import uuid
    op = {"op_id": uuid.uuid4().hex, "order_uuid": uuid.uuid4().hex, "offline_no": "O-1", "table_id": rp.tables[2].id,
          "guests": 1, "opened_at": (datetime.now(timezone.utc) - timedelta(minutes=20)).isoformat(),
          "items": [{"product_id": rp.salad.id, "quantity": 1, "unit_price": 20000}]}
    res = cl.post("/api/restaurant/offline/sync", json={"branch_id": rp.b.id, "device": "K", "op": op})
    assert res.status_code == 200, res.text


def test_price_and_pct_rules_lowest_wins(rp, client, db, monkeypatch):
    admin = client.login(rp.admin)
    _period(admin, name="Happy hour", start_time="14:00", end_time="18:00", weekdays=[],
            rules=[{"category_id": rp.drinks.id, "mode": "pct", "pct": 30},
                   {"product_id": rp.osh.id, "mode": "price", "price": 39000}])
    _period(admin, name="Kunduzgi", start_time="12:00", end_time="16:00", weekdays=[],
            rules=[{"product_id": rp.cola.id, "mode": "price", "price": 8000}])
    cl = client.login(rp.cashier)
    _at(monkeypatch, MON_15)
    oid, r = _add(cl, rp, rp.cola.id)
    assert r.status_code == 200
    o = db.get(RestaurantOrder, oid)
    assert o.items[0].unit_price == D("7000")                                     # 10000 - 30% < 8000
    cl.post(f"{O}/{oid}/items", json={"items": [{"product_id": rp.osh.id, "quantity": 1}]})
    db.refresh(o)
    assert sorted(float(i.unit_price) for i in o.items) == [7000.0, 39000.0]
    st = cl.get("/api/restaurant/stop-list", params={"branch_id": rp.b.id}).json()
    assert st["prices"][str(rp.cola.id)] == 7000 and st["price_labels"][str(rp.osh.id)] == "Happy hour"
    # desktop bootstrap narxi
    boot = cl.get("/api/restaurant/offline/bootstrap", params={"branch_id": rp.b.id}).json()
    assert {m["name"]: m["price"] for m in boot["menu"]}["Cola"] == 7000
    # davrdan tashqarida asl narx; qo'shilgan qator narxi o'zgarmaydi
    _at(monkeypatch, MON_9)
    oid2, _ = _add(cl, rp, rp.cola.id, table=1)
    assert db.get(RestaurantOrder, oid2).items[0].unit_price == D("10000")
    db.refresh(o)
    assert sorted(float(i.unit_price) for i in o.items) == [7000.0, 39000.0]


def test_branch_price_and_public_menu(rp, client, db, monkeypatch):
    db.add(BranchProductPrice(company_id=rp.c.id, branch_id=rp.b.id, product_id=rp.osh.id, sale_price=D("55000")))
    db.flush()
    admin = client.login(rp.admin)
    _period(admin, name="Lanch", start_time="12:00", end_time="16:00", weekdays=[],
            rules=[{"product_id": rp.osh.id, "mode": "pct", "pct": 10}])
    cl = client.login(rp.cashier)
    _at(monkeypatch, MON_9)
    oid, _ = _add(cl, rp, rp.osh.id)
    assert db.get(RestaurantOrder, oid).items[0].unit_price == D("55000")          # filial narxi
    _at(monkeypatch, MON_15)
    oid2, _ = _add(cl, rp, rp.osh.id, table=1)
    assert db.get(RestaurantOrder, oid2).items[0].unit_price == D("49500")         # filial narxidan 10%
    # QR menyu narxi
    admin = client.login(rp.admin)
    tok = admin.get("/api/restaurant/qr/tables", params={"branch_id": rp.b.id}).json()["tables"][0]["token"]
    menu = client.get(f"/api/public/qr/{tok}").json()["menu"]["items"]
    osh = next(i for i in menu if i["name"] == "Osh")
    assert osh["price"] == 49500 and osh["period"] == "Lanch"
    prev = admin.get(f"{MP}/preview", params={"branch_id": rp.b.id, "at": "2026-11-30T15:00"}).json()
    row = next(x for x in prev["items"] if x["name"] == "Osh")
    assert row["branch_price"] == 55000 and row["price"] == 49500 and prev["active_periods"] == ["Lanch"]


def test_validation_crud_and_permissions(rp, client, mk):
    admin = client.login(rp.admin)
    bad = [
        {"name": "", "start_time": "08:00", "end_time": "11:00"},
        {"name": "X", "start_time": "8", "end_time": "11:00"},
        {"name": "X", "start_time": "08:00", "end_time": "11:00", "weekdays": [8]},
        {"name": "X", "start_time": "08:00", "end_time": "11:00", "rules": [{"mode": "only"}]},
        {"name": "X", "start_time": "08:00", "end_time": "11:00",
         "rules": [{"product_id": rp.osh.id, "category_id": rp.drinks.id, "mode": "only"}]},
        {"name": "X", "start_time": "08:00", "end_time": "11:00", "rules": [{"category_id": rp.drinks.id, "mode": "price", "price": 1}]},
        {"name": "X", "start_time": "08:00", "end_time": "11:00", "rules": [{"product_id": rp.osh.id, "mode": "pct", "pct": 120}]},
        {"name": "X", "start_time": "08:00", "end_time": "11:00", "rules": [{"product_id": 999999, "mode": "only"}]},
        {"name": "X", "start_time": "08:00", "end_time": "11:00", "branch_id": mk.branch(mk.company()).id},
    ]
    for body in bad:
        assert admin.post(MP, json=body).status_code == 400, body
    p = _period(admin, rules=[{"product_id": rp.salad.id, "mode": "only"}])
    upd = admin.put(f"{MP}/{p['id']}", json={"end_time": "12:00", "rules": [{"product_id": rp.salad.id, "mode": "price", "price": 15000}]})
    assert upd.status_code == 200 and upd.json()["end_time"] == "12:00" and upd.json()["rules"][0]["mode"] == "price"
    lst = admin.get(MP).json()
    assert [x["name"] for x in lst["periods"]] == ["Nonushta"]
    assert client.login(rp.cashier).post(MP, json={"name": "Y", "start_time": "08:00", "end_time": "09:00"}).status_code == 403
    assert client.login(rp.cashier).get(MP).status_code == 200
    admin = client.login(rp.admin)
    assert admin.delete(f"{MP}/{p['id']}").status_code == 200 and admin.get(MP).json()["periods"] == []
