"""E-code AI: rahbar buyrug'i bilan qo'shimcha amallar (tasdiqdan keyin bajariladi): mijoz qo'shish/tahrirlash,
narx o'zgartirish, ta'minotchi qo'shish va unga to'lov, kassadan xarajat.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_ai_actions_more.py -q -p no:cacheprovider -p no:xdist
"""
from decimal import Decimal

from app.models.customer import Customer
from app.models.moliya import Expense, ExpenseCategory
from app.models.supplier import Supplier
from app.models.user import UserRole
from tests.branch_audit.test_ai_assistant import (  # noqa: F401 (fixture)
    _chat, _events, _grant, _product, fake, reply_text, reply_tool,
)
from tests.branch_audit.test_T0_29 import _wallet


def _card(client, u, fake, tool, args, text="buyruq"):
    fake(reply_tool(tool, args), reply_text("Tasdiqlang."))
    ev = _events(_chat(client, u, text))
    cards = [e["action"] for e in ev if e["type"] == "action"]
    assert cards and cards[0]["type"] == "confirm", ev
    return cards[0]


def _confirm(client, u, card):
    r = client.login(u).post(f"/api/ai/assistant/actions/{card['confirmation_id']}/confirm")
    assert r.status_code == 200, r.text
    return r.json()


def test_add_customer_then_update(db, mk, client, fake):
    c, b, w, u = mk.tenant()
    _grant(db, c)
    card = _card(client, u, fake, "add_customer", {"name": "Javohir", "phone": "933344602"})
    assert "+998933344602" in " ".join(card["lines"])
    assert db.query(Customer).filter_by(company_id=c.id, name="Javohir").count() == 0      # tasdiqsiz yo'q
    assert _confirm(client, u, card)["ok"] is True
    cust = db.query(Customer).filter_by(company_id=c.id, name="Javohir").one()
    assert cust.phone == "+998933344602"
    # takroriy telefon -> karta chiqmaydi (AI ga xato qaytadi)
    f = fake(reply_tool("add_customer", {"name": "Boshqa", "phone": "+998 93 334 46 02"}), reply_text("Bor ekan."))
    ev = _events(_chat(client, u, "yana qo'sh"))
    assert not [e for e in ev if e["type"] == "action"]
    assert "Javohir" in f.calls[1]["messages"][-1]["content"][0]["content"]
    card = _card(client, u, fake, "update_customer", {"customer_id": cust.id, "address": "Chilonzor 5", "price_type": "wholesale"})
    assert _confirm(client, u, card)["ok"] is True
    db.expire_all()
    cust = db.get(Customer, cust.id)
    assert cust.address == "Chilonzor 5" and cust.price_type == "wholesale"


def test_update_product_price(db, mk, client, fake):
    c, b, w, u = mk.tenant(role=UserRole.director)
    _grant(db, c)
    p = _product(db, c, w, qty=5)
    card = _card(client, u, fake, "update_product_price", {"product_id": p.id, "sale_price": 15000, "cost_price": 9000})
    assert any("15 000" in x for x in card["lines"])
    assert _confirm(client, u, card)["ok"] is True
    db.expire_all()
    from app.models.product import Product
    p = db.get(Product, p.id)
    assert Decimal(str(p.sale_price)) == 15000 and Decimal(str(p.cost_price)) == 9000


def test_add_supplier_and_pay_debt(db, mk, client, fake):
    c, b, w, u = mk.tenant()
    _grant(db, c)
    _wallet(db, c, b, 1_000_000)
    card = _card(client, u, fake, "add_supplier", {"name": "Coca-Cola Bottlers", "phone": "901112233"})
    assert _confirm(client, u, card)["ok"] is True
    s = db.query(Supplier).filter_by(company_id=c.id, name="Coca-Cola Bottlers").one()
    s.debt_balance, s.debt_balances = Decimal("500000"), {"UZS": 500000}
    db.flush()
    card = _card(client, u, fake, "pay_supplier_debt", {"supplier_id": s.id, "amount": 200000})
    assert card["total"].startswith("200 000")
    assert _confirm(client, u, card)["ok"] is True
    db.expire_all()
    assert Decimal(str(db.get(Supplier, s.id).debt_balance)) == Decimal("300000")


def test_record_expense_by_category_name(db, mk, client, fake):
    c, b, w, u = mk.tenant()
    _grant(db, c)
    wal = _wallet(db, c, b, 1_000_000)
    db.add(ExpenseCategory(name="Ijara", company_id=c.id))
    db.flush()
    f = fake(reply_tool("record_expense", {"amount": 50000, "category": "Yoqilg'i"}), reply_text("Qaysi tur?"))
    ev = _events(_chat(client, u, "benzin xarajati"))
    assert not [e for e in ev if e["type"] == "action"]
    assert "Ijara" in f.calls[1]["messages"][-1]["content"][0]["content"]       # mavjud turlar ro'yxati
    card = _card(client, u, fake, "record_expense", {"amount": 3000000, "category": "ijara", "wallet_id": wal.id,
                                                    "description": "dekabr"})
    assert _confirm(client, u, card)["ok"] is True
    e = db.query(Expense).filter_by(company_id=c.id).one()
    assert Decimal(str(e.amount)) == 3000000 and "dekabr" in e.description


def test_new_actions_only_for_leaders(mk):
    from app.services import ai_assistant as svc
    c = mk.company()
    names = lambda u: {t["name"] for t in svc.tools_for(u, True)}   # noqa: E731
    new = {"add_customer", "update_product_price", "add_supplier", "pay_supplier_debt", "record_expense", "update_customer"}
    assert new <= names(mk.user(c, role=UserRole.admin)) and new <= names(mk.user(c, role=UserRole.director))
    assert not new & names(mk.user(c, role=UserRole.manager))
