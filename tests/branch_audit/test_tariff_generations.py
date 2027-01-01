"""Tarif avlodlari: 2027-yil tariflari faqat yangi korxonalarga, oldingilar o'z tarifida qoladi."""
from datetime import date, datetime, timedelta, timezone

import pytest

from app.core.security import create_access_token
from app.models.billing import BalanceLog, Tariff
from app.models.user import UserRole

START = date(2027, 1, 1)


@pytest.fixture
def plans(db):
    def add(name, price, start=None, **kw):
        t = Tariff(name=name, price_per_month=price, for_companies_from=start, max_users=9999,
                   max_branches=9999, max_warehouses=9999, **kw)
        db.add(t)
        db.flush()
        return t
    return {"free": add("Bepul", 0), "old": add("Boshlang'ich", 198000, bhm_percent=45),
            "new": add("Boshlang'ich 2027", 264000, START, bhm_percent=60)}


def _tenant(db, mk, created):
    c, _, _, u = mk.tenant()
    c.created_at = created
    c.balance = 1_000_000
    db.flush()
    return c, u


def _headers(u):
    return {"Authorization": "Bearer " + create_access_token({"sub": str(u.id), "type": "access"})}


def _names(client, **kw):
    r = client.get("/api/billing/tariffs", **kw)
    assert r.status_code == 200, r.text
    return {t["name"]: t["price_per_month"] for t in r.json()}


def test_list_by_registration_date(db, mk, client, plans):
    _, old = _tenant(db, mk, datetime(2026, 12, 21))
    _, new = _tenant(db, mk, datetime(2027, 1, 5))
    _, edge_old = _tenant(db, mk, datetime(2026, 12, 31, 18, 59))  # Toshkentda 31.12 23:59
    _, edge_new = _tenant(db, mk, datetime(2026, 12, 31, 19, 0))   # Toshkentda 01.01 00:00
    for u in (old, edge_old):
        assert _names(client, headers=_headers(u)) == {"Boshlang'ich": 198000}
    for u in (new, edge_new):
        assert _names(client, headers=_headers(u)) == {"Boshlang'ich 2027": 264000}


def test_guest_and_bad_token_see_current_plans(db, client, plans):
    plans["new"].for_companies_from = date.today() - timedelta(days=1)
    db.add(Tariff(name="Kelajak", price_per_month=1, for_companies_from=date.today() + timedelta(days=40)))
    db.flush()
    assert set(_names(client)) == {"Boshlang'ich 2027"}
    assert set(_names(client, headers={"Authorization": "Bearer buzuq"})) == {"Boshlang'ich 2027"}


def test_self_purchase_only_own_generation(db, mk, client, plans):
    url = "/api/billing/my-company/subscribe"
    c_old, old = _tenant(db, mk, datetime(2026, 5, 1))
    c_new, new = _tenant(db, mk, datetime(2027, 1, 5))
    c_new.tariff_id = plans["free"].id
    db.flush()
    buy = lambda u, t: client.login(u).post(url, json={"tariff_id": t.id, "months": 1})  # noqa: E731
    assert buy(old, plans["new"]).status_code == 404
    assert buy(new, plans["old"]).status_code == 404
    assert buy(new, plans["free"]).status_code == 404  # bepul tarifni "sotib olib" cheksiz uzaytirib bo'lmaydi
    assert client.get(f"/api/billing/tariffs/{plans['old'].id}/quote").status_code == 404
    assert buy(old, plans["old"]).json()["charged"] == 198000
    assert buy(new, plans["new"]).json()["charged"] == 264000
    assert db.query(BalanceLog).filter(BalanceLog.company_id.in_([c_old.id, c_new.id])).count() == 2


def test_super_admin_may_give_other_generation_and_company_can_renew(db, mk, client, plans):
    c, u = _tenant(db, mk, datetime(2027, 1, 5))
    sa = mk.user(c, role=UserRole.super_admin)
    body = {"tariff_id": plans["old"].id, "months": 1}
    assert client.login(sa).post(f"/api/billing/companies/{c.id}/subscribe", json=body).status_code == 200
    assert client.login(u).post("/api/billing/my-company/subscribe", json=body).json()["charged"] == 198000
    row = next(x for x in client.login(sa).get("/api/billing/companies").json() if x["id"] == c.id)
    assert row["tariff_generation"] == "2027-01-01"


def test_super_admin_edits_generation(db, mk, client, plans):
    c, _ = _tenant(db, mk, datetime(2026, 5, 1))
    cl = client.login(mk.user(c, role=UserRole.super_admin))
    made = cl.post("/api/billing/tariffs", json={"name": "Pro 2028", "price_per_month": 1, "bhm_percent": 90,
                                                  "for_companies_from": "2028-01-01"}).json()
    assert (made["for_companies_from"], made["price_per_month"]) == ("2028-01-01", 396000)
    url = f"/api/billing/tariffs/{made['id']}"
    assert cl.put(url, json={"name": "Pro"}).json()["for_companies_from"] == "2028-01-01"  # yuborilmasa tegilmaydi
    assert cl.put(url, json={"for_companies_from": None}).json()["for_companies_from"] is None
    assert {"Bepul", "Boshlang'ich", "Boshlang'ich 2027"} <= {t["name"] for t in cl.get("/api/billing/tariffs?all=true").json()}


def test_registration_date_default_is_set(db, mk):
    c = mk.company()
    assert abs(datetime.now(timezone.utc).replace(tzinfo=None) - c.created_at.replace(tzinfo=None)) < timedelta(minutes=5)
