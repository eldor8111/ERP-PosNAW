"""P.16 — davlat referent narxlari (eng yuqori chakana narx, QADOQ bo'yicha) ro'yxatini import qilish.

Qamrov:
 1. /match: kirillcha ro'yxat nomi lotincha mahsulot nomiga mos keladi; doza/soni boshqa qator olinmaydi;
    qadoqli dorida qadoq narxi solishtiriladi (`over`), ishonchli/ko'rib chiqiladigan belgisi; hech narsa yozmaydi.
 2. /apply: `max_retail_price` = qadoq narxi / eng katta qadoq nisbati; dori bloki yo'q mahsulotga yaratiladi;
    ro'yxat raqami faqat bo'sh bo'lsa yoziladi; begona korxona mahsuloti 404.
 3. Kassa ro'yxati (pos-list) `max_retail_price` ni beradi.
 4. Dorixonasiz korxona — 403 (test_D_gate ham avtomatik qamraydi), kassir — 403.
"""
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

import pytest

from app.models.billing import CompanyPackage
from app.models.product import Product
from app.models.product_pharma import ProductPharma
from app.models.product_units import ProductUnit
from app.models.user import UserRole

URL = '/api/pharmacy/reference-prices'


def _pharmacy_on(db, company):
    company.pharmacy_enabled = True
    now = datetime.now(timezone.utc)
    db.add(CompanyPackage(company_id=company.id, package_code='pharmacy', is_active=True,
                          starts_at=now, ends_at=now + timedelta(days=30)))
    db.flush()


def _drug(db, c, name, price, box=None, pharma=True, **ph):
    p = Product(name=name, sku='SKU-' + str(abs(hash(name)) % 10**8), barcode='B' + str(abs(hash(name)) % 10**10),
                company_id=c.id, cost_price=D('1'), sale_price=D(str(price)))
    db.add(p)
    db.flush()
    if pharma:
        db.add(ProductPharma(product_id=p.id, company_id=c.id, **ph))
    if box:
        ratio, box_price = box
        db.add(ProductUnit(product_id=p.id, company_id=c.id, name='quti', ratio=D(str(ratio)),
                           sale_price=D(str(box_price)) if box_price is not None else None))
    db.flush()
    return p


ROWS = [
    {'name': 'Парацетамол таблетки 500 мг №10', 'manufacturer': 'Nobel', 'reg_number': 'DV/X 01234/05/20', 'retail': 4500},
    {'name': 'Парацетамол таблетки 200 мг №10', 'manufacturer': 'Nobel', 'retail': 2500},
    {'name': 'Ципрофлоксацин таблетки 500 мг №10', 'manufacturer': 'Remedy', 'retail': 12000},
    {'name': 'Аспирин Кардио 100 мг №28', 'retail': 30000},
    {'name': 'Омепразол-Аджио капсулы 20 мг №30', 'manufacturer': 'Agio Pharmaceuticals', 'retail': 15000},
    {'name': 'Омепразол капсулы 20 мг №10', 'retail': 6000},
]


@pytest.fixture
def pharm(db, mk):
    c, b, w, u = mk.tenant()
    _pharmacy_on(db, c)
    return c, w, u


