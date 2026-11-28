"""R8.3 — Stol QR menyusi: QR tokenlari (yaratish, qayta yaratish, ruxsat), ochiq menyu, mehmon buyurtmasi
(sozlama, stol chekiga qo'shilishi, qoralama yoki darhol oshxonaga, pre-chekdan keyin rad, stop-list, cheklov),
ofitsiant va hisob chaqiruvi (takrorlanmaydi, zalda ko'rinadi, bajarildi, to'lovda yopiladi), noto'g'ri token,
QR menyu o'chirilgani, desktop oflayn bootstrap'da QR cheki ko'rinishi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R8_3.py -q -p no:cacheprovider
"""
import pytest

from app.models.restaurant import RestaurantTableCall
from app.models.restaurant_order import RestaurantOrder
from app.models.user import UserRole
from app.services import restaurant_orders as svc
from app.services import restaurant_qr as qr
from tests.branch_audit.test_R5 import RP

O = "/api/restaurant/orders"
P = "/api/public/qr"


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    qr._order_hits.clear()
    yield


@pytest.fixture
def rp(db, mk):
    return RP(db, mk)


def _tokens(client, rp):
    r = client.login(rp.admin).get("/api/restaurant/qr/tables", params={"branch_id": rp.b.id})
    assert r.status_code == 200, r.text
    return r.json()


def _enable(client, rp, **kw):
    body = {"qr_order_enabled": True, **kw}
    assert client.login(rp.admin).put("/api/restaurant/settings", json=body).status_code == 200


def _order(client, token, *rows, **kw):
    rows = rows or ({"product_id": None, "quantity": 1},)
    return client.post(f"{P}/{token}/order", json={"items": list(rows), **kw})


def test_tokens_and_public_menu(rp, client, db):
    data = _tokens(client, rp)
    assert len(data["tables"]) == len(rp.tables) and all(t["token"] for t in data["tables"])
    assert data["settings"]["qr_order_enabled"] is False and data["settings"]["qr_menu_enabled"] is True
    tok = data["tables"][0]["token"]
    assert _tokens(client, rp)["tables"][0]["token"] == tok                      # barqaror
    out = client.get(f"{P}/{tok}").json()
    assert out["table"]["name"] == rp.tables[0].name and out["company"]["name"] == rp.c.name
    assert out["features"] == {"order": False, "call": True} and out["order"] is None
    assert {i["name"] for i in out["menu"]["items"]} >= {"Osh", "Cola"} and out["service_pct"] == 10
    # qayta yaratish: eski QR ishlamaydi
    new = client.login(rp.admin).post(f"/api/restaurant/qr/tables/{rp.tables[0].id}/regenerate").json()["token"]
    assert new != tok and client.get(f"{P}/{tok}").status_code == 404 and client.get(f"{P}/{new}").status_code == 200
    # kassir QR kodlarni boshqara olmaydi
    assert client.login(rp.cashier).get("/api/restaurant/qr/tables", params={"branch_id": rp.b.id}).status_code == 403
    assert client.get(f"{P}/yoq-token").status_code == 404


def test_guest_order_flow(rp, client, db):
    tok = _tokens(client, rp)["tables"][1]["token"]
    r = _order(client, tok, {"product_id": rp.osh.id, "quantity": 2})
    assert r.status_code == 403                                                  # sukut: QR buyurtma o'chiq
    _enable(client, rp)
    r = _order(client, tok, {"product_id": rp.osh.id, "quantity": 2, "comment": "achchiq"}, comment="tezroq")
    assert r.status_code == 201, r.text
    assert r.json()["items"][0]["status"] == "waiting" and r.json()["total"] == 110000   # xizmat haqi 10%
    o = db.query(RestaurantOrder).filter(RestaurantOrder.table_id == rp.tables[1].id).one()
    assert o.source == "qr" and o.order_type == "dine_in" and o.waiter_id is None and o.comment == "tezroq"
    assert all(i.status == "draft" and i.created_by is None for i in o.items)
    calls = db.query(RestaurantTableCall).filter(RestaurantTableCall.table_id == rp.tables[1].id).all()
    assert [c.kind for c in calls] == ["order"] and calls[0].order_id == o.id

    # ikkinchi buyurtma shu chekka qo'shiladi, chaqiruv takrorlanmaydi
    _order(client, tok, {"product_id": rp.cola.id, "quantity": 1})
    db.refresh(o)
    assert len(o.items) == 2 and db.query(RestaurantOrder).filter(RestaurantOrder.table_id == rp.tables[1].id).count() == 1
    assert db.query(RestaurantTableCall).filter(RestaurantTableCall.table_id == rp.tables[1].id).count() == 1

    cl = client.login(rp.cashier)
    st = {x["table_id"]: x for x in cl.get("/api/restaurant/tables/status", params={"branch_id": rp.b.id}).json()}
    assert st[rp.tables[1].id]["calls"][0]["kind"] == "order"
    view = cl.get(f"{O}/{o.id}").json()
    assert all(i["guest"] for i in view["items"])
    # ofitsiant oshxonaga yuboradi -> mehmon "tayyorlanmoqda" ko'radi
    assert cl.post(f"{O}/{o.id}/send", json={}).status_code == 200
    assert {i["status"] for i in client.get(f"{P}/{tok}").json()["order"]["items"]} == {"cooking"}
    # desktop oflayn bootstrap QR chekini ko'radi
    boot = cl.get("/api/restaurant/offline/bootstrap", params={"branch_id": rp.b.id}).json()
    assert o.id in [x["id"] for x in boot["open_orders"]]
    # pre-chekdan keyin mehmon qo'sha olmaydi
    assert cl.post(f"{O}/{o.id}/precheck", json={}).status_code == 200
    r = _order(client, tok, {"product_id": rp.cola.id, "quantity": 1})
    assert r.status_code == 409 and "Hisob" in r.json()["detail"]


