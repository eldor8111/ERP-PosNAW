"""Qisman qaytarishni (Operatsiyalar → Qaytarishlar → O'chirish) to'liq bekor qilish.

Avval `sale_refund` qatorini o'chirish faqat qoldiqni kamaytirardi (pul, qaytarish cheki, sotuv holati joyida
qolardi) va qoldiq minus bo'lsa (minus sotuvga ruxsat bor korxonada ham) 400 berardi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_return_revert.py -q -p no:cacheprovider
"""
import itertools
from decimal import Decimal
from types import SimpleNamespace

import pytest

from app.models.customer import Customer
from app.models.inventory import StockLevel, StockMovement
from app.models.moliya import KassaMovement, Transaction, Wallet
from app.models.product import Product
from app.models.sale import PaymentType, Sale, SaleItem, SaleStatus
from app.models.user import UserRole, UserWallet

D = Decimal
_seq = itertools.count(1)


def _product(db, company):
    n = next(_seq)
    p = Product(name=f"RR {n}", sku=f"RR-{n}", barcode=f"RRB-{n}", company_id=company.id,
                cost_price=D("500"), sale_price=D("1000"), product_type="simple")
    db.add(p)
    db.flush()
    return p


def _stock(db, product, wh):
    row = db.query(StockLevel).filter(StockLevel.product_id == product.id, StockLevel.warehouse_id == wh.id,
                                      StockLevel.variant_id.is_(None)).first()
    if row is None:
        row = StockLevel(product_id=product.id, warehouse_id=wh.id, quantity=D("0"))
        db.add(row)
        db.flush()
    return row


def _sale(db, company, cashier, wh, product, qty=3, price=1000, paid=None, customer=None):
    total = D(qty) * D(price)
    paid = total if paid is None else D(paid)
    s = Sale(number=f"SRR{next(_seq):06d}", cashier_id=cashier.id, company_id=company.id, warehouse_id=wh.id,
             total_amount=total, paid_amount=paid, paid_cash=paid,
             payment_type=PaymentType.cash if paid > 0 else PaymentType.debt, status=SaleStatus.completed,
             exchange_rate=D("1"), customer_id=customer.id if customer else None)
    db.add(s)
    db.flush()
    db.add(SaleItem(sale_id=s.id, product_id=product.id, warehouse_id=wh.id, quantity=D(qty), unit_price=D(price),
                    cost_price=D("500"), discount=D("0"), subtotal=total, returned_quantity=D("0"),
                    currency_code="UZS", exchange_rate=D("1")))
    db.flush()
    db.refresh(s)
    return s


@pytest.fixture
def w(db, mk):
    ca, ba, wh, cashier = mk.tenant(UserRole.cashier)
    admin = mk.user(ca, role=UserRole.admin, branch=ba)
    wallet = Wallet(name="Kassa", type="cash", balance=D("100000"), company_id=ca.id, branch_id=ba.id,
                    is_active=True, is_open=True)
    db.add(wallet)
    db.flush()
    db.add(UserWallet(user_id=cashier.id, wallet_id=wallet.id, is_default=True, company_id=ca.id))
    db.flush()
    return SimpleNamespace(ca=ca, wh=wh, cashier=cashier, admin=admin, wallet=wallet)


def _partial(client, w, sale, qty):
    r = client.login(w.cashier).post(f"/api/sales/{sale.id}/return-items", json={
        "items": [{"sale_item_id": sale.items[0].id, "quantity": qty}], "payment_type": "cash"})
    assert r.status_code == 200, r.text
    return r


def _refund_movement(db, sale):
    ret = db.query(Sale).filter(Sale.original_sale_id == sale.id).one()
    m = db.query(StockMovement).filter(StockMovement.reference_type == "sale_refund",
                                       StockMovement.reference_id == ret.id).one()
    return ret, m


