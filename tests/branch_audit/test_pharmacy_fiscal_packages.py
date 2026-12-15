"""Dorixona kassasi fiskal cheki (Hippo): pos-list har dori uchun tasnif o'ram kodlarini beradi.

- fiscal_unit_code — asosiy (dona) o'ram kodi (kassa miqdorni donada yuboradi);
- fiscal_packs — qadoq kodi va undagi dona soni (parent_code zanjiri: 5 blister x 10 dona = 50);
- ma'lumotnoma yo'q bo'lsa — mahsulotning parent_code; oddiy korxonada maydonlar yo'q.
"""
from decimal import Decimal as D

from app.models.mxik import MxikPackage, MxikReference
from tests.branch_audit.test_D2_3 import _drug, _pharmacy_on


def _ref(db, code, packages):
    ref = MxikReference(mxik_code=code, mxik_name="ХОЛЕНЗИМ")
    db.add(ref)
    db.flush()
    for c, parent, pv, unit, typ in packages:
        db.add(MxikPackage(mxik_reference_id=ref.id, code=c, parent_code=parent, parent_value=D(pv),
                           is_unit_package=unit, type=typ, name=str(c)))
    db.flush()
    return ref


def test_pos_list_gives_unit_and_pack_codes(client, db, mk):
    c, b, w, u = mk.tenant()
    _pharmacy_on(db, c)
    _ref(db, "03004028005001005", [
        (1791209, None, "1", 1, 1),          # dona (tabletka)
        (1791210, 1791209, "10", 0, 1),      # 10 dona (blister)
        (1791211, 1791210, "5", 0, 1),       # 5 blister x 10 dona = 50
        (1791299, 1791209, "10", 0, 2),      # boshqa turdagi 10 talik — iste'mol qadog'i (type 1) afzal
        (1791300, 1791209, "2.5", 0, 1),     # butun bo'lmagan soni — olinmaydi
    ])
    drug = _drug(db, c, "Xolenzim", mxik_code="03004028005001005", parent_code=None)
    plain = _drug(db, c, "Noma'lum", mxik_code="03004999999999999", parent_code=777)
    nocode = _drug(db, c, "Kodsiz")
    rows = {r["id"]: r for r in client.login(u).get("/api/products/pos-list").json()}
    assert rows[drug.id]["fiscal_unit_code"] == 1791209
    assert rows[drug.id]["fiscal_packs"] == [{"code": 1791210, "count": 10}, {"code": 1791211, "count": 50}]
    assert rows[plain.id]["fiscal_unit_code"] == 777 and rows[plain.id]["fiscal_packs"] == []
    assert rows[nocode.id]["fiscal_unit_code"] is None and rows[nocode.id]["fiscal_packs"] == []


def test_shop_pos_list_has_no_fiscal_fields(client, db, mk):
    c, b, w, u = mk.tenant()
    _drug(db, c, "Non", mxik_code="03004028005001005")
    rows = client.login(u).get("/api/products/pos-list").json()
    assert rows and all("fiscal_unit_code" not in r for r in rows)
