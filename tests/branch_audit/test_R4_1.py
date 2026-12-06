"""R4.1 — Oshxona tiketlarini chop etish navbati: sex filtri, atomar egallash (ikki qurilma bir tiketni ikki
marta chiqarmaydi), qayta chop etish, bekor qilish tiketi, eski tiketlar navbatda yo'q, ruxsat va filial doirasi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R4_1.py -q -p no:cacheprovider
"""
import os
import re
from datetime import datetime, timedelta, timezone

import pytest

from app.models.restaurant_order import KitchenTicket
from app.models.user import UserRole
from app.services import restaurant_orders as svc
from tests.branch_audit.test_R5 import RP

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
O = "/api/restaurant/orders"
P = "/api/restaurant/print"


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    yield


@pytest.fixture
def rp(db, mk):
    r = RP(db, mk)
    r.cook = mk.user(r.c, role=UserRole.warehouse, branch=r.b, permissions={"restaurant": {"kitchen": True}})
    db.flush()
    return r


def _queue(cl, rp, **params):
    r = cl.get(f"{P}/queue", params={"branch_id": rp.b.id, **params})
    assert r.status_code == 200, r.text
    return r.json()


def test_queue_by_station_and_content(rp, client):
    cl = client.login(rp.cashier)
    oid = rp.ready_check(cl, {"product_id": rp.osh.id, "quantity": 2, "comment": "achchiq"},
                         {"product_id": rp.salad.id}, {"product_id": rp.cola.id}, table=0)
    kc = client.login(rp.cook)
    allq = _queue(kc, rp)
    assert len(allq) == 3 and all(t["order_id"] == oid for t in allq)
    hot = _queue(kc, rp, station=str(rp.hot.id))
    assert len(hot) == 1 and hot[0]["station_name"] == "Issiq sex" and hot[0]["table_name"] == "1"
    assert hot[0]["lines"][0]["name"] == "Osh" and hot[0]["lines"][0]["quantity"] == 2
    assert hot[0]["lines"][0]["comment"] == "achchiq" and hot[0]["waiter_name"] == rp.cashier.name
    two = _queue(kc, rp, station=f"{rp.hot.id},{rp.cold.id}")
    assert {t["station_name"] for t in two} == {"Issiq sex", "Sovuq sex"}
    none = _queue(kc, rp, station="none")
    assert [t["lines"][0]["name"] for t in none] == ["Cola"]
    assert kc.get(f"{P}/queue", params={"branch_id": rp.b.id, "station": "abc"}).status_code == 400


def test_claim_is_atomic_and_reprint(rp, client, db):
    cl = client.login(rp.cashier)
    rp.ready_check(cl, {"product_id": rp.osh.id})
    kc = client.login(rp.cook)
    ids = [t["id"] for t in _queue(kc, rp)]
    first = kc.post(f"{P}/claim", json={"ticket_ids": ids}).json()
    assert [t["id"] for t in first] == ids and first[0]["printed_at"] and first[0]["print_attempts"] == 1
    assert kc.post(f"{P}/claim", json={"ticket_ids": ids}).json() == []       # ikkinchi qurilma — bo'sh
    assert _queue(kc, rp) == []
    assert [t["id"] for t in kc.get(f"{P}/recent", params={"branch_id": rp.b.id}).json()] == ids
    assert kc.post(f"{P}/{ids[0]}/reprint").status_code == 200
    again = kc.post(f"{P}/claim", json={"ticket_ids": ids}).json()
    assert again[0]["print_attempts"] == 2
    assert kc.post(f"{P}/999999/reprint").status_code == 404


def test_cancel_ticket_and_old_tickets_hidden(rp, client, db):
    adm = client.login(rp.admin)
    oid = rp.ready_check(adm, {"product_id": rp.osh.id})
    iid = adm.get(f"{O}/{oid}").json()["items"][0]["id"]
    adm.post(f"{O}/{oid}/items/{iid}/cancel", json={"reason": "mistake"})
    kinds = [t["kind"] for t in _queue(client.login(rp.cook), rp)]
    assert kinds == ["order", "cancel"]
    for t in db.query(KitchenTicket).filter(KitchenTicket.order_id == oid):
        t.created_at = datetime.now(timezone.utc) - timedelta(hours=13)
    db.flush()
    assert _queue(client.login(rp.cook), rp) == []


