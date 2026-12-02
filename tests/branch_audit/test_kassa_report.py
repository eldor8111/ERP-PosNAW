"""Admin botga kassa ochilishi va yopilishi bo'yicha to'liq hisobot (qo'lda va smena bilan).

Ishga tushirish: python -m pytest tests/branch_audit/test_kassa_report.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

import pytest

from app.admin_tg_bot import kassa_report
from app.models.moliya import KassaMovement, KassaSession, Wallet
from app.models.user import UserRole


@pytest.fixture
def sent(monkeypatch):
    calls = []
    monkeypatch.setattr(kassa_report, "trigger_kassa_report", lambda kind, sid, db: calls.append((kind, sid)))
    return calls


def _wallet(db, c, b, name="Asosiy kassa"):
    w = Wallet(name=name, type="cash", balance=Decimal(0), company_id=c.id, branch_id=b.id, is_active=True, is_open=False)
    db.add(w)
    db.flush()
    return w


def _mv(db, w, sid, direction, ref, amount, ptype="cash"):
    db.add(KassaMovement(wallet_id=w.id, company_id=w.company_id, session_id=sid, direction=direction,
                         payment_type=ptype, amount=Decimal(amount), currency="UZS", reference_type=ref,
                         description="test"))
    db.flush()


def test_manual_open_and_close_full_report(client, db, mk, sent):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    w = _wallet(db, c, b, "Oziq ovqat kassa")
    r = client.login(admin).post(f"/api/kassa/{w.id}/open", json={"opening_balance": 50000})
    assert r.status_code == 200, r.text
    sid = r.json()["session_id"]
    assert sent == [("open", sid)]

    _, _, text = kassa_report.build_open_text(db, sid)
    assert "Kassa ochildi" in text and "Oziq ovqat kassa" in text and "qo'lda" in text
    assert "Boshlang'ich naqd (kiritildi): <b>50 000 so'm</b>" in text
    assert "Naqd: <b>50 000 so'm</b>" in text            # kassadagi qoldiq

    _mv(db, w, sid, "in", "sale", 100000)
    _mv(db, w, sid, "in", "sale", 20000)
    _mv(db, w, sid, "in", "sale", 30000, ptype="uzcard")
    _mv(db, w, sid, "out", "expense", 20000)
    r = client.login(admin).post(f"/api/kassa/{w.id}/close",
                                 json={"actual_amounts": {"cash": {"UZS": 140000}, "uzcard": {"UZS": 30000}},
                                       "note": "kechki yopilish"})
    assert r.status_code == 200, r.text
    assert sent[-1] == ("close", sid)

    _, _, text = kassa_report.build_close_text(db, sid)
    assert "Kassa yopildi" in text and "Oziq ovqat kassa" in text
    assert "Sotuv (Naqd): <b>120 000 so'm</b>, 2 ta" in text
    assert "Sotuv (Uzcard): <b>30 000 so'm</b>" in text
    assert "Xarajat (Naqd): <b>20 000 so'm</b>" in text
    assert "Jami kirim: <b>200 000 so'm</b>, jami chiqim: <b>20 000 so'm</b>" in text   # 50 000 boshlang'ich ham kirim
    assert "Hisoblangan qoldiq" in text and "Naqd: <b>150 000 so'm</b>" in text
    assert "Sanab topshirildi" in text and "Naqd: <b>140 000 so'm</b>" in text
    assert "Naqd: <b>kamomad 10 000 so'm</b>" in text
    assert "Yopilgandan keyingi qoldiq" in text and "kechki yopilish" in text
    assert "Inkassatsiya" not in text                     # yopilishning o'z yozuvlari harakatlarda emas

    # Keyingi ochilishda oldingi yopilish (sanalgan pul va kamomad) ko'rinadi
    r = client.login(admin).post(f"/api/kassa/{w.id}/open", json={})
    sid2 = r.json()["session_id"]
    _, _, text = kassa_report.build_open_text(db, sid2)
    assert "Oldingi yopilish" in text and "kamomad 10 000 so'm" in text


def test_shift_open_and_close_send_reports(client, db, mk, sent):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    w = _wallet(db, c, b)
    r = client.login(cashier).post("/api/shifts/open", json={"opening_cash": 0})
    assert r.status_code == 201, r.text
    assert "session_id" not in (r.json()["kassa"] or {})
    sid = db.query(KassaSession.id).filter_by(wallet_id=w.id, status="open").scalar()
    assert sent == [("open", sid)]
    _, _, text = kassa_report.build_open_text(db, sid)
    shift_id = r.json()["id"]
    assert f"smena #{shift_id} bilan avtomatik" in text

    r = client.login(cashier).post("/api/shifts/close", json={"closing_cash": 0, "close_kassa": True})
    assert r.status_code == 200, r.text
    assert "session_id" not in r.json()["kassa"]
    assert sent[-1] == ("close", sid)
    _, _, text = kassa_report.build_close_text(db, sid)
    assert f"Smena #{shift_id} bilan birga yopildi" in text
    assert f"Smena #{shift_id} (" in text and "Sanalgan naqd: 0 so'm" in text


def test_shift_close_without_kassa_sends_nothing(client, db, mk, sent):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    _wallet(db, c, b)
    client.login(cashier).post("/api/shifts/open", json={"opening_cash": 0})
    sent.clear()
    r = client.login(cashier).post("/api/shifts/close", json={"closing_cash": 0})
    assert r.status_code == 200, r.text
    assert sent == []


def test_local_time_not_shifted():
    from datetime import datetime
    assert kassa_report._when(datetime(2026, 12, 2, 19, 15)) == "02.12.2026 19:15"   # bazadagi Toshkent vaqti
    assert kassa_report._duration(datetime(2026, 12, 2, 8, 0), datetime(2026, 12, 2, 18, 30)) == "10 soat 30 daqiqa"


def _bot_and_admin(db, c, admin, finance=True):
    from app.admin_tg_bot.models import CompanyBot
    db.add(CompanyBot(company_id=c.id, bot_token="tok-kassa:xxxxxxxxxx", bot_type="admin", is_active=True,
                      notify_instant_finance=finance))
    admin.tg_chat_id = "555001"
    db.flush()


@pytest.mark.parametrize("finance_on", [True, False])
def test_report_goes_to_leader_chat_only_when_finance_enabled(client, db, mk, monkeypatch, finance_on):
    from app.admin_tg_bot import notifications
    got = []

    async def fake_send(token, chat_ids, text, reply_markup=None):
        got.append((token, list(chat_ids), text))
    monkeypatch.setattr(notifications, "send_prepared", fake_send)
    c, b, wh, admin = mk.tenant(UserRole.admin)
    _bot_and_admin(db, c, admin, finance=finance_on)
    w = _wallet(db, c, b, "Bot kassasi")
    r = client.login(admin).post(f"/api/kassa/{w.id}/open", json={"opening_balance": 1000})
    assert r.status_code == 200, r.text
    import time
    for _ in range(50):                      # fon oqimi (bazaga tegmaydi)
        if got or not finance_on:
            break
        time.sleep(0.02)
    if finance_on:
        assert len(got) == 1 and got[0][1] == ["555001"] and "Kassa ochildi" in got[0][2] and "Bot kassasi" in got[0][2]
    else:
        assert got == []


def test_bot_times_show_tashkent_db_time_as_is():
    """Bazadagi vaqtsiz qiymat Toshkent vaqti: sotuv xabari va PDF unga yana 5 soat qo'shmaydi."""
    from datetime import datetime
    from app.admin_tg_bot import report_pdf
    assert report_pdf._local(datetime(2026, 12, 2, 19, 15)).strftime("%H:%M") == "19:15"
