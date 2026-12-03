from datetime import datetime, timedelta, timezone
from typing import Optional

import bcrypt  # type: ignore
from jose import JWTError, jwt  # type: ignore

from app.config import settings  # type: ignore


def _truncate_password(password: str) -> bytes:
    """bcrypt 72 baytdan uzun parollarni qo'llab-quvvatlamaydi — qisqartiramiz."""
    return password.encode("utf-8")[:72]


def verify_password(plain_password: str, hashed_password: str) -> bool:
    return bcrypt.checkpw(_truncate_password(plain_password), hashed_password.encode("utf-8"))


def hash_password(password: str) -> str:
    salt = bcrypt.gensalt()
    return bcrypt.hashpw(_truncate_password(password), salt).decode("utf-8")


def normalize_card_token(card_token: str) -> str:
    """Mijoz yuborgan SHA-256 karta tokenini tekshiradi (64 belgili hex). Xom karta raqami qabul qilinmaydi."""
    import re
    tok = (card_token or "").strip().lower()
    if not re.fullmatch(r"[0-9a-f]{64}", tok):
        raise ValueError("Karta tokeni noto'g'ri formatda")
    return tok


def hash_card_token(card_token: str) -> str:
    """Karta tokenini server siri (SECRET_KEY) bilan HMAC-SHA256 ko'rinishiga keltiradi."""
    import hmac, hashlib as _hl
    tok = normalize_card_token(card_token)
    return hmac.new(settings.SECRET_KEY.encode("utf-8"), tok.encode("utf-8"), _hl.sha256).hexdigest()


def create_access_token(data: dict, expires_delta: Optional[timedelta] = None) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + (
        expires_delta or timedelta(minutes=settings.ACCESS_TOKEN_EXPIRE_MINUTES)
    )
    to_encode.update({"exp": expire, "type": to_encode.get("type", "access")})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def create_refresh_token(data: dict) -> str:
    to_encode = data.copy()
    expire = datetime.now(timezone.utc) + timedelta(days=settings.REFRESH_TOKEN_EXPIRE_DAYS)
    to_encode.update({"exp": expire, "type": "refresh"})
    return jwt.encode(to_encode, settings.SECRET_KEY, algorithm=settings.ALGORITHM)


def decode_token(token: str) -> Optional[dict]:
    try:
        payload = jwt.decode(token, settings.SECRET_KEY, algorithms=[settings.ALGORITHM])
        return payload
    except JWTError:
        return None

from fastapi import Security, HTTPException, status, Depends  # type: ignore
from fastapi.security.api_key import APIKeyHeader  # type: ignore
from app.database import get_db  # type: ignore
from sqlalchemy.orm import Session  # type: ignore
import hashlib
from app.models.api_key import ApiKey  # type: ignore

api_key_header = APIKeyHeader(name="X-API-Key", auto_error=False)

# last_used_at har so'rovda yozilmaydi — faqat shu muddatdan eski bo'lsa yangilanadi
API_KEY_TOUCH_INTERVAL = timedelta(minutes=5)


def find_api_key(db: Session, raw_key: str) -> ApiKey:
    """Xom kalit bo'yicha faol va KORXONAGA BOG'LANGAN yozuvni topadi; bo'lmasa 403.
    company_id IS NULL (egasiz eski) kalitlar hech qachon qabul qilinmaydi."""
    key_hash = hashlib.sha256(raw_key.encode()).hexdigest()
    key_record = (
        db.query(ApiKey)
        .filter(ApiKey.key_hash == key_hash, ApiKey.is_active == True, ApiKey.company_id.isnot(None))  # noqa: E712
        .first()
    )
    if not key_record:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="API Key noto'g'ri yoki faol emas!",
        )
    return key_record


def touch_api_key(db: Session, key_record: ApiKey) -> None:
    """last_used_at ni yangilaydi, lekin faqat 5 daqiqadan eski bo'lsa (har so'rovda yozmaslik uchun)."""
    now = datetime.now(timezone.utc).replace(tzinfo=None)
    last = key_record.last_used_at
    if last is not None:
        if last.tzinfo is not None:
            last = last.astimezone(timezone.utc).replace(tzinfo=None)
        if now - last < API_KEY_TOUCH_INTERVAL:
            return
    key_record.last_used_at = now
    db.commit()


def get_api_key(
    api_key_header: str = Security(api_key_header),
    db: Session = Depends(get_db)
):
    if not api_key_header:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Tashqi xizmat ulanishi uchun X-API-Key kiritilmagan",
        )
    key_record = find_api_key(db, api_key_header)
    touch_api_key(db, key_record)
    return key_record
