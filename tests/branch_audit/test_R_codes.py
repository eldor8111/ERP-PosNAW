"""Kassaga kod bilan kirish (E-Code POS Restoran): xodim kodi (1-6 raqam, korxona ichida noyob, "07" va "7"
farqli, kodning o'zi saqlanmaydi), kassa qurilmasi (kind=pos, tarif limitiga kirmaydi), qurilma ma'lumoti,
kod bilan kirish (faqat qurilma korxonasi ichida: ikki restoranda bir xil kod to'qnashmaydi), xato kodlar bloki,
ruxsatsiz xodim, boshqa filial, bekor qilingan qurilma.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_R_codes.py -q -p no:cacheprovider
"""
import pytest

from app.models.restaurant import RestaurantStaffCode
from app.models.user import UserRole
from app.services import restaurant_codes as codes
from app.services import restaurant_orders as svc
from tests.branch_audit.test_R3 import R

T = "/api/restaurant/terminals"
P = "/api/restaurant/terminal"


@pytest.fixture(autouse=True)
def _reset():
    svc._PIN_FAILS.clear()
    yield


@pytest.fixture
def r(db, mk):
    return R(db, mk)


def _pos(client, r, user=None):
    res = client.login(user or r.admin).post(T, json={"branch_id": r.b.id, "name": "Kassa 1", "kind": "pos"})
    assert res.status_code == 201, res.text
    return res.json()


def _set(client, r, uid, code, as_user=None):
    return client.login(as_user or r.mgr).put(f"{T}/staff-codes/{uid}", json={"code": code})


def test_set_codes_unique_and_hashed(r, client, db):
    staff = client.login(r.mgr).get(f"{T}/staff-codes").json()
    ids = {s["user_id"] for s in staff}
    assert {r.cashier.id, r.mgr.id} <= ids
    assert _set(client, r, r.cashier.id, "07").status_code == 200
    row = db.query(RestaurantStaffCode).filter_by(user_id=r.cashier.id).one()
    assert row.code_len == 2 and "07" not in row.code_hash and len(row.code_hash) == 64
    # "7" boshqa kod (07 bilan farqli), "07" esa band
    assert _set(client, r, r.mgr.id, "7").status_code == 200
    res = _set(client, r, r.admin.id, "07")
    assert res.status_code == 409 and res.json()["detail"]["code"] == "CODE_TAKEN"
    for bad in ("", "abc", "1234567", "12 3"):
        assert _set(client, r, r.admin.id, bad).status_code == 400
    # o'zgartirish va o'chirish
    assert _set(client, r, r.cashier.id, "1234").status_code == 200
    assert db.query(RestaurantStaffCode).filter_by(user_id=r.cashier.id).one().code_len == 4
    assert client.login(r.mgr).delete(f"{T}/staff-codes/{r.cashier.id}").status_code == 200
    assert db.query(RestaurantStaffCode).filter_by(user_id=r.cashier.id).count() == 0
    # kassir kod qo'ya olmaydi
    assert _set(client, r, r.cashier.id, "5", as_user=r.cashier).status_code == 403
    staff = {s["user_id"]: s for s in client.login(r.mgr).get(f"{T}/staff-codes").json()}
    assert staff[r.mgr.id]["has_code"] is True and staff[r.mgr.id]["code_len"] == 1


