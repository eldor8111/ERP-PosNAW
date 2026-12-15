"""Tasnif dori nomidan qisqa tovar nomi (brend + doza + qadoqdagi soni).

Tasnifning rasmiy nomi juda uzun ("Ципрофлоксацин - J01MA02: ЦИПРОФЛОКСАЦИН-АДЖИО (Agio Pharmaceuticals),
Таблеткалар, плёнка билан қопланган 500 мг блистерлар №100(10x10)"); "Dori qo'shish" oynasi va kassadagi
"+ Yangi" nom maydoniga `short_name` yoziladi, to'liq nom va MXIK o'zgarmaydi.
"""
import os

import pytest

from app.models.tovarlar_catalog import TovarlarCatalog
from app.routers.pharmacy_catalog import short_drug_name
from tests.branch_audit.test_P_5 import fake_tasnif, pharm   # noqa: F401  (pytest fixture)

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))


@pytest.mark.parametrize("name,brand,attribute,want", [
    ("Ципрофлоксацин - J01MA02: ЦИПРОФЛОКСАЦИН-АДЖИО (Agio Pharmaceuticals), Таблеткалар, плёнка билан "
     "қопланган 500 мг блистерлар №100(10x10)", None, None, "Ципрофлоксацин-Аджио 500 мг №100"),
    ('Парацетамол - N02BE01: ПАРАЦЕТАМОЛ (ООО "Фармстандарт-Лексредства", Россия), Таблеткалар 500 мг №10',
     None, None, "Парацетамол 500 мг №10"),
    ("Амброксол - R05CB06: ЛАЗОЛВАН® (Boehringer Ingelheim), Сироп 15 мг/5 мл 100 мл", None, None, "Лазолван 15 мг/5 мл"),
    ("Дротаверин - A03AD02: НО-ШПА (Chinoin), Таблеткалар 40 мг №24", None, None, "НО-ШПА 40 мг №24"),
    ("Ацетилцистеин - R05CB01: АЦЦ 200 (Hexal), Кукун 200 мг №20", None, None, "АЦЦ 200 мг №20"),
    ("x - Y: NUROFEN (Reckitt), Таблеткалар", None, "200 мг №12", "Nurofen 200 мг №12"),
    ("Сулфацетамид - S01AB04: СУЛЬФАЦИЛ (Фармак), Кўз томчилари 200 мг/мл 10мл флаконлар", "СУЛЬФАЦИЛ (Фармак)",
     "Кўз томчилари 200 мг/мл 10мл флаконлар", "Сульфацил 200 мг/мл"),
])
def test_short_drug_name(name, brand, attribute, want):
    assert short_drug_name(name, brand, attribute) == want


def test_non_drug_name_is_not_shortened():
    assert short_drug_name("Бинт стерильный 5м х 10см") is None
    assert short_drug_name("") is None and short_drug_name(None) is None


def test_tasnif_search_and_barcode_return_short_name(client, db, pharm, fake_tasnif):
    _, _, _, u = pharm
    cl = client.login(u)
    (d,) = cl.get('/api/pharmacy/tasnif/search', params={'q': 'эналозид'}).json()
    assert d['short_name'] == 'Эналозид №20' and d['name'].startswith('Эналаприл ва диуретиклар')
    db.add(TovarlarCatalog(barcode='4780000001234', mxik_code='03004001001000005',
                           mxik_name='Парацетамол - N02BE01: Парацетамол (Nika), таблеткалар 500 мг'))
    db.flush()
    r = cl.get('/api/pharmacy/tasnif/barcode/4780000001234')
    assert r.status_code == 200 and r.json()['short_name'] == 'Парацетамол 500 мг'
    r = cl.get('/api/mxik/barcode/4780000001234')
    assert r.status_code == 200 and r.json()['short_name'] == 'Парацетамол 500 мг'
    assert r.json()['mxik_name'].startswith('Парацетамол - N02BE01')   # to'liq nom ham qaytadi


def test_frontend_uses_short_name():
    with open(os.path.join(ROOT, 'frontend/src/components/PharmacyProductModal.jsx'), encoding='utf-8') as f:
        modal = f.read()
    with open(os.path.join(ROOT, 'frontend/src/components/TasnifSearch.jsx'), encoding='utf-8') as f:
        search = f.read()
    assert 'd.short_name || d.name' in modal and 'd.short_name || d.name' in search


# ── Avval qo'shilganlar: "MXIK-kodlarni sinxronizatsiya qilish" nomlarni qisqartiradi (faqat dorixona) ──

CIPRO = ("Ципрофлоксацин - J01MA02: ЦИПРОФЛОКСАЦИН-АДЖИО (Agio Pharmaceuticals), Таблеткалар, плёнка билан "
         "қопланган 500 мг блистерлар №100(10x10)")
PARA_A = "Парацетамол - N02BE01: ПАРАЦЕТАМОЛ (Nika Pharm), Таблеткалар 500 мг №10"
PARA_B = "Парацетамол - N02BE01: ПАРАЦЕТАМОЛ (Фармстандарт), Таблеткалар 500 мг №10"


def _prod(db, company, name, n):
    from app.models.product import Product
    p = Product(name=name, sku=f"SK-{company.id}-{n}", barcode=f"99{company.id:04d}{n:06d}", company_id=company.id)
    db.add(p)
    db.flush()
    return p