def test_revert_cash_partial_return_restores_everything_even_with_negative_stock(client, db, w):
    p = _product(db, w.ca)
    sale = _sale(db, w.ca, w.cashier, w.wh, p, qty=3)
    _partial(client, w, sale, 3)                       # to'liq miqdor qaytarildi -> sotuv "refunded"
    ret, m = _refund_movement(db, sale)
    db.expire_all()
    assert D(str(w.wallet.balance)) == D("97000") and sale.status == SaleStatus.refunded
    st = _stock(db, p, w.wh)
    st.quantity = D("-1")                              # qaytgan tovar keyin sotilgan, qoldiq minusda
    db.flush()

    r = client.login(w.admin).delete(f"/api/inventory/movements/{m.id}")
    assert r.status_code == 200, r.text
    db.expire_all()
    assert _stock(db, p, w.wh).quantity == D("-4")
    assert D(str(w.wallet.balance)) == D("100000")
    assert db.query(Transaction).filter(Transaction.reference_type == "sale_refund",
                                        Transaction.reference_id == ret.id).count() == 0
    back = db.query(KassaMovement).filter(KassaMovement.reference_type == "sale_refund_revert",
                                          KassaMovement.reference_id == ret.id).one()
    assert back.direction == "in" and back.amount == D("3000")
    assert sale.status == SaleStatus.completed and sale.items[0].returned_quantity == 0
    assert ret.status == SaleStatus.cancelled
    # takroriy bekor qilish qoldiqni ikkinchi marta kamaytirmaydi
    assert client.login(w.admin).delete(f"/api/inventory/movements/{m.id}").status_code == 400
    db.expire_all()
    assert _stock(db, p, w.wh).quantity == D("-4")


def test_revert_debt_partial_return_restores_debt_and_partial_status(client, db, w):
    cust = Customer(name="Qarzdor", company_id=w.ca.id, debt_balance=D("3000"), debt_balances={"UZS": 3000.0})
    db.add(cust)
    db.flush()
    p = _product(db, w.ca)
    sale = _sale(db, w.ca, w.cashier, w.wh, p, qty=3, paid=0, customer=cust)
    _partial(client, w, sale, 1)                       # 1000 qarzdan ayriladi, pul chiqmaydi
    db.expire_all()
    assert D(str(cust.debt_balance)) == D("2000") and D(str(w.wallet.balance)) == D("100000")
    ret, m = _refund_movement(db, sale)

    r = client.login(w.admin).delete(f"/api/inventory/movements/{m.id}")
    assert r.status_code == 200, r.text
    db.expire_all()
    assert D(str(cust.debt_balance)) == D("3000") and float(cust.debt_balances["UZS"]) == 3000.0
    assert D(str(sale.paid_amount)) == D("0") and sale.status == SaleStatus.completed
    assert D(str(w.wallet.balance)) == D("100000")


def test_revert_blocked_when_company_forbids_negative_stock(client, db, w):
    p = _product(db, w.ca)
    sale = _sale(db, w.ca, w.cashier, w.wh, p, qty=2)
    _partial(client, w, sale, 2)
    ret, m = _refund_movement(db, sale)
    w.ca.pos_allow_negative_stock = False
    st = _stock(db, p, w.wh)
    st.quantity = D("1")
    db.flush()
    r = client.login(w.admin).delete(f"/api/inventory/movements/{m.id}")
    assert r.status_code == 400
    db.expire_all()
    assert _stock(db, p, w.wh).quantity == D("1") and ret.status == SaleStatus.refunded
    assert D(str(w.wallet.balance)) == D("98000")


@pytest.mark.parametrize("allow_negative", [True, False])
def test_partial_return_works_when_stock_is_negative(client, db, w, allow_negative):
    """POS "Qaytarish" (web bilan bir xil /return-items): qoldiq minusda bo'lsa ham qaytarish xatosiz o'tadi."""
    w.ca.pos_allow_negative_stock = allow_negative
    p = _product(db, w.ca)
    sale = _sale(db, w.ca, w.cashier, w.wh, p, qty=3)
    st = _stock(db, p, w.wh)
    st.quantity = D("-5")
    db.flush()
    _partial(client, w, sale, 1)
    _partial(client, w, sale, 2)                       # qisman qaytarilgan sotuvdan yana qaytarish
    db.expire_all()
    assert _stock(db, p, w.wh).quantity == D("-2")
    assert sale.status == SaleStatus.refunded and D(str(w.wallet.balance)) == D("97000")
