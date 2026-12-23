"""Add tg_orders_enabled, tg_auto_ads_settings on companies and image_url on tg_campaigns.

Revision ID: s2_tg_orders_auto_ads
Revises: s1_tg_sales
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "s2_tg_orders_auto_ads"
down_revision: Union[str, Sequence[str], None] = "s1_tg_sales"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    comp_cols = _columns("companies")
    if "tg_orders_enabled" not in comp_cols:
        op.add_column(
            "companies",
            sa.Column("tg_orders_enabled", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        )
    if "tg_auto_ads_settings" not in comp_cols:
        op.add_column("companies", sa.Column("tg_auto_ads_settings", sa.JSON(), nullable=True))

    camp_cols = _columns("tg_campaigns")
    if "image_url" not in camp_cols:
        op.add_column("tg_campaigns", sa.Column("image_url", sa.String(500), nullable=True))


def downgrade() -> None:
    camp_cols = _columns("tg_campaigns")
    if "image_url" in camp_cols:
        op.drop_column("tg_campaigns", "image_url")

    comp_cols = _columns("companies")
    if "tg_auto_ads_settings" in comp_cols:
        op.drop_column("companies", "tg_auto_ads_settings")
    if "tg_orders_enabled" in comp_cols:
        op.drop_column("companies", "tg_orders_enabled")
