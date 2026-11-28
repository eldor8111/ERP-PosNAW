"""R8.2: restoran yetkazish va olib ketish (Telegram Mini App) — restaurant_orders yetkazish maydonlari,
restaurant_delivery_zones jadvali.

Additiv va takroriy xavfsiz (enum turlariga tegmaydi).

Revision ID: r8_2
Revises: r5_0
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r8_2'
down_revision: Union[str, Sequence[str], None] = 'r5_0'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None

ORDER_COLS = (
    ('source', lambda: sa.String(20), {}),
    ('delivery_status', lambda: sa.String(20), {}),
    ('delivery_address', lambda: sa.String(500), {}),
    ('delivery_lat', lambda: sa.Numeric(10, 7), {}),
    ('delivery_lng', lambda: sa.Numeric(10, 7), {}),
    ('contact_phone', lambda: sa.String(32), {}),
    ('delivery_fee', lambda: sa.Numeric(16, 2), {'nullable': False, 'server_default': '0'}),
    ('pay_method', lambda: sa.String(20), {}),
    ('accepted_at', lambda: sa.DateTime(), {}),
    ('ready_at', lambda: sa.DateTime(), {}),
    ('on_way_at', lambda: sa.DateTime(), {}),
    ('delivered_at', lambda: sa.DateTime(), {}),
)


def _insp():
    from alembic import context
    if context.is_offline_mode():
        return None
    return sa.inspect(op.get_bind())


def upgrade() -> None:
    insp = _insp()
    tables = set(insp.get_table_names()) if insp else set()
    if 'restaurant_delivery_zones' not in tables:
        op.create_table(
            'restaurant_delivery_zones',
            sa.Column('id', sa.Integer(), primary_key=True),
            sa.Column('company_id', sa.Integer(), sa.ForeignKey('companies.id', ondelete='CASCADE'), nullable=False),
            sa.Column('branch_id', sa.Integer(), sa.ForeignKey('branches.id', ondelete='CASCADE'), nullable=False),
            sa.Column('name', sa.String(100), nullable=False),
            sa.Column('kind', sa.String(10), nullable=False, server_default='radius'),
            sa.Column('center_lat', sa.Numeric(10, 7), nullable=True),
            sa.Column('center_lng', sa.Numeric(10, 7), nullable=True),
            sa.Column('radius_km', sa.Numeric(8, 2), nullable=True),
            sa.Column('polygon', sa.JSON(), nullable=True),
            sa.Column('fee', sa.Numeric(16, 2), nullable=False, server_default='0'),
            sa.Column('min_order', sa.Numeric(16, 2), nullable=False, server_default='0'),
            sa.Column('free_from', sa.Numeric(16, 2), nullable=True),
            sa.Column('eta_min', sa.Integer(), nullable=True),
            sa.Column('sort_order', sa.Integer(), nullable=False, server_default='0'),
            sa.Column('is_active', sa.Boolean(), nullable=False, server_default=sa.true()),
            sa.Column('created_at', sa.DateTime(), nullable=True),
        )
        op.create_index('ix_restaurant_delivery_zones_company_id', 'restaurant_delivery_zones', ['company_id'])
        op.create_index('ix_restaurant_delivery_zones_branch_id', 'restaurant_delivery_zones', ['branch_id'])

    cols = {c['name'] for c in insp.get_columns('restaurant_orders')} if insp else set()
    idx = {i['name'] for i in insp.get_indexes('restaurant_orders')} if insp else set()
    for name, typ, kw in ORDER_COLS:
        if name not in cols:
            op.add_column('restaurant_orders', sa.Column(name, typ(), nullable=kw.get('nullable', True),
                                                         server_default=kw.get('server_default')))
    if 'zone_id' not in cols:
        op.add_column('restaurant_orders', sa.Column(
            'zone_id', sa.Integer(), sa.ForeignKey('restaurant_delivery_zones.id', ondelete='SET NULL'), nullable=True))
    if 'courier_id' not in cols:
        op.add_column('restaurant_orders', sa.Column(
            'courier_id', sa.Integer(), sa.ForeignKey('couriers.id', ondelete='SET NULL'), nullable=True))
    if 'ix_restaurant_orders_courier_id' not in idx:
        op.create_index('ix_restaurant_orders_courier_id', 'restaurant_orders', ['courier_id'])
    if 'ix_rest_orders_delivery' not in idx:
        op.create_index('ix_rest_orders_delivery', 'restaurant_orders', ['company_id', 'branch_id', 'delivery_status'])


def downgrade() -> None:
    op.drop_index('ix_rest_orders_delivery', table_name='restaurant_orders')
    op.drop_index('ix_restaurant_orders_courier_id', table_name='restaurant_orders')
    op.drop_column('restaurant_orders', 'courier_id')
    op.drop_column('restaurant_orders', 'zone_id')
    for name, _, _ in reversed(ORDER_COLS):
        op.drop_column('restaurant_orders', name)
    op.drop_table('restaurant_delivery_zones')
