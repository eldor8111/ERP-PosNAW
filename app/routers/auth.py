import os
import asyncio
import random
import secrets
from datetime import datetime, timedelta, timezone
from typing import Optional

import httpx
from starlette.concurrency import run_in_threadpool  # type: ignore
from fastapi import APIRouter, Depends, HTTPException, Request, status  # type: ignore
from pydantic import BaseModel, field_validator  # type: ignore
import re
from sqlalchemy.orm import Session  # type: ignore
from sqlalchemy import func

from app.core.audit import log_action  # type: ignore
from app.core.dependencies import get_current_user  # type: ignore
from app.core.security import (  # type: ignore
    create_access_token,
    create_refresh_token,
    decode_token,
    hash_card_token,
    hash_password,
    verify_password,
)
from app.database import get_db  # type: ignore
from app.models.agent import Agent  # type: ignore
from app.models.branch import Branch  # type: ignore
from app.models.company import Company  # type: ignore
from app.models.currency import Currency  # type: ignore
from app.models.user import User, UserRole, UserStatus  # type: ignore
from app.schemas.user import CardLoginRequest, LoginRequest, RefreshRequest, TokenResponse, UserOut  # type: ignore
from app.core.limiter import limiter  # type: ignore

router = APIRouter(prefix="/auth", tags=["Auth"])

# ─── OTP sessiyalari ────────────────────────────────────────────────────────
# OTP qiymati hech qachon mijozga qaytariladigan tokenga (JWT) solinmaydi — bazadagi otp_sessions
# jadvalida tasodifiy session-id bo'yicha saqlanadi. Xotirada emas: backend 6 ta gunicorn worker'da
# ishlaydi, kod yuborgan va tekshirgan so'rovlar turli worker'ga tushadi (avval shu sabab tekshiruv
# ko'pincha "OTP sessiyasi noto'g'ri" bilan rad etilardi).
MAX_OTP_ATTEMPTS = 5
OTP_SESSION_TTL_MINUTES = 5


def _otp_db():
    # Har chaqiruvda modul atributidan olinadi (testlar SessionLocal'ni almashtiradi)
    from app import database as _database  # type: ignore
    return _database.SessionLocal()


def _generate_otp() -> str:
    return str(1000 + secrets.randbelow(9000))


def _create_otp_session(phone: str, otp: str, purpose: str) -> str:
    """OTP kodini serverda saqlaydi, mijozga faqat tasodifiy (taxmin qilib bo'lmaydigan)
    session-id qaytaradi — OTP qiymatining o'zi hech qachon mijozga yuborilmaydi."""
    from app.models.otp_session import OtpSession  # type: ignore
    now = datetime.now(timezone.utc)
    session_id = secrets.token_urlsafe(32)
    with _otp_db() as s:
        s.query(OtpSession).filter(OtpSession.expires_at < now).delete(synchronize_session=False)
        s.add(OtpSession(id=session_id, phone=phone, otp=otp, purpose=purpose, attempts=0,
                         expires_at=now + timedelta(minutes=OTP_SESSION_TTL_MINUTES)))
        s.commit()
    return session_id


def _verify_otp_session(session_id: Optional[str], phone: str, provided_otp: str,
                         required_purpose: Optional[str] = None) -> None:
    """OTP sessiyasini tekshiradi. Muvaffaqiyatsiz bo'lsa HTTPException chiqaradi.
    Muvaffaqiyatli tekshiruvdan so'ng sessiya bir martalik bo'lgani uchun o'chiriladi."""
    from app.models.otp_session import OtpSession  # type: ignore
    if not session_id:
        raise HTTPException(status_code=400, detail="otp_session talab qilinadi. Qaytadan yuborish tugmasini bosing.")

    with _otp_db() as s:
        # FOR UPDATE: bir vaqtdagi urinishlar hisoblagichni chetlab o'tmasin
        row = s.query(OtpSession).filter(OtpSession.id == session_id).with_for_update().first()
        if not row:
            raise HTTPException(status_code=400,
                                 detail="OTP sessiyasi noto'g'ri yoki muddati o'tgan. Qaytadan yuborish tugmasini bosing.")

        expires = row.expires_at if row.expires_at.tzinfo else row.expires_at.replace(tzinfo=timezone.utc)
        if expires < datetime.now(timezone.utc):
            s.delete(row)
            s.commit()
            raise HTTPException(status_code=400, detail="OTP sessiyasi muddati o'tgan. Qaytadan yuborish tugmasini bosing.")

        if row.phone != phone or (required_purpose and row.purpose != required_purpose):
            raise HTTPException(status_code=400, detail="OTP sessiyasi bu telefon uchun emas.")

        if row.attempts >= MAX_OTP_ATTEMPTS:
            s.delete(row)
            s.commit()
            raise HTTPException(status_code=429, detail="Juda ko'p noto'g'ri urinish. Qaytadan yuborish tugmasini bosing.")

        if not secrets.compare_digest(row.otp, provided_otp):
            row.attempts += 1
            s.commit()
            raise HTTPException(status_code=400, detail="OTP noto'g'ri. Qayta urinib ko'ring.")

        # To'g'ri kiritildi — bir martalik foydalanish, sessiyani o'chiramiz
        s.delete(row)
        s.commit()

