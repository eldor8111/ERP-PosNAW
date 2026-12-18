"""Oflayn navbatdan qayta yuborilgan kirim (Idempotency-Key) ikkinchi marta qoldiq qo'shmaydi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_receive_idempotency.py -q -p no:cacheprovider
"""
from decimal import Decimal as D

from app.models.inventory import StockLevel as Stock
from app.models.product import Product
from app.models.supplier import Supplier
from app.models.purchase_order import PurchaseOrder
from app.models.user import UserRole


def _qty(db, p, wh):
    db.expire_all()
    s = db.query(Stock).filter(Stock.product_id == p.id, Stock.warehouse_id == wh.id).first()
    return float(s.quantity) if s else 0.0


def test_receive_same_key_once(db, mk, client):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    p = Product(name='Idem tovar', sku='ID-1', barcode='4781999000028', company_id=c.id, cost_price=D(500), sale_price=D(800))
    db.add(p)
    db.commit()
    cl = client.login(admin)
    body = {'warehouse_id': wh.id, 'items': [{'product_id': p.id, 'quantity': 5, 'cost_price': 500}]}
    r1 = cl.post('/api/inventory/receive', json=body, headers={'Idempotency-Key': 'rcv-1'})
    assert r1.status_code == 200, r1.text
    r2 = cl.post('/api/inventory/receive', json=body, headers={'Idempotency-Key': 'rcv-1'})
    assert r2.status_code == 200 and r2.json().get('duplicate') is True
    assert _qty(db, p, wh) == 5
    assert cl.post('/api/inventory/receive', json=body, headers={'Idempotency-Key': 'rcv-2'}).status_code == 200
    assert cl.post('/api/inventory/receive', json=body).status_code == 200  # kalitsiz: oddiy kirim
    assert _qty(db, p, wh) == 15


def test_receive_as_purchase_same_key_once(db, mk, client):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    p = Product(name='Idem xarid', sku='ID-2', barcode='4781999000035', company_id=c.id, cost_price=D(500), sale_price=D(800))
    s = Supplier(name='Idem supplier', company_id=c.id)
    db.add_all([p, s])
    db.commit()
    cl = client.login(admin)
    body = {'warehouse_id': wh.id, 'supplier_id': s.id, 'as_purchase': True,
            'items': [{'product_id': p.id, 'quantity': 4, 'cost_price': 500}]}
    assert cl.post('/api/inventory/receive', json=body, headers={'Idempotency-Key': 'po-1'}).status_code == 200
    r2 = cl.post('/api/inventory/receive', json=body, headers={'Idempotency-Key': 'po-1'})
    assert r2.json().get('duplicate') is True
    assert db.query(PurchaseOrder).filter(PurchaseOrder.company_id == c.id).count() == 1
    assert _qty(db, p, wh) == 4
