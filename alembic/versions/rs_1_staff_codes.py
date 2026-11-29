"""Kassaga kod bilan kirish: restaurant_staff_codes (korxona ichida noyob xodim kodi).

Additiv va takroriy xavfsiz.

Revision ID: rs_1
Revises: rf_1
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'rs_1'
down_revision: Union[str, Sequence[str], None] = 'rf_1'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    from alembic import context
    tables = set()
    if not context.is_offline_mode():
        tables = set(sa.inspect(op.get_bind()).get_table_names())
    if 'restaurant_staff_codes' not in tables:
        op.create_table(
            'restaurant_staff_codes',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('company_id', sa.Integer(), sa.ForeignKey('companies.id', ondelete='CASCADE'), nullable=False),
            sa.Column('user_id', sa.Integer(), sa.ForeignKey('users.id', ondelete='CASCADE'), nullable=False),
            sa.Column('code_hash', sa.String(64), nullable=False),
            sa.Column('code_len', sa.Integer(), nullable=False),
            sa.Column('updated_by', sa.Integer(), sa.ForeignKey('users.id', ondelete='SET NULL'), nullable=True),
            sa.Column('updated_at', sa.DateTime(), nullable=True),
            sa.UniqueConstraint('company_id', 'code_hash', name='uq_rest_staff_code'),
            sa.UniqueConstraint('company_id', 'user_id', name='uq_rest_staff_code_user'),
        )
        op.create_index('ix_restaurant_staff_codes_company_id', 'restaurant_staff_codes', ['company_id'])
        op.create_index('ix_restaurant_staff_codes_user_id', 'restaurant_staff_codes', ['user_id'])


def downgrade() -> None:
    op.drop_table('restaurant_staff_codes')
