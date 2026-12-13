"""Filial sozlamasi `own_products_only`: filial tanlanganda mahsulotlar ro'yxatida faqat shu filial
omborlariga kirim qilingan tovarlar ko'rinadi; sozlama o'chiq bo'lsa umumiy katalog (avvalgidek)."""
import itertools
from decimal import Decimal as D

from app.models.inventory import StockLevel
from app.models.product import Product

_n = itertools.count(1)


def _product(db, c, name):
    n = next(_n)
    p = Product(name=name, sku=f"BOP-{n}", barcode=f"BOP{n:08d}", company_id=c.id,
                cost_price=D(10), sale_price=D(20))
    db.add(p)
    db.flush()
    return p


def _names(r):
    assert r.status_code == 200, r.text
    return sorted(i["name"] for i in r.json()["items"])


def test_own_products_only_branch_setting(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c, name="Qoshimcha")
    w2 = mk.warehouse(c, b2)
    a = _product(db, c, "Aaa")
    _product(db, c, "Bbb")
    db.add(StockLevel(product_id=a.id, warehouse_id=w1.id, quantity=D(5)))
    db.flush()
    cl = client.login(admin)

    # sozlama o'chiq: yangi filial ham umumiy katalogni ko'radi (qoldiq 0)
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == ["Aaa", "Bbb"]

    r = cl.patch(f"/api/branches/{b2.id}", json={"own_products_only": True})
    assert r.status_code == 200, r.text
    assert r.json()["own_products_only"] is True
    # yoqilgan: filialga hali tovar kirim qilinmagan — ro'yxat bo'sh
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == []
    # header orqali tanlangan filial ham xuddi shunday
    assert _names(cl.get("/api/products/paginated", headers={"X-Branch-Id": str(b2.id)})) == []
    # 0 qoldiqli yozuv ham "shu filial tovari" hisoblanadi
    db.add(StockLevel(product_id=a.id, warehouse_id=w2.id, quantity=D(0)))
    db.flush()
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == ["Aaa"]
    # boshqa filial va "barcha filiallar" ta'sirlanmaydi
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b1.id})) == ["Aaa", "Bbb"]
    assert _names(cl.get("/api/products/paginated")) == ["Aaa", "Bbb"]
    # null yuborish holatni o'zgartirmaydi, false bilan o'chadi
    assert cl.patch(f"/api/branches/{b2.id}", json={"own_products_only": None}).json()["own_products_only"] is True
    assert cl.patch(f"/api/branches/{b2.id}", json={"own_products_only": False}).json()["own_products_only"] is False
    assert _names(cl.get("/api/products/paginated", params={"branch_id": b2.id})) == ["Aaa", "Bbb"]
