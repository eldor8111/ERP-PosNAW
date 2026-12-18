"""Mobil ilova: mijozga qarz eslatmasi korxona mijoz boti orqali (POST /customers/{id}/debt-reminder).

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_debt_reminder.py -q -p no:cacheprovider
"""
from decimal import Decimal as D

import pytest

from app.models.customer import Customer
from app.models.user import UserRole


@pytest.fixture
def env(db, mk):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    c.tg_bot_token = '123:abc'
    cust = Customer(name='Bekzod <aka>', phone='+998901112233', company_id=c.id, debt_balance=D(150000),
                    debt_balances={'UZS': 150000, 'USD': 12.5}, tg_chat_id='555')
    nodebt = Customer(name='Toza', phone='+998901112244', company_id=c.id, tg_chat_id='556')
    nobot = Customer(name='Botsiz', phone='+998901112255', company_id=c.id, debt_balance=D(1000), debt_balances={'UZS': 1000})
    db.add_all([cust, nodebt, nobot])
    db.commit()
    return dict(c=c, admin=admin, cashier=cashier, cust=cust, nodebt=nodebt, nobot=nobot, db=db)


@pytest.fixture
def sent(monkeypatch):
    calls = []

    async def fake(token, chat_id, text, **kw):
        calls.append((token, chat_id, text))
        return True

    monkeypatch.setattr('app.services.scheduler.send_tg_msg_async', fake)
    return calls


def test_reminder_sent_with_all_currencies(env, client, sent):
    cl = client.login(env['cashier'])
    r = cl.post(f"/api/customers/{env['cust'].id}/debt-reminder")
    assert r.status_code == 200, r.text
    assert len(sent) == 1
    token, chat, text = sent[0]
    assert (token, chat) == ('123:abc', '555')
    assert "150 000 so'm" in text and '12.50 USD' in text
    assert 'Bekzod &lt;aka&gt;' in text  # HTML escape


def test_reminder_errors(env, client, sent):
    cl = client.login(env['admin'])
    assert cl.post(f"/api/customers/{env['nodebt'].id}/debt-reminder").status_code == 400
    r = cl.post(f"/api/customers/{env['nobot'].id}/debt-reminder")
    assert r.status_code == 400 and 'ulanmagan' in r.json()['detail']
    env['c'].tg_bot_token = None
    env['db'].commit()
    r = cl.post(f"/api/customers/{env['cust'].id}/debt-reminder")
    assert r.status_code == 400 and 'bot' in r.json()['detail']
    assert sent == []


def test_reminder_other_company_404(env, client, mk, sent):
    c2, b2, wh2, admin2 = mk.tenant(UserRole.admin)
    cl = client.login(admin2)
    assert cl.post(f"/api/customers/{env['cust'].id}/debt-reminder").status_code == 404
