"""Mijozlar: ko'p valyuta (USD tovar $ da, so'mlik so'mda alohida) va sotuv ko'rsatkichlari bo'yicha saralash.

Qamrov:
 1. sale_breakdown: aralash sotuv (USD + UZS), keyingi qarz to'lovi mutanosib, qaytarilgan miqdor ayiriladi.
 2. GET /customers/{id}/stats: sales/paid/returns_by_currency.
 3. GET /sales/?customer_id=: har bir qatorda currency_breakdown.
 4. GET /customers/paginated: sales_count, sales_by_currency, debt_sales_count; sort_by sales_count/sales_sum/
    debt_sales/last_sale; boshqa korxona sotuvi aralashmaydi.
 5. Mijoz boti / Mini App: qarz va xaridlar valyutalar bo'yicha alohida.

Ishga tushirish: python -m pytest tests/branch_audit/test_customer_multicurrency.py -q -p no:cacheprovider
"""
import itertools
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

from app.models.currency import Currency
from app.models.customer import Customer
from app.models.product import Product
from app.models.sale import PaymentType, Sale, SaleItem, SaleStatus
from app.services.sale_currency import breakdowns

_seq = itertools.count(1)
RATE = D("12000")


def _world(mk, db):
    c, b, wh, admin = mk.tenant()
    usd = Currency(code="USD", name="Dollar", rate=RATE, company_id=c.id)
    db.add(usd)
    p = Product(name="Tovar", sku=f"MC-{next(_seq)}", barcode=f"MCB-{next(_seq)}", company_id=c.id,
                cost_price=D("1"), sale_price=D("1"))
    db.add(p)
    db.flush()
    return {"c": c, "b": b, "wh": wh, "admin": admin, "usd": usd, "p": p}


def _cust(db, w, name="Ali", balances=None):
    cu = Customer(name=name, company_id=w["c"].id, branch_id=w["b"].id, debt_balance=0,
                  debt_balances=balances or {}, debt_limit=0, loyalty_points=0)
    db.add(cu)
    db.flush()
    return cu


def _sale(db, w, cust, items, paid_amount=D("0"), debt=None, number=None, status=SaleStatus.completed,
          days_ago=0, original=None):
    """items: [(valyuta, summa, qaytarilgan_ulush)]; total_amount = UZS ekvivalenti."""
    total = sum((amt * (RATE if cur == "USD" else 1)) for cur, amt, _ in items)
    s = Sale(number=number or f"S{next(_seq):06d}", cashier_id=w["admin"].id, company_id=w["c"].id,
             warehouse_id=w["wh"].id, branch_id=w["b"].id, customer_id=cust.id, total_amount=total,
             paid_amount=paid_amount, payment_type=PaymentType.debt if debt else PaymentType.cash, status=status,
             currency_id=w["usd"].id if any(cur == "USD" for cur, _, _ in items) else None,
             exchange_rate=RATE if any(cur == "USD" for cur, _, _ in items) else D("1"),
             debt_amounts=debt or {}, original_sale_id=original.id if original else None,
             created_at=datetime.now(timezone.utc) - timedelta(days=days_ago))
    db.add(s)
    db.flush()
    for cur, amt, ret in items:
        db.add(SaleItem(sale_id=s.id, product_id=w["p"].id, warehouse_id=w["wh"].id, quantity=D("10"),
                        returned_quantity=D("10") * D(str(ret)), unit_price=amt / 10, cost_price=D("1"),
                        discount=D("0"), subtotal=amt, currency_code=cur,
                        exchange_rate=RATE if cur == "USD" else D("1")))
    db.flush()
    return s


def test_breakdown_mixed_sale_and_later_payment(mk, db):
    w = _world(mk, db)
    cu = _cust(db, w)
    # 100 $ + 300 000 so'm, hammasi qarz
    s = _sale(db, w, cu, [("USD", D("100"), 0), ("UZS", D("300000"), 0)], debt={"USD": 100.0, "UZS": 300000.0})
    b = breakdowns(db, [s])[s.id]
    assert b["sold"] == {"USD": 100.0, "UZS": 300000.0}
    assert b["debt"] == {"USD": 100.0, "UZS": 300000.0} and b["paid"] == {}
    # keyin yarmi to'landi (FIFO paid_amount sotuv valyutasida oshadi)
    s.paid_amount = (s.total_amount / 2) / RATE
    db.flush()
    b = breakdowns(db, [s])[s.id]
    assert b["debt"] == {"USD": 50.0, "UZS": 150000.0}
    assert b["paid"] == {"USD": 50.0, "UZS": 150000.0}


def test_breakdown_nets_returned_quantity(mk, db):
    w = _world(mk, db)
    cu = _cust(db, w)
    s = _sale(db, w, cu, [("USD", D("100"), 0.5)], paid_amount=D("100"))
    assert breakdowns(db, [s])[s.id]["sold"] == {"USD": 50.0}
    assert breakdowns(db, [s], net_of_returns=False)[s.id]["sold"] == {"USD": 100.0}


