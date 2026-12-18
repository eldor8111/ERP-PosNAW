"""Mobil ilova: tovar narxi tarixi (GET /products/{id}/price-history) audit jurnalidan.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_price_history.py -q -p no:cacheprovider
"""
from decimal import Decimal as D

from app.models.product import Product
from app.models.user import UserRole


def _ok(r):
    assert r.status_code < 300, (r.status_code, r.text[:400])
    return r.json()


def test_price_history_from_updates(db, mk, client):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    p = Product(name='Narx tovar', sku='NT-1', barcode='4781999000011', company_id=c.id, cost_price=D(600), sale_price=D(1000), wholesale_price=D(900))
    db.add(p)
    db.commit()
    cl = client.login(admin)
    _ok(cl.put(f'/api/products/{p.id}', json={'sale_price': 1200, 'cost_price': 700}))
    _ok(cl.put(f'/api/products/{p.id}', json={'name': 'Narx tovar 2', 'sale_price': 1200}))  # narx o'zgarmadi
    _ok(cl.put(f'/api/products/{p.id}', json={'wholesale_price': 950}))

    h = _ok(cl.get(f'/api/products/{p.id}/price-history'))
    got = [(x['field'], x['old'], x['new']) for x in h]
    assert ('wholesale_price', 900.0, 950.0) == got[0]
    assert ('sale_price', 1000.0, 1200.0) in got and ('cost_price', 600.0, 700.0) in got
    assert len(got) == 3
    assert h[0]['user_name'] == admin.name

    # kassirga tannarx ko'rsatilmaydi
    hc = _ok(client.login(cashier).get(f'/api/products/{p.id}/price-history'))
    assert {x['field'] for x in hc} == {'sale_price', 'wholesale_price'}


def test_price_history_other_company(db, mk, client):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    p = Product(name='Begona', sku='BG-1', barcode='4781999000028', company_id=c.id, sale_price=D(1))
    db.add(p)
    db.commit()
    c2, b2, wh2, admin2 = mk.tenant(UserRole.admin)
    assert client.login(admin2).get(f'/api/products/{p.id}/price-history').status_code == 404