def test_permissions_and_scope(rp, client, mk):
    from app.services.restaurant import provision_restaurant
    cl = client.login(rp.cashier)
    rp.ready_check(cl, {"product_id": rp.osh.id})
    ids = [t["id"] for t in _queue(cl, rp)]                                   # kassir (orders) ko'ra oladi
    acc = mk.user(rp.c, role=UserRole.accountant, branch=rp.b)
    assert client.login(acc).get(f"{P}/queue", params={"branch_id": rp.b.id}).status_code == 403
    b2 = mk.branch(rp.c)
    provision_restaurant(rp.db, rp.c, b2)
    cook2 = mk.user(rp.c, role=UserRole.warehouse, branch=b2, permissions={"restaurant": {"kitchen": True}})
    c2 = client.login(cook2)
    assert c2.get(f"{P}/queue", params={"branch_id": rp.b.id}).status_code == 403
    assert c2.post(f"{P}/claim", json={"ticket_ids": ids}).json() == []       # boshqa filial tiketi egallanmaydi
    assert c2.post(f"{P}/{ids[0]}/reprint").status_code == 404
    _, _, _, retail = mk.tenant()
    assert client.login(retail).get(f"{P}/queue").status_code == 403


def test_frontend_print_station_wired():
    app_jsx = open(os.path.join(ROOT, 'frontend/src/App.jsx'), encoding='utf-8').read()
    assert "RestaurantPrintStation" in app_jsx and 'path="restaurant/print"' in app_jsx
    assert "path: '/admin/restaurant/print'" in open(os.path.join(ROOT, 'frontend/src/components/AdminLayout.jsx'), encoding='utf-8').read()
    page = open(os.path.join(ROOT, 'frontend/src/pages/admin/restaurant/RestaurantPrintStation.jsx'), encoding='utf-8').read()
    for token in ("/restaurant/print/queue", "/restaurant/print/claim", "/reprint", "kiosk-printing", "contentWindow"):
        assert token in page, token
    keys = set(re.findall(r"'(restPrint\.[\w.]+)'", page)) | {'nav.restaurantPrint'}
    for lang in ('uz', 'ru', 'en'):
        d = open(os.path.join(ROOT, f'frontend/src/i18n/{lang}.js'), encoding='utf-8').read()
        for k in keys:
            assert d.count(f"'{k}':") == 1, (lang, k)


SP = "/api/restaurant/station-printers"


def test_station_printers_per_branch_and_bootstrap(rp, client, mk):
    """Saytda filial printerlari: IP oddiy yozilsa tcp:// bo'ladi, 9100 port tushadi, printer nomi saqlanadi,
    bo'sh qiymat o'chiradi; kassa bootstrap'ida keladi; kassir o'zgartira olmaydi; boshqa filial/sex rad."""
    cl = client.login(rp.admin)
    hot = str(rp.hot.id)
    r = cl.put(SP, json={"branch_id": rp.b.id, "key": hot, "target": " 192.168.1.50 "})
    assert r.status_code == 200, r.text
    assert r.json() == {hot: "tcp://192.168.1.50"}
    cl.put(SP, json={"branch_id": rp.b.id, "key": "receipt", "target": "XP-58C"})
    cl.put(SP, json={"branch_id": rp.b.id, "key": "none", "target": "tcp://10.0.0.7:9100"})
    assert cl.put(SP, json={"branch_id": rp.b.id, "key": hot, "target": "192.168.1.51:9101"}).json()[hot] == "tcp://192.168.1.51:9101"
    assert cl.get(SP, params={"branch_id": rp.b.id}).json() == {
        hot: "tcp://192.168.1.51:9101", "receipt": "XP-58C", "none": "tcp://10.0.0.7"}
    assert cl.put(SP, json={"branch_id": rp.b.id, "key": hot, "target": "300.1.1.1"}).status_code == 400
    assert cl.put(SP, json={"branch_id": rp.b.id, "key": "999999", "target": "1.2.3.4"}).status_code == 400
    assert cl.put(SP, json={"branch_id": rp.b.id, "key": "receipt", "target": ""}).json() == {
        hot: "tcp://192.168.1.51:9101", "none": "tcp://10.0.0.7"}
    boot = client.login(rp.cashier).get("/api/restaurant/offline/bootstrap", params={"branch_id": rp.b.id}).json()
    assert boot["station_printers"] == {hot: "tcp://192.168.1.51:9101", "none": "tcp://10.0.0.7"}
    assert client.login(rp.cashier).put(SP, json={"branch_id": rp.b.id, "key": hot, "target": "1.2.3.4"}).status_code == 403
    _, other_b, _, _ = mk.tenant()
    assert cl.get(SP, params={"branch_id": other_b.id}).status_code == 404


