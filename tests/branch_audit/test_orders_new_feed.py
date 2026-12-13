"""Yangi buyurtma bildirishnomasi: GET /orders/new-feed (sayt va telefon har ~20 soniyada so'raydi)."""
import itertools
import uuid
from decimal import Decimal

from app.models.customer import Customer
from app.models.order import Order, OrderStatus
from app.models.product import Product
from app.models.user import UserRole

_n = itertools.count(1)


def _product(db, c):
    n = next(_n)
    p = Product(name=f"Tovar {n}", sku=f"ONF-{n}", barcode=f"ONF{n:08d}", company_id=c.id,
                cost_price=Decimal(10), sale_price=Decimal(20), product_type="simple")
    db.add(p)
    db.flush()
    return p


def _order(db, c, cust, branch, product, qty=1, group=None, status=OrderStatus.pending, **kw):
    o = Order(company_id=c.id, customer_id=cust.id, branch_id=branch.id, product_id=product.id,
              quantity=qty, unit_price=Decimal(20), total_amount=Decimal(20 * qty), status=status,
              order_group_id=group, **kw)
    db.add(o)
    db.flush()
    return o


def test_new_feed_baseline_new_groups_and_branch_scope(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha")
    cust = Customer(name="Bot mijoz", company_id=c.id)
    db.add(cust)
    db.flush()
    p = _product(db, c)
    old = _order(db, c, cust, b1, p)
    cl = client.login(admin)

    # boshlang'ich so'rov: faqat last_id, eski buyurtma "yangi" deb chiqmaydi
    r = cl.get("/api/orders/new-feed")
    assert r.status_code == 200, r.text
    assert r.json() == {"pending": 1, "last_id": old.id, "new": []}

    # botdan savat: 2 ta mahsulot bitta guruhda (yetkazish haqi bir marta qo'shiladi) + boshqa filial buyurtmasi
    g = str(uuid.uuid4())
    a1 = _order(db, c, cust, b1, p, qty=2, group=g, delivery_type="delivery", delivery_address="Chilonzor 5",
                delivery_fee=Decimal(10000))
    _order(db, c, cust, b1, p, qty=1, group=g, delivery_type="delivery", delivery_address="Chilonzor 5",
           delivery_fee=Decimal(10000))
    other = _order(db, c, cust, b2, p)
    _order(db, c, cust, b1, p, status=OrderStatus.cancelled)   # kutilmayotgan — bildirishnoma yo'q

    d = cl.get("/api/orders/new-feed", params={"since_id": old.id}).json()
    assert d["pending"] == 3
    assert [x["id"] for x in d["new"]] == [a1.id, other.id]
    grp = d["new"][0]
    assert grp["customer_name"] == "Bot mijoz" and grp["items_count"] == 2
    assert grp["delivery_type"] == "delivery" and grp["delivery_address"] == "Chilonzor 5"
    assert grp["total"] == 60 + 10000

    # tepada QOSHIMCHA tanlangan: faqat shu filial buyurtmasi
    d2 = cl.get("/api/orders/new-feed", params={"since_id": old.id}, headers={"X-Branch-Id": str(b2.id)}).json()
    assert [x["id"] for x in d2["new"]] == [other.id] and d2["pending"] == 1

    # hammasi ko'rilgan: yangi yo'q
    assert cl.get("/api/orders/new-feed", params={"since_id": d["last_id"]}).json()["new"] == []


def test_new_feed_roles(client, db, mk):
    c, b, w, admin = mk.tenant()
    keeper = mk.user(c, role=UserRole.warehouse, branch=b)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    assert client.login(cashier).get("/api/orders/new-feed").status_code == 200
    assert client.login(keeper).get("/api/orders/new-feed").status_code == 403
