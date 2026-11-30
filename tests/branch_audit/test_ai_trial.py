"""E-code AI: hamma korxona uchun bepul sinov (AI_TRIAL_*), 5 ta tarif migratsiyasi va paketlar ro'yxati.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_ai_trial.py -q -p no:cacheprovider -p no:xdist
"""
import importlib.util
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

import pytest

from app.config import settings
from app.models.billing import FeaturePackage
from app.models.user import UserRole
from app.services import ai_packages
from app.utils.report_utils import LOCAL_TZ
from tests.branch_audit.test_ai_assistant import _chat, _package, fake, reply_text  # noqa: F401 (fixture)


def _trial(monkeypatch, start_offset_hours=-1, days=3, limit=10):
    start = datetime.now(LOCAL_TZ) + timedelta(hours=start_offset_hours)
    monkeypatch.setattr(settings, "AI_TRIAL_START", start.strftime("%Y-%m-%d %H:%M"))
    monkeypatch.setattr(settings, "AI_TRIAL_DAYS", days)
    monkeypatch.setattr(settings, "AI_TRIAL_DAILY_LIMIT", limit)


def test_trial_window_gives_everyone_limited_access(db, mk, client, monkeypatch):
    c, b, w, admin = mk.tenant()
    assert not ai_packages.access_for(db, c.id).active               # sinov sozlanmagan
    _trial(monkeypatch, start_offset_hours=+2)                         # hali boshlanmagan (ertaga 08:00 kabi)
    st = client.login(admin).get("/api/ai/assistant/status").json()
    assert st["active"] is False and st["trial"]["upcoming"] is True and st["can_chat"] is False
    _trial(monkeypatch)                                                # boshlandi
    acc = ai_packages.access_for(db, c.id)
    assert acc.active and acc.code == ai_packages.TRIAL_CODE and acc.daily_user_limit == 10 and acc.is_trial
    st = client.login(admin).get("/api/ai/assistant/status").json()
    assert st["can_chat"] and st["trial"]["active"] and st["trial"]["daily_limit"] == 10
    assert client.login(admin).get("/api/companies/me/features").json()["ai_assistant"] is True   # menyuda chiqadi
    _trial(monkeypatch, start_offset_hours=-(3 * 24 + 1))              # 3 kun o'tdi
    assert not ai_packages.access_for(db, c.id).active


def test_trial_daily_limit_per_user(db, mk, client, fake, monkeypatch):
    _trial(monkeypatch, limit=2)
    c, b, w, admin = mk.tenant()
    fake(reply_text("bir"), reply_text("ikki"))
    assert _chat(client, admin, "savol").status_code == 200
    assert _chat(client, admin, "ikkinchi").status_code == 200
    r = _chat(client, admin, "uchinchi")
    assert r.status_code == 429 and "(2 ta)" in r.text
    other = mk.user(c, role=UserRole.director, branch=b)             # ikkinchi rahbarning limiti alohida
    assert ai_packages.check_quota(db, other).code == ai_packages.TRIAL_CODE
    cashier = mk.user(c, role=UserRole.cashier, branch=b)            # AI faqat rahbar uchun
    assert _chat(client, cashier, "salom").status_code == 403
    assert client.login(cashier).get("/api/ai/assistant/status").json()["can_chat"] is False


def test_paid_package_wins_and_purchase_not_blocked_by_trial(db, mk, client, monkeypatch):
    _trial(monkeypatch)
    c, b, w, admin = mk.tenant()
    c.balance = Decimal("1000000")
    _package(db, "ai_assistant_pro", name="AI Pro", price=150000, ai_monthly_limit=500, ai_daily_user_limit=50)
    r = client.login(admin).post("/api/billing/my-company/packages/subscribe",
                                 json={"package_code": "ai_assistant_pro", "months": 1})
    assert r.status_code == 200, r.text                                # sinov sotib olishga xalaqit bermaydi (409 emas)
    acc = ai_packages.access_for(db, c.id)
    assert acc.code == "ai_assistant_pro" and acc.daily_user_limit == 50 and not acc.is_trial
    st = client.login(admin).get("/api/ai/assistant/status").json()
    assert st["trial"]["active"] is False


def _migration():
    path = Path(__file__).resolve().parents[2] / "alembic" / "versions" / "ai_3_tiers_monthly.py"
    spec = importlib.util.spec_from_file_location("ai_3_tiers", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def test_five_tiers_monthly_only_from_80_and_cover_api_cost():
    tiers = _migration().TIERS
    assert len(tiers) == 5
    prices = [t[2] for t in tiers]
    monthly = [t[3] for t in tiers]
    assert prices == sorted(prices) and prices[0] == 30000 and prices[-1] == 200000
    assert monthly == sorted(monthly) and monthly[0] == 80
    usd = 12650
    for code, name, price, m, vision, order, desc in tiers:
        assert code.startswith(ai_packages.AI_PREFIX) and str(m) in desc and "xodim" not in desc
        # bir so'rovga ~0.022 $ gacha xarajat qoplanadi (o'lchangan o'rtacha ~0.011 $)
        assert price / m >= 0.022 * usd


def test_ai_packages_listed_for_shop_and_restaurant(db, mk, client):
    for code, name, price, monthly, vision, order, desc in _migration().TIERS:
        _package(db, code, name=name, price=price, ai_monthly_limit=monthly, ai_daily_user_limit=0, sort_order=order)
    shop = mk.tenant()[3]
    rest_c, rb, rw, rest = mk.tenant()
    rest_c.business_type = "restaurant"
    db.flush()
    for u in (shop, rest):
        codes = [p["code"] for p in client.login(u).get("/api/billing/my-company/packages").json()]
        assert sum(1 for x in codes if x.startswith("ai_assistant")) == 5, codes
    p = next(x for x in client.login(shop).get("/api/billing/my-company/packages").json() if x["code"] == "ai_assistant_max")
    assert p["ai_monthly_limit"] == 700 and p["ai_daily_user_limit"] == 0 and float(p["price_per_month"]) == 200000
    assert db.query(FeaturePackage).count() >= 5
