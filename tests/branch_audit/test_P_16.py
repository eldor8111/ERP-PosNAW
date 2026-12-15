"""P.16 — davlat referent narxlari: serverdagi umumiy ro'yxat bilan dorixona dorilarini solishtirish va narxni to'g'rilash.

Qamrov:
 1. Super admin ro'yxatni yuklaydi (PUT /api/super-admin/pharma-ref-prices) — butun ro'yxat almashtiriladi;
    oddiy admin yuklay olmaydi.
 2. /match (Excel'siz): kirillcha savdo nomi lotincha mahsulot nomiga mos; doza/soni boshqa qator olinmaydi; tasnif
    nomi (ATX kodi, qavslar) xalaqit bermaydi; qadoqli dorida qadoq narxi solishtiriladi (`over`); hech narsa yozmaydi.
 3. /apply: chegara = qadoq narxi / qadoq nisbati, ro'yxat raqami bo'sh bo'lsa yoziladi; `new_pack_price` berilsa
    quti narxi, dona va blister narxi qoidaga ko'ra (yuqoriga yaxlitlash), audit PRICE_CHANGE; begona mahsulot 404.
 4. Kassa ro'yxati (pos-list) `max_retail_price` ni beradi. Dorixonasiz korxona va kassir — 403.
"""
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

import pytest

from app.models.audit_log import AuditLog
from app.models.billing import CompanyPackage
from app.models.pharma_ref_price import PharmaRefPrice
from app.models.product import Product
from app.models.product_pharma import ProductPharma
from app.models.product_units import ProductUnit
from app.models.user import UserRole
from app.routers.pharmacy_refprices import RefRowIn, replace_reference_prices

URL = '/api/pharmacy/reference-prices'
ADMIN_URL = '/api/super-admin/pharma-ref-prices'


def _pharmacy_on(db, company, **settings):
    company.pharmacy_enabled = True
    if settings:
        company.pharmacy_settings = settings
    now = datetime.now(timezone.utc)
    db.add(CompanyPackage(company_id=company.id, package_code='pharmacy', is_active=True,
                          starts_at=now, ends_at=now + timedelta(days=30)))
    db.flush()


_n = iter(range(10**6))


def _drug(db, c, name, price, units=(), pharma=True, **ph):
    """units: [(nomi, nisbat, narx yoki None)]"""
    k = next(_n)
    p = Product(name=name, sku=f'SKU-P16-{k}', barcode=f'P16{k:08d}', company_id=c.id,
                cost_price=D('1'), sale_price=D(str(price)))
    db.add(p)
    db.flush()
    if pharma:
        db.add(ProductPharma(product_id=p.id, company_id=c.id, **ph))
    for uname, ratio, uprice in units:
        db.add(ProductUnit(product_id=p.id, company_id=c.id, name=uname, ratio=D(str(ratio)),
                           sale_price=D(str(uprice)) if uprice is not None else None))
    db.flush()
    return p


REF = [
    dict(package_id=1, trade_name='ПАРАЦЕТАМОЛ', inn='парацетамол', manufacturer='Nobel Узбекистан',
         package='ПАРАЦЕТАМОЛ Таблетки 500 мг №10', reg_number='DV/M 00001/01/20', retail_uzs=4500),
    dict(package_id=2, trade_name='ПАРАЦЕТАМОЛ', inn='парацетамол', manufacturer='Nobel Узбекистан',
         package='ПАРАЦЕТАМОЛ Таблетки 200 мг №10', retail_uzs=2500),
    dict(package_id=3, trade_name='ЦИПРОФЛОКСАЦИН', inn='ципрофлоксацин', manufacturer='Remedy Индия',
         package='ЦИПРОФЛОКСАЦИН Таблетки 500 мг №10', retail_uzs=12000),
    dict(package_id=4, trade_name='ОМЕПРАЗОЛ-АДЖИО', inn='омепразол', manufacturer='Agio Pharmaceuticals Индия',
         package='ОМЕПРАЗОЛ-АДЖИО Капсулы 20 мг упаковки контурные ячейковые №30(3x10)', retail_uzs=15000),
    dict(package_id=5, trade_name='ОМЕПРАЗОЛ', inn='омепразол', manufacturer='Другой завод',
         package='ОМЕПРАЗОЛ Капсулы 20 мг №10', retail_uzs=6000),
]


