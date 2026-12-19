"""Brendli mijoz ilovasi (masalan ASILBEK MARKET) uchun sahifali katalog.

`shop_catalog.list_shop_products` do'konning barcha tovarini bitta javobda qaytaradi (Mini App uchun yetarli),
lekin minglab tovarli do'konda telefon uchun og'ir. Bu yerda filtr, saralash va sahifa SQL da bajariladi,
qoldiq va o'lchamlar esa faqat sahifadagi tovarlar uchun hisoblanadi. Qoidalar (faol tovar, do'kon omborlari,
qoldiqsiz buyurtma sozlamasi, o'lcham narxi) `list_shop_products` bilan bir xil.
"""
import time
from datetime import datetime, timedelta, timezone
from typing import Dict, List, Optional

from sqlalchemy import and_, case, func, or_, select  # type: ignore
from sqlalchemy.orm import Session  # type: ignore

from app.models.category import Category  # type: ignore
from app.models.inventory import StockLevel  # type: ignore
from app.models.product import Product, ProductStatus  # type: ignore
from app.models.sale import Sale, SaleItem, SaleStatus  # type: ignore
from app.models.warehouse import Warehouse  # type: ignore
from app.services.shop_branch import catalog_branch_id  # type: ignore
from app.services.shop_catalog import shop_warehouse_ids  # type: ignore
from app.services.shop_variants import shop_variants  # type: ignore
from app.services.warehouse_scope import NON_SELLABLE_TYPES  # type: ignore
from app.utils.units import is_fractional_unit

SORTS = ("default", "popular", "new", "price_asc", "price_desc")
POPULAR_DAYS = 90
POPULAR_TOP = 400
_POPULAR_TTL = 30 * 60
# shortcut: har bir worker o'z keshini tutadi (30 daqiqa); bir nechta worker bir xil hisobni qayta qiladi,
# bu bitta GROUP BY so'rovi, yuk sezilsa umumiy keshga (Redis) o'tkaziladi
_popular_cache: Dict[int, tuple] = {}


def popular_rank(db: Session, company_id: int) -> Dict[int, int]:
    """{product_id: o'rin} oxirgi 90 kun sotuv miqdori bo'yicha (eng ko'p sotilgan = 0)."""
    hit = _popular_cache.get(company_id)
    now = time.monotonic()
    if hit and now - hit[0] < _POPULAR_TTL:
        return hit[1]
    since = datetime.now(timezone.utc) - timedelta(days=POPULAR_DAYS)
    rows = (
        db.query(SaleItem.product_id, func.sum(SaleItem.quantity).label("qty"))
        .join(Sale, Sale.id == SaleItem.sale_id)
        .filter(
            Sale.company_id == company_id,
            Sale.created_at >= since.replace(tzinfo=None),
            Sale.status.in_([SaleStatus.completed, SaleStatus.partial_refund]),
        )
        .group_by(SaleItem.product_id)
        .order_by(func.sum(SaleItem.quantity).desc())
        .limit(POPULAR_TOP)
        .all()
    )
    rank = {pid: i for i, (pid, _) in enumerate(rows)}
    _popular_cache[company_id] = (now, rank)
    return rank


def _sellable_warehouses(db: Session, company, customer, branch_id: Optional[int]) -> List[int]:
    return shop_warehouse_ids(db, company.id, catalog_branch_id(db, company, customer, branch_id))


def _stock_query(db: Session, wh_ids: List[int]):
    return db.query(StockLevel).join(Warehouse, Warehouse.id == StockLevel.warehouse_id).filter(
        StockLevel.warehouse_id.in_(wh_ids),
        Warehouse.is_active == True,  # noqa: E712
        Warehouse.type.notin_(NON_SELLABLE_TYPES),
    )


def _base_query(db: Session, company):
    return db.query(Product).filter(
        Product.company_id == company.id,
        Product.is_deleted == False,  # noqa: E712
        Product.status == ProductStatus.active,
    )


def _search(query, q: str):
    """Har bir so'z nomda bo'lsin; yoki to'liq shtrix-kod (asosiy yoki qo'shimcha)."""
    q = q.strip()
    words = [w for w in q.split() if w]
    by_name = and_(*[Product.name.ilike(f"%{w}%") for w in words]) if words else None
    conds = [Product.barcode == q]
    if len(q) >= 6:
        conds.append(Product.extra_barcodes.ilike(f"%{q}%"))
    if by_name is not None:
        conds.append(by_name)
    return query.filter(or_(*conds))


