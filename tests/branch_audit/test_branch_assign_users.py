"""Filiallar sahifasidan xodim biriktirish: kassir filialga o'tkaziladi, menejerga filial qo'shiladi
(sahifa PUT /users/{id} ga branch_id / branch_ids yuboradi)."""
from pathlib import Path

from app.models.user import UserRole

SRC = Path(__file__).resolve().parents[2] / "frontend" / "src" / "pages" / "admin" / "Filiallar.jsx"


def _ids(cl, branch_id):
    r = cl.get("/api/users/", params={"branch_id": branch_id})
    assert r.status_code == 200, r.text
    return {u["id"] for u in r.json()}


def test_assign_cashier_and_manager_to_branch(client, db, mk):
    c, b1, w1, admin = mk.tenant()
    b2 = mk.branch(c)
    cashier = mk.user(c, role=UserRole.cashier, branch=b1)
    manager = mk.user(c, role=UserRole.manager, branch=b1)
    cl = client.login(admin)

    r = cl.put(f"/api/users/{cashier.id}", json={"branch_id": b2.id, "branch_ids": []})
    assert r.status_code == 200, r.text
    r = cl.put(f"/api/users/{manager.id}", json={"branch_id": b1.id, "branch_ids": [b1.id, b2.id]})
    assert r.status_code == 200, r.text

    in2 = _ids(cl, b2.id)
    assert cashier.id in in2 and manager.id in in2
    in1 = _ids(cl, b1.id)
    assert cashier.id not in in1 and manager.id in in1


def test_branch_page_has_assign_modal():
    s = SRC.read_text(encoding="utf-8")
    assert "function AssignUsersModal" in s
    assert "setAssignFor(branch)" in s
    assert "branch_ids: [...new Set([...cur, branch.id])]" in s
