"""Super Admin chuqur SaaS tahlil va oylar kesimidagi hisobot unit testlari.

Ishlatish:
    .\\.venv\\Scripts\\python.exe -m pytest tests/test_super_admin_analytics.py -v
"""
from datetime import datetime, timezone, timedelta
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models.billing import BalanceLog, CompanyPackage, FeaturePackage, Tariff
from app.models.branch import Branch
from app.models.company import Company
from app.models.sale import Sale
from app.models.user import User, UserRole
from app.models.warehouse import Warehouse
from app.routers.super_admin import _shift_month_start, get_overview, get_saas_analytics


@pytest.fixture
def sa_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(
        bind=engine,
        tables=[
            Tariff.__table__,
            Company.__table__,
            User.__table__,
            Branch.__table__,
            Warehouse.__table__,
            Sale.__table__,
            BalanceLog.__table__,
            FeaturePackage.__table__,
            CompanyPackage.__table__,
        ],
    )
    Session = sessionmaker(bind=engine)
    db = Session()
    try:
        yield db
    finally:
        db.close()


def _seed_saas(db):
    now = datetime.now(timezone.utc)
    super_admin = User(
        name="Super Boss",
        phone="998900000001",
        hashed_password="x",
        role=UserRole.super_admin,
    )
    db.add(super_admin)

    t_basic = Tariff(name="Boshlang'ich", price_per_month=Decimal("198000"), is_active=True, sort_order=1)
    t_pro = Tariff(name="Pro", price_per_month=Decimal("308000"), is_active=True, sort_order=2)
    db.add_all([t_basic, t_pro])
    db.flush()

    c1 = Company(
        name="Alpha Market",
        org_code="11112222",
        tariff_id=t_basic.id,
        subscription_ends_at=now + timedelta(days=20),
        is_trial=False,
        is_active=True,
        balance=Decimal("50000"),
    )
    c2 = Company(
        name="Beta Mega",
        org_code="33334444",
        tariff_id=t_pro.id,
        subscription_ends_at=now + timedelta(days=15),
        is_trial=False,
        is_active=True,
        balance=Decimal("120000"),
    )
    c_test = Company(
        name="UBT Test Account",
        org_code="87427163",  # TEST_ORG_CODES
        tariff_id=t_pro.id,
        subscription_ends_at=now + timedelta(days=60),
        is_trial=False,
        is_active=True,
        balance=Decimal("999999"),
    )
    db.add_all([c1, c2, c_test])
    db.flush()

    # 15 oy oldingi obuna to'lovi (all-time testi uchun)
    old_dt = _shift_month_start(now, -14) + timedelta(days=3)
    prev_dt = _shift_month_start(now, -1) + timedelta(days=5)
    curr_dt = _shift_month_start(now, 0) + timedelta(days=1)

    logs = [
        BalanceLog(company_id=c1.id, amount=Decimal("-198000"), log_type="subscription", note="Eski obuna", created_at=old_dt),
        BalanceLog(company_id=c1.id, amount=Decimal("250000"), log_type="top_up", note="Payme kirim", created_at=prev_dt),
        BalanceLog(company_id=c1.id, amount=Decimal("-198000"), log_type="subscription", note="O'tgan oy obuna", created_at=prev_dt),
        BalanceLog(company_id=c2.id, amount=Decimal("-308000"), log_type="subscription", note="Pro obuna", created_at=curr_dt),
        BalanceLog(company_id=c2.id, amount=Decimal("-99000"), log_type="ai_subscription", note="AI paket", created_at=curr_dt),
        BalanceLog(company_id=c_test.id, amount=Decimal("-5000000"), log_type="subscription", note="Test to'lov", created_at=curr_dt),
    ]
    db.add_all(logs)
    db.commit()
    return super_admin, t_basic, t_pro, c1, c2, c_test, old_dt, curr_dt


def test_shift_month_start_calendar_boundaries():
    jan31 = datetime(2026, 1, 31, 15, 0, tzinfo=timezone.utc)
    feb = _shift_month_start(jan31, 1)
    assert feb.year == 2026 and feb.month == 2 and feb.day == 1
    mar = _shift_month_start(jan31, 2)
    assert mar.year == 2026 and mar.month == 3 and mar.day == 1
    prev_dec = _shift_month_start(jan31, -1)
    assert prev_dec.year == 2025 and prev_dec.month == 12 and prev_dec.day == 1


def test_saas_analytics_all_months_and_filters(sa_db):
    sa, t_basic, t_pro, c1, c2, _c_test, old_dt, curr_dt = _seed_saas(sa_db)

    # 1. All-time (months=0) spans back to old_dt (15 calendar months) & excludes test account
    all_res = get_saas_analytics(months=0, include_test=False, db=sa_db, _=sa)
    assert len(all_res["monthly_series"]) == 15
    assert all_res["period_summary"]["subscription_revenue"] == 198000 + 198000 + 308000
    assert all_res["period_summary"]["ai_revenue"] == 99000
    assert all_res["period_summary"]["total_earned_revenue"] == 803000
    assert all_res["period_summary"]["topup_revenue"] == 250000
    assert all_res["period_summary"]["paying_companies"] == 2

    # 2. Include test account increases revenue by 5_000_000
    with_test = get_saas_analytics(months=0, include_test=True, db=sa_db, _=sa)
    assert with_test["period_summary"]["total_earned_revenue"] == 5803000

    # 3. Tariff filter (Pro only)
    pro_res = get_saas_analytics(months=0, tariff_id=t_pro.id, include_test=False, db=sa_db, _=sa)
    assert pro_res["period_summary"]["subscription_revenue"] == 308000
    assert pro_res["period_summary"]["ai_revenue"] == 99000
    assert pro_res["period_summary"]["topup_revenue"] == 0

    # 4. Log type filter (top_up only)
    topup_res = get_saas_analytics(months=0, log_type="top_up", include_test=False, db=sa_db, _=sa)
    assert topup_res["period_summary"]["topup_revenue"] == 250000
    assert topup_res["period_summary"]["total_earned_revenue"] == 0
    assert len(topup_res["recent_transactions"]) == 1

    # 5. Exact date range (only old_dt month)
    old_from = old_dt.strftime("%Y-%m-01")
    old_to = _shift_month_start(old_dt, 1) - timedelta(days=1)
    old_res = get_saas_analytics(
        date_from=old_from,
        date_to=old_to.strftime("%Y-%m-%d"),
        include_test=False,
        db=sa_db,
        _=sa,
    )
    assert len(old_res["monthly_series"]) == 1
    assert old_res["period_summary"]["subscription_revenue"] == 198000
    assert old_res["period_summary"]["topup_revenue"] == 0

    # 6. Invalid date order raises 400
    with pytest.raises(HTTPException) as exc:
        get_saas_analytics(date_from="2026-12-10", date_to="2026-12-01", db=sa_db, _=sa)
    assert exc.value.status_code == 400

    # 7. Backward-compatible /overview returns 6 exact calendar months without test revenue
    ov = get_overview(db=sa_db, _=sa)
    assert len(ov["monthly_revenue"]) == 6
    assert ov["companies"] == 2
    assert ov["mrr"] == 198000 + 308000
