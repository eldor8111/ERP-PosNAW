"""E-code Market — barcha ulangan do'konlar uchun umumiy mijoz ilovasi.

Ilova foydalanuvchisi (MarketUser) telefon + SMS kod bilan kiradi. Har bir do'konda u oddiy
`Customer` sifatida ko'rinadi: birinchi buyurtmada do'kon mijozlari ichidan telefon bo'yicha
topiladi (topilmasa yaratiladi) va `customers.market_user_id` orqali bog'lanadi. Shuning uchun
Telegram bot mijozi va ilova mijozi bir xil telefon bilan bo'lsa — bitta mijoz, bir xil buyurtmalar.
"""
from datetime import datetime, timezone

from sqlalchemy import Boolean, Column, DateTime, ForeignKey, Integer, String, UniqueConstraint  # type: ignore

from app.database import Base  # type: ignore


class MarketUser(Base):
    __tablename__ = "market_users"

    id = Column(Integer, primary_key=True, index=True)
    phone = Column(String(20), nullable=False, unique=True, index=True)   # 998XXXXXXXXX (faqat raqamlar)
    name = Column(String(100), nullable=True)
    is_active = Column(Boolean, nullable=False, default=True, server_default="true")
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    last_login_at = Column(DateTime, nullable=True)


class MarketDevice(Base):
    """Push bildirishnoma uchun qurilma (FCM token)."""
    __tablename__ = "market_devices"

    id = Column(Integer, primary_key=True, index=True)
    market_user_id = Column(Integer, ForeignKey("market_users.id", ondelete="CASCADE"), nullable=False, index=True)
    device_id = Column(String(100), nullable=False)
    platform = Column(String(20), nullable=True)
    app_version = Column(String(20), nullable=True)
    fcm_token = Column(String(300), nullable=True)
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc),
                        onupdate=lambda: datetime.now(timezone.utc))

    __table_args__ = (
        UniqueConstraint("market_user_id", "device_id", name="uq_market_device_user_device"),
    )
