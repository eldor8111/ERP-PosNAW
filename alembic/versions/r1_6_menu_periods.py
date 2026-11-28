"""R1.6: vaqtga bog'liq menyu va narx — restaurant_menu_periods, restaurant_menu_period_rules.

Additiv va takroriy xavfsiz.

Revision ID: r1_6
Revises: r8_4
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r1_6'
down_revision: Union[str, Sequence[str], None] = 'r8_4'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    from alembic import context
    tables = set()
    if not context.is_offline_mode():
        tables = set(sa.inspect(op.get_bind()).get_table_names())
    if 'restaurant_menu_periods' not in tables:
        op.create_table(
            'restaurant_menu_periods',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('company_id', sa.Integer(), sa.ForeignKey('companies.id', ondelete='CASCADE'), nullable=False),
            sa.Column('branch_id', sa.Integer(), sa.ForeignKey('branches.id', ondelete='CASCADE'), nullable=True),
            sa.Column('name', sa.String(100), nullable=False),
            sa.Column('weekdays', sa.JSON(), nullable=True),
            sa.Column('start_time', sa.Time(), nullable=False),
            sa.Column('end_time', sa.Time(), nullable=False),
            sa.Column('is_active', sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column('sort_order', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('created_at', sa.DateTime(), nullable=True),
        )
        op.create_index('ix_restaurant_menu_periods_company_id', 'restaurant_menu_periods', ['company_id'])
        op.create_index('ix_restaurant_menu_periods_branch_id', 'restaurant_menu_periods', ['branch_id'])
    if 'restaurant_menu_period_rules' not in tables:
        op.create_table(
            'restaurant_menu_period_rules',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('period_id', sa.Integer(), sa.ForeignKey('restaurant_menu_periods.id', ondelete='CASCADE'),
                      nullable=False),
            sa.Column('product_id', sa.Integer(), sa.ForeignKey('products.id', ondelete='CASCADE'), nullable=True),
            sa.Column('category_id', sa.Integer(), sa.ForeignKey('categories.id', ondelete='CASCADE'), nullable=True),
            sa.Column('mode', sa.String(10), nullable=False),
            sa.Column('price', sa.Numeric(16, 2), nullable=True),
            sa.Column('pct', sa.Numeric(5, 2), nullable=True),
        )
        op.create_index('ix_restaurant_menu_period_rules_period_id', 'restaurant_menu_period_rules', ['period_id'])


def downgrade() -> None:
    op.drop_table('restaurant_menu_period_rules')
    op.drop_table('restaurant_menu_periods')