def get_active_user_by_phone(db: Session, phone: str):
    normalized = phone.strip().replace("+", "").replace(" ", "").replace("-", "")
    candidates = [normalized, f"+{normalized}"]
    if len(normalized) == 9:
        candidates.extend([f"998{normalized}", f"+998{normalized}"])
    elif len(normalized) == 12 and normalized.startswith("998"):
        candidates.extend([normalized[3:], f"+{normalized[3:]}"])

    for cand in candidates:
        user = db.query(User).filter(User.phone == cand, User.status == UserStatus.active).first()
        if user:
            return user, normalized

    db_phone_clean = func.replace(func.replace(func.replace(User.phone, '+', ''), ' ', ''), '-', '')
    for cand in candidates:
        cand_clean = cand.replace("+", "")
        user = db.query(User).filter(db_phone_clean == cand_clean, User.status == UserStatus.active).first()
        if user:
            return user, normalized

    return None, normalized

def _generate_org_code(db: Session) -> str:
    while True:
        code = str(random.randint(10000000, 99999999))
        exists = db.query(Company).filter(Company.org_code == code).first()
        if not exists:
            return code
    raise RuntimeError("unreachable")  # type: ignore[unreachable]


# ─── Agent code check ────────────────────────────────────────────────────────

class AgentCodeCheck(BaseModel):
    code: str


@router.post("/check-agent-code")
@limiter.limit("20/minute")
def check_agent_code(request: Request, data: AgentCodeCheck, db: Session = Depends(get_db)):
    agent = db.query(Agent).filter(
        Agent.code == data.code.strip().upper(),
        Agent.is_active == True
    ).first()
    if agent:
        return {"valid": True, "agent_name": agent.name}
    return {"valid": False, "agent_name": None}


# ─── OTP Endpointlari ────────────────────────────────────────────────────────

class SendOtpRequest(BaseModel):
    phone: str
    purpose: str = "register"  # "register" yoki "reset"
    agent_code: Optional[str] = None


class VerifyOtpRequest(BaseModel):
    phone: str
    otp: str
    otp_session: Optional[str] = None  # JWT da saqlangan OTP sessiyasi


@router.post("/send-otp")
@limiter.limit("3/minute")
async def send_otp(request: Request, data: SendOtpRequest, db: Session = Depends(get_db)):
    """
    Telegram orqali OTP yuboradi.
    - purpose='reset': foydalanuvchi tizimda bo'lishi va bot bilan ulangan bo'lishi kerak
    - purpose='register': yangi foydalanuvchi — bot orqali phone→chat_id topiladi
    """
    user, normalized = get_active_user_by_phone(db, data.phone)

    # ─── purpose='reset' ──────────────────────────────────────────
    if data.purpose == "reset":
        if not user:
            raise HTTPException(status_code=404, detail="Bu telefon raqam tizimda topilmadi")

        otp = _generate_otp()

        from app.services.eskiz_service import eskiz_service
        message = f"E-Code.uz saytida parolni tiklash uchun tasdiqlash kodi: {otp}. Kodni hech kimga bermang."
        res = await eskiz_service.send_sms(normalized, message)
        if not res.get("success"):
            raise HTTPException(status_code=500, detail="SMS yuborishda xato: " + str(res.get("error")))

        otp_session = _create_otp_session(normalized, otp, "reset")
        return {"sent": True, "otp_session": otp_session}

    # ─── purpose='register' ──────────────────────────────────────
    elif data.purpose == "register":
        if user:
            raise HTTPException(status_code=400, detail="Bu telefon raqam allaqachon ro'yxatdan o'tgan")
        if data.agent_code is not None:
            ac = str(data.agent_code).strip().upper()
            if not ac or not db.query(Agent).filter(Agent.code == ac, Agent.is_active == True).first():
                raise HTTPException(status_code=400, detail="Agent kodi topilmadi yoki faol emas")

        otp = _generate_otp()

        from app.services.eskiz_service import eskiz_service
        message = f"E-Code.uz saytida ro'yxatdan o'tish uchun tasdiqlash kodi: {otp}. Kodni hech kimga bermang."
        res = await eskiz_service.send_sms(normalized, message)
        if not res.get("success"):
            raise HTTPException(status_code=500, detail="SMS yuborishda xato: " + str(res.get("error")))

        otp_session = _create_otp_session(normalized, otp, "register")
        return {"sent": True, "otp_session": otp_session}
    else:
        raise HTTPException(status_code=400, detail="Noto'g'ri purpose: 'register' yoki 'reset' bo'lishi kerak")


