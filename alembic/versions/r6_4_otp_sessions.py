"""OTP sessiyalari jadvali: otp_sessions.

Avval kod har bir gunicorn worker'ining xotirasida saqlanardi, tekshiruv boshqa worker'ga
tushsa "OTP sessiyasi noto'g'ri" xatosi chiqardi. Additiv va takroriy xavfsiz.

Revision ID: r6_4
Revises: r6_3
"""
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op

revision: str = 'r6_4'
down_revision: Union[str, Sequence[str], None] = 'r6_3'
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def _has_table(name: str) -> bool:
    from alembic import context
    if context.is_offline_mode():
        return False
    return name in sa.inspect(op.get_bind()).get_table_names()


def upgrade() -> None:
    if not _has_table('otp_sessions'):
        op.create_table(
            'otp_sessions',
            sa.Column('id', sa.String(64), primary_key=True),
            sa.Column('phone', sa.String(30), nullable=False),
            sa.Column('otp', sa.String(10), nullable=False),
            sa.Column('purpose', sa.String(20), nullable=False),
            sa.Column('expires_at', sa.DateTime(timezone=True), nullable=False),
            sa.Column('attempts', sa.Integer(), nullable=False, server_default='0'),
        )
        op.create_index('ix_otp_sessions_expires_at', 'otp_sessions', ['expires_at'])


def downgrade() -> None:
    if _has_table('otp_sessions'):
        op.drop_index('ix_otp_sessions_expires_at', table_name='otp_sessions')
        op.drop_table('otp_sessions')
