"""Merge heads (agent_1, r6_7) and add Telegram AI sales drafts, ad campaigns, and wholesale preset flags.

Revision ID: s1_tg_sales
Revises: agent_1, r6_7
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "s1_tg_sales"
down_revision: Union[str, Sequence[str], None] = ("agent_1", "r6_7")
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_table(name: str) -> bool:
    from alembic import context
    if context.is_offline_mode():
        return False
    return sa.inspect(op.get_bind()).has_table(name)


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    company_cols = _columns("companies")
    if "tg_sales_bot_enabled" not in company_cols:
        op.add_column(
            "companies",
            sa.Column("tg_sales_bot_enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )
    if "wholesale_mode_enabled" not in company_cols:
        op.add_column(
            "companies",
            sa.Column("wholesale_mode_enabled", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )

    customer_cols = _columns("customers")
    if "tg_promo_opt_out" not in customer_cols:
        op.add_column(
            "customers",
            sa.Column("tg_promo_opt_out", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        )

    if not _has_table("tg_order_drafts"):
        op.create_table(
            "tg_order_drafts",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False),
            sa.Column("chat_id", sa.String(50), nullable=False),
            sa.Column("items_json", sa.JSON(), nullable=False),
            sa.Column("notes", sa.String(500), nullable=True),
            sa.Column("status", sa.String(20), nullable=False, server_default="draft"),
            sa.Column("order_group_id", sa.String(36), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_tg_order_drafts_company_id", "tg_order_drafts", ["company_id"])
        op.create_index("ix_tg_order_drafts_customer_id", "tg_order_drafts", ["customer_id"])
        op.create_index("ix_tg_order_drafts_chat_id", "tg_order_drafts", ["chat_id"])
        op.create_index("ix_tg_order_drafts_status", "tg_order_drafts", ["status"])

    if not _has_table("tg_campaigns"):
        op.create_table(
            "tg_campaigns",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("created_by", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("campaign_type", sa.String(30), nullable=False, server_default="new_product"),
            sa.Column("title", sa.String(200), nullable=False),
            sa.Column("message_text", sa.Text(), nullable=False),
            sa.Column("product_ids", sa.JSON(), nullable=False),
            sa.Column("send_sms_unlinked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("sms_text", sa.String(320), nullable=True),
            sa.Column("status", sa.String(20), nullable=False, server_default="draft"),
            sa.Column("total_tg_targets", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("sent_tg_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("failed_tg_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("total_sms_targets", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("sent_sms_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("failed_sms_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("sent_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_tg_campaigns_company_id", "tg_campaigns", ["company_id"])
        op.create_index("ix_tg_campaigns_status", "tg_campaigns", ["status"])

    if not _has_table("tg_campaign_deliveries"):
        op.create_table(
            "tg_campaign_deliveries",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("campaign_id", sa.Integer(), sa.ForeignKey("tg_campaigns.id", ondelete="CASCADE"), nullable=False),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("customer_id", sa.Integer(), sa.ForeignKey("customers.id", ondelete="CASCADE"), nullable=False),
            sa.Column("channel", sa.String(20), nullable=False),
            sa.Column("status", sa.String(20), nullable=False),
            sa.Column("error", sa.String(300), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_tg_campaign_deliveries_campaign_id", "tg_campaign_deliveries", ["campaign_id"])
        op.create_index("ix_tg_campaign_deliveries_company_id", "tg_campaign_deliveries", ["company_id"])
        op.create_index("ix_tg_campaign_deliveries_customer_id", "tg_campaign_deliveries", ["customer_id"])


def downgrade() -> None:
    if _has_table("tg_campaign_deliveries"):
        op.drop_table("tg_campaign_deliveries")
    if _has_table("tg_campaigns"):
        op.drop_table("tg_campaigns")
    if _has_table("tg_order_drafts"):
        op.drop_table("tg_order_drafts")

    customer_cols = _columns("customers")
    if "tg_promo_opt_out" in customer_cols:
        op.drop_column("customers", "tg_promo_opt_out")

    company_cols = _columns("companies")
    if "wholesale_mode_enabled" in company_cols:
        op.drop_column("companies", "wholesale_mode_enabled")
    if "tg_sales_bot_enabled" in company_cols:
        op.drop_column("companies", "tg_sales_bot_enabled")