@router.post("/verify-otp")
@limiter.limit("10/minute")
def verify_otp(request: Request, data: VerifyOtpRequest):
    """OTP kodni tekshiradi va verified_token qaytaradi"""
    normalized = data.phone.strip().replace("+", "").replace(" ", "").replace("-", "")

    _verify_otp_session(data.otp_session, normalized, data.otp.strip())

    # OTP to'g'ri — verified_token yaratish (bu tokenda OTP qiymati saqlanmaydi)
    verified_token = create_access_token({"phone": normalized, "type": "otp_verified"}, expires_delta=timedelta(minutes=10))
    return {"verified": True, "verified_token": verified_token}


# ─── Register ────────────────────────────────────────────────────────────────

class CompanyRegisterRequest(BaseModel):
    company_name: str
    name: str
    phone: str
    region: str
    district: str
    password: str
    agent_code: Optional[str] = None
    otp_verified_token: Optional[str] = None  # OTP tasdiqlash tokeni
    # R0.1: biznes turi va restoran formati (eski mijozlar yubormasa — oddiy do'kon)
    business_type: Optional[str] = "retail"
    restaurant_format: Optional[str] = None

    @field_validator('phone')
    @classmethod
    def validate_phone(cls, v: str) -> str:
        val = v.strip().replace("+", "").replace(" ", "").replace("-", "")
        if not re.match(r'^998\d{9}$', val):
            raise ValueError("Telefon formati noto'g'ri. +998 bilan boshlanishi kerak.")
        # Ketma-ket 7 ta bir xil raqam borligini tekshirish (masalan 998977777777)
        if re.search(r'(\d)\1{6,}', val):
            raise ValueError("Iltimos, haqiqiy telefon raqamini kiriting")
        return val

    @field_validator('company_name', 'name')
    @classmethod
    def validate_names(cls, v: str) -> str:
        val = v.strip()
        if not val:
            raise ValueError("Maydon bo'sh qolishi mumkin emas")
        if re.search(r'^(lorem|ipsum|test|excepteur)', val.lower()):
            raise ValueError("Test ma'lumotlar kiritish taqiqlangan")
        if len(val) < 2:
            raise ValueError("Kamida 2 ta belgi bo'lishi kerak")
        return val


