"""Fast-food: kiosk va buyurtma raqami ekrani. Qurilma turlari (kiosk, board; ofitsiant PIN bilan kira olmaydi),
kiosk menyusi, kiosk buyurtmasi (stolsiz, raqam, qoralama), kassada to'lov -> oshxonaga, raqam ekrani
(tayyorlanmoqda -> tayyor -> berildi), darhol oshxonaga rejimi, sozlamalar, bekor qilingan qurilma, oddiy restoranda
to'lov taomlarni "berildi" qiladi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_RF_kiosk.py -q -p no:cacheprovider
"""
import pytest

from app.models.restaurant_order import KitchenTicket, RestaurantOrder
from app.services import restaurant_kiosk as kiosk
from app.services import restaurant_orders as svc
from tests.branch_audit.test_R5 import RP

O = "/api/restaurant/orders"
K = "/api/restaurant/kiosk"


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    kiosk._hits.clear()
    yield


@pytest.fixture
def rp(db, mk, client):
    r = RP(db, mk)
    cl = client.login(r.admin)
    assert cl.put("/api/restaurant/settings", json={"order_number_screen": True}).status_code == 200
    r.kiosk = cl.post("/api/restaurant/terminals", json={"name": "Kiosk 1", "branch_id": r.b.id, "kind": "kiosk"}).json()
    r.board = cl.post("/api/restaurant/terminals", json={"name": "Ekran", "branch_id": r.b.id, "kind": "board"}).json()
    assert r.kiosk["kind"] == "kiosk" and r.board["kind"] == "board"
    return r


def _h(dev):
    return {"X-Terminal-Token": dev["token"]}


def _order(client, rp, **kw):
    body = {"order_type": "takeaway", "items": [{"product_id": rp.osh.id, "quantity": 1},
                                                {"product_id": rp.cola.id, "quantity": 2}]}
    body.update(kw)
    return client.post(f"{K}/order", headers=_h(rp.kiosk), json=body)


def _board(client, rp):
    return client.get(f"{K}/board", headers=_h(rp.board)).json()


def test_device_kinds(rp, client):
    menu = client.get(f"{K}/menu", headers=_h(rp.kiosk))
    assert menu.status_code == 200 and menu.json()["options"]["takeaway"] is True
    assert {i["name"] for i in menu.json()["menu"]["items"]} >= {"Osh", "Cola"}
    # tur mos kelmasa rad
    assert client.get(f"{K}/menu", headers=_h(rp.board)).status_code == 401
    assert client.get(f"{K}/board", headers=_h(rp.kiosk)).status_code == 401
    assert client.get(f"{K}/menu").status_code == 401
    # kiosk tokeni bilan ofitsiant sifatida kirib bo'lmaydi
    assert client.get("/api/restaurant/terminal/staff", headers=_h(rp.kiosk)).status_code == 401
    lst = client.login(rp.admin).get("/api/restaurant/terminals").json()
    assert {x["kind"] for x in lst} == {"kiosk", "board"}
    assert client.login(rp.admin).post("/api/restaurant/terminals", json={"name": "X", "kind": "tv"}).status_code == 400
    # bekor qilingan qurilma
    client.login(rp.admin).delete(f"/api/restaurant/terminals/{rp.board['id']}")
    assert client.get(f"{K}/board", headers=_h(rp.board)).status_code == 401


