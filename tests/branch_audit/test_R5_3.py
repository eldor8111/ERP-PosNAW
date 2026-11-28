"""R5.3 — Restoranda smena: yopishdan oldin ochiq cheklar ro'yxati (ogohlantirish, yopish to'xtatilmaydi) va
smena hisobotining restoran qismi (to'langan cheklar, xizmat haqi, choy puli, chegirmalar, bekor qilishlar).

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R5_3.py -q -p no:cacheprovider
"""
import pytest

from app.models.user import UserRole
from app.services import restaurant_orders as svc
from tests.branch_audit.test_R5 import RP

O = "/api/restaurant/orders"


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    yield


@pytest.fixture
def rp(db, mk):
    return RP(db, mk)


def _open_shift(cl, rp):
    r = cl.post("/api/shifts/open", json={"opening_cash": 0, "branch_id": rp.b.id})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def _scenario(rp, cl):
    """A: to'langan (chegirma 10%, choy puli); B: ochiq, bitta taom bekor; C: bekor qilingan chek."""
    a = rp.ready_check(cl, {"product_id": rp.osh.id, "quantity": 2}, table=0)
    assert cl.post(f"{O}/{a}/discount", json={"pct": 10, "reason": "aksiya"}).status_code == 200
    r = cl.post(f"{O}/{a}/pay", json={"payments": [{"type": "cash", "amount": 102000}], "tips": 3000})
    assert r.status_code == 200, r.text

    b = rp.ready_check(cl, {"product_id": rp.osh.id}, {"product_id": rp.cola.id}, table=1)
    cola = next(i for i in cl.get(f"{O}/{b}").json()["items"] if i["name"] == "Cola")
    assert cl.post(f"{O}/{b}/items/{cola['id']}/cancel", json={"reason": "mistake"}).status_code == 200

    c = rp.ready_check(cl, {"product_id": rp.cola.id}, table=2)
    assert cl.post(f"{O}/{c}/cancel", json={"reason": "mistake"}).status_code == 200

    # faqat qoralama bo'lgan taom o'chirilsa bekor qilish hisoblanmaydi
    d = rp.ready_check(cl, {"product_id": rp.cola.id}, table=3, send=False)
    did = cl.get(f"{O}/{d}").json()["items"][0]["id"]
    assert cl.post(f"{O}/{d}/items/{did}/cancel", json={}).status_code == 200
    return a, b, c, d


def test_summary_and_open_orders(rp, client):
    cl = client.login(rp.admin)
    sid = _open_shift(cl, rp)
    a, b, c, d = _scenario(rp, cl)

    out = cl.get(f"/api/shifts/{sid}/restaurant").json()
    assert out["enabled"] is True
    assert out["paid_orders"] == 1 and out["revenue"] == 99000
    assert out["service_total"] == 9000 and out["tips_total"] == 3000
    assert out["discount_total"] == 10000 and out["discount_orders"] == 1
    assert out["cancelled_items"] == 2 and out["cancelled_items_total"] == 20000
    assert out["cancelled_orders"] == 1
    ids = [o["id"] for o in out["open_orders"]]
    assert ids == [b, d]                                     # ochilish tartibida, bekor qilingan C yo'q
    ob = out["open_orders"][0]
    assert ob["table_name"] == rp.tables[1].name and ob["hall_name"] and ob["total"] == 55000
    assert ob["status"] == "open" and ob["daily_no"]
    assert out["open_total"] == 55000                        # D bo'sh (0)

    z = cl.get(f"/api/shifts/{sid}/z-report").json()
    assert z["restaurant"]["service_total"] == 9000 and len(z["restaurant"]["open_orders"]) == 2


def test_close_warns_but_does_not_block(rp, client):
    cl = client.login(rp.admin)
    sid = _open_shift(cl, rp)
    _scenario(rp, cl)
    r = cl.post(f"/api/shifts/{sid}/close", json={"closing_cash": 102000})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "closed"
    assert any("2 ta ochiq chek" in w for w in r.json()["warnings"])

    after = cl.get(f"/api/shifts/{sid}/restaurant").json()
    assert after["open_orders"] == [] and after["paid_orders"] == 1      # yopilgan smenada ro'yxat yo'q
    # cheklar ochiq qoladi va keyingi smenada to'lanadi
    sid2 = _open_shift(cl, rp)
    assert len(cl.get(f"/api/shifts/{sid2}/restaurant").json()["open_orders"]) == 2


def test_no_warning_without_open_orders(rp, client):
    cl = client.login(rp.admin)
    sid = _open_shift(cl, rp)
    r = cl.post(f"/api/shifts/{sid}/close", json={"closing_cash": 0})
    assert r.status_code == 200 and not any("ochiq chek" in w for w in r.json()["warnings"])


def test_other_branch_orders_not_listed(rp, client, mk, db):
    cl = client.login(rp.admin)
    rp.ready_check(cl, {"product_id": rp.cola.id}, table=0)
    b2 = mk.branch(rp.c)
    cashier2 = mk.user(rp.c, role=UserRole.admin, branch=b2)
    r = client.login(cashier2).post("/api/shifts/open", json={"opening_cash": 0, "branch_id": b2.id})
    assert r.status_code == 201, r.text
    out = client.login(cashier2).get(f"/api/shifts/{r.json()['id']}/restaurant").json()
    assert out["enabled"] is True and out["open_orders"] == [] and out["paid_orders"] == 0


def test_non_restaurant_company(client, mk):
    c = mk.company()
    b = mk.branch(c)
    u = mk.user(c, role=UserRole.admin, branch=b)
    cl = client.login(u)
    r = cl.post("/api/shifts/open", json={"opening_cash": 0, "branch_id": b.id})
    assert r.status_code == 201, r.text
    sid = r.json()["id"]
    assert cl.get(f"/api/shifts/{sid}/restaurant").json() == {"enabled": False}
    assert cl.get(f"/api/shifts/{sid}/z-report").json()["restaurant"] is None
