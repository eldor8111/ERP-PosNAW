"""Add Telegram campaign segmentation, scheduling, and CTA mode columns.

Revision ID: s5_tg_ads_v2
Revises: s4_uzum_seller_tools
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "s5_tg_ads_v2"
down_revision: Union[str, Sequence[str], None] = "s4_uzum_seller_tools"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    cols = _columns("tg_campaigns")
    if "segment" not in cols:
        op.add_column(
            "tg_campaigns",
            sa.Column("segment", sa.String(length=50), nullable=False, server_default="all"),
        )
    if "target_customer_ids" not in cols:
        op.add_column(
            "tg_campaigns",
            sa.Column("target_customer_ids", sa.JSON(), nullable=True),
        )
    if "cta_mode" not in cols:
        op.add_column(
            "tg_campaigns",
            sa.Column("cta_mode", sa.String(length=30), nullable=False, server_default="order_and_shop"),
        )
    if "scheduled_at" not in cols:
        op.add_column(
            "tg_campaigns",
            sa.Column("scheduled_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_tg_campaigns_scheduled_at", "tg_campaigns", ["scheduled_at"])


def downgrade() -> None:
    cols = _columns("tg_campaigns")
    if "scheduled_at" in cols:
        op.drop_index("ix_tg_campaigns_scheduled_at", table_name="tg_campaigns")
        op.drop_column("tg_campaigns", "scheduled_at")
    for col in ("cta_mode", "target_customer_ids", "segment"):
        if col in cols:
            op.drop_column("tg_campaigns", col)
