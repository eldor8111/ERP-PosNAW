"""Omborchi (warehouse roli) o'z omboridagi qoldiqni tahrirlaydi, hisobdan chiqaradi va inventarizatsiyani
yakunlaydi (E-Code Do'kon mobil ilovasi). Kassir bu amallarni bajara olmaydi, boshqa filial ombori yopiq."""
import itertools
from decimal import Decimal

from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.user import UserRole

_seq = itertools.count(1)


def _product(db, company):
    n = next(_seq)
    p = Product(name=f'Tovar WR {n}', sku=f'SKU-WR-{n}', barcode=f'BC-WR-{n}',
                company_id=company.id, cost_price=0, sale_price=0, product_type='simple')
    db.add(p)
    db.flush()
    return p


def _set_qty(db, product, wh, qty):
    db.add(StockLevel(product_id=product.id, warehouse_id=wh.id, variant_id=None, quantity=Decimal(qty)))
    db.flush()


def _qty(db, product, wh):
    s = db.query(StockLevel).filter(StockLevel.product_id == product.id, StockLevel.warehouse_id == wh.id,
                                    StockLevel.variant_id.is_(None)).first()
    return float(s.quantity) if s else None


def _setup(db, mk):
    c, b, wh, admin = mk.tenant()
    keeper = mk.user(c, role=UserRole.warehouse, branch=b)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    p = _product(db, c)
    _set_qty(db, p, wh, 50)
    return dict(c=c, b=b, wh=wh, keeper=keeper, cashier=cashier, p=p)


def test_keeper_adjusts_stock_cashier_cannot(client, db, mk):
    t = _setup(db, mk)
    body = {'product_id': t['p'].id, 'warehouse_id': t['wh'].id, 'new_quantity': 47, 'reason': 'Sanoq xatosi'}
    assert client.login(t['cashier']).post('/api/inventory/adjust', json=body).status_code == 403
    r = client.login(t['keeper']).post('/api/inventory/adjust', json=body)
    assert r.status_code == 200, r.text
    assert _qty(db, t['p'], t['wh']) == 47.0


def test_keeper_writes_off(client, db, mk):
    t = _setup(db, mk)
    body = {'warehouse_id': t['wh'].id,
            'items': [{'product_id': t['p'].id, 'quantity': 5, 'type': 'brak', 'reason': 'Singan'}]}
    assert client.login(t['cashier']).post('/api/inventory/chiqims', json=body).status_code == 403
    r = client.login(t['keeper']).post('/api/inventory/chiqims', json=body)
    assert r.status_code == 200, r.text
    assert _qty(db, t['p'], t['wh']) == 45.0


def test_keeper_finalizes_count(client, db, mk):
    t = _setup(db, mk)
    cl = client.login(t['keeper'])
    r = cl.post('/api/inventory-counts', json={'warehouse_id': t['wh'].id})
    assert r.status_code == 200, r.text
    cid = r.json()['id']
    assert cl.post(f'/api/inventory-counts/{cid}/start').status_code == 200
    r = cl.post(f'/api/inventory-counts/{cid}/items', json=[{'product_id': t['p'].id, 'counted_qty': 44}])
    assert r.status_code == 200, r.text
    assert client.login(t['cashier']).post(f'/api/inventory-counts/{cid}/finalize').status_code == 403
    cl = client.login(t['keeper'])  # login klient sessiyasini almashtiradi
    r = cl.post(f'/api/inventory-counts/{cid}/finalize')
    assert r.status_code == 200, r.text
    assert _qty(db, t['p'], t['wh']) == 44.0
    # qaytarish (storno) va o'chirish faqat rahbarda qoladi
    assert cl.post(f'/api/inventory-counts/{cid}/revert').status_code == 403


def test_keeper_lists_suppliers_but_cannot_create(client, db, mk):
    t = _setup(db, mk)
    assert client.login(t['keeper']).get('/api/suppliers').status_code == 200
    assert client.login(t['keeper']).post('/api/suppliers', json={'name': 'Yangi'}).status_code == 403
    assert client.login(t['cashier']).get('/api/suppliers').status_code == 403


def test_keeper_other_branch_warehouse_closed(client, db, mk):
    t = _setup(db, mk)
    b2 = mk.branch(t['c'])
    wh2 = mk.warehouse(t['c'], b2)
    _set_qty(db, t['p'], wh2, 30)
    r = client.login(t['keeper']).post('/api/inventory/adjust', json={
        'product_id': t['p'].id, 'warehouse_id': wh2.id, 'new_quantity': 1, 'reason': 'Begona ombor'})
    assert r.status_code in (403, 404), r.text
    assert _qty(db, t['p'], wh2) == 30.0
