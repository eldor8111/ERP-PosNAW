"""mijozlar: qarz toifalari (yashil/sariq/qizil) sozlamalari

Faqat additiv: yangi jadval, mavjud jadvallarga tegilmaydi.

Revision ID: dr_1
Revises: rp_1
Create Date: 2026-12-17
"""
from alembic import op

revision = 'dr_1'
down_revision = 'rp_1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS debt_risk_settings (
            company_id INTEGER PRIMARY KEY REFERENCES companies(id) ON DELETE CASCADE,
            min_amount NUMERIC(20, 2) NOT NULL DEFAULT 0,
            yellow_days INTEGER NOT NULL DEFAULT 7,
            red_days INTEGER NOT NULL DEFAULT 30,
            notify_admin BOOLEAN NOT NULL DEFAULT TRUE,
            notify_customer BOOLEAN NOT NULL DEFAULT FALSE,
            customer_every_days INTEGER NOT NULL DEFAULT 7,
            updated_at TIMESTAMP WITHOUT TIME ZONE
        )
    """)


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS debt_risk_settings")
