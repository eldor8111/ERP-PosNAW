"""Mobil ilova (do'kon APK) oqimlari:

- ta'minotchi bilan kirim `as_purchase: true` bilan "Xarid" bo'lib yoziladi: xarid hujjati (saytdagi Xaridlar
  ro'yxatida), qoldiq, ta'minotchi qarzi; narx berilmasa mahsulot tannarxi; flagsiz eski xulq (faqat qoldiq);
- tovar tahririda aniq null yuborilgan rasm va ulgurji narx tozalanadi (avval exclude_none tashlab yuborardi),
  maydon yuborilmasa o'zgarmaydi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_app_receive_purchase.py -q -p no:cacheprovider
"""
import itertools
from decimal import Decimal as D

import pytest

from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.purchase_order import PurchaseOrder
from app.models.supplier import Supplier
from app.models.user import UserRole

_n = itertools.count(1)


def _product(db, c, wh, qty=100, cost=600):
    n = next(_n)
    p = Product(name=f"Ilova tovar {n}", sku=f"IT-{n}", barcode=f"47811{n:08d}", company_id=c.id,
                cost_price=D(cost), sale_price=D(1000))
    db.add(p)
    db.flush()
    db.add(StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=D(qty)))
    db.flush()
    return p


@pytest.fixture
def env(db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    keeper = mk.user(c, role=UserRole.warehouse, branch=b)
    p = _product(db, c, wh)
    s = Supplier(name='Taminotchi', company_id=c.id)
    db.add(s)
    db.commit()
    return dict(c=c, wh=wh, admin=admin, keeper=keeper, p=p, s=s, db=db)


def _qty(db, p, wh):
    sl = db.query(StockLevel).filter_by(product_id=p.id, warehouse_id=wh.id).one()
    db.refresh(sl)
    return float(sl.quantity)


def _ok(r):
    assert r.status_code < 300, (r.status_code, r.text[:500])
    return r.json()


def test_keeper_receive_with_supplier_becomes_purchase(env, client):
    db = env['db']
    cl = client.login(env['keeper'])
    r = _ok(cl.post('/api/inventory/receive', json={
        'warehouse_id': env['wh'].id, 'supplier_id': env['s'].id, 'as_purchase': True, 'note': 'Mobil ilova',
        'items': [{'product_id': env['p'].id, 'quantity': 10, 'purchase_price': 700}],
    }))
    assert r['purchase_order_id'] and r['number']
    assert _qty(db, env['p'], env['wh']) == 110
    db.refresh(env['s'])
    assert float(env['s'].debt_balance) == 7000
    po = db.get(PurchaseOrder, r['purchase_order_id'])
    assert po.status.value == 'received' and float(po.total_amount) == 7000 and po.supplier_id == env['s'].id
    lst = _ok(client.login(env['admin']).get('/api/purchase-orders', params={'limit': 20}))
    items = lst['items'] if isinstance(lst, dict) else lst
    assert any(x['id'] == po.id for x in items)


def test_receive_without_price_uses_product_cost(env, client):
    db = env['db']
    r = _ok(client.login(env['keeper']).post('/api/inventory/receive', json={
        'warehouse_id': env['wh'].id, 'supplier_id': env['s'].id, 'as_purchase': True,
        'items': [{'product_id': env['p'].id, 'quantity': 5}],
    }))
    db.refresh(env['s'])
    assert float(env['s'].debt_balance) == 3000
    assert float(db.get(PurchaseOrder, r['purchase_order_id']).total_amount) == 3000


def test_receive_without_flag_keeps_old_behaviour(env, client):
    db = env['db']
    r = _ok(client.login(env['keeper']).post('/api/inventory/receive', json={
        'warehouse_id': env['wh'].id, 'supplier_id': env['s'].id,
        'items': [{'product_id': env['p'].id, 'quantity': 4, 'purchase_price': 650}],
    }))
    assert 'purchase_order_id' not in r
    assert _qty(db, env['p'], env['wh']) == 104
    db.refresh(env['s'])
    assert float(env['s'].debt_balance or 0) == 0
    assert db.query(PurchaseOrder).filter_by(company_id=env['c'].id).count() == 0


def test_flag_without_supplier_is_plain_receive(env, client):
    db = env['db']
    r = _ok(client.login(env['keeper']).post('/api/inventory/receive', json={
        'warehouse_id': env['wh'].id, 'as_purchase': True,
        'items': [{'product_id': env['p'].id, 'quantity': 2}],
    }))
    assert 'purchase_order_id' not in r and _qty(db, env['p'], env['wh']) == 102


def test_product_update_clears_last_image_and_wholesale(env, client):
    db = env['db']
    p = env['p']
    p.image_url = '/static/uploads/products/a.png'
    p.images = '["/static/uploads/products/a.png"]'
    p.wholesale_price = D(900)
    db.commit()
    cl = client.login(env['admin'])
    base = {'name': p.name, 'sale_price': 1000, 'cost_price': 600, 'unit': 'dona', 'min_stock': 0, 'units': [], 'attributes': []}
    # maydonlar yuborilmasa — o'zgarmaydi
    _ok(cl.put(f'/api/products/{p.id}', json=base))
    db.refresh(p)
    assert p.image_url and float(p.wholesale_price) == 900
    # aniq null — tozalanadi
    _ok(cl.put(f'/api/products/{p.id}', json={**base, 'images': [], 'image_url': None, 'wholesale_price': None}))
    db.refresh(p)
    assert not p.image_url and p.wholesale_price is None


def test_product_update_new_images_still_set_main(env, client):
    db = env['db']
    p = env['p']
    cl = client.login(env['admin'])
    _ok(cl.put(f'/api/products/{p.id}', json={'name': p.name, 'sale_price': 1000, 'images': ['/x/1.png', '/x/2.png'], 'image_url': None}))
    db.refresh(p)
    assert p.image_url == '/x/1.png'
