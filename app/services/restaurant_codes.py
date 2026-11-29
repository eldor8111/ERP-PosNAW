"""Kassa va planshetga kod bilan kirish (E-Code POS Restoran).

Xodimga 1-6 raqamli kod biriktiriladi (1, 07, 1234). Kod korxona ichida noyob, "07" va "7" har xil kod.
Kodning o'zi saqlanmaydi: HMAC-SHA256(SECRET_KEY, "company_id:code"), shuning uchun noyoblik bazada
tekshiriladi va kirishda kod bo'yicha xodim topiladi.

Bir nechta restoran: qurilma (kassa kompyuteri yoki planshet) bir marta bitta korxona va filialga ulanadi
(restaurant_terminals tokeni). Kirishda kod faqat shu qurilma korxonasi ichida qidiriladi, shuning uchun boshqa
restorandagi xuddi shu kod hech qachon to'qnashmaydi.
"""
import hashlib
import hmac
import re
from datetime import datetime, timezone
from typing import Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.restaurant import RestaurantStaffCode
from app.models.user import MOBILE_ONLY_ROLES, User, UserRole, UserStatus

CODE_RE = re.compile(r"^\d{1,6}$")


def normalize(code) -> str:
    s = str(code or "").strip()
    if not CODE_RE.match(s):
        raise HTTPException(status_code=400, detail="Kod 1 dan 6 tagacha raqamdan iborat bo'lsin")
    return s


def code_hash(company_id: int, code: str) -> str:
    from app.config import settings
    msg = f"{int(company_id)}:{code}".encode("utf-8")
    return hmac.new(settings.SECRET_KEY.encode("utf-8"), msg, hashlib.sha256).hexdigest()


def find_user(db: Session, company_id: int, code: str) -> Optional[User]:
    row = db.query(RestaurantStaffCode).filter(RestaurantStaffCode.company_id == company_id,
                                               RestaurantStaffCode.code_hash == code_hash(company_id, code)).first()
    return db.get(User, row.user_id) if row else None


def _membership(db: Session, user: User, company_id: int):
    from app.models.user_company import UserCompany
    uc = db.query(UserCompany).filter(UserCompany.user_id == user.id, UserCompany.company_id == company_id).first()
    if uc is not None:
        return (uc.role, uc.permissions) if uc.is_active else None
    if user.company_id == company_id:
        return user.role, user.permissions
    return None


def staff(db: Session, company_id: int) -> list:
    """Kod berilishi mumkin bo'lgan xodimlar: faol, mobil-faqat va super admin emas, cheklar yoki oshxona ruxsati bor."""
    from types import SimpleNamespace

    from app.models.user_company import UserCompany
    from app.services import restaurant_orders as svc
    settings = svc.settings_for(db, company_id)
    ids = {uid for (uid,) in db.query(UserCompany.user_id).filter(UserCompany.company_id == company_id,
                                                                 UserCompany.is_active == True)}  # noqa: E712
    users = (db.query(User).filter(User.status == UserStatus.active)
             .filter((User.company_id == company_id) | (User.id.in_(ids or {0}))).order_by(User.name).all())
    codes = {r.user_id: r for r in db.query(RestaurantStaffCode).filter(RestaurantStaffCode.company_id == company_id)}
    out = []
    for u in users:
        m = _membership(db, u, company_id)
        if m is None:
            continue
        role, perms = m
        try:
            role = role if isinstance(role, UserRole) else UserRole(role)
        except (ValueError, TypeError):
            continue
        if role == UserRole.super_admin or role in MOBILE_ONLY_ROLES:
            continue
        proxy = SimpleNamespace(id=u.id, company_id=company_id, role=role,
                                permissions=perms if perms is not None else u.permissions, custom_role=u.custom_role)
        p = svc.rest_perms(proxy, settings)
        if not (p.get("orders") or p.get("kitchen")):
            continue
        c = codes.get(u.id)
        out.append({"user_id": u.id, "name": u.name, "role": role.value, "has_code": c is not None,
                    "code_len": c.code_len if c else None,
                    "updated_at": c.updated_at.replace(tzinfo=timezone.utc).isoformat() if c and c.updated_at else None})
    return out


def set_code(db: Session, company_id: int, user_id: int, code, by_user_id: Optional[int]) -> RestaurantStaffCode:
    code = normalize(code)
    if not any(s["user_id"] == user_id for s in staff(db, company_id)):
        raise HTTPException(status_code=404, detail="Xodim topilmadi yoki restoranda ishlash ruxsati yo'q")
    h = code_hash(company_id, code)
    taken = db.query(RestaurantStaffCode).filter(RestaurantStaffCode.company_id == company_id,
                                                 RestaurantStaffCode.code_hash == h,
                                                 RestaurantStaffCode.user_id != user_id).first()
    if taken is not None:
        raise HTTPException(status_code=409, detail={"code": "CODE_TAKEN", "message": "Bu kod boshqa xodimda bor. Boshqa kod tanlang"})
    row = db.query(RestaurantStaffCode).filter(RestaurantStaffCode.company_id == company_id,
                                               RestaurantStaffCode.user_id == user_id).first()
    if row is None:
        row = RestaurantStaffCode(company_id=company_id, user_id=user_id)
        db.add(row)
    row.code_hash, row.code_len = h, len(code)
    row.updated_by, row.updated_at = by_user_id, datetime.now(timezone.utc).replace(tzinfo=None)
    db.flush()
    return row


def remove_code(db: Session, company_id: int, user_id: int) -> bool:
    row = db.query(RestaurantStaffCode).filter(RestaurantStaffCode.company_id == company_id,
                                               RestaurantStaffCode.user_id == user_id).first()
    if row is None:
        return False
    db.delete(row)
    db.flush()
    return True
