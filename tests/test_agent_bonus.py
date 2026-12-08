"""Hamkor agentlar, korxonalar faolligi va bonus hisob-kitobi unit testlari.

Ishlatish:
    .\\.venv\\Scripts\\python.exe -m pytest tests/test_agent_bonus.py -v
"""
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from app.database import Base
from app.models.agent import Agent, AgentBonusLog
from app.models.billing import BalanceLog, Tariff
from app.models.company import Company
from app.models.sale import Sale
from app.models.user import User, UserRole
from app.routers.agents import (
    AgentBonusActionIn,
    AgentCreate,
    create_agent,
    create_agent_bonus_action,
    get_agent_detail,
    list_agents,
)
from app.routers.super_admin import CompanyAgentAssignIn, assign_company_agent
from app.services.agent_bonus import award_agent_bonus_for_payment


@pytest.fixture
def agent_db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False})
    Base.metadata.create_all(
        bind=engine,
        tables=[
            Tariff.__table__,
            Agent.__table__,
            Company.__table__,
            User.__table__,
            Sale.__table__,
            BalanceLog.__table__,
            AgentBonusLog.__table__,
        ],
    )
    Session = sessionmaker(bind=engine)
    db = Session()
    try:
        yield db
    finally:
        db.close()


def _setup_data(db):
    sa = User(
        name="Super Boss",
        phone="998900000001",
        hashed_password="x",
        role=UserRole.super_admin,
    )
    db.add(sa)
    tariff = Tariff(name="Pro", price_per_month=Decimal("300000"), is_active=True, sort_order=1)
    db.add(tariff)
    db.flush()

    ag_all = create_agent(
        AgentCreate(name="Ali Hamkor", phone="998901110001", code="A1001", commission_percent=10.0, commission_mode="all"),
        db=db,
        _=sa,
    )
    ag_first = create_agent(
        AgentCreate(name="Vali Hamkor", phone="998901110002", code="V2002", commission_percent=20.0, commission_mode="first"),
        db=db,
        _=sa,
    )

    now = datetime.now(timezone.utc)
    c_real = Company(
        name="Real Savdo",
        org_code="55667788",
        agent_id=ag_all["id"],
        tariff_id=tariff.id,
        subscription_starts_at=now - timedelta(days=45),
        subscription_ends_at=now + timedelta(days=15),
        is_trial=False,
        is_active=True,
        created_at=now - timedelta(days=50),
    )
    c_first = Company(
        name="Birinchi Savdo",
        org_code="99887766",
        agent_id=ag_first["id"],
        tariff_id=tariff.id,
        subscription_starts_at=now - timedelta(days=10),
        subscription_ends_at=now + timedelta(days=20),
        is_trial=False,
        is_active=True,
        created_at=now - timedelta(days=12),
    )
    c_unassigned = Company(
        name="Keyin Biriktirilgan",
        org_code="44556677",
        agent_id=None,
        tariff_id=tariff.id,
        is_active=True,
    )
    c_test = Company(
        name="Test Do'kon",
        org_code="87427163",  # TEST_ORG_CODES
        agent_id=ag_all["id"],
        tariff_id=tariff.id,
        is_active=True,
    )
    db.add_all([c_real, c_first, c_unassigned, c_test])
    db.commit()
    return sa, tariff, ag_all, ag_first, c_real, c_first, c_unassigned, c_test


