"""Sotuv qatori nomi chekda va hisobotlarda: o'lchamli (variantli) tovarda o'lcham ham yoziladi.

"OCKEAN KRASKA EMAL" + variant "OCKEAN KRASKA EMAL (2.4 kg QIZIL )" -> "OCKEAN KRASKA EMAL · 2.4 kg QIZIL"
(kassa savatidagi nom bilan bir xil). Variantsiz qator nomi o'zgarmaydi.
"""
from typing import Dict, Iterable, Optional

from sqlalchemy.orm import Session, object_session

from app.models.product_variant import ProductVariant


def variant_label(product_name: Optional[str], variant_name: Optional[str]) -> str:
    from app.routers.product_search import _variant_label
    return _variant_label(product_name or "", variant_name or "")


def with_variant(product_name: str, label: Optional[str]) -> str:
    return f"{product_name} · {label}" if label else product_name


def variant_labels(db: Optional[Session], items: Iterable) -> Dict[int, str]:
    """{variant_id: "2.4 kg QIZIL"} qatorlardagi o'lchamlar uchun (bitta so'rov)."""
    items = list(items)
    vids = {getattr(i, "variant_id", None) for i in items} - {None}
    if not vids:
        return {}
    if db is None:
        db = next((object_session(i) for i in items if object_session(i) is not None), None)
        if db is None:
            return {}
    from app.models.product import Product
    rows = (db.query(ProductVariant.id, ProductVariant.name, Product.name)
            .join(Product, Product.id == ProductVariant.product_id)
            .filter(ProductVariant.id.in_(vids)).all())
    out = {}
    for vid, vname, pname in rows:
        lbl = variant_label(pname, vname)
        if lbl:
            out[vid] = lbl
    return out


def item_name(item, labels: Dict[int, str], product_name: Optional[str] = None) -> str:
    """Qator nomi: tovar nomi (+ o'lcham)."""
    if product_name is None:
        prod = getattr(item, "product", None)
        product_name = prod.name if prod is not None else f"ID={getattr(item, 'product_id', '')}"
    return with_variant(product_name, labels.get(getattr(item, "variant_id", None)))
