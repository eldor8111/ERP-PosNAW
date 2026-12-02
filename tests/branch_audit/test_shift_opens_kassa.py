"""Smena ochilganda kassa ham ochiladi: xodimga biriktirilgan kassa, bo'lmasa filialning asosiy (naqd) kassasi;
javobda qaysi kassa ochilgani haqida xabar. Allaqachon ochiq kassa qayta ochilmaydi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_shift_opens_kassa.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

from app.models.moliya import KassaSession, Wallet
from app.models.user import UserRole, UserWallet


def _wallet(db, c, b, name, type_="cash", is_open=False, personal=False):
    w = Wallet(name=name, type=type_, balance=Decimal(0), company_id=c.id, branch_id=b.id if b else None,
               is_active=True, is_open=is_open, is_personal=personal)
    db.add(w)
    db.flush()
    return w


def _open(client, user, **body):
    r = client.login(user).post("/api/shifts/open", json={"opening_cash": 0, **body})
    assert r.status_code == 201, r.text
    return r.json()


def test_assigned_kassa_is_opened_with_shift(client, db, mk):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    _wallet(db, c, b, "Asosiy kassa")
    mine = _wallet(db, c, b, "Kassa 2")
    db.add(UserWallet(user_id=cashier.id, wallet_id=mine.id, is_default=True))
    db.flush()
    res = _open(client, cashier)
    assert res["kassa"] == {"id": mine.id, "name": "Kassa 2", "opened_now": True, "assigned": True, "reason": "assigned"}
    assert res["kassa_message"] == 'Smena ochildi. Sizga biriktirilgan kassa "Kassa 2" ham ochildi.'
    assert res["wallet_id"] == mine.id
    db.expire_all()
    assert db.get(Wallet, mine.id).is_open is True
    assert db.query(KassaSession).filter_by(wallet_id=mine.id, status="open").count() == 1


def test_unassigned_cashier_opens_main_cash_kassa(client, db, mk):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    _wallet(db, c, b, "Terminal", type_="card")          # id kichik, lekin naqd emas
    main = _wallet(db, c, b, "Asosiy kassa")
    _wallet(db, c, b, "Qo'l kassasi", personal=True)
    res = _open(client, cashier)
    assert res["kassa"]["id"] == main.id and res["kassa"]["reason"] == "main" and res["kassa"]["opened_now"]
    assert res["kassa_message"] == 'Smena ochildi. Asosiy kassa "Asosiy kassa" ham ochildi.'
    db.expire_all()
    assert db.get(Wallet, main.id).is_open is True


def test_already_open_kassa_not_reopened(client, db, mk):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    main = _wallet(db, c, b, "Asosiy kassa", is_open=True)
    db.add(KassaSession(wallet_id=main.id, company_id=c.id, branch_id=b.id, opening_balance=0, status="open"))
    db.flush()
    res = _open(client, cashier)
    assert res["kassa"]["opened_now"] is False
    assert "allaqachon ochiq" in res["kassa_message"]
    assert db.query(KassaSession).filter_by(wallet_id=main.id).count() == 1


def test_no_wallets_shift_still_opens(client, db, mk):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    res = _open(client, cashier)
    assert res["kassa"] is None and res["kassa_message"] is None


def _close(client, user, **body):
    r = client.login(user).post("/api/shifts/close", json={"closing_cash": 0, **body})
    assert r.status_code == 200, r.text
    return r.json()


def test_close_shift_closes_kassa_only_when_asked(client, db, mk):
    c, b, wh, admin = mk.tenant()
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    main = _wallet(db, c, b, "Asosiy kassa")
    _open(client, cashier)
    res = _close(client, cashier)                                   # so'ralmadi: kassa ochiq qoladi
    assert res["kassa"] is None and res["kassa_message"] is None
    db.expire_all()
    assert db.get(Wallet, main.id).is_open is True
    _open(client, cashier)
    res = _close(client, cashier, close_kassa=True)
    assert res["kassa"]["closed_now"] is True
    assert res["kassa_message"] == 'Smena yopildi. Kassa "Asosiy kassa" ham yopildi.'
    db.expire_all()
    assert db.get(Wallet, main.id).is_open is False
    s = db.query(KassaSession).filter_by(wallet_id=main.id).order_by(KassaSession.id.desc()).first()
    assert s.status == "closed" and s.closing_summary["source"] == "shift"


def test_kassa_stays_open_when_other_cashier_shift_open(client, db, mk):
    c, b, wh, admin = mk.tenant()
    a1 = mk.user(c, role=UserRole.cashier, branch=b)
    a2 = mk.user(c, role=UserRole.cashier, branch=b)
    main = _wallet(db, c, b, "Asosiy kassa")
    _open(client, a1)
    _open(client, a2)                                                # ikkalasi bitta asosiy kassada
    res = _close(client, a1, close_kassa=True)
    assert res["kassa"]["closed_now"] is False and res["kassa"]["reason"] == "other_shifts"
    assert "boshqa xodimning smenasi ochiq" in res["kassa_message"]
    db.expire_all()
    assert db.get(Wallet, main.id).is_open is True