def _seed(db):
    return replace_reference_prices(db, [RefRowIn(**r) for r in REF])


@pytest.fixture
def pharm(db, mk):
    c, b, w, u = mk.tenant()
    _pharmacy_on(db, c, price_round=100)
    _seed(db)
    return c, w, u


def _ref_id(db, package_id):
    return db.query(PharmaRefPrice.id).filter_by(package_id=package_id).scalar()


def test_super_admin_uploads_and_replaces_list(client, db, mk):
    c, _, _, admin = mk.tenant()
    sa = mk.user(c, role=UserRole.super_admin)
    rows = [{'package_id': 10, 'trade_name': 'ДОРИ', 'package': 'ДОРИ 5 мг №10', 'retail_uzs': 1000},
            {'package_id': 10, 'trade_name': 'ДОРИ', 'package': 'ДОРИ 5 мг №10', 'retail_uzs': 1200},   # takror
            {'trade_name': 'БОШҚА', 'retail_uzs': 500}]
    assert client.login(admin).put(ADMIN_URL, json={'rows': rows}).status_code == 403
    r = client.login(sa).put(ADMIN_URL, json={'rows': rows})
    assert r.status_code == 200, r.text
    assert r.json()['count'] == 2
    assert db.query(PharmaRefPrice).filter_by(package_id=10).one().retail_uzs == D('1200')
    r = client.login(sa).put(ADMIN_URL, json={'rows': rows[2:]})     # qayta yuklash — eski ro'yxat o'chadi
    assert r.json()['count'] == 1 and db.query(PharmaRefPrice).count() == 1
    info = client.login(sa).get(ADMIN_URL).json()
    assert info['count'] == 1 and info['updated_at']


def test_match_without_excel(client, db, pharm):
    c, _, u = pharm
    para = _drug(db, c, 'PARACETAMOL 500MG №10', 500, units=[('quti', 10, None)])        # quti 5000 > 4500
    cipro = _drug(db, c, 'Ciprofloxacin 500 mg №10', 1000, units=[('quti', 10, 11000)])  # quti 11000 < 12000
    wrong = _drug(db, c, 'Paracetamol 325mg', 300)                                      # 325 ro'yxatda yo'q
    tas = _drug(db, c, 'Омепразол - A02BC01: Омепразол - Аджио (Agio Pharmaceuticals), Капсулалар 20 мг №30(3x10)', 500)
    r = client.login(u).get(f'{URL}/match')
    assert r.status_code == 200, r.text
    d = r.json()
    by = {i['product_id']: i for i in d['items']}
    assert d['ref_count'] == 5 and d['ref_updated_at'] and wrong.id not in by
    assert by[para.id]['ref_id'] == _ref_id(db, 1) and by[para.id]['ref_retail'] == 4500
    assert by[para.id]['pack_ratio'] == 10 and by[para.id]['pack_price'] == 5000 and by[para.id]['pack_name'] == 'quti'
    assert by[para.id]['over'] is True and by[para.id]['confident'] is True
    assert by[cipro.id]['pack_price'] == 11000 and by[cipro.id]['over'] is False
    assert by[tas.id]['ref_id'] == _ref_id(db, 4) and by[tas.id]['confident'] is True     # №30, №10 emas
    assert d['items'][0]['product_id'] == para.id                                      # oshganlar tepada
    assert db.query(ProductPharma).filter(ProductPharma.max_retail_price.isnot(None)).count() == 0