def test_frontend_print_station_printers_wired():
    page = open(os.path.join(ROOT, 'frontend/src/pages/admin/restaurant/RestaurantPrintStation.jsx'), encoding='utf-8').read()
    for token in ("/restaurant/station-printers", "/restaurant/stations"):
        assert token in page, token


# ── E-Code Waiter: telefon kassa orqali ulanadi, keyin Wi-Fi'siz internet orqali; kassa navbatni qurilma tokeni bilan ──
TP = "/api/restaurant/terminal"


def _pos_token(client, rp):
    res = client.login(rp.admin).post("/api/restaurant/terminals", json={"branch_id": rp.b.id, "name": "Kassa", "kind": "pos"})
    assert res.status_code == 201, res.text
    return res.json()["token"]


def test_phone_pairs_via_pos_and_logs_in_with_code(rp, client, db):
    from app.models.restaurant import RestaurantTerminal
    pos = _pos_token(client, rp)
    assert client.login(rp.mgr).put(f"/api/restaurant/terminals/staff-codes/{rp.cashier.id}", json={"code": "45"}).status_code == 200
    # faqat kassa qurilmasi ulaydi; tokensiz yoki telefon tokeni bilan emas
    assert client.post(f"{TP}/pair-phone", json={"name": "Ali telefoni"}).status_code == 401
    res = client.post(f"{TP}/pair-phone", headers={"X-Terminal-Token": pos}, json={"name": "Ali telefoni"})
    assert res.status_code == 200, res.text
    ph = res.json()["token"]
    row = db.query(RestaurantTerminal).filter_by(id=res.json()["id"]).one()
    assert row.kind == "phone" and row.branch_id == rp.b.id and row.name == "Ali telefoni" and ph not in row.token_hash
    assert client.post(f"{TP}/pair-phone", headers={"X-Terminal-Token": ph}, json={}).status_code == 401
    # qayta ulanishda o'sha token qaytadi (yangi qurilma yaratilmaydi)
    again = client.post(f"{TP}/pair-phone", headers={"X-Terminal-Token": pos}, json={"token": ph}).json()
    assert again["token"] == ph and again["id"] == row.id
    assert db.query(RestaurantTerminal).filter_by(kind="phone").count() == 1
    # telefon kassasiz (internet orqali) kod bilan kiradi
    h = {"X-Terminal-Token": ph}
    assert client.get(f"{TP}/info", headers=h).json()["kind"] == "phone"
    lg = client.post(f"{TP}/code-login", headers=h, json={"code": "45"})
    assert lg.status_code == 200, lg.text
    assert lg.json()["user"]["id"] == rp.cashier.id and lg.json()["branch_id"] == rp.b.id
    # telefon kassa navbatini ololmaydi; ERP ro'yxatida ko'rinadi va bekor qilinsa kira olmaydi
    assert client.get(f"{TP}/print/queue", headers=h).status_code == 401
    lst = client.login(rp.admin).get("/api/restaurant/terminals").json()
    assert any(x["kind"] == "phone" and x["name"] == "Ali telefoni" for x in lst)
    assert client.login(rp.admin).delete(f"/api/restaurant/terminals/{row.id}").status_code == 200
    assert client.post(f"{TP}/code-login", headers=h, json={"code": "45"}).status_code == 401


def test_pos_prints_queue_with_device_token(rp, client, db, mk):
    cl = client.login(rp.cashier)
    rp.ready_check(cl, {"product_id": rp.osh.id}, {"product_id": rp.cola.id})
    pos = _pos_token(client, rp)
    h = {"X-Terminal-Token": pos}
    q = client.get(f"{TP}/print/queue", headers=h)
    assert q.status_code == 200, q.text
    assert len(q.json()) == 2 and {t["station_name"] for t in q.json()} == {"Issiq sex", None}
    hot = client.get(f"{TP}/print/queue", headers=h, params={"station": str(rp.hot.id)}).json()
    assert [t["station_name"] for t in hot] == ["Issiq sex"]
    ids = [t["id"] for t in q.json()]
    first = client.post(f"{TP}/print/claim", headers=h, json={"ticket_ids": ids}).json()
    assert sorted(t["id"] for t in first) == sorted(ids)
    assert client.post(f"{TP}/print/claim", headers=h, json={"ticket_ids": ids}).json() == []
    assert client.get(f"{TP}/print/queue", headers=h).json() == []
    assert client.post(f"{TP}/print/{ids[0]}/reprint", headers=h).json() == {"ok": True}
    assert [t["id"] for t in client.get(f"{TP}/print/queue", headers=h).json()] == [ids[0]]
    assert client.get(f"{TP}/print/queue").status_code == 401
    # boshqa restoran kassasi bu tiketlarni ko'rmaydi va egallay olmaydi
    other = RP(db, mk)
    oh = {"X-Terminal-Token": _pos_token(client, other)}
    assert client.get(f"{TP}/print/queue", headers=oh).json() == []
    assert client.post(f"{TP}/print/claim", headers=oh, json={"ticket_ids": [ids[0]]}).json() == []
    assert client.post(f"{TP}/print/{ids[0]}/reprint", headers=oh).status_code == 404