@router.post("/register", status_code=201)
@limiter.limit("3/hour")
def register_company(request: Request, data: CompanyRegisterRequest, db: Session = Depends(get_db)):
    # Telefon normalizatsiya
    data.phone = data.phone.strip().replace("+", "").replace(" ", "").replace("-", "")

    # OTP tasdiqlanishini tekshirish
    if not data.otp_verified_token:
        raise HTTPException(status_code=400, detail="Telefon raqam tasdiqlanmagan (OTP token yo'q)")
        
    try:
        from app.core.security import decode_token
        session_data = decode_token(data.otp_verified_token)
        if not session_data or session_data.get("type") != "otp_verified" or session_data.get("phone") != data.phone:
            raise HTTPException(status_code=400, detail="OTP tasdiqlash tokeni xato yoki muddati o'tgan")
    except Exception:
        raise HTTPException(status_code=400, detail="OTP tasdiqlash tokeni yaroqsiz")

    # Telefon takrorlanishini tekshirish
    existing_user = db.query(User).filter(User.phone == data.phone).first()
    if existing_user:
        raise HTTPException(status_code=400, detail="Bu telefon raqam allaqachon ro'yxatdan o'tgan")

    existing_company = db.query(Company).filter(Company.name == data.company_name).first()
    if existing_company:
        raise HTTPException(status_code=400, detail="Bu korxona nomi allaqachon mavjud")

    if not data.agent_code or not str(data.agent_code).strip():
        raise HTTPException(status_code=400, detail="Agent kodi kiritilishi shart")
    code_val = str(data.agent_code).strip().upper()
    agent = db.query(Agent).filter(
        Agent.code == code_val,
        Agent.is_active == True
    ).first()
    if not agent:
        raise HTTPException(status_code=400, detail="Agent kodi topilmadi yoki faol emas")
    agent_id = agent.id

    # R0.1: biznes turi (xato qiymat 400); restoranda format ham tekshiriladi
    from app.services.restaurant import RESTAURANT, normalize_business_type, normalize_format, settings_for_format
    business_type = normalize_business_type(data.business_type)
    restaurant_format = normalize_format(data.restaurant_format) if business_type == RESTAURANT else None

    org_code = _generate_org_code(db)

    from app.models.billing import Tariff
    # R9.1: sinov tarifi biznes turiga mos tanlanadi; restoran uchun alohida sinov tarifi bo'lmasa umumiysi
    _trial_q = db.query(Tariff).filter(Tariff.is_active == True, Tariff.price_per_month <= 0)  # noqa: E712
    trial_tariff = (_trial_q.filter(Tariff.business_type == business_type).order_by(Tariff.sort_order, Tariff.id).first()
                    or _trial_q.filter(Tariff.business_type == "retail").order_by(Tariff.sort_order, Tariff.id).first())
    tariff_id = trial_tariff.id if trial_tariff else None
    subs_ends_at = datetime.now(timezone.utc) + timedelta(days=7) if trial_tariff else None

    company = Company(
        name=data.company_name,
        org_code=org_code,
        region=data.region,
        district=data.district,
        phone=data.phone,
        is_active=True,
        agent_id=agent_id,
        tariff_id=tariff_id,
        subscription_ends_at=subs_ends_at,
        is_trial=True,
        business_type=business_type,
        restaurant_settings=settings_for_format(restaurant_format) if restaurant_format else None,
    )
    db.add(company)
    db.flush()

    branch = Branch(
        name=f"{data.company_name} (Asosiy)",
        company_id=company.id,
        is_active=True,
        is_main=True,  # T1.4: asosiy filial
    )
    db.add(branch)
    db.flush()
    # T1.4: asosiy filial uchun asosiy ombor ("Asosiy ombor", is_default) va kassa ("Asosiy kassa", yopiq)
    from app.services.branch_provisioning import provision_branch
    # R0.3: restoranda provision_branch oshxona ombori, sexlar, zal/stollar va menyu kategoriyalarini ham yaratadi
    provision_branch(db, branch, create_warehouse=True, create_wallet=True)



    user = User(
        name=data.name,
        phone=data.phone,
        hashed_password=hash_password(data.password),
        role=UserRole.admin,
        branch_id=branch.id,
        company_id=company.id,
        status=UserStatus.active,
        tg_chat_id=None,
    )
    db.add(user)
    db.flush()

    from app.models.user_company import UserCompany
    user_company = UserCompany(
        user_id=user.id,
        company_id=company.id,
        role=UserRole.admin,
        is_active=True,
        branch_id=branch.id,  # T1.2: filial korxona a'zoligida ham
    )
    db.add(user_company)
    db.commit()
    db.refresh(user)

    existing_currency = db.query(Currency).filter(
        Currency.company_id == company.id,
        Currency.code == "UZS"
    ).first()
    if not existing_currency:
        default_currency = Currency(
            name="O'zbek so'mi",
            code="UZS",
            rate=1.0,
            is_default=True,
            is_active=True,
            company_id=company.id,
        )
        db.add(default_currency)
        db.commit()

    access_token = create_access_token({"sub": str(user.id), "role": user.role.value})
    refresh_token = create_refresh_token(_refresh_claims(user.id, user.company_id))

    log_action(
        db=db, 
        action="REGISTER", 
        entity_type="company", 
        entity_id=company.id,
        user_id=user.id, 
        ip_address=request.client.host if request.client else None,
        new_values={"user_agent": request.headers.get("user-agent")}
    )
    db.commit()

    return {
        "access_token": access_token,
        "refresh_token": refresh_token,
        "token_type": "bearer",
        "org_code": org_code,
        "company_name": company.name,
        "business_type": business_type,
        "user": UserOut.model_validate(user),
    }


# ─── Login ───────────────────────────────────────────────────────────────────

class LoginRequest(BaseModel):
    phone: str
    password: str


class LoginOtpVerifyRequest(BaseModel):
    phone: str
    otp: str
    otp_session: Optional[str] = None


# Rollarni aniqlash: bu rollar login da OTP talab qiladi
_OTP_REQUIRED_ROLES = set()  # OTP login o'chirilgan — parol bilan to'g'ridan kiradi

def _refresh_claims(user_id: int, company_id) -> dict:
    """Refresh token claim'lari: tanlangan korxona saqlansin (None bo'lsa claim qo'shilmaydi)."""
    claims = {"sub": str(user_id)}
    if company_id is not None:
        claims["company_id"] = company_id
    return claims


def _branch_context_fields(db: Session, user: User, company_id) -> dict:
    """T1.2: tanlangan korxona bo'yicha filial(lar) — `user_companies.branch_id` ∪ `user_branches`,
    bo'lmasa legacy `users.branch_id` (faqat shu korxonaniki). ORM `user` o'zgartirilmaydi."""
    from types import SimpleNamespace
    from app.core.branch_context import _own_branch_id, assigned_branch_ids
    proxy = SimpleNamespace(id=user.id, company_id=company_id, branch_id=user.branch_id)
    return {"branch_id": _own_branch_id(db, proxy), "branch_ids": assigned_branch_ids(db, proxy)}