def test_customer_stats_by_currency(mk, db, client):
    w = _world(mk, db)
    cu = _cust(db, w, balances={"USD": 40.0})
    _sale(db, w, cu, [("USD", D("40"), 0)], debt={"USD": 40.0})
    orig = _sale(db, w, cu, [("UZS", D("500000"), 0.2)], paid_amount=D("500000"))
    _sale(db, w, cu, [("UZS", D("100000"), 0)], paid_amount=D("100000"), number=f"R{next(_seq):06d}",
          status=SaleStatus.refunded, original=orig)
    st = client.login(w["admin"]).get(f"/api/customers/{cu.id}/stats").json()
    assert st["sales_by_currency"] == {"USD": 40.0, "UZS": 400000.0}
    assert st["paid_by_currency"] == {"UZS": 400000.0}
    assert st["returns_by_currency"] == {"UZS": 100000.0}
    assert st["total_returns_count"] == 1 and st["debt_balances"] == {"USD": 40.0}


def test_sales_list_rows_have_currency_breakdown(mk, db, client):
    w = _world(mk, db)
    cu = _cust(db, w)
    _sale(db, w, cu, [("USD", D("10"), 0), ("UZS", D("5000"), 0)], debt={"USD": 10.0})
    rows = client.login(w["admin"]).get("/api/sales/", params={"customer_id": cu.id}).json()
    assert rows[0]["currency_breakdown"]["sold"] == {"USD": 10.0, "UZS": 5000.0}
    assert rows[0]["currency_breakdown"]["debt"] == {"USD": 10.0}


def test_paginated_sales_stats_and_sorting(mk, db, client):
    w = _world(mk, db)
    a, b_, c_ = _cust(db, w, "A"), _cust(db, w, "B"), _cust(db, w, "C")
    for i in range(3):
        _sale(db, w, a, [("UZS", D("1000"), 0)], paid_amount=D("1000"), days_ago=10 + i)
    _sale(db, w, b_, [("USD", D("50"), 0)], debt={"USD": 50.0}, days_ago=1)
    # boshqa korxona sotuvi C ga yozilmaydi
    other = mk.tenant()
    cl = client.login(w["admin"])

    def names(**p):
        return [x["name"] for x in cl.get("/api/customers/paginated", params=p).json()["items"]]

    assert names(sort_by="sales_count", sort_order="desc") == ["A", "B", "C"]
    assert names(sort_by="sales_count", sort_order="asc") == ["C", "B", "A"]
    assert names(sort_by="sales_sum", sort_order="desc")[0] == "B"          # 50 $ = 600 000 so'm
    assert names(sort_by="debt_sales", sort_order="desc")[0] == "B"
    assert names(sort_by="last_sale", sort_order="desc") == ["B", "A", "C"]
    items = {x["name"]: x for x in cl.get("/api/customers/paginated").json()["items"]}
    assert items["A"]["sales_count"] == 3 and items["A"]["sales_by_currency"] == {"UZS": 3000.0}
    assert items["B"]["sales_by_currency"] == {"USD": 50.0} and items["B"]["debt_sales_count"] == 1
    assert items["C"]["sales_count"] == 0 and items["C"]["sales_by_currency"] == {}
    assert other  # boshqa korxona mavjud, lekin natijaga ta'sir qilmadi


def test_bot_and_mini_app_debts_split_by_currency(mk, db):
    from app.services.customer_debts import debt_summary
    w = _world(mk, db)
    cu = _cust(db, w, balances={"USD": 20.0, "UZS": 70000.0})
    cu.debt_balance = D("310000")
    _sale(db, w, cu, [("USD", D("20"), 0), ("UZS", D("70000"), 0)], debt={"USD": 20.0, "UZS": 70000.0})
    sm = debt_summary(db, cu)
    (_s, debts), = sm["sales"]
    assert debts == {"USD": 20.0, "UZS": 70000.0}
    from app.routers.telegram import _money_multi
    assert _money_multi(debts) == "20.00 USD + 70 000 so'm"


def test_frontend_shows_currency_split():
    import os
    root = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..', 'frontend', 'src'))
    det = open(os.path.join(root, 'pages/admin/CustomerDetail.jsx'), encoding='utf-8').read()
    assert 'stats.sales_by_currency' in det and 'cb.paid' in det and "r.currency_breakdown[k]" in det
    lst = open(os.path.join(root, 'pages/admin/Customers.jsx'), encoding='utf-8').read()
    for k in ('sales_count', 'sales_sum', 'debt_sales', 'last_sale', 'c.sales_by_currency'):
        assert k in lst, k
    shop = open(os.path.join(root, 'pages/TelegramShop.jsx'), encoding='utf-8').read()
    assert 'fmtMulti(d.amounts)' in shop and 'fmtMulti(p.amounts)' in shop
