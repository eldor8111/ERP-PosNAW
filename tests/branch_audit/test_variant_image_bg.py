"""Variant (o'lcham) rasmi foni olib tashlanganda natija variantga ham tushadi (mahsulot avval saqlangan bo'lsa ham).

Ishga tushirish: python -m pytest tests/branch_audit/test_variant_image_bg.py -q -p no:cacheprovider
"""
from sqlalchemy import create_engine, insert, select
from sqlalchemy.pool import StaticPool

from app.models.product import Product
from app.models.product_variant import ProductVariant
from app.utils import image_pipeline as ip

ORIG = "a" * 32 + ".jpg"


def _engine():
    eng = create_engine("sqlite://", poolclass=StaticPool)
    ip.image_jobs.metadata.create_all(eng, tables=[Product.__table__, ProductVariant.__table__, ip.image_jobs])
    return eng


def _job(eng, status):
    with eng.begin() as c:
        return c.execute(insert(ip.image_jobs).values(company_id=7, original_token=ORIG, status=status)).inserted_primary_key[0]


def test_done_job_updates_variant_image_and_revert_restores():
    eng = _engine()
    with eng.begin() as c:
        c.execute(insert(Product.__table__).values(id=1, name="Kraska", sku="K1", barcode="K1", company_id=7, images="[]"))
        c.execute(insert(Product.__table__).values(id=2, name="Boshqa", sku="B1", barcode="B1", company_id=8, images="[]"))
        c.execute(insert(ProductVariant.__table__).values(id=10, product_id=1, name="3 kg", image_url=ip.URL_PREFIX + ORIG))
        c.execute(insert(ProductVariant.__table__).values(id=11, product_id=2, name="x", image_url=ip.URL_PREFIX + ORIG))
    ip.apply(eng, _job(eng, ip.DONE))
    with eng.connect() as c:
        urls = dict(c.execute(select(ProductVariant.__table__.c.id, ProductVariant.__table__.c.image_url)).all())
    assert urls[10] == ip.URL_PREFIX + ip.nobg_name(ORIG)
    assert urls[11] == ip.URL_PREFIX + ORIG  # boshqa korxona tegilmaydi

    with eng.begin() as c:
        c.execute(ip.image_jobs.delete())
    ip.apply(eng, _job(eng, ip.REVERTED))
    with eng.connect() as c:
        assert c.execute(select(ProductVariant.__table__.c.image_url).where(ProductVariant.__table__.c.id == 10)).scalar() \
            == ip.URL_PREFIX + ORIG
