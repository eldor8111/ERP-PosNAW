"""Tarif avlodlari: for_companies_from ustuni va 2027-yil tariflari (Boshlang'ich 60%, Pro 80%, Enterprise 120% BHM).

Mavjud tariflarga tegilmaydi: ularda for_companies_from NULL, ya'ni oldingi korxonalar uchun.

Revision ID: t2027_1_tariff_gen
Revises: s5_tg_ads_v2
"""
from datetime import date, datetime
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import context, op

revision: str = "t2027_1_tariff_gen"
down_revision: Union[str, Sequence[str], None] = "s5_tg_ads_v2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

START = date(2027, 1, 1)
BHM = 440000  # price_per_month zaxira qiymat; sotuvda narx joriy BHM x bhm_percent dan hisoblanadi

# nomi, BHM %, xodim, filial, ombor, ishlab chiqarish va distribyutsiya, tartib.
# Limitlar amaldagi Boshlang'ich, MAXSUS + (80%) va Enterprise tariflaridan olingan.
PLANS = (
    ("Boshlang'ich 2027", 60, 5, 1, 1, False, 1),
    ("Pro 2027", 80, 15, 2, 2, False, 2),
    ("Enterprise 2027", 120, 20, 5, 5, True, 3),
)


def upgrade() -> None:
    bind = op.get_bind()
    offline = context.is_offline_mode()
    if offline or "for_companies_from" not in {c["name"] for c in sa.inspect(bind).get_columns("tariffs")}:
        op.add_column("tariffs", sa.Column("for_companies_from", sa.Date(), nullable=True))

    t = sa.table(
        "tariffs",
        *(sa.column(n) for n in (
            "name", "price_per_month", "duration_days", "max_users", "max_branches", "max_warehouses",
            "max_agents", "max_couriers", "min_duration_months", "has_pnl_compare", "has_manufacturing",
            "has_distribution", "has_uzum_market", "is_active", "sort_order", "bhm_percent", "business_type")),
        sa.column("for_companies_from", sa.Date()),
        sa.column("created_at", sa.DateTime()),
        sa.column("updated_at", sa.DateTime()),
    )
    if not offline and bind.execute(sa.select(sa.func.count()).select_from(t)
                                    .where(t.c.for_companies_from == START)).scalar():
        return
    now = datetime.utcnow()
    for name, pct, users, branches, warehouses, modules, order in PLANS:
        op.execute(t.insert().values(
            name=name, price_per_month=round(BHM * pct / 100), duration_days=30,
            max_users=users, max_branches=branches, max_warehouses=warehouses, max_agents=0, max_couriers=0,
            min_duration_months=1, has_pnl_compare=False, has_manufacturing=modules, has_distribution=modules,
            has_uzum_market=False, is_active=True, sort_order=order, bhm_percent=pct, business_type="retail",
            for_companies_from=START, created_at=now, updated_at=now))


def downgrade() -> None:
    # Tarif qatorlari saqlanadi: ularga korxonalar bog'langan bo'lishi mumkin
    op.drop_column("tariffs", "for_companies_from")