def test_agent_accrual_modes_and_test_exclusion(agent_db):
    sa, _tariff, ag_all, ag_first, c_real, c_first, _c_un, c_test = _setup_data(agent_db)
    now = datetime.now(timezone.utc)

    # 1. commission_mode='all': ikkita to'lovdan ham 10% hisoblanadi
    l1 = BalanceLog(company_id=c_real.id, amount=Decimal("-300000"), log_type="subscription", note="Pro x 1 oy", created_at=now - timedelta(days=30))
    agent_db.add(l1)
    agent_db.flush()
    b1 = award_agent_bonus_for_payment(agent_db, c_real, l1, 300000, actor_id=sa.id)
    assert b1 is not None and float(b1.amount) == 30000.0

    # Idempotency check: bir xil balance_log uchun qayta yozilmaydi
    assert award_agent_bonus_for_payment(agent_db, c_real, l1, 300000, actor_id=sa.id) is None

    l2 = BalanceLog(company_id=c_real.id, amount=Decimal("-100000"), log_type="ai_subscription", note="AI x 1 oy", created_at=now)
    agent_db.add(l2)
    agent_db.flush()
    b2 = award_agent_bonus_for_payment(agent_db, c_real, l2, 100000, actor_id=sa.id)
    assert b2 is not None and float(b2.amount) == 10000.0

    # Test korxona to'lovi bonus yozmaydi
    lt = BalanceLog(company_id=c_test.id, amount=Decimal("-500000"), log_type="subscription", note="Test", created_at=now)
    agent_db.add(lt)
    agent_db.flush()
    assert award_agent_bonus_for_payment(agent_db, c_test, lt, 500000, actor_id=sa.id) is None

    # 2. commission_mode='first': faqat birinchi to'lovdan 20% yoziladi
    lf1 = BalanceLog(company_id=c_first.id, amount=Decimal("-300000"), log_type="subscription", note="1-to'lov", created_at=now - timedelta(days=5))
    agent_db.add(lf1)
    agent_db.flush()
    bf1 = award_agent_bonus_for_payment(agent_db, c_first, lf1, 300000, actor_id=sa.id)
    assert bf1 is not None and float(bf1.amount) == 60000.0

    lf2 = BalanceLog(company_id=c_first.id, amount=Decimal("-300000"), log_type="subscription", note="2-to'lov", created_at=now)
    agent_db.add(lf2)
    agent_db.flush()
    assert award_agent_bonus_for_payment(agent_db, c_first, lf2, 300000, actor_id=sa.id) is None

    agent_db.commit()

    # 3. Detail & active days tekshiruvi
    detail = get_agent_detail(ag_all["id"], db=agent_db, _=sa)
    assert detail["agent"]["bonus_balance"] == 40000.0
    assert detail["agent"]["total_earned_bonus"] == 40000.0
    assert detail["agent"]["total_subscription_revenue"] == 900000.0
    real_entry = next(c for c in detail["companies"] if c["id"] == c_real.id)
    assert real_entry["active_days"] >= 29
    assert real_entry["total_paid_revenue"] == 400000.0
    assert real_entry["agent_bonus_generated"] == 40000.0

    # 4. Qo'lda bonus & payout
    create_agent_bonus_action(
        ag_all["id"],
        AgentBonusActionIn(action_type="manual_bonus", amount=15000, note="Reklama bonusi", company_id=c_real.id),
        db=agent_db,
        admin=sa,
    )
    res_payout = create_agent_bonus_action(
        ag_all["id"],
        AgentBonusActionIn(action_type="payout", amount=25000, note="Karta orqali to'landi"),
        db=agent_db,
        admin=sa,
    )
    assert res_payout["agent"]["bonus_balance"] == 30000.0
    assert res_payout["agent"]["total_earned_bonus"] == 55000.0
    assert res_payout["agent"]["total_paid_bonus"] == 25000.0

    # Balansdan ko'p payout rad etiladi
    with pytest.raises(HTTPException) as exc:
        create_agent_bonus_action(
            ag_all["id"],
            AgentBonusActionIn(action_type="payout", amount=999999),
            db=agent_db,
            admin=sa,
        )
    assert exc.value.status_code == 400

    # List summary
    rows = list_agents(db=agent_db, _=sa)
    assert len(rows) == 2


def test_assign_company_agent(agent_db):
    sa, _t, ag_all, _ag_first, _c_real, _c_first, c_un, _ct = _setup_data(agent_db)
    res = assign_company_agent(c_un.id, CompanyAgentAssignIn(agent_id=ag_all["id"]), db=agent_db, _=sa)
    assert res["agent_id"] == ag_all["id"]
    assert res["agent_code"] == "A1001"
    res_unlink = assign_company_agent(c_un.id, CompanyAgentAssignIn(agent_id=None), db=agent_db, _=sa)
    assert res_unlink["agent_id"] is None