def _user_out_in_company(db: Session, user: User, company_id, role=None, permissions=None) -> UserOut:
    """Javobdagi `user` — tanlangan korxona kontekstida (rol, huquqlar, company_id, filial).
    `users` jadvalidagi (asosiy korxona) qiymatlari emas (UI-13)."""
    update = {"company_id": company_id}
    if role is not None:
        update["role"] = role
    if permissions:
        update["permissions"] = permissions
    update.update(_branch_context_fields(db, user, company_id))
    return UserOut.model_validate(user).model_copy(update=update)


def _reject_mobile_role(role) -> None:
    """Kuryer/agent veb-panelga kira olmaydi — faqat mobil ilova (qurilmaga
    bog'langan token) orqali: /api/mobile/auth/login."""
    from app.models.user import MOBILE_ONLY_ROLES
    role_val = role.value if hasattr(role, "value") else str(role)
    if role_val in {r.value for r in MOBILE_ONLY_ROLES}:
        raise HTTPException(status_code=403, detail="Kuryer va agentlar E-code Mobile ilovasi orqali kiradi")


def _process_login_success(user: User, db: Session, request: Request, is_otp: bool = False) -> TokenResponse:
    from app.models.user_company import UserCompany
    _reject_mobile_role(user.role)
    companies = db.query(UserCompany).filter(UserCompany.user_id == user.id, UserCompany.is_active == True).all()

    if len(companies) > 1:
        # Multi-company
        from sqlalchemy.orm import joinedload
        companies_with_co = (
            db.query(UserCompany)
            .options(joinedload(UserCompany.company))
            .filter(UserCompany.user_id == user.id, UserCompany.is_active == True)
            .all()
        )
        comps = [
            {
                "company_id": c.company_id,
                "company_name": c.company.name if c.company else "Noma'lum",
                "role": c.role,
                "is_active": c.is_active
            } for c in companies_with_co
        ]
        user_out = UserOut.model_validate(user)
        action = "LOGIN_OTP_MULTI" if is_otp else "LOGIN_MULTI"
        log_action(db=db, action=action, entity_type="user", entity_id=user.id,
                   user_id=user.id, ip_address=request.client.host if request.client else None)
        db.commit()
        # Vaqtinchalik token
        temp_token = create_access_token({"user_id": user.id, "type": "temp_login"},
                                         expires_delta=timedelta(minutes=15))
        return TokenResponse(
            needs_company_selection=True,
            companies=comps,
            user=user_out,
            temp_token=temp_token
        )

    # 1 yoki 0 korxona
    if len(companies) == 1:
        company_id = companies[0].company_id
        role = companies[0].role
        # T1.2: javobdagi user — a'zolik (uc) bo'yicha: rol, huquqlar, filial
        user_out = _user_out_in_company(db, user, company_id, role, companies[0].permissions)
    else:
        # Super admin uchun company_id None bo'lishi mumkin
        company_id = user.company_id if user.company_id else None
        role = user.role
        user_out = _user_out_in_company(db, user, company_id)

    role_val = role.value if hasattr(role, 'value') else str(role)
    access_token = create_access_token({"sub": str(user.id), "role": role_val, "company_id": company_id})
    refresh_token = create_refresh_token(_refresh_claims(user.id, company_id))

    action = "LOGIN_OTP" if is_otp else "LOGIN"
    log_action(db=db, action=action, entity_type="user", entity_id=user.id,
               user_id=user.id, ip_address=request.client.host if request.client else None)
    db.commit()

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        user=user_out
    )


@router.post("/login", response_model=TokenResponse)
@limiter.limit("5/minute")
async def login(request: Request, data: LoginRequest, db: Session = Depends(get_db)):
    try:
        user, normalized_phone = get_active_user_by_phone(db, data.phone)

        # bcrypt ~0.2 s: event loop'ni (shu worker'dagi barcha so'rovlarni) to'xtatmasligi uchun alohida oqimda
        if not user or not await run_in_threadpool(verify_password, data.password, user.hashed_password):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Telefon yoki parol noto'g'ri",
            )

        # Admin, director, super_admin — OTP talab qilinmaydi
        user_role = user.role.value if hasattr(user.role, 'value') else str(user.role)
        if user_role not in _OTP_REQUIRED_ROLES:
            return _process_login_success(user, db, request, is_otp=False)

        # Kassir/boshqa rollar — OTP yuboramiz
        otp = _generate_otp()
        otp_sent = False
        try:
                from app.services.eskiz_service import eskiz_service
                message = f"E-Code.uz saytiga kirish uchun tasdiqlash kodi: {otp}. Kodni hech kimga bermang."
                res = await eskiz_service.send_sms(normalized_phone, message)
                if res.get("success"):
                    otp_sent = True
                else:
                    print(f"[OTP Login] Yuborishda xato: {res.get('error')}")
        except Exception as e:
            print(f"[OTP Login] Exception: {e}")

        otp_session = _create_otp_session(normalized_phone, otp, "login")

        # OTP talab qilinmoqda — to'liq token BERMAYMIZ
        raise HTTPException(
            status_code=202,
            detail={
                "otp_required": True,
                "otp_sent": otp_sent,
                "name": user.name,
                
                "otp_session": otp_session,
                "message": "OTP kodi SMS orqali yuborildi" if otp_sent else "SMS yuborishda xatolik yuz berdi",
            }
        )

    except HTTPException:
        raise
    except Exception:
        import traceback
        print("LOGIN ERROR TRACEBACK:")
        print(traceback.format_exc())
        raise HTTPException(status_code=500, detail="Internal Server Error")


