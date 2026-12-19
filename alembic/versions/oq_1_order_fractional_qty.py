"""Buyurtma miqdori kasr bo'lishi mumkin (0,5 kg, 1,25 m): orders.quantity INTEGER -> NUMERIC(14,3)

Revision ID: oq_1
Revises: mk_1
"""
from alembic import op

revision = 'oq_1'
down_revision = 'mk_1'
branch_labels = None
depends_on = None


def upgrade():
    op.execute("ALTER TABLE orders ALTER COLUMN quantity TYPE NUMERIC(14,3) USING quantity::numeric")


def downgrade():
    op.execute("ALTER TABLE orders ALTER COLUMN quantity TYPE INTEGER USING round(quantity)::integer")
