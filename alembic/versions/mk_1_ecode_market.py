"""E-code Market mijoz ilovasi: ilova foydalanuvchilari, qurilmalar, do'kon sozlamasi

Faqat additiv: yangi jadvallar, customers.market_user_id (NULL), companies.market_enabled (false) va
companies.market_app_name (NULL; do'konning o'z brendli ilovasi, masalan OZOD MARKET -> "ASILBEK MARKET").
Telegram bot / Mini App xatti-harakati o'zgarmaydi.

Revision ID: mk_1
Revises: dr_1
Create Date: 2026-12-14
"""
from alembic import op

revision = 'mk_1'
down_revision = 'dr_1'
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("""
        CREATE TABLE IF NOT EXISTS market_users (
            id SERIAL PRIMARY KEY,
            phone VARCHAR(20) NOT NULL,
            name VARCHAR(100),
            is_active BOOLEAN NOT NULL DEFAULT true,
            created_at TIMESTAMP WITHOUT TIME ZONE,
            last_login_at TIMESTAMP WITHOUT TIME ZONE
        )
    """)
    op.execute("CREATE UNIQUE INDEX IF NOT EXISTS ix_market_users_phone ON market_users (phone)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_market_users_id ON market_users (id)")
    op.execute("""
        CREATE TABLE IF NOT EXISTS market_devices (
            id SERIAL PRIMARY KEY,
            market_user_id INTEGER NOT NULL REFERENCES market_users(id) ON DELETE CASCADE,
            device_id VARCHAR(100) NOT NULL,
            platform VARCHAR(20),
            app_version VARCHAR(20),
            fcm_token VARCHAR(300),
            updated_at TIMESTAMP WITHOUT TIME ZONE,
            CONSTRAINT uq_market_device_user_device UNIQUE (market_user_id, device_id)
        )
    """)
    op.execute("CREATE INDEX IF NOT EXISTS ix_market_devices_market_user_id ON market_devices (market_user_id)")
    op.execute("CREATE INDEX IF NOT EXISTS ix_market_devices_id ON market_devices (id)")
    op.execute("ALTER TABLE customers ADD COLUMN IF NOT EXISTS market_user_id INTEGER "
               "REFERENCES market_users(id) ON DELETE SET NULL")
    op.execute("CREATE INDEX IF NOT EXISTS ix_customers_market_user_id ON customers (market_user_id)")
    op.execute("ALTER TABLE companies ADD COLUMN IF NOT EXISTS market_enabled BOOLEAN NOT NULL DEFAULT false")
    op.execute("ALTER TABLE companies ADD COLUMN IF NOT EXISTS market_app_name VARCHAR(60)")


def downgrade() -> None:
    op.drop_column('companies', 'market_app_name')
    op.drop_column('companies', 'market_enabled')
    op.execute("DROP INDEX IF EXISTS ix_customers_market_user_id")
    op.drop_column('customers', 'market_user_id')
    op.execute("DROP TABLE IF EXISTS market_devices")
    op.execute("DROP TABLE IF EXISTS market_users")