@router.post("/login-verify", response_model=TokenResponse)
@limiter.limit("10/minute")
def login_verify_otp(request: Request, data: LoginOtpVerifyRequest, db: Session = Depends(get_db)):
    """OTP ni tekshiradi va token beradi (kassir/sub-foydalanuvchilar uchun)"""
    normalized = data.phone.strip().replace("+", "").replace(" ", "").replace("-", "")

    _verify_otp_session(data.otp_session, normalized, data.otp.strip(), required_purpose="login")

    user = db.query(User).filter(User.phone == normalized, User.status == UserStatus.active).first()
    if not user:
        raise HTTPException(status_code=404, detail="Foydalanuvchi topilmadi")

    return _process_login_success(user, db, request, is_otp=True)


class SelectCompanyRequest(BaseModel):
    temp_token: str
    company_id: int


@router.post("/select-company", response_model=TokenResponse)
@limiter.limit("10/minute")
def select_company(request: Request, data: SelectCompanyRequest, db: Session = Depends(get_db)):
    """Ko'p korxonali foydalanuvchi korxonani tanlaganda token berish"""
    from app.core.security import decode_token
    token_data = decode_token(data.temp_token)
    if not token_data or token_data.get("type") != "temp_login":
        raise HTTPException(status_code=400, detail="Sessiya yaroqsiz yoki eskirgan. Iltimos qayta login qiling")

    user_id = token_data.get("user_id")
    user = db.query(User).filter(User.id == user_id, User.status == UserStatus.active).first()
    if not user:
        raise HTTPException(status_code=404, detail="Foydalanuvchi topilmadi")

    from app.models.user_company import UserCompany
    uc = db.query(UserCompany).filter(
        UserCompany.user_id == user.id,
        UserCompany.company_id == data.company_id,
        UserCompany.is_active == True
    ).first()

    if not uc:
        raise HTTPException(status_code=403, detail="Siz bu korxonaga biriktirilmagansiz")

    _reject_mobile_role(uc.role)
    role_val = uc.role.value if hasattr(uc.role, 'value') else str(uc.role)
    access_token = create_access_token({"sub": str(user.id), "role": role_val, "company_id": uc.company_id})
    refresh_token = create_refresh_token(_refresh_claims(user.id, uc.company_id))

    # T1.2/UI-13: javobdagi user tanlangan korxona bo'yicha (rol, huquqlar, company_id, filial)
    user_out = _user_out_in_company(db, user, uc.company_id, uc.role, uc.permissions)

    log_action(db=db, action="LOGIN_SELECT_COMPANY", entity_type="user", entity_id=user.id,
               user_id=user.id, ip_address=request.client.host if request.client else None)
    db.commit()

    return TokenResponse(
        access_token=access_token,
        refresh_token=refresh_token,
        user=user_out
    )


@router.post("/refresh", response_model=TokenResponse)
def refresh_token(data: RefreshRequest, db: Session = Depends(get_db)):
    payload = decode_token(data.refresh_token)
    if not payload or payload.get("type") != "refresh":
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token yaroqsiz")
    if payload.get("dev") is not None:
        # Mobil (qurilmaga bog'langan) token — faqat /mobile/auth/refresh orqali
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token yaroqsiz")
    user = db.query(User).filter(User.id == int(payload["sub"]), User.status == UserStatus.active).first()
    if not user:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Foydalanuvchi topilmadi")
    from app.models.user import MOBILE_ONLY_ROLES
    from app.models.user_company import UserCompany

    # Tanlangan korxona (refresh tokendagi company_id) va uning roli saqlanadi.
    # Claim yo'q (eski tokenlar) bo'lsa — avvalgidek users.company_id / users.role.
    cid = payload.get("company_id")
    eff_company_id = user.company_id
    eff_role = user.role
    eff_permissions = None
    if cid is not None:
        cid = int(cid)
        uc = db.query(UserCompany).filter(
            UserCompany.user_id == user.id,
            UserCompany.company_id == cid,
            UserCompany.is_active == True,  # noqa: E712
        ).first()
        if uc is None:
            # Faol a'zolik yo'q: bekor qilingan yoki begona korxona -> 401.
            # user_companies qatori umuman yo'q eski foydalanuvchi o'z asosiy korxonasida qoladi.
            revoked = db.query(UserCompany.id).filter(
                UserCompany.user_id == user.id, UserCompany.company_id == cid,
            ).first()
            if revoked is not None or cid != user.company_id:
                raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Korxonaga a'zolik bekor qilingan")
        else:
            eff_role = uc.role
            eff_permissions = uc.permissions
        eff_company_id = cid

    if eff_role in MOBILE_ONLY_ROLES:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Refresh token yaroqsiz")
    claims = {"sub": str(user.id), "role": eff_role.value}
    if eff_company_id is not None:
        claims["company_id"] = eff_company_id
    access_token = create_access_token(claims)
    new_refresh_token = create_refresh_token(_refresh_claims(user.id, eff_company_id))
    # user ORM obyektiga TEGILMAYDI — faqat javob nusxasi tanlangan korxona kontekstida (T1.2: filial ham).
    return TokenResponse(
        access_token=access_token,
        refresh_token=new_refresh_token,
        user=_user_out_in_company(db, user, eff_company_id, eff_role, eff_permissions),
    )


