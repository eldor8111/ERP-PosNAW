"""Fast-food: kiosk va buyurtma raqami ekrani — restaurant_terminals.kind (waiter | kiosk | board).

Additiv va takroriy xavfsiz (mavjud planshetlar 'waiter' bo'lib qoladi).

Revision ID: rf_1
Revises: r1_6
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'rf_1'
down_revision: Union[str, Sequence[str], None] = 'r1_6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    from alembic import context
    cols = set()
    if not context.is_offline_mode():
        cols = {c['name'] for c in sa.inspect(op.get_bind()).get_columns('restaurant_terminals')}
    if 'kind' not in cols:
        op.add_column('restaurant_terminals', sa.Column('kind', sa.String(10), nullable=False, server_default='waiter'))


def downgrade() -> None:
    op.drop_column('restaurant_terminals', 'kind')