def test_pos_device_info_and_code_login(r, client, db, mk):
    dev = _pos(client, r)
    assert dev["kind"] == "pos" and dev["token"]
    h = {"X-Terminal-Token": dev["token"]}
    _set(client, r, r.cashier.id, "1")
    info = client.get(f"{P}/info", headers=h).json()
    assert info["company"] == r.c.name and info["branch_id"] == r.b.id and info["kind"] == "pos" and info["codes"] == 1
    res = client.post(f"{P}/code-login", headers=h, json={"code": "1"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["user"]["id"] == r.cashier.id and body["branch_id"] == r.b.id and body["company_id"] == r.c.id
    assert client.post(f"{P}/code-login", headers=h, json={"code": "2"}).status_code == 401
    assert client.post(f"{P}/code-login", headers=h, json={"code": "x"}).status_code == 400
    assert client.post(f"{P}/code-login", json={"code": "1"}).status_code == 401           # qurilmasiz
    # kassa qurilmasi tokeni ofitsiant PIN ro'yxatida ham ishlaydi (pos va waiter), kiosk esa emas
    kiosk = client.login(r.admin).post(T, json={"branch_id": r.b.id, "name": "K", "kind": "kiosk"}).json()
    assert client.post(f"{P}/code-login", headers={"X-Terminal-Token": kiosk["token"]}, json={"code": "1"}).status_code == 401


def test_same_code_in_two_restaurants(r, client, db, mk):
    other = R(db, mk)                                           # ikkinchi restoran
    _set(client, r, r.cashier.id, "1234")
    assert client.login(other.mgr).put(f"{T}/staff-codes/{other.cashier.id}", json={"code": "1234"}).status_code == 200
    d1, d2 = _pos(client, r), _pos(client, other)
    u1 = client.post(f"{P}/code-login", headers={"X-Terminal-Token": d1["token"]}, json={"code": "1234"}).json()
    u2 = client.post(f"{P}/code-login", headers={"X-Terminal-Token": d2["token"]}, json={"code": "1234"}).json()
    assert u1["user"]["id"] == r.cashier.id and u2["user"]["id"] == other.cashier.id
    assert u1["company_id"] == r.c.id and u2["company_id"] == other.c.id
    # bir restoran xodimini boshqasining kodlar ro'yxatiga qo'shib bo'lmaydi
    assert client.login(r.mgr).put(f"{T}/staff-codes/{other.cashier.id}", json={"code": "9"}).status_code == 404


def test_lockout_and_eligibility(r, client, db, mk):
    dev = _pos(client, r)
    h = {"X-Terminal-Token": dev["token"]}
    _set(client, r, r.cashier.id, "55")
    for _ in range(10):
        assert client.post(f"{P}/code-login", headers=h, json={"code": "99"}).status_code == 401
    res = client.post(f"{P}/code-login", headers=h, json={"code": "55"})
    assert res.status_code == 429                                   # to'g'ri kod ham blokda
    # boshqa qurilmaga ta'sir qilmaydi
    dev2 = _pos(client, r)
    assert client.post(f"{P}/code-login", headers={"X-Terminal-Token": dev2["token"]}, json={"code": "55"}).status_code == 200
    # boshqa filial xodimi bu filial kassasiga kira olmaydi
    b2 = mk.branch(r.c)
    other = mk.user(r.c, role=UserRole.cashier, branch=b2)
    db.flush()
    codes.set_code(db, r.c.id, other.id, "77", None)
    db.flush()
    assert client.post(f"{P}/code-login", headers={"X-Terminal-Token": dev2["token"]}, json={"code": "77"}).status_code == 401
    # bekor qilingan qurilma
    client.login(r.admin).delete(f"{T}/{dev2['id']}")
    assert client.post(f"{P}/code-login", headers={"X-Terminal-Token": dev2["token"]}, json={"code": "55"}).status_code == 401


def test_pos_kind_outside_waiter_limit(r, client, db):
    from app.models.billing import Tariff
    t = Tariff(name="R", price_per_month=0, duration_days=30, business_type="restaurant", max_waiter_devices=0)
    db.add(t)
    db.flush()
    r.c.tariff_id = t.id
    db.flush()
    assert client.login(r.admin).post(T, json={"branch_id": r.b.id, "name": "P", "kind": "waiter"}).status_code == 403
    assert client.login(r.admin).post(T, json={"branch_id": r.b.id, "name": "Kassa", "kind": "pos"}).status_code == 201


def test_lock_screen_banner_and_logo(r, client, db):
    """Qulf ekrani: banner va logotip faqat tizimga yuklangan rasm, kassa ularni /info dan oladi, bo'sh satr o'chiradi."""
    dev = _pos(client, r)
    h = {"X-Terminal-Token": dev["token"]}
    info = client.get(f"{P}/info", headers=h).json()
    assert info["banner"] is None and info["logo"] is None
    banner = "/static/uploads/products/" + "a" * 32 + ".jpg"
    logo = "https://savdo.e-code.uz/static/uploads/products/" + "b" * 32 + ".jpg?v=2"
    res = client.login(r.admin).put("/api/restaurant/settings", json={"pos_banner": banner, "pos_logo": logo})
    assert res.status_code == 200, res.text
    # to'liq manzil nisbiyga keltiriladi (kassa uni o'z server manzili bilan ochadi)
    assert res.json()["pos_logo"] == "/static/uploads/products/" + "b" * 32 + ".jpg"
    info = client.get(f"{P}/info", headers=h).json()
    assert info["banner"] == banner and info["logo"] == "/static/uploads/products/" + "b" * 32 + ".jpg"
    for bad in ("https://evil.example/x.jpg", "/static/uploads/products/../../etc/passwd", "javascript:alert(1)", 5):
        assert client.login(r.admin).put("/api/restaurant/settings", json={"pos_banner": bad}).status_code == 400
    assert client.login(r.admin).put("/api/restaurant/settings", json={"pos_banner": ""}).status_code == 200
    info = client.get(f"{P}/info", headers=h).json()
    assert info["banner"] is None and info["logo"] is not None
