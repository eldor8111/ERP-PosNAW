"""Kassa sozlamasi "Narx turi": price_mode="wholesale" — ro'yxat narxi ulgurji narx.

Narx o'zgartirish huquqi yo'q kassir ulgurji rejimda ulgurji narxda sota oladi; rejimsiz (chakana) ulgurji narx
hali ham qo'lda narx hisoblanadi (403). Ulgurji narxi yo'q tovar chakana narxda.

Ishga tushirish: python -m pytest tests/branch_audit/test_price_mode.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

import pytest

from app.models.inventory import StockLevel
from app.models.product import Product
from app.models.user import UserRole
from tests.branch_audit.test_T0_29 import _wallet


@pytest.fixture
def t(db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b, permissions={"sales": {"change_price": False}})
    _wallet(db, c, b, 0)
    p = Product(name="Sement", sku="SEM", barcode="SEM1", company_id=c.id, cost_price=Decimal("40000"),
                sale_price=Decimal("55000"), wholesale_price=Decimal("50000"))
    q = Product(name="Ulgurjisiz", sku="ULG", barcode="ULG1", company_id=c.id, cost_price=Decimal("1"),
                sale_price=Decimal("7000"))
    db.add_all([p, q])
    db.flush()
    db.add_all([StockLevel(product_id=p.id, warehouse_id=wh.id, quantity=Decimal(100)),
                StockLevel(product_id=q.id, warehouse_id=wh.id, quantity=Decimal(100))])
    db.flush()
    return dict(wh=wh, cashier=cashier, p=p, q=q)


def _sell(client, user, product, price, qty=2, **extra):
    total = price * qty
    body = {"items": [{"product_id": product.id, "quantity": qty, "unit_price": price, "discount": 0}],
            "payment_type": "cash", "paid_amount": total, "paid_cash": total, "paid_card": 0, "paid_click": 0,
            "paid_payme": 0, "payments": [{"type": "cash", "amount": total}], "discount_amount": 0, **extra}
    return client.login(user).post("/api/sales/", json=body)


def test_wholesale_mode_sells_at_wholesale_price(client, db, t):
    r = _sell(client, t["cashier"], t["p"], 50000, price_mode="wholesale")
    assert r.status_code == 200, r.text
    assert float(r.json()["total_amount"]) == pytest.approx(100000)


def test_retail_mode_still_rejects_wholesale_price(client, db, t):
    assert _sell(client, t["cashier"], t["p"], 50000).status_code == 403
    assert _sell(client, t["cashier"], t["p"], 50000, price_mode="retail").status_code == 403
    assert _sell(client, t["cashier"], t["p"], 55000, price_mode="retail").status_code == 200


def test_wholesale_mode_without_wholesale_price_uses_retail(client, db, t):
    r = _sell(client, t["cashier"], t["q"], 7000, price_mode="wholesale")
    assert r.status_code == 200, r.text
    assert float(r.json()["total_amount"]) == pytest.approx(14000)
