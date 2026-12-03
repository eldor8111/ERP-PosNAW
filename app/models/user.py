from datetime import datetime, timezone
import enum

from sqlalchemy import Boolean, Column, DateTime, Enum, Index, Integer, String, ForeignKey, JSON, Numeric  # type: ignore
from sqlalchemy.orm import relationship  # type: ignore

from app.database import Base  # type: ignore


class UserRole(str, enum.Enum):
    super_admin = "super_admin"
    admin = "admin"
    director = "director"
    manager = "manager"
    accountant = "accountant"
    warehouse = "warehouse"
    cashier = "cashier"
    # Dala xodimlari — faqat mobil ilova orqali ishlaydi (/api/mobile/*)
    courier = "courier"
    agent = "agent"
    marketplace_agent = "marketplace_agent"


MOBILE_ONLY_ROLES = (UserRole.courier, UserRole.agent, UserRole.marketplace_agent)

class UserStatus(str, enum.Enum):
    pending = "pending"
    active = "active"
    inactive = "inactive"
    blocked = "blocked"


class User(Base):
    __tablename__ = "users"
    # T1.13: korxona/filial bo'yicha xodimlar ro'yxati indeksi
    __table_args__ = (
        Index("ix_users_company_branch", "company_id", "branch_id"),
    )

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String(100), nullable=False)
    phone = Column(String(20), unique=True, nullable=False)
    email = Column(String(100), unique=True, nullable=True)
    hashed_password = Column(String(200), nullable=False)
    role = Column(Enum(UserRole), default=UserRole.cashier) # Legacy enum role for backward compatibility
    role_id = Column(Integer, ForeignKey("roles.id"), nullable=True) # New dynamic role
    permissions = Column(JSON, nullable=True, default={})
    branch_id = Column(Integer, ForeignKey("branches.id"), nullable=True)
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=True)
    status = Column(Enum(UserStatus), default=UserStatus.active)
    tg_chat_id = Column(String(50), nullable=True)  # Telegram OTP uchun
    fcm_token = Column(String(255), nullable=True)  # Push bildirishnomalar uchun
    # R3.3: restoranda tasdiqlash (bekor qilish, chegirma) va keyin planshetga tez kirish uchun PIN (bcrypt xeshi)
    pin_hash = Column(String(200), nullable=True)
    # POS MSR bank kartasi bilan kirish (faqat HMAC-SHA256 xesh + oxirgi 4 raqam; xom PAN/Track hech qachon saqlanmaydi)
    card_hash = Column(String(64), unique=True, nullable=True, index=True)
    card_last4 = Column(String(4), nullable=True)
    card_pin_hash = Column(String(200), nullable=True)
    subscription_ends_at = Column(DateTime, nullable=True)
    is_trial = Column(Boolean, default=False)
    paid_amount = Column(Numeric(18, 2), default=0)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))

    branch = relationship("Branch", back_populates="users")
    custom_role = relationship("Role", back_populates="users")
    updated_at = Column(DateTime, default=lambda: datetime.now(timezone.utc), onupdate=lambda: datetime.now(timezone.utc))
    # Multi-korxona bog'lanish (company_id backward compat. uchun saqlanadi)
    user_companies = relationship("UserCompany", back_populates="user", lazy="dynamic")

class UserWallet(Base):
    __tablename__ = "user_wallets"
    
    user_id = Column(Integer, ForeignKey("users.id"), primary_key=True)
    wallet_id = Column(Integer, ForeignKey("wallets.id"), primary_key=True)
    is_default = Column(Boolean, default=False)
    # T0.4: korxona o'lchami — ko'p korxonali foydalanuvchida har korxona uchun alohida default.
    # Nullable (eski qatorlar migratsiyada wallets.company_id dan to'ldiriladi).
    company_id = Column(Integer, ForeignKey("companies.id"), nullable=True)

    __table_args__ = (
        Index("ix_user_wallets_company", "company_id"),
    )

class SmsVerification(Base):
    __tablename__ = "sms_verifications"

    id = Column(Integer, primary_key=True, index=True)
    phone = Column(String(20), index=True, nullable=False)
    code = Column(String(10), nullable=False)
    expires_at = Column(DateTime, nullable=False)
    created_at = Column(DateTime, default=lambda: datetime.now(timezone.utc))
    is_used = Column(Boolean, default=False)

