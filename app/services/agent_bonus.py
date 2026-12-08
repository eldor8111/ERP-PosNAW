"""Hamkor agentlarga obuna to'lovlaridan avtomatik va qo'lda bonus yozish xizmati."""
from datetime import datetime, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.agent import Agent, AgentBonusLog
from app.models.billing import BalanceLog
from app.models.company import Company

TEST_ORG_CODES = {"87427163", "17139074"}


def award_agent_bonus_for_payment(
    db: Session,
    company: Company,
    balance_log: BalanceLog,
    paid_amount: float,
    actor_id: Optional[int] = None,
) -> Optional[AgentBonusLog]:
    """
    Korxona pullik obuna yoki paket sotib olganda biriktirilgan faol agentga bonus hisoblaydi.
    balance_log flush qilingan bo'lishi kerak (id mavjud bo'lishi uchun).
    """
    if not company or not company.agent_id or paid_amount <= 0:
        return None
    if (company.org_code or "") in TEST_ORG_CODES:
        return None

    agent = db.query(Agent).filter(Agent.id == company.agent_id).first()
    if not agent or not agent.is_active:
        return None

    rate = float(agent.commission_percent or 0)
    if rate <= 0:
        return None

    # Idempotency: bir xil BalanceLog uchun ikki marta bonus yozilmasin
    if balance_log and balance_log.id:
        dup = (
            db.query(AgentBonusLog.id)
            .filter(AgentBonusLog.balance_log_id == balance_log.id)
            .first()
        )
        if dup:
            return None

    if (agent.commission_mode or "all") == "first":
        already_earned = (
            db.query(AgentBonusLog.id)
            .filter(
                AgentBonusLog.agent_id == agent.id,
                AgentBonusLog.company_id == company.id,
                AgentBonusLog.log_type == "accrual",
            )
            .first()
        )
        if already_earned:
            return None

    bonus_amount = round(float(paid_amount) * rate / 100.0, 2)
    if bonus_amount <= 0:
        return None

    agent.bonus_balance = float(agent.bonus_balance or 0) + bonus_amount
    agent.total_earned_bonus = float(agent.total_earned_bonus or 0) + bonus_amount

    bonus_log = AgentBonusLog(
        agent_id=agent.id,
        company_id=company.id,
        balance_log_id=balance_log.id if balance_log else None,
        log_type="accrual",
        base_amount=round(float(paid_amount), 2),
        rate_percent=round(rate, 2),
        amount=bonus_amount,
        note=f"{company.name}: {balance_log.note or 'Obuna to\'lovi'} ({rate:g}%)",
        created_by_id=actor_id,
        created_at=datetime.now(timezone.utc),
    )
    db.add(bonus_log)
    return bonus_log


def apply_manual_agent_bonus(
    db: Session,
    agent: Agent,
    action_type: str,
    amount: float,
    note: Optional[str] = None,
    company_id: Optional[int] = None,
    actor_id: Optional[int] = None,
) -> AgentBonusLog:
    """Super Admin tomonidan agentga qo'lda mukofot yozish (manual_bonus) yoki to'lab berish (payout)."""
    if amount <= 0:
        raise HTTPException(status_code=400, detail="Summa 0 dan katta bo'lishi kerak")

    clean_amt = round(float(amount), 2)
    cur_bal = float(agent.bonus_balance or 0)

    if action_type == "manual_bonus":
        signed_amt = clean_amt
        agent.bonus_balance = cur_bal + clean_amt
        agent.total_earned_bonus = float(agent.total_earned_bonus or 0) + clean_amt
        default_note = f"Qo'lda berilgan bonus: +{clean_amt:,.0f} so'm"
    elif action_type == "payout":
        if cur_bal + 0.01 < clean_amt:
            raise HTTPException(
                status_code=400,
                detail=f"Agent bonus balansi yetarli emas (mavjud: {cur_bal:,.0f} so'm)",
            )
        signed_amt = -clean_amt
        agent.bonus_balance = max(0.0, round(cur_bal - clean_amt, 2))
        agent.total_paid_bonus = float(agent.total_paid_bonus or 0) + clean_amt
        default_note = f"Bonus to'lab berildi: -{clean_amt:,.0f} so'm"
    elif action_type == "adjustment":
        signed_amt = -clean_amt
        agent.bonus_balance = max(0.0, round(cur_bal - clean_amt, 2))
        default_note = f"Bonus tuzatish (chegirma): -{clean_amt:,.0f} so'm"
    else:
        raise HTTPException(status_code=400, detail="Noto'g'ri bonus amal turi")

    entry = AgentBonusLog(
        agent_id=agent.id,
        company_id=company_id,
        balance_log_id=None,
        log_type=action_type,
        base_amount=clean_amt,
        rate_percent=0,
        amount=signed_amt,
        note=(note or "").strip() or default_note,
        created_by_id=actor_id,
        created_at=datetime.now(timezone.utc),
    )
    db.add(entry)
    return entry
