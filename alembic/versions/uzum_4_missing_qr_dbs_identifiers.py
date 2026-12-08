"""Uzum Market 4-faza: yo'qolgan/brak/pullik saqlash ustunlari, markirovka identifikatori va FBS qabul hisobi.

Revision ID: uzum_4
Revises: uzum_3
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "uzum_4"
down_revision: Union[str, Sequence[str], None] = "uzum_3"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context

    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    sku_cols = _columns("uzum_market_sku_maps")
    add_sku = [
        ("uzum_qty_active", sa.Integer(), False, "0"),
        ("uzum_qty_created", sa.Integer(), False, "0"),
        ("uzum_qty_missing", sa.Integer(), False, "0"),
        ("uzum_qty_defected", sa.Integer(), False, "0"),
        ("uzum_qty_pending", sa.Integer(), False, "0"),
        ("uzum_qty_photostudio", sa.Integer(), False, "0"),
        ("uzum_qty_archived", sa.Integer(), False, "0"),
        ("uzum_blocked", sa.Boolean(), False, sa.text("false")),
        ("uzum_blocking_reason", sa.Text(), True, None),
        ("uzum_pstorage", sa.Boolean(), False, sa.text("false")),
        ("uzum_paid_storage_amount", sa.Numeric(16, 2), False, "0"),
    ]
    for name, ctype, nullable, default in add_sku:
        if name not in sku_cols:
            op.add_column("uzum_market_sku_maps", sa.Column(name, ctype, nullable=nullable, server_default=default))

    ord_cols = _columns("uzum_market_orders")
    if "identifier_required" not in ord_cols:
        op.add_column(
            "uzum_market_orders",
            sa.Column("identifier_required", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )
    if "identifiers_json" not in ord_cols:
        op.add_column(
            "uzum_market_orders",
            sa.Column("identifiers_json", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
        )

    inv_cols = _columns("uzum_market_fbs_invoices")
    if "orders_accepted_count" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("orders_accepted_count", sa.Integer(), nullable=False, server_default="0"),
        )
    if "accepted_price" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("accepted_price", sa.Numeric(18, 2), nullable=False, server_default="0"),
        )


def downgrade() -> None:
    op.drop_column("uzum_market_fbs_invoices", "accepted_price")
    op.drop_column("uzum_market_fbs_invoices", "orders_accepted_count")
    op.drop_column("uzum_market_orders", "identifiers_json")
    op.drop_column("uzum_market_orders", "identifier_required")
    for name in (
        "uzum_paid_storage_amount",
        "uzum_pstorage",
        "uzum_blocking_reason",
        "uzum_blocked",
        "uzum_qty_archived",
        "uzum_qty_photostudio",
        "uzum_qty_pending",
        "uzum_qty_defected",
        "uzum_qty_missing",
        "uzum_qty_created",
        "uzum_qty_active",
    ):
        op.drop_column("uzum_market_sku_maps", name)
