"""Restoran qismi asosiy loyihadan olib tashlangan (2026-12-13): restoran alohida loyihada (restoran.e-code.uz).

Qamrov:
 1. Ro'yxatdan o'tish har doim do'kon; so'rovdagi business_type e'tiborsiz.
 2. Tariflar ro'yxati, Super Admin ro'yxati ham, faqat do'kon tariflari.
 3. API'da restoran, kiosk, ofitsiant yo'llari yo'q.
 4. Frontend: restoran sahifalari, yo'llar va Super Admin restoran qismlari yo'q; BHM foizidan narx hisoblanadi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_no_restaurant.py -q -p no:cacheprovider
"""
import os

import pytest

from app.core.limiter import limiter
from app.core.security import create_access_token
from app.models.agent import Agent
from app.models.billing import Tariff
from app.models.company import Company
from app.models.user import User, UserRole

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))


@pytest.fixture(autouse=True)
def _no_rate_limit():
    old = limiter.enabled
    limiter.enabled = False
    yield
    limiter.enabled = old


def _read(rel):
    with open(os.path.join(ROOT, rel), encoding='utf-8') as f:
        return f.read()


def test_register_is_always_retail(db, client):
    db.add(Agent(code="T0002", name="Test Agent", phone="998900000002", is_active=True))
    db.flush()
    phone = "998901119001"
    token = create_access_token({"type": "otp_verified", "phone": phone})
    r = client.post("/api/auth/register", json={
        "company_name": "Korxona", "name": "Ali", "phone": phone, "region": "Toshkent",
        "district": "Chilonzor", "password": "Parol12345", "otp_verified_token": token, "agent_code": "T0002",
        "business_type": "restaurant", "restaurant_format": "fast_food"})
    assert r.status_code == 201, r.text
    c = db.get(Company, db.query(User).filter(User.phone == phone).one().company_id)
    assert c.business_type == "retail" and c.restaurant_settings is None


def test_tariff_lists_hide_restaurant_tariffs(db, mk, client):
    db.add_all([Tariff(name="Dokon T", price_per_month=100000, business_type="retail", is_active=True),
                Tariff(name="Restoran T", price_per_month=300000, business_type="restaurant", is_active=True)])
    db.flush()
    c, b, _, admin = mk.tenant()
    sa = mk.user(c, role=UserRole.super_admin, branch=b)
    for u, url in ((admin, "/api/billing/tariffs"), (sa, "/api/billing/tariffs?all=true")):
        names = {t["name"] for t in client.login(u).get(url).json()}
        assert "Dokon T" in names and "Restoran T" not in names, (url, names)


def test_api_has_no_restaurant_routes(client):
    paths = client.get("/api/openapi.json").json()["paths"]
    bad = [p for p in paths if any(w in p for w in ("/restaurant", "/kiosk", "/waiter", "/board"))]
    assert bad == []


def test_frontend_has_no_restaurant_pages():
    app = _read('frontend/src/App.jsx')
    for w in ("restaurant/", "Kiosk", "WaiterApp", "QrMenu", "OrderBoard", "RetailOnly"):
        assert w not in app, w
    for rel in ("frontend/src/pages/admin/restaurant", "frontend/src/pages/waiter",
                "frontend/src/pages/RestaurantShop.jsx", "frontend/src/pages/Kiosk.jsx"):
        assert not os.path.exists(os.path.join(ROOT, rel)), rel
    layout = _read('frontend/src/components/AdminLayout.jsx')
    assert "hideForRestaurant" not in layout and "restaurant_group" not in layout


def test_super_admin_has_no_restaurant_parts_and_bhm_price():
    s = _read('frontend/src/pages/admin/SuperAdmin.jsx')
    for w in ("RestaurantsTab", "changeBusinessType", "ONLY_BIZ", "REST_FEATURES", "max_waiter_devices"):
        assert w not in s, w
    # BHM foizi yozilganda narx BHM summasidan hisoblanadi (server _tariff_out bilan bir xil formula)
    assert "bhmAmount * Number(pct || 0) / 100" in s and "superAdmin.bhmCalcHint" in s
    for lang in ('uz', 'ru', 'en'):
        assert "'superAdmin.bhmCalcHint'" in _read(f'frontend/src/i18n/{lang}.js')
