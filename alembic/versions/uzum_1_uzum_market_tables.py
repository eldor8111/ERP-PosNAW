"""Uzum Market Seller OpenAPI jadvallari.

Additiv va takroriy xavfsiz.

Revision ID: uzum_1
Revises: r6_2
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "uzum_1"
down_revision: Union[str, Sequence[str], None] = "r6_2"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _tables() -> set:
    from alembic import context

    if context.is_offline_mode():
        return set()
    return set(sa.inspect(op.get_bind()).get_table_names())


def upgrade() -> None:
    existing = _tables()

    if "uzum_market_connections" not in existing:
        op.create_table(
            "uzum_market_connections",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("name", sa.String(120), nullable=False, server_default="Uzum Market"),
            sa.Column("api_token_encrypted", sa.Text(), nullable=False),
            sa.Column("token_hint", sa.String(16), nullable=True),
            sa.Column("is_active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("is_sandbox", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("default_warehouse_id", sa.Integer(), sa.ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True),
            sa.Column("price_source", sa.String(30), nullable=False, server_default="sale_price"),
            sa.Column("auto_sync_stocks", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("auto_pull_orders", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("auto_confirm_orders", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("shops_cache", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
            sa.Column("selected_shop_ids", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
            sa.Column("last_sync_at", sa.DateTime(), nullable=True),
            sa.Column("last_error", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_market_connections_company_id", "uzum_market_connections", ["company_id"])

    if "uzum_market_sku_maps" not in existing:
        op.create_table(
            "uzum_market_sku_maps",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("shop_id", sa.BigInteger(), nullable=False),
            sa.Column("uzum_product_id", sa.BigInteger(), nullable=False),
            sa.Column("uzum_sku_id", sa.BigInteger(), nullable=False),
            sa.Column("uzum_sku_title", sa.String(255), nullable=True),
            sa.Column("uzum_product_title", sa.String(255), nullable=True),
            sa.Column("uzum_barcode", sa.String(64), nullable=True),
            sa.Column("uzum_article", sa.String(100), nullable=True),
            sa.Column("uzum_preview_image", sa.Text(), nullable=True),
            sa.Column("uzum_price", sa.Numeric(16, 2), nullable=True),
            sa.Column("uzum_stock_fbs", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("fbs_linked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("dbs_linked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
            sa.Column("product_id", sa.Integer(), sa.ForeignKey("products.id", ondelete="SET NULL"), nullable=True),
            sa.Column("variant_id", sa.Integer(), sa.ForeignKey("product_variants.id", ondelete="SET NULL"), nullable=True),
            sa.Column("sync_stock", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("sync_price", sa.Boolean(), nullable=False, server_default=sa.text("true")),
            sa.Column("last_stock_pushed", sa.Integer(), nullable=True),
            sa.Column("last_price_pushed", sa.Integer(), nullable=True),
            sa.Column("last_synced_at", sa.DateTime(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_market_sku_maps_company_id", "uzum_market_sku_maps", ["company_id"])
        op.create_index("ix_uzum_market_sku_maps_connection_id", "uzum_market_sku_maps", ["connection_id"])
        op.create_index("ix_uzum_market_sku_maps_uzum_barcode", "uzum_market_sku_maps", ["uzum_barcode"])
        op.create_index("ix_uzum_market_sku_maps_product_id", "uzum_market_sku_maps", ["product_id"])
        op.create_index(
            "uq_uzum_sku_conn_shop_sku",
            "uzum_market_sku_maps",
            ["connection_id", "shop_id", "uzum_sku_id"],
            unique=True,
        )

    if "uzum_market_orders" not in existing:
        op.create_table(
            "uzum_market_orders",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("uzum_order_id", sa.BigInteger(), nullable=False),
            sa.Column("shop_id", sa.BigInteger(), nullable=False),
            sa.Column("scheme", sa.String(16), nullable=False, server_default="FBS"),
            sa.Column("status", sa.String(64), nullable=False),
            sa.Column("total_price", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("date_created", sa.DateTime(), nullable=True),
            sa.Column("accept_until", sa.DateTime(), nullable=True),
            sa.Column("deliver_until", sa.DateTime(), nullable=True),
            sa.Column("items_json", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
            sa.Column("raw_payload", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
            sa.Column("ecode_order_id", sa.Integer(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_market_orders_company_id", "uzum_market_orders", ["company_id"])
        op.create_index("ix_uzum_market_orders_connection_id", "uzum_market_orders", ["connection_id"])
        op.create_index("ix_uzum_market_orders_status", "uzum_market_orders", ["status"])
        op.create_index(
            "uq_uzum_order_conn_order",
            "uzum_market_orders",
            ["connection_id", "uzum_order_id"],
            unique=True,
        )

    if "uzum_market_sync_logs" not in existing:
        op.create_table(
            "uzum_market_sync_logs",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("action", sa.String(64), nullable=False),
            sa.Column("status", sa.String(20), nullable=False, server_default="ok"),
            sa.Column("request_id", sa.String(64), nullable=True),
            sa.Column("http_status", sa.Integer(), nullable=True),
            sa.Column("items_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("message", sa.Text(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_market_sync_logs_company_id", "uzum_market_sync_logs", ["company_id"])
        op.create_index("ix_uzum_market_sync_logs_connection_id", "uzum_market_sync_logs", ["connection_id"])
        op.create_index("ix_uzum_market_sync_logs_created_at", "uzum_market_sync_logs", ["created_at"])


def downgrade() -> None:
    op.drop_table("uzum_market_sync_logs")
    op.drop_table("uzum_market_orders")
    op.drop_table("uzum_market_sku_maps")
    op.drop_table("uzum_market_connections")
