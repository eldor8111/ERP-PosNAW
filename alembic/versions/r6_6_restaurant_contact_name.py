"""Yetkazish chekida mijoz ismi (bazaga qo'shilmagan mijoz): restaurant_orders.contact_name.

Additiv va takroriy xavfsiz (ustun bor bo'lsa qo'shilmaydi).

Revision ID: r6_6
Revises: r6_5
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r6_6'
down_revision: Union[str, Sequence[str], None] = 'r6_5'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c['name'] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if 'contact_name' not in _columns('restaurant_orders'):
        op.add_column('restaurant_orders', sa.Column('contact_name', sa.String(100), nullable=True))


def downgrade() -> None:
    if 'contact_name' in _columns('restaurant_orders'):
        op.drop_column('restaurant_orders', 'contact_name')