def _items(db: Session, company, products: List[Product], wh_ids: List[int]) -> List[dict]:
    """Sahifadagi tovarlar: qoldiq, o'lchamlar, kategoriya nomi (`list_shop_products` bilan bir xil shakl)."""
    if not products:
        return []
    ids = [p.id for p in products]
    stock_by_product: Dict[int, float] = {}
    stock_by_variant: Dict[tuple, float] = {}
    for s in _stock_query(db, wh_ids).filter(StockLevel.product_id.in_(ids)).all():
        stock_by_product[s.product_id] = stock_by_product.get(s.product_id, 0) + float(s.quantity or 0)
        if s.variant_id:
            key = (s.product_id, s.variant_id)
            stock_by_variant[key] = stock_by_variant.get(key, 0) + float(s.quantity or 0)
    cat_ids = {p.category_id for p in products if p.category_id}
    cats = {c.id: c.name for c in db.query(Category).filter(Category.id.in_(cat_ids)).all()} if cat_ids else {}
    allow_out_of_stock = company.shop_allow_out_of_stock_orders is not False
    sizes_by_product = shop_variants(db, products, stock_by_variant)
    out = []
    for p in products:
        sizes = sizes_by_product.get(p.id)
        if sizes:
            if not allow_out_of_stock:
                sizes = [v for v in sizes if v["available"] > 0]
            available = sum(v["available"] for v in sizes)
            price = min((v["price"] for v in sizes), default=float(p.sale_price or 0))
        else:
            available = max(0, round(stock_by_product.get(p.id, 0), 3))
            price = float(p.sale_price or 0)
        out.append({
            "id": p.id,
            "name": p.name,
            "price": price,
            "available": available,
            "unit": p.unit or "dona",
            "fractional": is_fractional_unit(p.unit),
            "category_id": p.category_id,
            "category": cats.get(p.category_id),
            "image_url": p.image_url or None,
            "variants": sizes or None,
        })
    return out


def page_products(
    db: Session,
    company,
    customer,
    *,
    branch_id: Optional[int] = None,
    q: Optional[str] = None,
    category_id: Optional[int] = None,
    ids: Optional[List[int]] = None,
    sort: str = "default",
    skip: int = 0,
    limit: int = 30,
) -> dict:
    """{total, items}. Qoldiqsiz buyurtma o'chiq bo'lsa, qoldig'i yo'q tovarlar ro'yxatga kirmaydi."""
    wh_ids = _sellable_warehouses(db, company, customer, branch_id)
    if not wh_ids:
        return {"total": 0, "items": []}
    query = _base_query(db, company)
    if ids is not None:
        query = query.filter(Product.id.in_(ids or [-1]))
    if category_id:
        query = query.filter(Product.category_id == category_id)
    if q and q.strip():
        query = _search(query, q)
    if company.shop_allow_out_of_stock_orders is False:
        in_stock = (
            _stock_query(db, wh_ids).with_entities(StockLevel.product_id)
            .group_by(StockLevel.product_id).having(func.sum(StockLevel.quantity) > 0)
            .subquery()
        )
        query = query.filter(Product.id.in_(select(in_stock.c.product_id)))

    total = query.count()
    no_image = case((or_(Product.image_url.is_(None), Product.image_url == ""), 1), else_=0)
    if sort == "popular":
        rank = popular_rank(db, company.id)
        order = [case(rank, value=Product.id, else_=POPULAR_TOP) if rank else no_image, no_image, Product.name]
    elif sort == "new":
        order = [Product.id.desc()]
    elif sort == "price_asc":
        order = [Product.sale_price.asc(), Product.name]
    elif sort == "price_desc":
        order = [Product.sale_price.desc(), Product.name]
    else:
        order = [no_image, Product.name]
    products = query.order_by(*order, Product.id).offset(skip).limit(limit).all()
    if ids:
        pos = {pid: i for i, pid in enumerate(ids)}
        products.sort(key=lambda p: pos.get(p.id, 0))
    return {"total": total, "items": _items(db, company, products, wh_ids)}


def category_tiles(db: Session, company) -> List[dict]:
    """Bosh sahifa kategoriyalari: faol tovarlar soni va bitta rasm (rasmli tovardan)."""
    rows = (
        _base_query(db, company)
        .with_entities(Product.category_id, func.count(Product.id), func.max(Product.image_url))
        .filter(Product.category_id.isnot(None))
        .group_by(Product.category_id)
        .all()
    )
    if not rows:
        return []
    names = {c.id: c.name for c in db.query(Category).filter(Category.id.in_([r[0] for r in rows])).all()}
    tiles = [
        {"id": cid, "name": names.get(cid) or "", "count": int(cnt), "image_url": img or None}
        for cid, cnt, img in rows if names.get(cid)
    ]
    tiles.sort(key=lambda t: (-t["count"], t["name"]))
    return tiles