def test_apply_limit_and_new_price(client, db, mk, pharm):
    c, _, u = pharm
    para = _drug(db, c, 'PARACETAMOL 500MG №10', 500,
                 units=[('quti', 10, 5000), ('blister', 5, 2500)])
    bare = _drug(db, c, 'Ciprofloxacin 500 mg №10', 1300, pharma=False)
    keep = _drug(db, c, 'Paracetamol 200mg №10', 260, reg_number='OLD-1')
    r = client.login(u).post(f'{URL}/apply', json={'items': [
        {'product_id': para.id, 'ref_id': _ref_id(db, 1), 'new_pack_price': 4500},
        {'product_id': bare.id, 'ref_id': _ref_id(db, 3)},
        {'product_id': keep.id, 'ref_id': _ref_id(db, 2), 'new_pack_price': 260},      # o'zgarmadi
    ]})
    assert r.status_code == 200, r.text
    assert r.json() == {'updated': 3, 'prices_changed': 1}
    db.expire_all()
    ph = {x.product_id: x for x in db.query(ProductPharma).all()}
    assert ph[para.id].max_retail_price == D('450') and ph[para.id].reg_number == 'DV/M 00001/01/20'
    assert ph[bare.id].max_retail_price == D('12000') and ph[bare.id].company_id == c.id
    assert ph[keep.id].reg_number == 'OLD-1' and ph[keep.id].max_retail_price == D('2500')
    units = {x.name: x.sale_price for x in db.query(ProductUnit).filter_by(product_id=para.id)}
    assert units['quti'] == D('4500') and units['blister'] == D('2300')          # 2250 -> 100 ga yuqoriga
    assert db.get(Product, para.id).sale_price == D('500')                       # 450 -> 500 (yaxlitlash 100)
    assert db.get(Product, keep.id).sale_price == D('260')
    log = db.query(AuditLog).filter_by(action='PRICE_CHANGE', entity_id=para.id).one()
    assert log.new_values['source'] == 'reference_price' and log.company_id == c.id
    # begona korxona mahsuloti
    c2, _, _, u2 = mk.tenant()
    _pharmacy_on(db, c2)
    r = client.login(u2).post(f'{URL}/apply', json={'items': [{'product_id': para.id, 'ref_id': _ref_id(db, 1)}]})
    assert r.status_code == 404


def test_pos_list_exposes_max_retail_price(client, db, pharm):
    c, w, u = pharm
    p = _drug(db, c, 'Dori PL16 10mg', 600, max_retail_price=D('550'))
    r = client.login(u).get('/api/products/pos-list', params={'warehouse_id': w.id, 'limit': 100})
    assert r.status_code == 200, r.text
    data = r.json()
    rows = data['items'] if isinstance(data, dict) else data
    assert next(x for x in rows if x['id'] == p.id)['max_retail_price'] == 550


def test_gate_and_roles(client, db, mk):
    c, _, _, u = mk.tenant()
    assert client.login(u).get(f'{URL}/match').status_code == 403   # dorixona o'chiq
    _pharmacy_on(db, c)
    cashier = mk.user(c, role=UserRole.cashier)
    assert client.login(cashier).get(f'{URL}/match').status_code == 403
    assert client.login(u).get(f'{URL}/match').status_code == 200


