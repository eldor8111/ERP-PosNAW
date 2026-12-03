"""O'lcham (variant) rasmi: product_variants.image_url.

Additiv va takroriy xavfsiz (ustun bor bo'lsa qo'shilmaydi).

Revision ID: r6_3
Revises: r6_2
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r6_3'
down_revision: Union[str, Sequence[str], None] = 'r6_2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c['name'] for c in sa.inspect(op.get_bind()).get_columns(table)}


def upgrade() -> None:
    if 'image_url' not in _columns('product_variants'):
        op.add_column('product_variants', sa.Column('image_url', sa.Text(), nullable=True))


def downgrade() -> None:
    if 'image_url' in _columns('product_variants'):
        op.drop_column('product_variants', 'image_url')
