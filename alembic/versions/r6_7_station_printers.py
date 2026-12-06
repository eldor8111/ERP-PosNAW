"""Filial bo'yicha printer manzillari: restaurant_station_printers (kassa cheki, har bir sex, sexsiz taomlar).

Saytda (Chop etish stansiyasi) belgilanadi, E-Code POS Restoran kassasi bootstrap orqali oladi.
Additiv va takroriy xavfsiz (jadval bor bo'lsa yaratilmaydi).

Revision ID: r6_7
Revises: r6_6
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r6_7'
down_revision: Union[str, Sequence[str], None] = 'r6_6'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_table(name: str) -> bool:
    from alembic import context
    if context.is_offline_mode():
        return False
    return sa.inspect(op.get_bind()).has_table(name)


def upgrade() -> None:
    if _has_table('restaurant_station_printers'):
        return
    op.create_table(
        'restaurant_station_printers',
        sa.Column('id', sa.Integer(), primary_key=True),
        sa.Column('company_id', sa.Integer(), sa.ForeignKey('companies.id', ondelete='CASCADE'), nullable=False),
        sa.Column('branch_id', sa.Integer(), sa.ForeignKey('branches.id', ondelete='CASCADE'), nullable=False),
        sa.Column('key', sa.String(20), nullable=False),
        sa.Column('target', sa.String(200), nullable=False),
        sa.Column('updated_at', sa.DateTime(), nullable=True),
        sa.UniqueConstraint('branch_id', 'key', name='uq_station_printer_branch_key'),
    )
    op.create_index('ix_restaurant_station_printers_company_id', 'restaurant_station_printers', ['company_id'])
    op.create_index('ix_restaurant_station_printers_branch_id', 'restaurant_station_printers', ['branch_id'])


def downgrade() -> None:
    if _has_table('restaurant_station_printers'):
        op.drop_table('restaurant_station_printers')
