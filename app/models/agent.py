from datetime import datetime, timezone
import random
import string

from sqlalchemy import Column, DateTime, ForeignKey, Integer, Numeric, String, Boolean
from sqlalchemy.orm import Session, relationship

from app.database import Base


class Agent(Base):
    __tablename__ = "agents"

    id = Column(Integer, primary_key=True, index=True)
    code = Column(String(10), unique=True, nullable=False, index=True)
    name = Column(String(100), nullable=False)
    phone = Column(String(20), unique=True, nullable=False)
    is_active = Column(Boolean, default=True)
    commission_percent = Column(Numeric(5, 2), default=10, server_default="10", nullable=False)
    commission_mode = Column(String(20), default="all", server_default="all", nullable=False)  # 'all' | 'first'
    bonus_balance = Column(Numeric(18, 2), default=0, server_default="0", nullable=False)
    total_earned_bonus = Column(Numeric(18, 2), default=0, server_default="0", nullable=False)
    total_paid_bonus = Column(Numeric(18, 2), default=0, server_default="0", nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))


class AgentBonusLog(Base):
    """Hamkor agentlarga hisoblangan va to'langan bonuslar jurnali."""
    __tablename__ = "agent_bonus_logs"

    id = Column(Integer, primary_key=True, index=True)
    agent_id = Column(Integer, ForeignKey("agents.id", ondelete="CASCADE"), nullable=False, index=True)
    company_id = Column(Integer, ForeignKey("companies.id", ondelete="SET NULL"), nullable=True, index=True)
    balance_log_id = Column(Integer, ForeignKey("balance_logs.id", ondelete="SET NULL"), nullable=True)
    log_type = Column(String(30), nullable=False)  # accrual | manual_bonus | payout | adjustment
    base_amount = Column(Numeric(18, 2), default=0, nullable=False)
    rate_percent = Column(Numeric(5, 2), default=0, nullable=False)
    amount = Column(Numeric(18, 2), nullable=False)  # + hisoblandi/mukofot, - to'landi/yechildi
    note = Column(String(255), nullable=True)
    created_by_id = Column(Integer, ForeignKey("users.id", ondelete="SET NULL"), nullable=True)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    agent = relationship("Agent", foreign_keys=[agent_id])
    company = relationship("Company", foreign_keys=[company_id])
    created_by = relationship("User", foreign_keys=[created_by_id])


def generate_agent_code(db: Session) -> str:
    """J4602 ko'rinishida unikal kod yaratadi"""
    while True:
        letter = random.choice(string.ascii_uppercase)
        digits = ''.join(random.choices(string.digits, k=4))
        code = f"{letter}{digits}"
        exists = db.query(Agent).filter(Agent.code == code).first()
        if not exists:
            return code
