"""Qarz toifalari (yashil / sariq / qizil) sozlamalari — korxona bo'yicha bitta qator.

Qator bo'lmasa standart qiymatlar ishlaydi (app/services/debt_risk.py: DEFAULTS).
"""
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, Numeric

from app.database import Base


class DebtRiskSettings(Base):
    __tablename__ = "debt_risk_settings"

    company_id = Column(Integer, ForeignKey("companies.id", ondelete="CASCADE"), primary_key=True)
    min_amount = Column(Numeric(20, 2), nullable=False, default=0)          # shundan katta qarz toifalanadi (so'm)
    yellow_days = Column(Integer, nullable=False, default=7)                # shundan ko'p kun — sariq
    red_days = Column(Integer, nullable=False, default=30)                  # shundan ko'p kun — qizil
    notify_admin = Column(Boolean, nullable=False, default=True)            # admin botga har kuni ro'yxat
    notify_customer = Column(Boolean, nullable=False, default=False)        # qizil mijozga mijoz botidan xabar
    customer_every_days = Column(Integer, nullable=False, default=7)        # mijozga necha kunda bir marta
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))
