"""Mijoz sotuvlari: qarzga sotilganlar filtri (GET /api/sales/?credit=sold|unpaid)."""
import itertools
from decimal import Decimal as D

from app.models.sale import PaymentType, Sale, SaleStatus

_seq = itertools.count(1)


def _sale(db, w, total, paid, ptype=PaymentType.cash, debt=None, status=SaleStatus.completed, rate=1):
    c, b, wh, u = w
    s = Sale(number=f"SCF-{next(_seq)}", cashier_id=u.id, company_id=c.id, warehouse_id=wh.id, branch_id=b.id,
             total_amount=D(total), paid_amount=D(paid), payment_type=ptype, debt_amounts=debt, status=status,
             exchange_rate=D(rate))
    db.add(s)
    db.flush()
    return s.number


def test_credit_filter(client, db, mk):
    w = mk.tenant()
    _sale(db, w, 100, 100)                                                     # oddiy naqd
    _sale(db, w, 100, 100, debt={})
    _sale(db, w, 100, 100, debt={"UZS": 0.0})                                  # qarz nol
    _sale(db, w, 120000, 10, debt={}, rate=12000)                              # USD sotuv, to'liq to'langan
    _sale(db, w, 100, 0, PaymentType.debt, {"UZS": 100.0}, SaleStatus.refunded)  # qaytarilgan
    closed = _sale(db, w, 100, 100, PaymentType.debt, {"UZS": 100.0})          # qarzga, keyin to'langan
    old_debt = _sale(db, w, 100, 100, PaymentType.debt)                        # eski: debt_amounts yozilmagan
    part = _sale(db, w, 160, 160, debt={"UZS": 50.0})                          # naqd, bir qismi qarzga
    open_ = _sale(db, w, 100, 40, debt={"UZS": 60.0})                          # hali yopilmagan
    api = client.login(w[3])

    def get(credit):
        r = api.get("/api/sales/", params={"credit": credit})
        assert r.status_code == 200, r.text
        assert r.headers["X-Total-Count"] == str(len(r.json()))
        return {s["number"] for s in r.json()}

    assert get("sold") == {closed, old_debt, part, open_}
    assert get("unpaid") == {open_}
    assert len(api.get("/api/sales/").json()) == 9
    assert api.get("/api/sales/", params={"credit": "x"}).status_code == 422