def test_matcher_dose_count_form_brand():
    """Haqiqiy ro'yxatdan olingan holatlar: soni dozaga aralashmaydi, faqat modda mos kelsa boshqa brend olinmaydi,
    gel tabletkaga mos kelmaydi, ATX kodi modda nomisiz ham tushuniladi."""
    from types import SimpleNamespace as NS
    from app.routers import pharmacy_refprices as m

    refs = [
        NS(id=1, trade_name="НИКСАР®", inn="Биластин", package="НИКСАР® Таблетки 20 мг блистеры №10(1x10)", manufacturer="Menarini", retail_uzs=44933, reg_number=None),
        NS(id=2, trade_name="НИКСАР®", inn="Биластин", package="НИКСАР® Таблетки, диспергируемые в полости рта 10 мг блистеры №10(1x10)", manufacturer="Menarini", retail_uzs=30000, reg_number=None),
        NS(id=3, trade_name="БОЛЕКС", inn="Ибупрофен, Парацетамол", package="БОЛЕКС Таблетки блистеры №100(10x10)", manufacturer="Syren", retail_uzs=30925, reg_number=None),
        NS(id=4, trade_name="МЕТРОНИДАЗОЛ", inn="Метронидазол", package="МЕТРОНИДАЗОЛ Таблетки 250 мг №20(2x10)", manufacturer="Борисов", retail_uzs=5000, reg_number=None),
        NS(id=5, trade_name="АМЛОДИПИН", inn="Амлодипин", package="АМЛОДИПИН Таблетки 10мг блистеры №90(10x9)", manufacturer="ЧАО Технолог Украина", retail_uzs=20000, reg_number=None),
    ]
    rows, bw, bs = [], {}, {}
    for r in refs:   # _ref_index bilan bir xil (bazasiz)
        trade, inn = set(m._words(r.trade_name)), set(m._words(r.inn))
        doses, count = m._dose_count(r.package)
        rows.append({"id": r.id, "trade": trade, "inn": inn, "words": trade | inn | set(m._words(r.package)),
                     "doses": doses | m._numbers(r.trade_name), "count": count, "forms": m._forms(r.package),
                     "mfr": set(m._words(r.manufacturer)), "retail": float(r.retail_uzs)})
        for w in trade | inn:
            bw.setdefault(w, []).append(len(rows) - 1)
            if len(w) >= 6:
                bs.setdefault(w[:6], []).append(len(rows) - 1)
    idx = {"rows": rows, "by_word": bw, "by_stem": bs}

    def hit(name):
        h = m._best_ref(idx, m._parse_product(name, None))
        return h[0]["id"] if h else None

    assert hit("Никсар 10 мг №10") == 2            # "№10" soni, doza 10 mg — 20 mg li emas
    assert hit("Ибупрофен, комбинациялар - M01AE51: ВРАГГРИПП-П (Isshaan Healthcare), Сироп 100мл") is None
    assert hit("Метронидазол - A01AB17: МЕТРОНИДАЗОЛ ДЕНТА® (Арпимед), Милклар учун гель 20г тубалар") is None
    assert hit("Метронидазол 250 мг №20") == 4
    assert hit("Метронидазол 250 мг №10") is None   # soni boshqa
    assert hit("C08CA01: АМЛОДИПИН (Технолог), Таблеткалар 10 мг блистерлар №90(10x9)") == 5


def test_match_uses_full_mxik_name(client, db, pharm):
    """Qisqartirilgan nom ("Омепразол 20 мг") noaniq — tasnifdan olingan to'liq MXIK nomi (savdo nomi, ishlab
    chiqaruvchi, №soni) aniq qadoqni beradi; ma'lumotnoma bog'lanmagan bo'lsa MXIK kodi bo'yicha topiladi."""
    from app.models.mxik import MxikReference
    c, _, u = pharm
    ref = MxikReference(mxik_code='03004001001001001',
                        mxik_name='Омепразол - A02BC01: ОМЕПРАЗОЛ-АДЖИО (Agio Pharmaceuticals), Капсулалар 20 мг №30(3x10)')
    db.add(ref)
    db.flush()
    linked = _drug(db, c, 'Омепразол 20 мг', 500)
    linked.mxik_code, linked.mxik_reference_id = ref.mxik_code, ref.id
    by_code = _drug(db, c, 'Омепразол капс 20мг', 500)
    by_code.mxik_code = ref.mxik_code                     # sinxronlanmagan, faqat kod
    plain = _drug(db, c, 'Омепразол 20 мг №10', 500)       # MXIK yo'q — nom bo'yicha
    db.commit()
    items = {i['product_id']: i for i in client.login(u).get(f'{URL}/match').json()['items']}
    for p in (linked, by_code):
        assert items[p.id]['ref_id'] == _ref_id(db, 4) and items[p.id]['by_mxik'] is True and items[p.id]['confident'] is True
    assert items[plain.id]['ref_id'] == _ref_id(db, 5) and items[plain.id]['by_mxik'] is False