def test_match_cyrillic_names_dose_and_pack(client, db, pharm):
    c, _, u = pharm
    para = _drug(db, c, 'PARACETAMOL 500MG №10', 500, box=(10, None))          # quti 5000 > 4500
    cipro = _drug(db, c, 'Ciprofloxacin 500 mg №10', 1000, box=(10, 11000))   # quti narxi qo'lda 11000 < 12000
    wrong = _drug(db, c, 'Paracetamol 325mg', 300)                           # 325 ro'yxatda yo'q
    nonum = _drug(db, c, 'Cardio aspirin', 1000, pharma=False)                # raqamsiz: ko'rib chiqishga
    # tasnif nomi: ATX kodi va (3x10) raqamlari xalaqit bermaydi, soni (30) bo'yicha to'g'ri qator
    tas = _drug(db, c, 'Омепразол - A02BC01: Омепразол - Аджио (Agio Pharmaceuticals), Капсулалар 20 мг №30(3x10)', 500)
    r = client.login(u).post(f'{URL}/match', json={'rows': ROWS})
    assert r.status_code == 200, r.text
    d = r.json()
    by = {i['product_id']: i for i in d['items']}
    assert d['total_rows'] == 6 and wrong.id not in by
    assert by[para.id]['ref_retail'] == 4500 and by[para.id]['ref_index'] == 0      # 200 mg emas, 500 mg
    assert by[para.id]['pack_ratio'] == 10 and by[para.id]['pack_price'] == 5000
    assert by[para.id]['over'] is True and by[para.id]['confident'] is True
    assert by[cipro.id]['ref_retail'] == 12000 and by[cipro.id]['pack_price'] == 11000 and by[cipro.id]['over'] is False
    assert by[nonum.id]['ref_index'] == 3 and by[nonum.id]['confident'] is False
    assert by[tas.id]['ref_index'] == 4 and by[tas.id]['confident'] is True and by[tas.id]['over'] is False
    assert d['items'][0]['product_id'] == para.id                                  # oshganlar tepada
    assert db.query(ProductPharma).filter(ProductPharma.max_retail_price.isnot(None)).count() == 0   # yozmaydi


def test_apply_sets_per_unit_max_and_reg_number(client, db, mk, pharm):
    c, _, u = pharm
    para = _drug(db, c, 'PARACETAMOL 500MG №10', 500, box=(10, None))
    bare = _drug(db, c, 'Siroplik 100ml', 20000, pharma=False)
    keep = _drug(db, c, 'Dori 5mg', 100, reg_number='OLD-1')
    r = client.login(u).post(f'{URL}/apply', json={'items': [
        {'product_id': para.id, 'max_pack_price': 4500, 'reg_number': 'DV/X 01234/05/20'},
        {'product_id': bare.id, 'max_pack_price': 25000},
        {'product_id': keep.id, 'max_pack_price': 900, 'reg_number': 'NEW-2'},
    ]})
    assert r.status_code == 200, r.text
    assert r.json()['updated'] == 3
    ph = {x.product_id: x for x in db.query(ProductPharma).all()}
    assert ph[para.id].max_retail_price == D('450') and ph[para.id].reg_number == 'DV/X 01234/05/20'
    assert ph[bare.id].max_retail_price == D('25000') and ph[bare.id].company_id == c.id
    assert ph[keep.id].reg_number == 'OLD-1' and ph[keep.id].max_retail_price == D('900')
    # begona korxona mahsuloti
    c2, _, _, u2 = mk.tenant()
    _pharmacy_on(db, c2)
    r = client.login(u2).post(f'{URL}/apply', json={'items': [{'product_id': para.id, 'max_pack_price': 1}]})
    assert r.status_code == 404
    assert db.query(ProductPharma).filter_by(product_id=para.id).one().max_retail_price == D('450')


def test_pos_list_exposes_max_retail_price(client, db, pharm):
    c, w, u = pharm
    p = _drug(db, c, 'Dori PL16 10mg', 600, max_retail_price=D('550'))
    r = client.login(u).get('/api/products/pos-list', params={'warehouse_id': w.id, 'limit': 100})
    assert r.status_code == 200, r.text
    data = r.json()
    rows = data['items'] if isinstance(data, dict) else data
    row = next(x for x in rows if x['id'] == p.id)
    assert row['max_retail_price'] == 550


def test_gate_and_roles(client, db, mk):
    c, _, _, u = mk.tenant()
    assert client.login(u).post(f'{URL}/match', json={'rows': ROWS}).status_code == 403   # dorixona o'chiq
    _pharmacy_on(db, c)
    cashier = mk.user(c, role=UserRole.cashier)
    assert client.login(cashier).post(f'{URL}/match', json={'rows': ROWS}).status_code == 403
