"""Restoran menyusi: kategoriya (menyu bo'limi) rasmi — kassa ilovasida bo'lim kartochkasida ko'rinadi.

Revision ID: rc_1
Revises: px_1
"""
import sqlalchemy as sa
from alembic import op

revision = "rc_1"
down_revision = "px_1"
branch_labels = None
depends_on = None


def upgrade():
    cols = {c["name"] for c in sa.inspect(op.get_bind()).get_columns("categories")}
    if "image_url" not in cols:
        op.add_column("categories", sa.Column("image_url", sa.Text(), nullable=True))


def downgrade():
    op.drop_column("categories", "image_url")
