from datetime import datetime, timezone
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import func
from sqlalchemy.orm import Session, joinedload

from app.core.dependencies import get_current_user
from app.database import get_db
from app.models.agent import Agent, AgentBonusLog, generate_agent_code
from app.models.billing import BalanceLog
from app.models.company import Company
from app.models.sale import Sale
from app.models.user import User, UserRole
from app.services.agent_bonus import apply_manual_agent_bonus

router = APIRouter(prefix="/agents", tags=["Agents"])


def require_super_admin(current_user: User = Depends(get_current_user)) -> User:
    if current_user.role != UserRole.super_admin:
        raise HTTPException(status_code=403, detail="Faqat Super Admin uchun")
    return current_user


def _validate_commission(percent: float, mode: str) -> tuple[float, str]:
    if percent < 0 or percent > 100:
        raise HTTPException(status_code=400, detail="Komissiya foizi 0 dan 100 gacha bo'lishi kerak")
    clean_mode = (mode or "all").strip().lower()
    if clean_mode not in ("all", "first"):
        raise HTTPException(status_code=400, detail="Komissiya rejimi 'all' yoki 'first' bo'lishi kerak")
    return round(float(percent), 2), clean_mode


def _company_sub_status(c: Company, now: datetime) -> tuple[str, Optional[int]]:
    ends = c.subscription_ends_at
    if ends and ends.tzinfo is None:
        ends = ends.replace(tzinfo=timezone.utc)
    if not c.tariff_id or not ends:
        return "none", None
    days_left = (ends - now).days
    if days_left < 0:
        return "expired", days_left
    if c.is_trial:
        return "trial", days_left
    if days_left <= 7:
        return "expiring_soon", days_left
    return "active", days_left


def _agent_out(a: Agent) -> dict:
    return {
        "id": a.id,
        "code": a.code,
        "name": a.name,
        "phone": a.phone,
        "is_active": bool(a.is_active),
        "commission_percent": float(a.commission_percent or 0),
        "commission_mode": a.commission_mode or "all",
        "bonus_balance": float(a.bonus_balance or 0),
        "total_earned_bonus": float(a.total_earned_bonus or 0),
        "total_paid_bonus": float(a.total_paid_bonus or 0),
        "created_at": a.created_at.isoformat() if a.created_at else None,
    }


class AgentCreate(BaseModel):
    name: str
    phone: str
    code: Optional[str] = None
    commission_percent: float = 10.0
    commission_mode: str = "all"


class AgentUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    is_active: Optional[bool] = None
    commission_percent: Optional[float] = None
    commission_mode: Optional[str] = None


class AgentBonusActionIn(BaseModel):
    action_type: str  # manual_bonus | payout | adjustment
    amount: float
    note: Optional[str] = None
    company_id: Optional[int] = None


@router.get("/")
def list_agents(db: Session = Depends(get_db), _: User = Depends(require_super_admin)):
    now = datetime.now(timezone.utc)
    agents = db.query(Agent).order_by(Agent.id.desc()).all()
    if not agents:
        return []

    agent_ids = [a.id for a in agents]
    companies = (
        db.query(Company)
        .filter(Company.agent_id.in_(agent_ids))
        .all()
    )

    comp_ids = [c.id for c in companies]
    comp_to_agent = {c.id: c.agent_id for c in companies}

    rev_by_agent = {aid: 0.0 for aid in agent_ids}
    if comp_ids:
        rev_rows = (
            db.query(BalanceLog.company_id, func.coalesce(func.sum(func.abs(BalanceLog.amount)), 0))
            .filter(
                BalanceLog.company_id.in_(comp_ids),
                BalanceLog.log_type.in_(("subscription", "ai_subscription")),
                BalanceLog.amount < 0,
            )
            .group_by(BalanceLog.company_id)
            .all()
        )
        for cid, total_rev in rev_rows:
            aid = comp_to_agent.get(cid)
            if aid:
                rev_by_agent[aid] += float(total_rev or 0)

    stats = {
        aid: {
            "total": 0,
            "active": 0,
            "trial": 0,
            "expired": 0,
            "last_company_created_at": None,
        }
        for aid in agent_ids
    }
    for c in companies:
        st = stats[c.agent_id]
        st["total"] += 1
        sub_status, _ = _company_sub_status(c, now)
        if sub_status in ("active", "expiring_soon"):
            st["active"] += 1
        elif sub_status == "trial":
            st["trial"] += 1
        elif sub_status == "expired":
            st["expired"] += 1

        if c.created_at:
            ca = c.created_at if c.created_at.tzinfo else c.created_at.replace(tzinfo=timezone.utc)
            ca_iso = ca.isoformat()
            if st["last_company_created_at"] is None or ca_iso > st["last_company_created_at"]:
                st["last_company_created_at"] = ca_iso

    result = []
    for a in agents:
        st = stats[a.id]
        result.append({
            **_agent_out(a),
            "companies_count": st["total"],
            "active_companies_count": st["active"],
            "trial_companies_count": st["trial"],
            "expired_companies_count": st["expired"],
            "total_subscription_revenue": round(rev_by_agent.get(a.id, 0.0), 2),
            "last_company_created_at": st["last_company_created_at"],
        })
    return result


