"""Filial sozlamasi `own_products_only` ("Faqat shu filial tovarlari").

Yoqilgan filialda Mahsulotlar ro'yxati, kassa ro'yxati (pos-list: sayt, kompyuter kassasi, telefon) va
shtrix-kod qidiruvida faqat shu filial omborlarida qoldiq yozuvi bor (kirim qilingan) tovarlar ko'rinadi."""
from typing import Iterable, Optional

from sqlalchemy import exists, func, select

from app.models.branch import Branch
from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.warehouse import Warehouse


def target_branch_ids(db, company_id, *, warehouse_id=None, branch_id=None, ctx=None) -> Optional[set]:
    """Ko'rilayotgan filial(lar): ombor filiali > aniq `branch_id` > filial konteksti (X-Branch-Id / biriktirilgan)."""
    if warehouse_id:
        b = db.query(Warehouse.branch_id).filter(Warehouse.id == warehouse_id,
                                                 Warehouse.company_id == company_id).scalar()
        return {b} if b else None
    if branch_id and branch_id > 0:
        return {branch_id}
    scope = ctx.scope_ids() if ctx is not None else None
    return set(scope) if scope else None


def own_products_condition(db, company_id, branch_ids: Optional[Iterable[int]]):
    """Filtr sharti yoki None: ko'rilayotgan filiallarning hammasida sozlama yoqilgan bo'lsagina qo'llanadi."""
    ids = set(branch_ids or ())
    if not ids:
        return None
    flagged = db.query(func.count(Branch.id)).filter(
        Branch.id.in_(ids), Branch.company_id == company_id, Branch.own_products_only.is_(True),
    ).scalar() or 0
    if flagged != len(ids):
        return None
    wh_ids = select(Warehouse.id).where(Warehouse.company_id == company_id, Warehouse.branch_id.in_(ids))
    return exists().where(StockLevel.product_id == Product.id, StockLevel.warehouse_id.in_(wh_ids.scalar_subquery()))
