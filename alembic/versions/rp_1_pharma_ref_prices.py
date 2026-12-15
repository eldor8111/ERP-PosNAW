"""dorixona: davlat referent narxlari ma'lumotnomasi (P.16)

Faqat additiv: yangi jadval, mavjud jadvallarga tegilmaydi.

Revision ID: rp_1
Revises: bp_1
Create Date: 2026-12-15
"""
from alembic import op

revision = 'rp_1'
down_revision = 'bp_1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS pharma_ref_prices (
            id SERIAL PRIMARY KEY,
            package_id INTEGER UNIQUE,
            pharm_id INTEGER,
            trade_name VARCHAR(300) NOT NULL,
            inn VARCHAR(300),
            manufacturer VARCHAR(300),
            package VARCHAR(600),
            reg_number VARCHAR(100),
            currency VARCHAR(50),
            limit_price NUMERIC(18, 4),
            wholesale_uzs NUMERIC(18, 2),
            retail_uzs NUMERIC(18, 2) NOT NULL,
            updated_at TIMESTAMP WITHOUT TIME ZONE
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_pharma_ref_prices_id ON pharma_ref_prices (id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_pharma_ref_prices_pharm_id ON pharma_ref_prices (pharm_id)")


def downgrade() -> None:
    op.execute("DROP TABLE IF EXISTS pharma_ref_prices")