@router.get("/{agent_id}/detail")
def get_agent_detail(agent_id: int, db: Session = Depends(get_db), _: User = Depends(require_super_admin)):
    """Agent olib kelgan korxonalar, ularning faollik davri va agent bonus jurnali."""
    agent = db.query(Agent).filter(Agent.id == agent_id).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent topilmadi")

    now = datetime.now(timezone.utc)
    companies = (
        db.query(Company)
        .options(joinedload(Company.tariff))
        .filter(Company.agent_id == agent_id)
        .order_by(Company.created_at.desc(), Company.id.desc())
        .all()
    )
    comp_ids = [c.id for c in companies]

    rev_by_comp = {}
    first_paid_by_comp = {}
    if comp_ids:
        sub_rows = (
            db.query(
                BalanceLog.company_id,
                func.coalesce(func.sum(func.abs(BalanceLog.amount)), 0),
                func.min(BalanceLog.created_at),
            )
            .filter(
                BalanceLog.company_id.in_(comp_ids),
                BalanceLog.log_type.in_(("subscription", "ai_subscription")),
                BalanceLog.amount < 0,
            )
            .group_by(BalanceLog.company_id)
            .all()
        )
        for cid, total_rev, first_dt in sub_rows:
            rev_by_comp[cid] = float(total_rev or 0)
            if first_dt and first_dt.tzinfo is None:
                first_dt = first_dt.replace(tzinfo=timezone.utc)
            first_paid_by_comp[cid] = first_dt

    sale_by_comp = {}
    if comp_ids:
        sale_rows = (
            db.query(Sale.company_id, func.count(Sale.id), func.max(Sale.created_at))
            .filter(Sale.company_id.in_(comp_ids))
            .group_by(Sale.company_id)
            .all()
        )
        for cid, cnt, last_dt in sale_rows:
            if last_dt and last_dt.tzinfo is None:
                last_dt = last_dt.replace(tzinfo=timezone.utc)
            sale_by_comp[cid] = (cnt, last_dt)

    bonus_by_comp = {}
    if comp_ids:
        b_rows = (
            db.query(AgentBonusLog.company_id, func.coalesce(func.sum(AgentBonusLog.amount), 0))
            .filter(
                AgentBonusLog.agent_id == agent_id,
                AgentBonusLog.company_id.in_(comp_ids),
                AgentBonusLog.amount > 0,
            )
            .group_by(AgentBonusLog.company_id)
            .all()
        )
        for cid, b_sum in b_rows:
            bonus_by_comp[cid] = float(b_sum or 0)

    comp_list = []
    active_count = 0
    trial_count = 0
    expired_count = 0
    total_sub_rev = 0.0

    for c in companies:
        sub_status, days_left = _company_sub_status(c, now)
        if sub_status in ("active", "expiring_soon"):
            active_count += 1
        elif sub_status == "trial":
            trial_count += 1
        elif sub_status == "expired":
            expired_count += 1

        created_dt = c.created_at
        if created_dt and created_dt.tzinfo is None:
            created_dt = created_dt.replace(tzinfo=timezone.utc)

        first_paid_dt = first_paid_by_comp.get(c.id)
        sub_start_dt = c.subscription_starts_at
        if sub_start_dt and sub_start_dt.tzinfo is None:
            sub_start_dt = sub_start_dt.replace(tzinfo=timezone.utc)

        active_since = first_paid_dt or sub_start_dt or created_dt
        active_days = max(0, (now - active_since).days) if active_since else 0

        sales_cnt, last_sale_dt = sale_by_comp.get(c.id, (0, None))
        paid_rev = rev_by_comp.get(c.id, 0.0)
        total_sub_rev += paid_rev

        comp_list.append({
            "id": c.id,
            "name": c.name,
            "org_code": c.org_code,
            "phone": c.phone,
            "region": c.region,
            "is_active": bool(c.is_active),
            "tariff_name": c.tariff.name if c.tariff else None,
            "subscription_status": sub_status,
            "is_trial": bool(c.is_trial),
            "days_left": days_left,
            "balance": float(c.balance or 0),
            "created_at": created_dt.isoformat() if created_dt else None,
            "first_paid_at": first_paid_dt.isoformat() if first_paid_dt else None,
            "active_since": active_since.isoformat() if active_since else None,
            "active_days": active_days,
            "subscription_ends_at": c.subscription_ends_at.isoformat() if c.subscription_ends_at else None,
            "sales_count": sales_cnt,
            "last_sale_at": last_sale_dt.isoformat() if last_sale_dt else None,
            "total_paid_revenue": round(paid_rev, 2),
            "agent_bonus_generated": round(bonus_by_comp.get(c.id, 0.0), 2),
        })

    logs = (
        db.query(AgentBonusLog)
        .options(joinedload(AgentBonusLog.company), joinedload(AgentBonusLog.created_by))
        .filter(AgentBonusLog.agent_id == agent_id)
        .order_by(AgentBonusLog.created_at.desc(), AgentBonusLog.id.desc())
        .limit(150)
        .all()
    )
    bonus_logs = []
    for lg in logs:
        cdt = lg.created_at
        if cdt and cdt.tzinfo is None:
            cdt = cdt.replace(tzinfo=timezone.utc)
        bonus_logs.append({
            "id": lg.id,
            "company_id": lg.company_id,
            "company_name": lg.company.name if lg.company else None,
            "company_code": lg.company.org_code if lg.company else None,
            "log_type": lg.log_type,
            "base_amount": float(lg.base_amount or 0),
            "rate_percent": float(lg.rate_percent or 0),
            "amount": float(lg.amount or 0),
            "note": lg.note or "",
            "created_by_name": lg.created_by.name if lg.created_by else None,
            "created_at": cdt.isoformat() if cdt else None,
        })

    return {
        "agent": {
            **_agent_out(agent),
            "companies_count": len(comp_list),
            "active_companies_count": active_count,
            "trial_companies_count": trial_count,
            "expired_companies_count": expired_count,
            "total_subscription_revenue": round(total_sub_rev, 2),
        },
        "companies": comp_list,
        "bonus_logs": bonus_logs,
    }