def test_phone_precheck_and_receipt_print_at_kassa(rp, client, db, mk):
    """Telefondan pre-chek va to'lov cheki kassa printeriga navbatga tushadi (sex stansiyalariga emas); eski kassa
    (bills so'ramagan) ularni olmaydi; kassa fiskal belgini qurilma tokeni bilan yozadi."""
    from app.models.sale import Sale
    cl = client.login(rp.cashier)
    oid = rp.ready_check(cl, {"product_id": rp.osh.id}, {"product_id": rp.cola.id})
    pos = _pos_token(client, rp)
    h = {"X-Terminal-Token": pos}
    kitchen = [t["id"] for t in client.get(f"{TP}/print/queue", headers=h).json()]
    client.post(f"{TP}/print/claim", headers=h, json={"ticket_ids": kitchen})
    v = cl.get(f"{O}/{oid}").json()["version"]
    r = cl.post(f"{O}/{oid}/precheck", params={"version": v, "print_at_kassa": True})
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "prechecked"
    # qayta chop etish: pre-chek chiqarilgan chekda xato bermaydi
    r2 = cl.post(f"{O}/{oid}/precheck", params={"version": r.json()["version"], "print_at_kassa": True})
    assert r2.status_code == 200, r2.text
    assert client.get(f"{TP}/print/queue", headers=h).json() == []                 # eski kassa olmaydi
    assert _queue(cl, rp) == []                                                     # sex stansiyasi ham
    bills = client.get(f"{TP}/print/queue", headers=h, params={"bills": True, "station": str(rp.hot.id)}).json()
    assert [t["kind"] for t in bills] == ["precheck", "precheck"]
    assert bills[0]["lines"]["order"]["id"] == oid and bills[0]["lines"]["order"]["total"] > 0
    client.post(f"{TP}/print/claim", headers=h, json={"ticket_ids": [t["id"] for t in bills]})
    # to'lov telefondan: chek kassada (fiskal savat bilan)
    total = r2.json()["total"]
    p = cl.post(f"{O}/{oid}/pay", params={"version": r2.json()["version"]},
                json={"payments": [{"type": "cash", "amount": total}], "print_at_kassa": True})
    assert p.status_code == 200, p.text
    rec = client.get(f"{TP}/print/queue", headers=h, params={"bills": True}).json()
    assert [t["kind"] for t in rec] == ["receipt"]
    body = rec[0]["lines"]
    sale_id = p.json()["sale"]["id"]
    assert body["sale"]["id"] == sale_id and body["fiscal"]["cart"] and body["order"]["status"] == "paid"
    # oddiy to'lov (kassaning o'zi) navbatga tushmaydi
    oid2 = rp.ready_check(cl, {"product_id": rp.cola.id})
    o2 = cl.get(f"{O}/{oid2}").json()
    assert cl.post(f"{O}/{oid2}/pay", params={"version": o2["version"]},
                   json={"payments": [{"type": "cash", "amount": o2["total"]}]}).status_code == 200
    assert [t["kind"] for t in client.get(f"{TP}/print/queue", headers=h, params={"bills": True}).json()
            if t["kind"] in ("precheck", "receipt")] == ["receipt"]
    # fiskal belgi qurilma tokeni bilan
    f = client.post(f"{TP}/sale/{sale_id}/fiscal", headers=h, json={"fiscal_sign": "ABC123", "fiscal_receipt_seq": 7,
                                                                   "fiscal_at": "2026-12-06T10:00:00Z"})
    assert f.status_code == 200, f.text
    db.expire_all()
    assert db.get(Sale, sale_id).fiscal_sign == "ABC123"
    assert client.post(f"{TP}/sale/{sale_id}/fiscal", headers=h, json={"fiscal_sign": "BOSHQA"}).status_code == 409
    other = RP(db, mk)
    oh = {"X-Terminal-Token": _pos_token(client, other)}
    assert client.post(f"{TP}/sale/{sale_id}/fiscal", headers=oh, json={"fiscal_sign": "X"}).status_code == 404
    assert client.post(f"{TP}/sale/{sale_id}/fiscal", json={"fiscal_sign": "X"}).status_code == 401
