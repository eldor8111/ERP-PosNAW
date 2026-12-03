"""POS MSR bank kartasi bilan kirish (users.card_hash, card_last4, card_pin_hash).

Additiv va takroriy xavfsiz.

Revision ID: r6_2
Revises: ai_3
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r6_2'
down_revision: Union[str, Sequence[str], None] = 'ai_3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _columns(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {c['name'] for c in sa.inspect(op.get_bind()).get_columns(table)}


def _indexes(table: str) -> set:
    from alembic import context
    if context.is_offline_mode():
        return set()
    return {i['name'] for i in sa.inspect(op.get_bind()).get_indexes(table)}


def upgrade() -> None:
    cols = _columns('users')
    if 'card_hash' not in cols:
        op.add_column('users', sa.Column('card_hash', sa.String(64), nullable=True))
    if 'card_last4' not in cols:
        op.add_column('users', sa.Column('card_last4', sa.String(4), nullable=True))
    if 'card_pin_hash' not in cols:
        op.add_column('users', sa.Column('card_pin_hash', sa.String(200), nullable=True))
    if 'ix_users_card_hash' not in _indexes('users'):
        op.create_index(
            'ix_users_card_hash', 'users', ['card_hash'], unique=True,
            postgresql_where=sa.text('card_hash IS NOT NULL'),
        )


def downgrade() -> None:
    op.drop_index('ix_users_card_hash', table_name='users')
    op.drop_column('users', 'card_pin_hash')
    op.drop_column('users', 'card_last4')
    op.drop_column('users', 'card_hash')