@router.post("/{agent_id}/bonus", status_code=201)
def create_agent_bonus_action(
    agent_id: int,
    data: AgentBonusActionIn,
    db: Session = Depends(get_db),
    admin: User = Depends(require_super_admin),
):
    """Super Admin tomonidan agentga qo'lda bonus berish yoki yig'ilgan bonusni to'lab yopish."""
    agent = db.query(Agent).filter(Agent.id == agent_id).with_for_update().first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent topilmadi")

    if data.company_id is not None:
        comp = db.query(Company).filter(Company.id == data.company_id).first()
        if not comp:
            raise HTTPException(status_code=404, detail="Korxona topilmadi")

    entry = apply_manual_agent_bonus(
        db=db,
        agent=agent,
        action_type=data.action_type,
        amount=data.amount,
        note=data.note,
        company_id=data.company_id,
        actor_id=admin.id,
    )
    db.commit()
    db.refresh(agent)
    db.refresh(entry)
    return {
        "agent": _agent_out(agent),
        "entry": {
            "id": entry.id,
            "log_type": entry.log_type,
            "amount": float(entry.amount or 0),
            "note": entry.note or "",
            "created_at": entry.created_at.isoformat() if entry.created_at else None,
        },
    }


@router.post("/", status_code=201)
def create_agent(data: AgentCreate, db: Session = Depends(get_db), _: User = Depends(require_super_admin)):
    existing = db.query(Agent).filter(Agent.phone == data.phone).first()
    if existing:
        raise HTTPException(status_code=400, detail="Bu telefon raqam allaqachon mavjud")

    pct, mode = _validate_commission(data.commission_percent, data.commission_mode)

    if data.code:
        code = data.code.strip().upper()
        code_exists = db.query(Agent).filter(Agent.code == code).first()
        if code_exists:
            raise HTTPException(status_code=400, detail=f"'{code}' kodi allaqachon mavjud")
    else:
        code = generate_agent_code(db)

    agent = Agent(
        name=data.name.strip(),
        phone=data.phone.strip(),
        code=code,
        commission_percent=pct,
        commission_mode=mode,
    )
    db.add(agent)
    db.commit()
    db.refresh(agent)
    return _agent_out(agent)


@router.patch("/{agent_id}")
def update_agent(agent_id: int, data: AgentUpdate, db: Session = Depends(get_db), _: User = Depends(require_super_admin)):
    agent = db.query(Agent).filter(Agent.id == agent_id).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent topilmadi")

    if data.name is not None:
        agent.name = data.name.strip()
    if data.phone is not None:
        existing = db.query(Agent).filter(Agent.phone == data.phone, Agent.id != agent_id).first()
        if existing:
            raise HTTPException(status_code=400, detail="Bu telefon raqam allaqachon mavjud")
        agent.phone = data.phone.strip()
    if data.is_active is not None:
        agent.is_active = data.is_active
    if data.commission_percent is not None or data.commission_mode is not None:
        pct, mode = _validate_commission(
            data.commission_percent if data.commission_percent is not None else float(agent.commission_percent or 10),
            data.commission_mode if data.commission_mode is not None else (agent.commission_mode or "all"),
        )
        agent.commission_percent = pct
        agent.commission_mode = mode

    db.commit()
    db.refresh(agent)
    return _agent_out(agent)


@router.delete("/{agent_id}")
def delete_agent(agent_id: int, db: Session = Depends(get_db), _: User = Depends(require_super_admin)):
    agent = db.query(Agent).filter(Agent.id == agent_id).first()
    if not agent:
        raise HTTPException(status_code=404, detail="Agent topilmadi")

    # Agentga bog'liq dokonlarning agent_id ni NULL ga o'rnatamiz
    # (dokonlar o'chib ketmasligi uchun)
    db.query(Company).filter(Company.agent_id == agent_id).update(
        {"agent_id": None}, synchronize_session="fetch"
    )

    db.delete(agent)
    db.commit()
    return {"message": "Agent o'chirildi"}
