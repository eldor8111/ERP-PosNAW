"""Uzum Market 2-faza: qadoqlash nakladnoylari, vozvratlar, moliya va analitika ustunlari.

Additiv va takroriy xavfsiz.

Revision ID: uzum_2
Revises: uzum_1
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "uzum_2"
down_revision: Union[str, Sequence[str], None] = "uzum_1"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _tables() -> set:
    from alembic import context

    if context.is_offline_mode():
        return set()
    return set(sa.inspect(op.get_bind()).get_table_names())


def _columns(table: str) -> set:
    from alembic import context

    if context.is_offline_mode():
        return set()
    return {c["name"] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    existing = _tables()

    if "uzum_market_sku_maps" in existing:
        cols = _columns("uzum_market_sku_maps")
        add_cols = [
            ("uzum_commission_pct", sa.Numeric(6, 2), True, None),
            ("uzum_sold_qty", sa.Integer(), False, "0"),
            ("uzum_returned_qty", sa.Integer(), False, "0"),
            ("uzum_return_pct", sa.Numeric(6, 2), True, None),
            ("uzum_avg_daily_sales", sa.Numeric(10, 3), True, None),
            ("uzum_turnover", sa.Numeric(10, 2), True, None),
        ]
        for name, col_type, nullable, default in add_cols:
            if name not in cols:
                op.add_column(
                    "uzum_market_sku_maps",
                    sa.Column(name, col_type, nullable=nullable, server_default=default),
                )

    if "uzum_market_fbs_invoices" not in existing:
        op.create_table(
            "uzum_market_fbs_invoices",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("uzum_invoice_id", sa.BigInteger(), nullable=False),
            sa.Column("invoice_number", sa.String(64), nullable=True),
            sa.Column("status", sa.String(64), nullable=False, server_default="CREATED"),
            sa.Column("drop_off_uuid", sa.String(100), nullable=True),
            sa.Column("drop_off_address", sa.String(255), nullable=True),
            sa.Column("time_from", sa.String(64), nullable=True),
            sa.Column("time_to", sa.String(64), nullable=True),
            sa.Column("orders_count", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("full_price", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("order_ids_json", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
            sa.Column("raw_payload", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_fbs_inv_company", "uzum_market_fbs_invoices", ["company_id"])
        op.create_index("ix_uzum_fbs_inv_conn", "uzum_market_fbs_invoices", ["connection_id"])
        op.create_index("uq_uzum_fbs_inv_conn_inv", "uzum_market_fbs_invoices", ["connection_id", "uzum_invoice_id"], unique=True)

    if "uzum_market_returns" not in existing:
        op.create_table(
            "uzum_market_returns",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("uzum_return_id", sa.BigInteger(), nullable=False),
            sa.Column("shop_id", sa.BigInteger(), nullable=False),
            sa.Column("external_number", sa.String(64), nullable=True),
            sa.Column("return_type", sa.String(50), nullable=True),
            sa.Column("status", sa.String(50), nullable=False, server_default="COMPLETED"),
            sa.Column("total_amount", sa.Integer(), nullable=False, server_default="0"),
            sa.Column("date_created", sa.DateTime(), nullable=True),
            sa.Column("completed_date", sa.DateTime(), nullable=True),
            sa.Column("items_json", sa.JSON(), nullable=False, server_default=sa.text("'[]'")),
            sa.Column("restocked_at", sa.DateTime(), nullable=True),
            sa.Column("restocked_warehouse_id", sa.Integer(), sa.ForeignKey("warehouses.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
            sa.Column("updated_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_returns_company", "uzum_market_returns", ["company_id"])
        op.create_index("ix_uzum_returns_conn", "uzum_market_returns", ["connection_id"])
        op.create_index("uq_uzum_return_conn_ret", "uzum_market_returns", ["connection_id", "uzum_return_id"], unique=True)

    if "uzum_market_finance_orders" not in existing:
        op.create_table(
            "uzum_market_finance_orders",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("ext_key", sa.String(80), nullable=False),
            sa.Column("order_id", sa.BigInteger(), nullable=True),
            sa.Column("shop_id", sa.BigInteger(), nullable=True),
            sa.Column("uzum_sku_id", sa.BigInteger(), nullable=True),
            sa.Column("sku_title", sa.String(255), nullable=True),
            sa.Column("status", sa.String(40), nullable=False, server_default="TO_WITHDRAW"),
            sa.Column("amount", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("sell_price", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("commission", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("logistics_fee", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("seller_profit", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("date_time", sa.DateTime(), nullable=True),
            sa.Column("raw_payload", sa.JSON(), nullable=False, server_default=sa.text("'{}'")),
            sa.Column("created_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_fin_orders_company", "uzum_market_finance_orders", ["company_id"])
        op.create_index("ix_uzum_fin_orders_conn", "uzum_market_finance_orders", ["connection_id"])
        op.create_index("ix_uzum_fin_orders_sku", "uzum_market_finance_orders", ["uzum_sku_id"])
        op.create_index("uq_uzum_fin_order_conn_ext", "uzum_market_finance_orders", ["connection_id", "ext_key"], unique=True)

    if "uzum_market_expenses" not in existing:
        op.create_table(
            "uzum_market_expenses",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="CASCADE"), nullable=False),
            sa.Column("connection_id", sa.Integer(), sa.ForeignKey("uzum_market_connections.id", ondelete="CASCADE"), nullable=False),
            sa.Column("uzum_expense_id", sa.BigInteger(), nullable=False),
            sa.Column("shop_id", sa.BigInteger(), nullable=True),
            sa.Column("name", sa.String(255), nullable=True),
            sa.Column("source", sa.String(100), nullable=True),
            sa.Column("status", sa.String(40), nullable=False, server_default="CONFIRMED"),
            sa.Column("payment_price", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("amount", sa.Integer(), nullable=False, server_default="1"),
            sa.Column("expense_type", sa.String(20), nullable=False, server_default="OUTCOME"),
            sa.Column("date_created", sa.DateTime(), nullable=True),
            sa.Column("created_at", sa.DateTime(), nullable=True),
        )
        op.create_index("ix_uzum_expenses_company", "uzum_market_expenses", ["company_id"])
        op.create_index("ix_uzum_expenses_conn", "uzum_market_expenses", ["connection_id"])
        op.create_index("uq_uzum_expense_conn_exp", "uzum_market_expenses", ["connection_id", "uzum_expense_id"], unique=True)


def downgrade() -> None:
    op.drop_table("uzum_market_expenses")
    op.drop_table("uzum_market_finance_orders")
    op.drop_table("uzum_market_returns")
    op.drop_table("uzum_market_fbs_invoices")
    for col in (
        "uzum_turnover",
        "uzum_avg_daily_sales",
        "uzum_return_pct",
        "uzum_returned_qty",
        "uzum_sold_qty",
        "uzum_commission_pct",
    ):
        op.drop_column("uzum_market_sku_maps", col)
