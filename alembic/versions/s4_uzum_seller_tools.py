"""Add Uzum Seller Tools columns: auto time-slot hunting and defect TG alerts.

Revision ID: s4_uzum_seller_tools
Revises: s3_tg_campaign_roi
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "s4_uzum_seller_tools"
down_revision: Union[str, Sequence[str], None] = "s3_tg_campaign_roi"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    conn_cols = _columns("uzum_market_connections")
    if "notify_tg_defects" not in conn_cols:
        op.add_column(
            "uzum_market_connections",
            sa.Column("notify_tg_defects", sa.Boolean(), nullable=False, server_default="true"),
        )
    if "auto_hunt_timeslots" not in conn_cols:
        op.add_column(
            "uzum_market_connections",
            sa.Column("auto_hunt_timeslots", sa.Boolean(), nullable=False, server_default="true"),
        )

    sku_cols = _columns("uzum_market_sku_maps")
    if "last_notified_defected" not in sku_cols:
        op.add_column(
            "uzum_market_sku_maps",
            sa.Column("last_notified_defected", sa.Integer(), nullable=False, server_default="0"),
        )
    if "last_notified_missing" not in sku_cols:
        op.add_column(
            "uzum_market_sku_maps",
            sa.Column("last_notified_missing", sa.Integer(), nullable=False, server_default="0"),
        )

    inv_cols = _columns("uzum_market_fbs_invoices")
    if "auto_earlier_slot" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("auto_earlier_slot", sa.Boolean(), nullable=False, server_default="false"),
        )
    if "target_before" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("target_before", sa.String(length=64), nullable=True),
        )
    if "slot_watch_status" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("slot_watch_status", sa.String(length=32), nullable=True),
        )
    if "slot_moved_from" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("slot_moved_from", sa.String(length=64), nullable=True),
        )
    if "slot_last_checked_at" not in inv_cols:
        op.add_column(
            "uzum_market_fbs_invoices",
            sa.Column("slot_last_checked_at", sa.DateTime(), nullable=True),
        )


def downgrade() -> None:
    inv_cols = _columns("uzum_market_fbs_invoices")
    for col in ("slot_last_checked_at", "slot_moved_from", "slot_watch_status", "target_before", "auto_earlier_slot"):
        if col in inv_cols:
            op.drop_column("uzum_market_fbs_invoices", col)

    sku_cols = _columns("uzum_market_sku_maps")
    for col in ("last_notified_missing", "last_notified_defected"):
        if col in sku_cols:
            op.drop_column("uzum_market_sku_maps", col)

    conn_cols = _columns("uzum_market_connections")
    for col in ("auto_hunt_timeslots", "notify_tg_defects"):
        if col in conn_cols:
            op.drop_column("uzum_market_connections", col)
