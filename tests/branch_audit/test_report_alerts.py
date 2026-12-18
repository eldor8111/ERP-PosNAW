"""Rahbar ogohlantirishlari (GET /reports/alerts): katta qaytarish, katta chek chegirmasi, smena kassa farqi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_report_alerts.py -q -p no:cacheprovider
"""
from datetime import datetime, timedelta, timezone
from decimal import Decimal as D

from app.models.sale import Sale, SaleStatus, PaymentType
from app.models.shift import Shift
from app.models.user import UserRole


def _sale(db, c, user, number, total, disc=0, status=SaleStatus.completed, ago=1, rate=1):
    s = Sale(number=number, cashier_id=user.id, company_id=c.id, total_amount=D(total), discount_amount=D(disc),
             paid_amount=D(total), payment_type=PaymentType.cash, status=status, exchange_rate=D(rate),
             created_at=datetime.now(timezone.utc) - timedelta(hours=ago))
    db.add(s)
    return s


def test_alerts_thresholds_and_scope(db, mk, client):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    _sale(db, c, cashier, 'RAL-1', 500000, status=SaleStatus.refunded)          # katta qaytarish
    _sale(db, c, cashier, 'RAL-2', 100000, status=SaleStatus.refunded)          # kichik qaytarish
    _sale(db, c, cashier, 'SAL-1', 80000, disc=20000)                           # 20% chegirma
    _sale(db, c, cashier, 'SAL-2', 95000, disc=5000)                            # 5% chegirma
    _sale(db, c, cashier, 'SAL-3', 10, disc=5, rate=12500)                      # USD: 33% chegirma, 62 500 so'm
    _sale(db, c, cashier, 'RAL-OLD', 900000, status=SaleStatus.refunded, ago=48)  # 24 soatdan eski
    db.add(Shift(cashier_id=cashier.id, company_id=c.id, branch_id=b.id, status='closed', opening_cash=D(0),
                 closed_at=datetime.now(timezone.utc) - timedelta(minutes=30), cash_difference=D(-70000)))
    db.add(Shift(cashier_id=cashier.id, company_id=c.id, branch_id=b.id, status='closed', opening_cash=D(0),
                 closed_at=datetime.now(timezone.utc) - timedelta(minutes=20), cash_difference=D(-1000)))
    # boshqa korxona hodisasi ko'rinmaydi
    c2, b2, wh2, admin2 = mk.tenant(UserRole.admin)
    _sale(db, c2, admin2, 'RAL-X', 9000000, status=SaleStatus.refunded)
    db.commit()

    r = client.login(admin).get('/api/reports/alerts')
    assert r.status_code == 200, r.text
    got = {(e['kind'], e['number'] or 'shift'): e for e in r.json()}
    assert set(got) == {('return', 'RAL-1'), ('discount', 'SAL-1'), ('discount', 'SAL-3'), ('cash_diff', 'shift')}
    assert got[('return', 'RAL-1')]['amount'] == 500000
    assert got[('discount', 'SAL-1')]['pct'] == 20.0
    assert got[('discount', 'SAL-3')]['amount'] == 62500
    assert got[('cash_diff', 'shift')]['amount'] == -70000
    assert got[('return', 'RAL-1')]['user_name'] == cashier.name

    # chegaralar so'rovdan
    r = client.login(admin).get('/api/reports/alerts', params={'return_min': 50000, 'discount_pct': 50, 'cash_diff': 500})
    kinds = sorted((e['kind'], e['number'] or 'shift') for e in r.json())
    assert kinds == [('cash_diff', 'shift'), ('cash_diff', 'shift'), ('return', 'RAL-1'), ('return', 'RAL-2')]

    # kassir ko'ra olmaydi
    assert client.login(cashier).get('/api/reports/alerts').status_code == 403
