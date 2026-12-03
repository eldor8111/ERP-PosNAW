from datetime import datetime
from typing import Optional, List, Dict, Any

from pydantic import BaseModel, EmailStr, field_validator, model_validator

from app.models.user import UserRole, UserStatus


def _validate_phone(v: str) -> str:
    clean = v.strip().replace("+", "").replace(" ", "").replace("-", "")
    if not clean.isdigit() or not (7 <= len(clean) <= 15):
        raise ValueError("Telefon raqam noto'g'ri (faqat raqamlar, 7-15 ta belgi)")
    return clean  # + belgisi va probellarsiz saqlash


class UserCreate(BaseModel):
    name: str
    phone: str
    email: Optional[str] = None
    password: str
    role: UserRole = UserRole.cashier
    role_id: Optional[int] = None
    permissions: Optional[Dict[str, Any]] = {}
    branch_id: Optional[int] = None
    # T1.2: qo'shimcha filiallar (manager/accountant uchun bir nechta filial)
    branch_ids: Optional[List[int]] = None
    otp_verified_token: Optional[str] = None

    @field_validator("phone")
    @classmethod
    def phone_valid(cls, v):
        return _validate_phone(v)


class UserUpdate(BaseModel):
    name: Optional[str] = None
    phone: Optional[str] = None
    email: Optional[str] = None
    role: Optional[UserRole] = None
    role_id: Optional[int] = None
    permissions: Optional[Dict[str, Any]] = None
    branch_id: Optional[int] = None
    # T1.2: berilsa shu korxona uchun user_branches to'liq almashtiriladi
    branch_ids: Optional[List[int]] = None
    status: Optional[UserStatus] = None


class UserPasswordChange(BaseModel):
    new_password: str


class UserOut(BaseModel):
    id: int
    name: str
    phone: str
    email: Optional[str] = None
    role: UserRole
    role_id: Optional[int] = None
    permissions: Optional[Dict[str, Any]] = {}
    status: UserStatus
    branch_id: Optional[int] = None
    # T1.2: joriy korxona bo'yicha ruxsat etilgan filiallar (uc.branch_id ∪ user_branches)
    branch_ids: List[int] = []
    company_id: Optional[int] = None
    created_at: Optional[datetime] = None
    subscription_ends_at: Optional[datetime] = None
    is_trial: Optional[bool] = False
    paid_amount: Optional[float] = 0
    # Foydalanuvchi bir nechta korxonada ishlaydi (T0.38): shaxsiy maydonlarni faqat o'zi o'zgartiradi
    is_shared: bool = False
    # Telegram bog'langanmi (T0.16): tg_chat_id ning o'zi chiqarilmaydi, faqat belgisi
    tg_linked: bool = False
    # POS MSR karta biriktirilganmi (faqat oxirgi 4 raqam va PIN flag; xesh hech qachon chiqarilmaydi)
    card_last4: Optional[str] = None
    card_pin_required: bool = False

    model_config = {"from_attributes": True}

    @model_validator(mode="before")
    @classmethod
    def _set_tg_linked(cls, data):
        # ORM obyekti (model_validate) yoki dict — ikkalasida ham tg_chat_id dan hisoblanadi
        if isinstance(data, dict):
            upd = dict(data)
            if "tg_linked" not in upd and upd.get("tg_chat_id") is not None:
                upd["tg_linked"] = True
            if "card_pin_required" not in upd and upd.get("card_pin_hash") is not None:
                upd["card_pin_required"] = True
            return upd
        if isinstance(data, BaseModel) or not hasattr(data, "tg_chat_id"):
            return data
        # ORM obyekti o'zgartirilmaydi — maydonlar dict ga ko'chiriladi
        values = {f: getattr(data, f) for f in cls.model_fields if hasattr(data, f)}
        if "tg_linked" not in values:
            values["tg_linked"] = getattr(data, "tg_chat_id", None) is not None
        if "card_pin_required" not in values:
            values["card_pin_required"] = getattr(data, "card_pin_hash", None) is not None
        return values


class UserCardBindRequest(BaseModel):
    card_token: str
    last4: str
    pin: Optional[str] = None

    @field_validator("card_token")
    @classmethod
    def _v_tok(cls, v: str) -> str:
        import re
        tok = (v or "").strip().lower()
        if not re.fullmatch(r"[0-9a-f]{64}", tok):
            raise ValueError("Karta tokeni 64 belgili SHA-256 hex bo'lishi kerak")
        return tok

    @field_validator("last4")
    @classmethod
    def _v_last4(cls, v: str) -> str:
        clean = (v or "").strip()
        if not (clean.isdigit() and len(clean) == 4):
            raise ValueError("Kartaning oxirgi 4 raqami noto'g'ri")
        return clean

    @field_validator("pin")
    @classmethod
    def _v_pin(cls, v: Optional[str]) -> Optional[str]:
        if v is None:
            return None
        clean = v.strip()
        if not clean:
            return None
        if not (clean.isdigit() and 4 <= len(clean) <= 6):
            raise ValueError("PIN kod 4–6 ta raqamdan iborat bo'lishi kerak")
        return clean


class CardLoginRequest(BaseModel):
    card_token: str
    pin: Optional[str] = None
    company_id: Optional[int] = None

    @field_validator("card_token")
    @classmethod
    def _v_tok(cls, v: str) -> str:
        import re
        tok = (v or "").strip().lower()
        if not re.fullmatch(r"[0-9a-f]{64}", tok):
            raise ValueError("Karta tokeni noto'g'ri")
        return tok


class LoginRequest(BaseModel):
    phone: str
    password: str


class UserCompanyOut(BaseModel):
    company_id: int
    company_name: str
    role: UserRole
    is_active: bool

    model_config = {"from_attributes": True}


class TokenResponse(BaseModel):
    access_token: Optional[str] = None
    refresh_token: Optional[str] = None
    token_type: str = "bearer"
    user: Optional[UserOut] = None
    companies: Optional[List[UserCompanyOut]] = None
    needs_company_selection: bool = False
    temp_token: Optional[str] = None
    pin_required: bool = False


class RefreshRequest(BaseModel):
    refresh_token: str

