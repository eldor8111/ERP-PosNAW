"""R8.3: stol QR menyusi — restaurant_tables.qr_token, restaurant_table_calls jadvali.

Additiv va takroriy xavfsiz (enum turlariga tegmaydi).

Revision ID: r8_3
Revises: r8_2
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r8_3'
down_revision: Union[str, Sequence[str], None] = 'r8_2'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _insp():
    from alembic import context
    if context.is_offline_mode():
        return None
    return sa.inspect(op.get_bind())


def upgrade() -> None:
    insp = _insp()
    tables = set(insp.get_table_names()) if insp else set()
    cols = {c['name'] for c in insp.get_columns('restaurant_tables')} if insp else set()
    idx = {i['name'] for i in insp.get_indexes('restaurant_tables')} if insp else set()
    if 'qr_token' not in cols:
        op.add_column('restaurant_tables', sa.Column('qr_token', sa.String(40), nullable=True))
    if 'ix_restaurant_tables_qr_token' not in idx:
        op.create_index('ix_restaurant_tables_qr_token', 'restaurant_tables', ['qr_token'], unique=True)
    if 'restaurant_table_calls' not in tables:
        op.create_table(
            'restaurant_table_calls',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('company_id', sa.Integer(), sa.ForeignKey('companies.id', ondelete='CASCADE'), nullable=False),
            sa.Column('branch_id', sa.Integer(), sa.ForeignKey('branches.id', ondelete='CASCADE'), nullable=False),
            sa.Column('table_id', sa.Integer(), sa.ForeignKey('restaurant_tables.id', ondelete='CASCADE'), nullable=False),
            sa.Column('order_id', sa.Integer(), sa.ForeignKey('restaurant_orders.id', ondelete='SET NULL'), nullable=True),
            sa.Column('kind', sa.String(10), nullable=False),
            sa.Column('created_at', sa.DateTime(), nullable=True),
            sa.Column('resolved_at', sa.DateTime(), nullable=True),
            sa.Column('resolved_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
        )
        for c in ('company_id', 'branch_id', 'table_id', 'created_at'):
            op.create_index(f'ix_restaurant_table_calls_{c}', 'restaurant_table_calls', [c])


def downgrade() -> None:
    op.drop_table('restaurant_table_calls')
    op.drop_index('ix_restaurant_tables_qr_token', table_name='restaurant_tables')
    op.drop_column('restaurant_tables', 'qr_token')
