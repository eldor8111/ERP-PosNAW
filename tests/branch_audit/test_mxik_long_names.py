"""MXIK sinxronlash: tasnifdan kelgan uzun matn (255+ belgi) ustunga sig'magani uchun butun bo'lak (500 ta mahsulot)
"Server xatosi" bilan yiqilardi (StringDataRightTruncation -> PendingRollbackError).

1. upsert_mxik_reference uzun nomlarni ustun uzunligiga kesadi (ma'lumotnoma va paketlar).
2. mxik-sync-bulk: bitta mahsulotda bazaga yozish xatosi bo'lsa qolganlari sinxronlanadi, javob 200.
"""
from app.models.mxik import MxikPackage, MxikReference
from app.models.product import Product
from app.services.tasnif_service import upsert_mxik_reference


def test_upsert_trims_long_strings(db):
    long = "Аргирея илдизи " * 40                       # ~600 belgi
    ref = upsert_mxik_reference(db, {
        "mxikCode": "03004285037001001", "mxikName": long, "groupName": long, "className": long,
        "positionName": long, "subPositionName": long, "attributeName": long, "brandName": long,
        "packages": [{"code": "1", "containerName": long, "unitName": long, "name": long, "isUnitPackage": "1"}],
    })
    db.refresh(ref)
    assert len(ref.mxik_name) == 500 and len(ref.group_name) == 255 and len(ref.sub_position_name) == 255
    assert len(ref.attribute_name) == 255 and len(ref.brand_name) == 100
    pkg = db.query(MxikPackage).filter_by(mxik_reference_id=ref.id).one()
    assert len(pkg.container_name) == 100 and len(pkg.unit_name) == 50 and len(pkg.name) == 500


def test_bulk_sync_survives_db_error_on_one_product(client, db, mk, monkeypatch):
    c, _, _, u = mk.tenant()
    bad = Product(name="Bad", sku="MX-BAD", barcode="7700000000001", company_id=c.id, mxik_code="11111111111111111")
    good = Product(name="Good", sku="MX-GOOD", barcode="7700000000002", company_id=c.id, mxik_code="22222222222222222")
    db.add_all([bad, good])
    db.commit()

    async def fake_sync(db, mxik_code, terminal_id="", force_refresh=False):
        if mxik_code == "11111111111111111":
            db.add(MxikReference(mxik_code=None))           # NOT NULL buziladi: flush xatosi, sessiya yaroqsiz
            db.flush()
        return upsert_mxik_reference(db, {"mxikCode": mxik_code, "mxikName": "Yaxshi"})

    monkeypatch.setattr("app.services.tasnif_service.sync_mxik", fake_sync)
    r = client.login(u).post("/api/products/mxik-sync-bulk")
    assert r.status_code == 200, r.text
    db.expire_all()
    good = db.query(Product).filter_by(sku="MX-GOOD").one()
    bad = db.query(Product).filter_by(sku="MX-BAD").one()
    assert good.mxik_reference_id is not None and good.mxik_sync_status == "active"
    assert bad.mxik_code == "11111111111111111" and bad.mxik_sync_status == "active" and bad.mxik_reference_id is None
