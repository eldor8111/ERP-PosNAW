"""R8.4: mijozning tug'ilgan kuni (customers.birth_date) — restoran tug'ilgan kun chegirmasi uchun.

Additiv va takroriy xavfsiz.

Revision ID: r8_4
Revises: r8_3
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r8_4'
down_revision: Union[str, Sequence[str], None] = 'r8_3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    from alembic import context
    cols = set()
    if not context.is_offline_mode():
        cols = {c['name'] for c in sa.inspect(op.get_bind()).get_columns('customers')}
    if 'birth_date' not in cols:
        op.add_column('customers', sa.Column('birth_date', sa.Date(), nullable=True))


def downgrade() -> None:
    op.drop_column('customers', 'birth_date')
