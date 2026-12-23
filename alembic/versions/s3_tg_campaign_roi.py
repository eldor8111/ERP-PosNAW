"""Add campaign ROI tracking columns (clicks_count on tg_campaigns, campaign_id on drafts & orders).

Revision ID: s3_tg_campaign_roi
Revises: s2_tg_orders_auto_ads
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "s3_tg_campaign_roi"
down_revision: Union[str, Sequence[str], None] = "s2_tg_orders_auto_ads"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    camp_cols = _columns("tg_campaigns")
    if "clicks_count" not in camp_cols:
        op.add_column(
            "tg_campaigns",
            sa.Column("clicks_count", sa.Integer(), nullable=False, server_default="0"),
        )

    draft_cols = _columns("tg_order_drafts")
    if "campaign_id" not in draft_cols:
        op.add_column(
            "tg_order_drafts",
            sa.Column("campaign_id", sa.Integer(), sa.ForeignKey("tg_campaigns.id", ondelete="SET NULL"), nullable=True),
        )

    ord_cols = _columns("orders")
    if "campaign_id" not in ord_cols:
        op.add_column(
            "orders",
            sa.Column("campaign_id", sa.Integer(), sa.ForeignKey("tg_campaigns.id", ondelete="SET NULL"), nullable=True),
        )


def downgrade() -> None:
    ord_cols = _columns("orders")
    if "campaign_id" in ord_cols:
        op.drop_column("orders", "campaign_id")

    draft_cols = _columns("tg_order_drafts")
    if "campaign_id" in draft_cols:
        op.drop_column("tg_order_drafts", "campaign_id")

    camp_cols = _columns("tg_campaigns")
    if "clicks_count" in camp_cols:
        op.drop_column("tg_campaigns", "clicks_count")