def test_kiosk_order_pay_board_flow(rp, client, db):
    r = _order(client, rp)
    assert r.status_code == 201, r.text
    out = r.json()
    assert out["daily_no"] and out["total"] == 70000 and out["sent"] is False
    o = db.get(RestaurantOrder, out["id"])
    assert o.source == "kiosk" and o.table_id is None and o.order_type == "takeaway" and o.waiter_id is None
    assert all(i.status == "draft" for i in o.items)
    assert _board(client, rp) == {"company": rp.c.name, "preparing": [], "ready": []}      # to'lov kutilmoqda
    # kassir ochiq cheklar ro'yxatida ko'radi va to'laydi -> oshxonaga ketadi
    cl = client.login(rp.cashier)
    assert o.id in [x["id"] for x in cl.get(O, params={"branch_id": rp.b.id}).json()]
    pay = cl.post(f"{O}/{o.id}/pay", json={"payments": [{"type": "card", "amount": 70000}]})
    assert pay.status_code == 200, pay.text
    db.refresh(o)
    assert o.status == "paid" and all(i.status == "sent" for i in o.items)                # fast-food: "berildi" emas
    assert db.query(KitchenTicket).filter(KitchenTicket.order_id == o.id).count() >= 1
    assert _board(client, rp)["preparing"] == [o.daily_no]
    staff = cl.get("/api/restaurant/board", params={"branch_id": rp.b.id}).json()
    assert staff["preparing"][0]["id"] == o.id and staff["preparing"][0]["paid"] is True
    assert cl.post(f"/api/restaurant/board/{o.id}/handed").status_code == 409               # hali tayyor emas
    chef = client.login(rp.admin)                                                          # oshxona ruxsati
    for it in o.items:
        assert chef.post(f"{O}/{o.id}/items/{it.id}/status", json={"status": "ready"}).status_code == 200
    cl = client.login(rp.cashier)
    b = _board(client, rp)
    assert b["ready"] == [o.daily_no] and b["preparing"] == []
    assert cl.post(f"/api/restaurant/board/{o.id}/handed").status_code == 200
    db.refresh(o)
    assert all(i.status == "served" for i in o.items)
    assert _board(client, rp) == {"company": rp.c.name, "preparing": [], "ready": []}


def test_kitchen_on_order_and_options(rp, client, db):
    admin = client.login(rp.admin)
    assert admin.put("/api/restaurant/settings", json={"kiosk_kitchen_on": "order", "kiosk_dine_in": False}).status_code == 200
    assert admin.put("/api/restaurant/settings", json={"kiosk_kitchen_on": "sometimes"}).status_code == 400
    assert _order(client, rp, order_type="dine_in").status_code == 400
    r = _order(client, rp)
    assert r.status_code == 201 and r.json()["sent"] is True
    assert _board(client, rp)["preparing"] == [r.json()["daily_no"]]                      # to'lovdan oldin oshxonada
    assert client.get(f"{K}/menu", headers=_h(rp.kiosk)).json()["options"] == {"dine_in": False, "takeaway": True,
                                                                               "kitchen_on": "order"}
    assert _order(client, rp, items=[]).status_code == 400
    assert _order(client, rp, items=[{"product_id": rp.osh.id, "quantity": 99}]).status_code == 400


def test_dine_in_kiosk_and_rate_limit(rp, client, db):
    r = _order(client, rp, order_type="dine_in", items=[{"product_id": rp.cola.id, "quantity": 1}])
    assert r.status_code == 201
    o = db.get(RestaurantOrder, r.json()["id"])
    assert o.order_type == "dine_in" and o.table_id is None
    kiosk._hits.clear()
    for _ in range(kiosk.ORDER_LIMIT):
        kiosk._hits[rp.kiosk["id"]].append(__import__("time").monotonic())
    assert _order(client, rp).status_code == 429


def test_full_service_payment_still_serves(rp, client, db):
    client.login(rp.admin).put("/api/restaurant/settings", json={"order_number_screen": False})
    cl = client.login(rp.cashier)
    oid = rp.ready_check(cl, {"product_id": rp.cola.id})
    cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "cash", "amount": 11000}]})
    assert all(i.status == "served" for i in db.get(RestaurantOrder, oid).items)


def test_kds_shows_paid_fast_food_order(rp, client, db):
    oid = _order(client, rp).json()["id"]
    cl = client.login(rp.cashier)
    cl.post(f"{O}/{oid}/pay", json={"payments": [{"type": "cash", "amount": 70000}]})
    kds = client.login(rp.admin).get("/api/restaurant/kds", params={"branch_id": rp.b.id})
    assert kds.status_code == 200, kds.text
    assert f'"order_id": {oid}' in __import__("json").dumps(kds.json()) or f'"id": {oid}' in __import__("json").dumps(kds.json())
