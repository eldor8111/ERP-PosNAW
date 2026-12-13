"""Tepada filial almashtirilganda bo'limlar eski/asosiy filial ma'lumoti bilan aralashmasin:
 - frontend: AdminLayout sahifani filial versiyasi bilan qayta yaratadi, ro'yxat filtrlari tepadagi filialdan boshlanadi;
 - inventarizatsiya ro'yxati X-Branch-Id bo'yicha toraytiriladi;
 - mijozlar ro'yxatidagi sotuv ko'rsatkichlari tanlangan filial sotuvlaridan hisoblanadi."""
import re
from decimal import Decimal as D
from pathlib import Path

import pytest

from app.models.customer import Customer
from app.models.inventory_count import CountStatus, InventoryCount
from app.models.sale import PaymentType, Sale, SaleStatus

SRC = Path(__file__).resolve().parents[2] / "frontend" / "src"

LIST_PAGES = [
    "Alerts", "Approvals", "ChiqimTolovlar", "Customers", "Finance", "FiscalCoverage", "Kassa",
    "KirimTolovlar", "Logistics", "MobileDashboard", "Ombor", "Orders", "PaymentReconciliation",
    "pharmacy/BatchesPanel", "pharmacy/ExpiryReport", "Production", "Purchases", "Shifts",
]


def test_layout_remounts_page_on_branch_switch():
    s = (SRC / "components" / "AdminLayout.jsx").read_text(encoding="utf-8")
    assert "<Outlet key={branchVersion} />" in s
    assert "const { version: branchVersion } = useBranch();" in s
    ctx = (SRC / "context" / "BranchContext.jsx").read_text(encoding="utf-8")
    assert "export const useHeaderBranch" in ctx


@pytest.mark.parametrize("page", LIST_PAGES)
def test_list_branch_filter_starts_from_header_branch(page):
    s = (SRC / "pages" / "admin" / f"{page}.jsx").read_text(encoding="utf-8")
    assert "useHeaderBranch" in s
    assert re.search(r"useState\(headerBranch\)", s)
    depth = page.count("/") + 2
    assert f"from '{'../' * depth}context/BranchContext'" in s


def _count(db, wh, user, n):
    c = InventoryCount(number=f"INV-SYNC-{n}", warehouse_id=wh.id, status=CountStatus.draft, created_by=user.id)
    db.add(c)
    db.flush()
    return c


def test_inventory_counts_follow_header_branch(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c)
    w2 = mk.warehouse(c, b2)
    _count(db, w1, admin, 1)
    _count(db, w2, admin, 2)
    cl = client.login(admin)
    all_ = cl.get("/api/inventory-counts")
    assert all_.status_code == 200 and len(all_.json()) == 2
    only2 = cl.get("/api/inventory-counts", headers={"X-Branch-Id": str(b2.id)}).json()
    assert [r["number"] for r in only2] == ["INV-SYNC-2"]


def test_customer_sales_stats_scoped_to_selected_branch(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c)
    w2 = mk.warehouse(c, b2)
    cu = Customer(name="Vali", company_id=c.id, branch_id=b2.id, debt_balance=0, debt_balances={},
                  debt_limit=0, loyalty_points=0)
    db.add(cu)
    db.flush()
    for i, (b, w, amt) in enumerate([(b1, w1, D("100000")), (b2, w2, D("50000")), (b2, w2, D("20000"))]):
        db.add(Sale(number=f"SYNC{i}", cashier_id=admin.id, company_id=c.id, warehouse_id=w.id, branch_id=b.id,
                    customer_id=cu.id, total_amount=amt, paid_amount=amt, payment_type=PaymentType.cash,
                    status=SaleStatus.completed, exchange_rate=D("1")))
    db.flush()
    cl = client.login(admin)
    row = cl.get("/api/customers/paginated", params={"branch_id": b2.id}).json()["items"][0]
    assert row["sales_count"] == 2
    row_all = cl.get("/api/customers/paginated").json()["items"][0]
    assert row_all["sales_count"] == 3
