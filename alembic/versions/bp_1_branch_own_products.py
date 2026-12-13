"""filial sozlamasi: mahsulotlar ro'yxatida faqat shu filial tovarlari

Faqat additiv: yangi ustun false bilan, mavjud filiallar avvalgidek ishlaydi.

Revision ID: bp_1
Revises: m_uzum_r6
Create Date: 2026-12-13
"""
from alembic import op

revision = 'bp_1'
down_revision = 'm_uzum_r6'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("ALTER TABLE branches ADD COLUMN IF NOT EXISTS own_products_only BOOLEAN NOT NULL DEFAULT false")


def downgrade() -> None:
    op.drop_column('branches', 'own_products_only')
