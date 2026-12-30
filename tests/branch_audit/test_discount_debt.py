"""Chegirmali nasiya sotuvda valyuta kesimidagi qarz (debt_balances) umumiy qarzga teng bo'lishi kerak.

Klient currency_totals ni chegirmasiz yuborgani uchun mijozga ortiqcha qarz yozilardi (2026-12-30).
Ishga tushirish: python -m pytest tests/branch_audit/test_discount_debt.py -q -p no:cacheprovider
"""
from decimal import Decimal

import pytest

from app.models.sale import Sale
from app.services.sale_create import create_sale

from tests.branch_audit.test_T0_29 import _sale_data, w  # noqa: F401  (fixture)


@pytest.mark.parametrize("client_debt", [10000, 9000, None])   # eski klient (xato), yangi klient, yuborilmagan
@pytest.mark.parametrize("paid", [0, 4000])
def test_debt_equals_total_after_discount(client, db, w, client_debt, paid):
    totals = None if client_debt is None else {"UZS": client_debt - paid}
    pay = {"payments": [{"type": "cash", "amount": paid}]} if paid else {}
    data = _sale_data(w, 1000, payment_type="debt" if not paid else "mixed", paid_amount=Decimal(paid),
                      discount_amount=Decimal("1000"), currency_totals=totals, **pay)
    data.items[0].quantity = Decimal(10)
    sale = db.query(Sale).get(create_sale(db, data, w['admin']).id)
    db.refresh(w['cust'])
    want = 9000 - paid
    assert Decimal(str(w['cust'].debt_balance)) == want
    assert w['cust'].debt_balances["UZS"] == want
    assert sale.debt_amounts == {"UZS": want}

    r = client.login(w['admin']).put(f"/api/sales/{sale.id}", json={
        "items": [{"product_id": sale.items[0].product_id, "quantity": 10, "unit_price": 1000}],
        "customer_id": w['cust'].id, "payment_type": "debt" if not paid else "mixed", "paid_amount": paid,
        "discount_amount": 1000, "currency_totals": totals, **pay})
    assert r.status_code == 200, r.text
    db.refresh(w['cust'])
    assert Decimal(str(w['cust'].debt_balance)) == want
    assert w['cust'].debt_balances["UZS"] == want
