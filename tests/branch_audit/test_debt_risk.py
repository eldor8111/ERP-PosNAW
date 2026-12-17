"""Qarz toifalari: yashil (7 kungacha), sariq (8-30 kun), qizil (30 kundan ortiq) — qarz yoshi bo'yicha.

- qarz yoshi: ochiq qarzli sotuvlar yangisidan eskisiga joriy qarz yopilguncha (eskidan qolib ketgan sotuv kirmaydi);
- sotuvlar qoplamasa — jurnaldagi eng eski qarz yozuvi yoki mijoz qo'shilgan kun;
- min_amount dan kichik qarz toifalanmaydi; ro'yxat API va filtr; sozlamani faqat rahbar o'zgartiradi;
- scheduler: qizil mijozga mijoz botidan eslatma N kunda bir marta.
"""
import asyncio
import itertools
from datetime import datetime, timedelta
from decimal import Decimal as D

import pytest

from app.models.customer import Customer
from app.models.sale import PaymentType, Sale, SaleStatus
from app.models.user import UserRole
from app.services import debt_risk
from app.utils.report_utils import local_today
from tests.branch_audit.test_T2_10 import sch  # noqa: F401  (scheduler sessiyasi test ulanishida)

_seq = itertools.count(1)


def _ago(days):
    return datetime.combine(local_today() - timedelta(days=days), datetime.min.time()) + timedelta(hours=12)


def _cust(db, c, debt, days_old=0, **kw):
    cu = Customer(name=f"Mijoz {next(_seq)}", company_id=c.id, debt_balance=D(debt),
                  debt_balances={"UZS": float(debt)}, created_at=_ago(days_old), **kw)
    db.add(cu)
    db.flush()
    return cu


def _sale(db, c, wh, user, cu, total, paid, days):
    s = Sale(number=f"DR{next(_seq):05d}", cashier_id=user.id, company_id=c.id, warehouse_id=wh.id,
             customer_id=cu.id, total_amount=D(total), paid_amount=D(paid), paid_cash=D(paid),
             payment_type=PaymentType.debt, status=SaleStatus.completed, exchange_rate=D("1"),
             created_at=_ago(days))
    db.add(s)
    db.flush()
    return s


def test_age_from_newest_unpaid_sales(db, mk):
    c, b, wh, u = mk.tenant()
    green = _cust(db, c, 7000)
    _sale(db, c, wh, u, green, 5000, 0, 40)      # eskidan qolib ketgan (to'lov yozilmagan) — hisobga kirmaydi
    _sale(db, c, wh, u, green, 7000, 0, 3)       # joriy qarzni shu yopadi
    yellow = _cust(db, c, 8000)
    _sale(db, c, wh, u, yellow, 4000, 0, 20)
    _sale(db, c, wh, u, yellow, 4000, 0, 3)
    red = _cust(db, c, 9000, days_old=45)        # sotuvsiz (boshlang'ich qarz) — mijoz qo'shilgan kun
    edge = _cust(db, c, 1000)
    _sale(db, c, wh, u, edge, 1000, 0, 7)        # 7 kun — hali yashil
    res = debt_risk.classify(db, c.id, [green, yellow, red, edge])
    assert res[green.id][:2] == ("green", 3)
    assert res[yellow.id][:2] == ("yellow", 20)
    assert res[red.id][:2] == ("red", 45)
    assert res[edge.id][:2] == ("green", 7)


def test_min_amount_and_custom_days(db, mk):
    c, b, wh, u = mk.tenant()
    small = _cust(db, c, 50000, days_old=60)
    big = _cust(db, c, 500000)
    _sale(db, c, wh, u, big, 500000, 0, 12)
    debt_risk.save_settings(db, c.id, {"min_amount": 100000, "yellow_days": 10, "red_days": 11})
    res = debt_risk.classify(db, c.id, [small, big])
    assert small.id not in res and res[big.id][:2] == ("red", 12)


def test_api_list_filter_and_settings(client, db, mk):
    c, b, wh, u = mk.tenant()
    red = _cust(db, c, 9000, days_old=45)
    green = _cust(db, c, 1000)
    _sale(db, c, wh, u, green, 1000, 0, 1)
    nodebt = _cust(db, c, 0)
    cl = client.login(u)
    rows = {r["id"]: r for r in cl.get("/api/customers/paginated").json()["items"]}
    assert (rows[red.id]["debt_risk"], rows[red.id]["debt_days"]) == ("red", 45)
    assert rows[green.id]["debt_risk"] == "green" and rows[nodebt.id]["debt_risk"] is None
    only_red = cl.get("/api/customers/paginated", params={"debt_risk": "red"}).json()
    assert [r["id"] for r in only_red["items"]] == [red.id] and only_red["total"] == 1
    plain = {r["id"]: r for r in cl.get("/api/customers").json()}
    assert plain[red.id]["debt_risk"] == "red"
    summ = cl.get("/api/customers/debt-risk/summary").json()
    assert summ["red"]["count"] == 1 and summ["green"]["count"] == 1 and summ["yellow"]["count"] == 0
    assert cl.get("/api/customers/debt-risk/settings").json()["red_days"] == 30
    assert cl.put("/api/customers/debt-risk/settings", json={"yellow_days": 30, "red_days": 20}).status_code == 400
    r = cl.put("/api/customers/debt-risk/settings", json={"min_amount": 5000, "notify_customer": True})
    assert r.status_code == 200 and r.json()["min_amount"] == 5000 and r.json()["notify_customer"] is True
    rows = {r["id"]: r for r in cl.get("/api/customers/paginated").json()["items"]}
    assert rows[green.id]["debt_risk"] is None          # 1 000 < 5 000 — toifalanmaydi
    c2, b2, wh2, cashier = mk.tenant(UserRole.cashier)
    assert client.login(cashier).put("/api/customers/debt-risk/settings", json={"red_days": 40}).status_code == 403


def test_customer_reminder_once_per_period(db, mk, sch, monkeypatch):  # noqa: F811
    c, b, wh, u = mk.tenant()
    c.tg_bot_token = "1:cust-bot"
    red = _cust(db, c, 9000, days_old=45, tg_chat_id="5001")
    _cust(db, c, 9000, days_old=45)                          # botga ulanmagan — xabar yo'q
    debt_risk.save_settings(db, c.id, {"notify_admin": False, "notify_customer": True, "customer_every_days": 7})
    db.flush()
    sent = []

    async def fake_send(token, chat_id, text, *a, **k):
        sent.append((token, chat_id, text))
        return True

    monkeypatch.setattr(sch, "send_tg_msg_async", fake_send)
    asyncio.run(sch.notify_debt_risk())
    asyncio.run(sch.notify_debt_risk())                      # shu kuni qayta — yuborilmaydi
    assert len(sent) == 1 and sent[0][1] == "5001" and "qizil" in sent[0][2] and "9 000 so'm" in sent[0][2]
    monkeypatch.setattr(sch, "local_today", lambda: local_today() + timedelta(days=3))
    asyncio.run(sch.notify_debt_risk())                      # 3 kundan keyin — hali 7 kun o'tmagan
    assert len(sent) == 1
    monkeypatch.setattr(sch, "local_today", lambda: local_today() + timedelta(days=7))
    asyncio.run(sch.notify_debt_risk())
    assert len(sent) == 2
    assert red.id
