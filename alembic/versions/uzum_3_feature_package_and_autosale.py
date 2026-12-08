"""Uzum Market tarif/paket ustunlari va avto-sotuv / TG bildirishnoma maydonlari.

Revision ID: uzum_3
Revises: uzum_2
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "uzum_3"
down_revision: Union[str, Sequence[str], None] = "uzum_2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context

    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if "uzum_market_enabled" not in _columns("companies"):
        op.add_column(
            "companies",
            sa.Column("uzum_market_enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )
        # Mavjud Uzum ulanishiga ega korxonalarda modul o'chib qolmasin
        op.execute(
            "UPDATE companies SET uzum_market_enabled = true "
            "WHERE id IN (SELECT DISTINCT company_id FROM uzum_market_connections)"
        )

    if "has_uzum_market" not in _columns("tariffs"):
        op.add_column(
            "tariffs",
            sa.Column("has_uzum_market", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )

    conn_cols = _columns("uzum_market_connections")
    if "auto_create_sale" not in conn_cols:
        op.add_column(
            "uzum_market_connections",
            sa.Column("auto_create_sale", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )
    if "notify_tg_orders" not in conn_cols:
        op.add_column(
            "uzum_market_connections",
            sa.Column("notify_tg_orders", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        )

    if "sale_id" not in _columns("uzum_market_orders"):
        op.add_column(
            "uzum_market_orders",
            sa.Column("sale_id", sa.Integer(), nullable=True),
        )


def downgrade() -> None:
    op.drop_column("uzum_market_orders", "sale_id")
    op.drop_column("uzum_market_connections", "notify_tg_orders")
    op.drop_column("uzum_market_connections", "auto_create_sale")
    op.drop_column("tariffs", "has_uzum_market")
    op.drop_column("companies", "uzum_market_enabled")