def test_auto_send_and_stop_list(rp, client, db):
    _enable(client, rp, qr_auto_send_kitchen=True)
    tok = _tokens(client, rp)["tables"][2]["token"]
    r = _order(client, tok, {"product_id": rp.osh.id, "quantity": 1})
    assert r.status_code == 201 and r.json()["items"][0]["status"] == "cooking"
    from app.services.restaurant_stops import upsert
    upsert(db, rp.admin, rp.c.id, rp.b.id, rp.cola, {"stopped": True})
    db.flush()
    assert _order(client, tok, {"product_id": rp.cola.id, "quantity": 1}).status_code in (400, 409)
    assert _order(client, tok, {"product_id": rp.osh.id, "quantity": 0}).status_code == 400
    assert _order(client, tok).status_code in (400, 422)


def test_rate_limit(rp, client):
    _enable(client, rp)
    tok = _tokens(client, rp)["tables"][3]["token"]
    for _ in range(qr.ORDER_LIMIT):
        assert _order(client, tok, {"product_id": rp.cola.id, "quantity": 1}).status_code == 201
    assert _order(client, tok, {"product_id": rp.cola.id, "quantity": 1}).status_code == 429


def test_calls_resolve_and_payment_closes(rp, client, db):
    _enable(client, rp)
    tok = _tokens(client, rp)["tables"][0]["token"]
    r1 = client.post(f"{P}/{tok}/call", json={"kind": "waiter"}).json()
    r2 = client.post(f"{P}/{tok}/call", json={"kind": "waiter"}).json()
    assert r1["created"] is True and r2["created"] is False
    assert client.post(f"{P}/{tok}/call", json={"kind": "dance"}).status_code == 400
    assert client.get(f"{P}/{tok}").json()["pending_calls"] == ["waiter"]
    cl = client.login(rp.cashier)
    calls = cl.get("/api/restaurant/calls", params={"branch_id": rp.b.id}).json()
    assert len(calls) == 1 and calls[0]["kind"] == "waiter" and calls[0]["table_name"] == rp.tables[0].name
    assert cl.post(f"/api/restaurant/calls/{calls[0]['id']}/resolve").status_code == 200
    assert cl.get("/api/restaurant/calls", params={"branch_id": rp.b.id}).json() == []
    # buyurtma + hisob chaqiruvi, to'lovda hammasi yopiladi
    _order(client, tok, {"product_id": rp.cola.id, "quantity": 1})
    client.post(f"{P}/{tok}/call", json={"kind": "bill"})
    o = db.query(RestaurantOrder).filter(RestaurantOrder.table_id == rp.tables[0].id).one()
    cl.post(f"{O}/{o.id}/send", json={})
    assert cl.post(f"{O}/{o.id}/pay", json={"payments": [{"type": "cash", "amount": 11000}]}).status_code == 200
    assert cl.get("/api/restaurant/calls", params={"branch_id": rp.b.id}).json() == []


def test_disabled_and_permissions(rp, client, mk, db):
    tok = _tokens(client, rp)["tables"][0]["token"]
    _enable(client, rp, qr_call_enabled=False)
    assert client.post(f"{P}/{tok}/call", json={"kind": "waiter"}).status_code == 403
    client.login(rp.admin).put("/api/restaurant/settings", json={"qr_menu_enabled": False})
    assert client.get(f"{P}/{tok}").status_code == 404
    client.login(rp.admin).put("/api/restaurant/settings", json={"qr_menu_enabled": True})
    rp.tables[0].is_active = False
    db.flush()
    assert client.get(f"{P}/{tok}").status_code == 404
    chef = mk.user(rp.c, role=UserRole.cashier, branch=rp.b, permissions={"restaurant": {"orders": False, "kitchen": True}})
    assert client.login(chef).get("/api/restaurant/calls", params={"branch_id": rp.b.id}).status_code == 403