@router.get("/me", response_model=UserOut)
def get_me(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    # T1.2: filial joriy (token) korxonasi bo'yicha; current_user allaqachon korxona/rol kontekstida
    return UserOut.model_validate(current_user).model_copy(
        update=_branch_context_fields(db, current_user, current_user.company_id)
    )


class UpdateMeRequest(BaseModel):
    """Foydalanuvchi o'z profilini tahrirlaydi. Telefon login identifikatori (OTP) — bu yerdan o'zgartirilmaydi."""
    name: Optional[str] = None
    email: Optional[str] = None
    current_password: Optional[str] = None
    new_password: Optional[str] = None


@router.put("/me", response_model=UserOut)
def update_me(data: UpdateMeRequest, db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    user = db.query(User).filter(User.id == current_user.id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Foydalanuvchi topilmadi")

    if data.name is not None:
        name = data.name.strip()
        if len(name) < 2:
            raise HTTPException(status_code=400, detail="Ism kamida 2 ta belgidan iborat bo'lsin")
        user.name = name[:100]

    if data.email is not None:
        email = data.email.strip().lower() or None
        if email:
            if not re.fullmatch(r"[^@\s]+@[^@\s]+\.[^@\s]+", email):
                raise HTTPException(status_code=400, detail="Email noto'g'ri formatda")
            busy = db.query(User.id).filter(User.email == email, User.id != user.id).first()
            if busy:
                raise HTTPException(status_code=400, detail="Bu email boshqa foydalanuvchiga biriktirilgan")
        user.email = email

    if data.new_password:
        if not data.current_password or not verify_password(data.current_password, user.hashed_password):
            raise HTTPException(status_code=400, detail="Joriy parol noto'g'ri")
        if len(data.new_password) < 6:
            raise HTTPException(status_code=400, detail="Yangi parol kamida 6 ta belgidan iborat bo'lsin")
        user.hashed_password = hash_password(data.new_password)

    db.commit()
    db.refresh(user)
    # Javob — hozirgi token kontekstida (ko'p korxonali foydalanuvchida tanlangan korxona, rol va filial saqlanadi)
    return UserOut.model_validate(user).model_copy(update={
        "company_id": current_user.company_id, "role": current_user.role,
        **_branch_context_fields(db, user, current_user.company_id),
    })


# ─── Parolni tiklash ─────────────────────────────────────────────────────────

class CheckPhoneRequest(BaseModel):
    phone: str


class ResetPasswordRequest(BaseModel):
    phone: str
    verified_token: str
    new_password: str


@router.post("/check-phone")
@limiter.limit("3/minute")
async def check_phone(request: Request, data: CheckPhoneRequest, db: Session = Depends(get_db)):
    """
    Telefon bazada borligini tekshiradi va OTP yuboradi.
    Dev modeda OTP consolega chiqariladi.
    Agar tg_chat_id yo'q bo'lsa — bot link qaytaradi.
    """
    user, normalized = get_active_user_by_phone(db, data.phone)
    if not user:
        raise HTTPException(status_code=404, detail="Bu telefon raqam tizimda topilmadi")

    otp = _generate_otp()
    
    from app.services.eskiz_service import eskiz_service
    message = f"E-Code.uz saytida parolni tiklash uchun tasdiqlash kodi: {otp}. Kodni hech kimga bermang."
    res = await eskiz_service.send_sms(normalized, message)
    if not res.get("success"):
        raise HTTPException(status_code=500, detail="SMS yuborishda xato: " + str(res.get("error")))

    otp_session = _create_otp_session(normalized, otp, "reset")
    return {
        "exists": True,
        "name": user.name,
        "otp_sent": True,
        "otp_session": otp_session,
    }


@router.post("/reset-password")
@limiter.limit("10/minute")
def reset_password(request: Request, data: ResetPasswordRequest, db: Session = Depends(get_db)):
    """OTP verified_token orqali parolni tiklash"""
    if len(data.new_password) < 6:
        raise HTTPException(status_code=400, detail="Parol kamida 6 ta belgidan iborat bo'lishi kerak")

    normalized = data.phone.strip().replace("+", "").replace(" ", "").replace("-", "")
    from app.core.security import decode_token
    token_data = decode_token(data.verified_token)

    if not token_data or token_data.get("type") != "otp_verified":
        raise HTTPException(status_code=400, detail="OTP tasdiqlanmagan yoki muddati o'tgan. Qaytadan boshlang.")
    if token_data.get("phone") != normalized:
        raise HTTPException(status_code=400, detail="Token bu telefon raqam uchun emas")

    user = db.query(User).filter(User.phone == normalized, User.status == UserStatus.active).first()
    if not user:
        raise HTTPException(status_code=404, detail="Foydalanuvchi topilmadi")

    user.hashed_password = hash_password(data.new_password)
    db.commit()

    return {"message": "Parol muvaffaqiyatli yangilandi"}


_CARD_PIN_MAX_FAILS = 5
_CARD_PIN_LOCK_MINUTES = 10


def _card_pin_fail_count(db: Session, user_id: int) -> int:
    from app.models.audit_log import AuditLog
    edge = (datetime.now(timezone.utc) - timedelta(minutes=_CARD_PIN_LOCK_MINUTES)).replace(tzinfo=None)
    return (
        db.query(AuditLog.id)
        .filter(
            AuditLog.action == "CARD_PIN_FAIL",
            AuditLog.entity_id == user_id,
            AuditLog.created_at >= edge,
        )
        .count()
    )


@router.post("/card-login", response_model=TokenResponse)
@limiter.limit("15/minute")
def card_login(request: Request, data: CardLoginRequest, db: Session = Depends(get_db)):
    """POS MSR bank kartasi (SHA-256 token + ixtiyoriy PIN) orqali tizimga kirish / kassir almashish."""
    ch = hash_card_token(data.card_token)
    user = db.query(User).filter(User.card_hash == ch, User.status == UserStatus.active).first()
    if not user:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Karta tizimga biriktirilmagan yoki xodim faol emas",
        )

    _reject_mobile_role(user.role)

    if user.card_pin_hash:
        if _card_pin_fail_count(db, user.id) >= _CARD_PIN_MAX_FAILS:
            raise HTTPException(
                status_code=429,
                detail=f"Noto'g'ri PIN ko'p kiritildi — {_CARD_PIN_LOCK_MINUTES} daqiqa kuting",
            )
        pin = (data.pin or "").strip()
        if not pin:
            return TokenResponse(
                pin_required=True,
                user=_user_out_in_company(db, user, user.company_id),
            )
        if not verify_password(pin, user.card_pin_hash):
            log_action(
                db=db,
                action="CARD_PIN_FAIL",
                entity_type="user",
                entity_id=user.id,
                user_id=user.id,
                ip_address=request.client.host if request.client else None,
            )
            db.commit()
            raise HTTPException(status_code=401, detail="PIN kod noto'g'ri")

    # Joriy korxona aniq yuborilgan bo'lsa — shu korxona kontekstida darhol token berish
    if data.company_id is not None:
        from app.models.user_company import UserCompany
        uc = db.query(UserCompany).filter(
            UserCompany.user_id == user.id,
            UserCompany.company_id == data.company_id,
            UserCompany.is_active == True,  # noqa: E712
        ).first()
        if uc or user.company_id == data.company_id:
            role = uc.role if uc else user.role
            perms = uc.permissions if uc else user.permissions
            _reject_mobile_role(role)
            role_val = role.value if hasattr(role, "value") else str(role)
            access_token = create_access_token({"sub": str(user.id), "role": role_val, "company_id": data.company_id})
            refresh_token = create_refresh_token(_refresh_claims(user.id, data.company_id))
            user_out = _user_out_in_company(db, user, data.company_id, role, perms)
            log_action(
                db=db,
                action="LOGIN_CARD",
                entity_type="user",
                entity_id=user.id,
                user_id=user.id,
                new_values={"company_id": data.company_id, "last4": user.card_last4},
                ip_address=request.client.host if request.client else None,
            )
            db.commit()
            return TokenResponse(access_token=access_token, refresh_token=refresh_token, user=user_out)

    return _process_login_success(user, db, request, is_otp=False)

# Telegram bog'lash faqat bot ichida (kontakt orqali) amalga oshiriladi:
# autentifikatsiyasiz /auth/link-telegram endpointi xavfsizlik uchun olib tashlangan (T0.17).
