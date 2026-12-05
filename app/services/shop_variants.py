"""Mijoz Mini App'i va buyurtmalar: o'lchamli (variantli) tovarlar.

Katalogda har o'lcham narxi va qoldig'i, buyurtma qatori o'lcham bilan (orders.variant_id), buyurtma
ro'yxatlarida nom "Tovar · o'lcham" ko'rinishida. O'lcham nomi kassadagidek (`_variant_label`).
"""
from typing import Dict, Iterable, List

from sqlalchemy.orm import Session

from app.models.product_variant import ProductVariant


def _label(product_name: str, variant_name: str) -> str:
    from app.routers.product_search import _variant_label
    return _variant_label(product_name, variant_name)


def shop_variants(db: Session, products, stock: Dict[tuple, float]) -> Dict[int, List[dict]]:
    """{product_id: [{id, name, price, available, image_url}]} — `stock` kaliti (product_id, variant_id)."""
    by_id = {p.id: p for p in products}
    out: Dict[int, List[dict]] = {}
    if not by_id:
        return out
    for v in (db.query(ProductVariant).filter(ProductVariant.product_id.in_(list(by_id)))
              .order_by(ProductVariant.product_id, ProductVariant.id)):
        p = by_id[v.product_id]
        out.setdefault(v.product_id, []).append({
            "id": v.id,
            "name": _label(p.name, v.name),
            "price": float(v.sale_price if v.sale_price is not None else (p.sale_price or 0)),
            "available": max(0, int(stock.get((p.id, v.id), 0))),
            "image_url": v.image_url,
        })
    return out


def order_size_suffix(db: Session, orders: Iterable) -> Dict[int, str]:
    """{order.id: " · 25 m"} o'lchamli buyurtma qatorlari uchun (boshqalari yo'q)."""
    orders = [o for o in orders if getattr(o, "variant_id", None)]
    if not orders:
        return {}
    from app.models.product import Product
    rows = (db.query(ProductVariant.id, ProductVariant.name, Product.name)
            .join(Product, Product.id == ProductVariant.product_id)
            .filter(ProductVariant.id.in_({o.variant_id for o in orders})).all())
    labels = {vid: _label(pname, vname) for vid, vname, pname in rows}
    return {o.id: f" · {labels[o.variant_id]}" for o in orders if labels.get(o.variant_id)}
