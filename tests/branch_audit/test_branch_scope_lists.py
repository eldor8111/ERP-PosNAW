"""Tepada filial tanlanganda (X-Branch-Id) boshqa filial ma'lumotlari aralashmaydi:
kassalar ro'yxati (to'lov oynalari), chiqimlar ro'yxati, ishlab chiqarish hisoboti."""
import itertools
from decimal import Decimal

from app.models.inventory import StockLevel
from app.models.moliya import Wallet
from app.models.product import Product

_n = itertools.count(1)


def _wallet(db, c, branch, name):
    w = Wallet(name=name, type="cash", balance=Decimal("0"), company_id=c.id,
               branch_id=branch.id if branch else None, is_active=True, is_open=True, is_personal=False)
    db.add(w)
    db.flush()
    return w


def _product(db, c, name):
    n = next(_n)
    p = Product(name=name, sku=f"BSL-{n}", barcode=f"BSL{n:08d}", company_id=c.id,
                cost_price=Decimal(10), sale_price=Decimal(20), product_type="simple")
    db.add(p)
    db.flush()
    return p


def test_wallets_follow_header_branch(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha")
    _wallet(db, c, b1, "Asosiy kassa")
    _wallet(db, c, b2, "Qoshimcha kassa")
    _wallet(db, c, None, "Umumiy kassa")
    cl = client.login(admin)

    def names(**kw):
        r = cl.get("/api/finance/wallets", **kw)
        assert r.status_code == 200, r.text
        return sorted(w["name"] for w in r.json())

    # filial tanlangan: shu filial + umumiy kassa; asosiy filial kassasi chiqmaydi
    assert names(headers={"X-Branch-Id": str(b2.id)}) == ["Qoshimcha kassa", "Umumiy kassa"]
    # "Barcha filiallar" (sarlavhasiz) — hammasi, avvalgidek
    assert names() == ["Asosiy kassa", "Qoshimcha kassa", "Umumiy kassa"]
    # aniq branch_id sarlavhadan ustun
    assert names(params={"branch_id": b1.id}, headers={"X-Branch-Id": str(b2.id)}) == ["Asosiy kassa"]


def test_chiqims_list_follows_header_branch(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha")
    w2 = mk.warehouse(c, b2)
    p = _product(db, c, "Aaa")
    db.add(StockLevel(product_id=p.id, warehouse_id=w1.id, quantity=Decimal(10)))
    db.add(StockLevel(product_id=p.id, warehouse_id=w2.id, quantity=Decimal(10)))
    db.flush()
    cl = client.login(admin)
    for wh, qty in ((w1, 1), (w2, 2)):
        r = cl.post("/api/inventory/chiqims",
                    json={"warehouse_id": wh.id, "items": [{"product_id": p.id, "quantity": qty, "type": "Brak"}]})
        assert r.status_code == 200, r.text

    def whs(**kw):
        r = cl.get("/api/inventory/chiqims", **kw)
        assert r.status_code == 200, r.text
        return sorted(d["warehouse_id"] for d in r.json())

    assert whs(headers={"X-Branch-Id": str(b2.id)}) == [w2.id]
    assert whs(headers={"X-Branch-Id": str(b1.id)}) == [w1.id]
    assert whs() == sorted([w1.id, w2.id])


def test_couriers_follow_header_branch(client, db, mk):
    from app.models.courier import Courier
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha")
    for name, br in (("Asosiy kuryer", b1), ("Qoshimcha kuryer", b2), ("Umumiy kuryer", None)):
        db.add(Courier(company_id=c.id, name=name, phone="998900000000", branch_id=br.id if br else None))
    db.flush()
    cl = client.login(admin)

    def names(**kw):
        r = cl.get("/api/couriers", **kw)
        assert r.status_code == 200, r.text
        data = r.json()
        items = data if isinstance(data, list) else data.get("items", [])
        return sorted(i["name"] for i in items)

    assert names(headers={"X-Branch-Id": str(b2.id)}) == ["Qoshimcha kuryer", "Umumiy kuryer"]
    assert names() == ["Asosiy kuryer", "Qoshimcha kuryer", "Umumiy kuryer"]