@pytest.fixture
def no_tasnif(monkeypatch):
    """Sinxronizatsiyaning tashqi tasnif so'rovi o'rniga: shtrix-kod topilmadi (tarmoqqa chiqilmaydi)."""
    async def not_found(barcode):
        return None
    monkeypatch.setattr('app.services.tasnif_service.search_mxik_by_barcode', not_found)


def test_mxik_sync_shortens_old_tasnif_names_in_pharmacy(client, db, pharm, no_tasnif):
    c, _, _, u = pharm
    cipro, pa, pb = _prod(db, c, CIPRO, 1), _prod(db, c, PARA_A, 2), _prod(db, c, PARA_B, 3)
    manual = _prod(db, c, "Vitamin C: 500 mg, apelsin", 4)          # qo'lda yozilgan (ATX kod yo'q) — tegilmaydi
    db.commit()
    r = client.login(u).post('/api/products/mxik-sync-bulk')
    assert r.status_code == 200, r.text
    assert r.json()["renamed"] == 3
    for p in (cipro, pa, pb, manual):
        db.refresh(p)
    assert cipro.name == "Ципрофлоксацин-Аджио 500 мг №100"
    assert {pa.name, pb.name} == {"Парацетамол 500 мг №10 (Nika Pharm)", "Парацетамол 500 мг №10 (Фармстандарт)"}
    assert manual.name == "Vitamin C: 500 mg, apelsin"
    assert client.login(u).post('/api/products/mxik-sync-bulk').json()["renamed"] == 0   # qayta: o'zgarish yo'q


def test_mxik_sync_does_not_rename_in_regular_company(client, db, mk, no_tasnif):
    c, _, _, u = mk.tenant()
    p = _prod(db, c, CIPRO, 1)
    db.commit()
    r = client.login(u).post('/api/products/mxik-sync-bulk')
    assert r.status_code == 200 and r.json()["renamed"] == 0
    db.refresh(p)
    assert p.name == CIPRO


# ── Qisqa ATX kodi, 200 belgida kesilgan nom, MXIK ma'lumotnomasidagi to'liq nom; xato sinxronni yiqitmaydi ──

BARALGIN = ("Метамизоле натрий, комбинациялар бундан мустасно психолептикалар - N02BB52: БАРАЛГИН (Sanofi India), "
            "Эритма инъекция учун 500 мг/мл 5мл ампулалар №5(1x5)")


@pytest.fixture
def mxik_ref(db, monkeypatch):
    """MXIK ma'lumotnomasida to'liq nom bor; sinxronlash tarmoqqa chiqmasdan shu yozuvni qaytaradi."""
    from app.models.mxik import MxikReference
    ref = MxikReference(mxik_code="03004999001001001", mxik_name=BARALGIN, brand_name="БАРАЛГИН (Sanofi India)",
                        attribute_name="Эритма инъекция учун 500 мг/мл 5мл ампулалар №5(1x5)")
    db.add(ref)
    db.flush()

    async def fake_sync(db, mxik_code, terminal_id="", force_refresh=False):
        return ref
    monkeypatch.setattr('app.services.tasnif_service.sync_mxik', fake_sync)
    return ref


def test_sync_fixes_short_atc_and_cut_names(client, db, pharm, no_tasnif, mxik_ref):
    from app.models.audit_log import AuditLog
    c, _, _, u = pharm
    short_atc = _prod(db, c, "A05AA: ХОЛЕНЗИМ (Belmedpreparaty RUE), Таблеткалар қобиқ билан №50", 1)
    cut = _prod(db, c, BARALGIN[:66], 2)                   # ':' gacha kesilgan — ATX kodi ham yo'q
    cut.mxik_code = mxik_ref.mxik_code
    vit = _prod(db, c, "Vitamin B12: 500 mkg, 30 dona", 3)  # qo'lda yozilgan ("B12" ATX kodi emas)
    db.commit()
    r = client.login(u).post('/api/products/mxik-sync-bulk')
    assert r.status_code == 200, r.text
    for p in (short_atc, cut, vit):
        db.refresh(p)
    assert short_atc.name == "Холензим №50"
    assert cut.name == "Баралгин 500 мг/мл №5"            # to'liq nomdan: doza va soni kesilgan nomda yo'q edi
    assert vit.name == "Vitamin B12: 500 mkg, 30 dona"
    log = db.query(AuditLog).filter(AuditLog.entity_type == "product", AuditLog.entity_id == cut.id,
                                    AuditLog.action == "UPDATE").one()
    assert (log.old_values or {}).get("name") == BARALGIN[:66]


def test_rename_error_does_not_break_sync(client, db, pharm, no_tasnif, monkeypatch):
    c, _, _, u = pharm
    p = _prod(db, c, CIPRO, 1)
    db.commit()

    def broken(db, company_id, user_id=None):
        p2 = db.get(type(p), p.id)
        p2.name = "YARIM"
        db.flush()
        raise RuntimeError("nomlashda xato")
    monkeypatch.setattr('app.routers.pharmacy_catalog.shorten_tasnif_names', broken)
    r = client.login(u).post('/api/products/mxik-sync-bulk')
    assert r.status_code == 200 and r.json()["renamed"] == 0
    db.refresh(p)
    assert p.name == CIPRO and p.mxik_synced_at is not None   # nom qaytarildi, sinxron natijasi saqlandi
