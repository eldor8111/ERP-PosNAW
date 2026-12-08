"""Hamkor agentlar komissiyasi va bonus jurnali jadvali.

Additiv va takroriy xavfsiz.

Revision ID: agent_1
Revises: uzum_4
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = "agent_1"
down_revision: Union[str, Sequence[str], None] = "uzum_4"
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
    cols = _columns("agents")
    add_cols = [
        ("commission_percent", sa.Numeric(5, 2), False, "10"),
        ("commission_mode", sa.String(20), False, "'all'"),
        ("bonus_balance", sa.Numeric(18, 2), False, "0"),
        ("total_earned_bonus", sa.Numeric(18, 2), False, "0"),
        ("total_paid_bonus", sa.Numeric(18, 2), False, "0"),
    ]
    for name, ctype, nullable, default in add_cols:
        if name not in cols:
            op.add_column("agents", sa.Column(name, ctype, nullable=nullable, server_default=sa.text(default)))

    existing = _tables()
    if "agent_bonus_logs" not in existing:
        op.create_table(
            "agent_bonus_logs",
            sa.Column("id", sa.Integer(), primary_key=True),
            sa.Column("agent_id", sa.Integer(), sa.ForeignKey("agents.id", ondelete="CASCADE"), nullable=False),
            sa.Column("company_id", sa.Integer(), sa.ForeignKey("companies.id", ondelete="SET NULL"), nullable=True),
            sa.Column("balance_log_id", sa.Integer(), sa.ForeignKey("balance_logs.id", ondelete="SET NULL"), nullable=True),
            sa.Column("log_type", sa.String(30), nullable=False),
            sa.Column("base_amount", sa.Numeric(18, 2), nullable=False, server_default="0"),
            sa.Column("rate_percent", sa.Numeric(5, 2), nullable=False, server_default="0"),
            sa.Column("amount", sa.Numeric(18, 2), nullable=False),
            sa.Column("note", sa.String(255), nullable=True),
            sa.Column("created_by_id", sa.Integer(), sa.ForeignKey("users.id", ondelete="SET NULL"), nullable=True),
            sa.Column("created_at", sa.DateTime(), server_default=sa.text("NOW()")),
        )
        op.create_index("ix_agent_bonus_logs_agent_id", "agent_bonus_logs", ["agent_id"])
        op.create_index("ix_agent_bonus_logs_company_id", "agent_bonus_logs", ["company_id"])


def downgrade() -> None:
    op.drop_table("agent_bonus_logs")
    for name in ("total_paid_bonus", "total_earned_bonus", "bonus_balance", "commission_mode", "commission_percent"):
        op.drop_column("agents", name)
