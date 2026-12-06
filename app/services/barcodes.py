"""Tovar va o'lcham uchun yangi shtrix-kod: EAN-8 (8 raqam, oxirgisi nazorat raqami), korxonada takrorlanmaydi.

Sayt formasi ham EAN-8 beradi. Shtrix-kod bo'sh qoldirilsa server shu yerdan oladi (avval bo'sh "" saqlanib,
ikkinchi shunday tovar "shtrix kod allaqachon mavjud" xatosini berardi).
"""
import secrets
from typing import Iterable, Optional

from fastapi import HTTPException
from sqlalchemy.orm import Session

from app.models.product import Product
from app.models.product_variant import ProductVariant


def ean8(body7: str) -> str:
    """7 raqamga EAN-8 nazorat raqamini qo'shadi."""
    s = sum(int(d) * (3 if i % 2 == 0 else 1) for i, d in enumerate(body7))
    return body7 + str((10 - s % 10) % 10)


def _taken(db: Session, company_id: int, code: str) -> bool:
    if db.query(Product.id).filter(Product.company_id == company_id, Product.barcode == code,
                                   Product.is_deleted == False).first():  # noqa: E712
        return True
    return db.query(ProductVariant.id).join(Product, Product.id == ProductVariant.product_id).filter(
        Product.company_id == company_id, ProductVariant.barcode == code).first() is not None


def new_barcode(db: Session, company_id: Optional[int], reserved: Iterable[str] = ()) -> str:
    """Korxonada (tovar va o'lchamlar orasida) band bo'lmagan EAN-8. `reserved` — shu so'rovda berilganlari."""
    reserved = set(reserved)
    for _ in range(50):
        code = ean8(str(2 + secrets.randbelow(8)) + "".join(str(secrets.randbelow(10)) for _ in range(6)))
        if code not in reserved and not _taken(db, company_id, code):
            return code
    raise HTTPException(status_code=500, detail="Shtrix-kod yaratib bo'lmadi, qayta urinib ko'ring")
