"""Buyurtma qatori o'lchami: orders.variant_id (Mini App'da o'lchamli tovar).

Additiv va takroriy xavfsiz (ustun bor bo'lsa qo'shilmaydi).

Revision ID: r6_5
Revises: r6_4
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r6_5'
down_revision: Union[str, Sequence[str], None] = 'r6_4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c['name'] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if 'variant_id' not in _columns('orders'):
        op.add_column('orders', sa.Column('variant_id', sa.Integer(),
                                          sa.ForeignKey('product_variants.id'), nullable=True))


def downgrade() -> None:
    if 'variant_id' in _columns('orders'):
        op.drop_column('orders', 'variant_id')
