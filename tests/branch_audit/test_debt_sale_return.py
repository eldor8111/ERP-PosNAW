"""Qarzga sotuvni qaytarish kassadan pul chiqarmasligi kerak (2026-12-02 hodisasi).

28 000 dona x 18 000 = 504 mln qarzga sotilgan, keyin "Qaytarish" (to'lov turi yuborilmagan, standart
"cash") bilan qaytarilgan: kassadan 504 mln naqd chiqim yozilib, mijoz qarzi joyida qolgan edi.
Endi avval shu sotuvning to'lanmagan qismi (qarz) kamayadi, pul faqat to'langan qismdan qaytadi.

Ishga tushirish: python -m pytest tests/branch_audit/test_debt_sale_return.py -q -p no:cacheprovider
"""
from decimal import Decimal

from app.models.moliya import KassaMovement, Transaction
from app.models.sale import PaymentType, Sale
from app.services.sale_create import create_sale

from tests.branch_audit.test_T0_29 import _sale_data, w  # noqa: F401  (fixture)


def _return(client, w, sale, qty, **extra):
    item = sale.items[0]
    return client.login(w['admin']).post(f"/api/sales/{sale.id}/return-items", json={
        "items": [{"sale_item_id": item.id, "quantity": qty}], **extra})


def _money_out(db, w):
    tx = db.query(Transaction).filter(Transaction.type == "expense", Transaction.reference_type == "sale_refund").all()
    km = db.query(KassaMovement).filter(KassaMovement.wallet_id == w['wallet'].id, KassaMovement.direction == "out").all()
    return sum(Decimal(str(t.amount)) for t in tx), sum(Decimal(str(k.amount)) for k in km)


def _debt_sale(db, w, qty=10, price=1000):
    data = _sale_data(w, price, payment_type="debt", paid_amount=Decimal("0"))
    data.items[0].quantity = Decimal(qty)
    s = create_sale(db, data, w['admin'])
    db.refresh(w['cust'])
    return db.query(Sale).get(s.id)


def test_debt_sale_return_without_payment_type_reduces_debt_not_kassa(client, db, w):
    sale = _debt_sale(db, w)
    assert Decimal(str(w['cust'].debt_balance)) == Decimal("10000")
    r = _return(client, w, sale, 10)            # POS / eski klient: payment_type yuborilmaydi (standart cash)
    assert r.status_code == 200, r.text
    db.refresh(w['cust']); db.refresh(w['wallet'])
    assert Decimal(str(w['cust'].debt_balance)) == Decimal("0")
    assert _money_out(db, w) == (Decimal("0"), Decimal("0"))
    assert Decimal(str(w['wallet'].balance)) == Decimal("0")
    ret = db.query(Sale).filter(Sale.original_sale_id == sale.id).one()
    assert ret.payment_type == PaymentType.debt and Decimal(str(ret.paid_cash)) == Decimal("0")


def test_partly_paid_sale_debt_first_then_cash(client, db, w):
    # 10 000: 4 000 naqd + 6 000 qarz
    data = _sale_data(w, 1000, payments=[{"type": "cash", "amount": 4000}, {"type": "debt", "amount": 6000}])
    data.items[0].quantity = Decimal(10)
    sale = db.query(Sale).get(create_sale(db, data, w['admin']).id)
    r = _return(client, w, sale, 7, payment_type="cash")      # 7 000: 6 000 qarzdan, 1 000 naqd
    assert r.status_code == 200, r.text
    db.refresh(w['cust'])
    assert Decimal(str(w['cust'].debt_balance)) == Decimal("0")
    assert _money_out(db, w) == (Decimal("1000"), Decimal("1000"))
    r = _return(client, w, db.query(Sale).get(sale.id), 3, payment_type="cash")   # qolgan 3 000 to'liq naqd
    assert r.status_code == 200, r.text
    assert _money_out(db, w) == (Decimal("4000"), Decimal("4000"))   # jami chiqim = to'langan naqd


def test_cash_sale_return_still_pays_cash(client, db, w):
    data = _sale_data(w, 2000, payments=[{"type": "cash", "amount": 2000}], payment_type="cash")
    sale = db.query(Sale).get(create_sale(db, data, w['admin']).id)
    r = _return(client, w, sale, 1, payment_type="cash")
    assert r.status_code == 200, r.text
    assert _money_out(db, w) == (Decimal("2000"), Decimal("2000"))
