from fastapi import FastAPI  # type: ignore
from fastapi.middleware.cors import CORSMiddleware  # type: ignore
from fastapi.middleware.gzip import GZipMiddleware  # type: ignore
from fastapi.staticfiles import StaticFiles  # type: ignore
import asyncio
import re
import os
from dotenv import load_dotenv  # type: ignore
load_dotenv()
from contextlib import asynccontextmanager
from slowapi import _rate_limit_exceeded_handler  # type: ignore
from slowapi.errors import RateLimitExceeded  # type: ignore
from app.core.limiter import limiter  # type: ignore

from app.routers import (
    roles,
    auth, categories, inventory, products, product_search, product_import,
    reports, sales_report, finance_report, branch_reports, sales, users,
    suppliers, purchase_orders, transfers, inventory_counts,
    finance, customers, shifts, dashboard_mobile, currencies, api_keys,
    warehouses, branches, super_admin, companies, dashboard, promotions, roles, orders, shop, couriers, production, logistics, customer_profile, field_staff
)
from app.admin_tg_bot.bot_routers import admin_router
from app.routers import bin_locations, uploads, agents, telegram, lead, courier_bot  # type: ignore
from app.routers import label_templates as label_templates_router  # type: ignore  # T3.7
from app.routers import branch_prices as branch_prices_router  # type: ignore  # T4.3
from app.routers import mxik as mxik_router  # type: ignore
from app.routers import billing  # type: ignore
from app.routers import payme as payme_router  # type: ignore
from app.routers import uzum as uzum_router  # type: ignore
from app.routers import kassa  # type: ignore
from app.routers import loyalty as loyalty_router  # type: ignore  # T2.12
from app.routers import audit_logs as audit_logs_router  # type: ignore
from app.routers import sms as sms_router  # type: ignore
from app.routers import hippo as hippo_router  # type: ignore
from app.models import company  # noqa: F401 — ensure Alembic detects Company model
from app.models import agent  # noqa: F401 — ensure Alembic detects Agent model
from app.models import billing as billing_models  # noqa: F401 — ensure Alembic detects Tariff, BalanceLog
from app.models import bot_session  # noqa: F401 — ensure bot_sessions table exists
from app.models import payme_transaction  # noqa: F401 — ensure payme_transactions table exists
from app.models import uzum_transaction  # noqa: F401 — ensure uzum_transactions table exists
from app.models import uzum_market  # noqa: F401 — ensure uzum_market_* tables exist
from app.models import order  # noqa: F401 — ensure orders table exists
from app.models import marketplace  # noqa: F401 — ensure marketplace tables exist
from app.models import tg_marketing  # noqa: F401 — ensure Telegram AI order draft and campaign tables exist
from dotenv import load_dotenv
from app.services.scheduler import start_scheduler
from app.services.background_jobs import run_as_leader, background_jobs_enabled, env_flag


load_dotenv()

def _run_alembic_upgrade():
    """Alembic orqali barcha migratsiyalarni bajaradi (alembic upgrade head)."""
    import logging
    _log = logging.getLogger(__name__)
    try:
        from alembic.config import Config
        from alembic import command
        alembic_cfg = Config("alembic.ini")
        command.upgrade(alembic_cfg, "head")
        _log.info("[MIGRATION] Alembic upgrade head — muvaffaqiyatli")
    except Exception as e:
        _log.error("[MIGRATION] Alembic upgrade xatosi: %s", e)


def _run_auto_migrations(engine):
    """DB da mavjud bo'lmagan ustunlarni avtomatik qo'shadi. Har biri alohida tranzaksiya."""
    migrations = [
        "ALTER TABLE products ADD COLUMN IF NOT EXISTS extra_barcodes TEXT;",
        "ALTER TABLE products ADD COLUMN IF NOT EXISTS product_code VARCHAR(100);",
        "ALTER TABLE products ADD COLUMN IF NOT EXISTS extra_product_codes TEXT;",
        "CREATE INDEX IF NOT EXISTS ix_products_product_code ON products (product_code);",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(14,2) DEFAULT 0;",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) DEFAULT 0;",
        "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS payment_type VARCHAR(50);",
        # T0.7: model nullable=True; eski alembic (84a37ca12068) NOT NULL yaratgan bo'lishi mumkin
        "ALTER TABLE transactions ALTER COLUMN branch_id DROP NOT NULL;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS debt_due_date DATE;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS loyalty_points_earned INTEGER DEFAULT 0;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS loyalty_points_used INTEGER DEFAULT 0;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(14,2) DEFAULT 1;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS currency_id INTEGER;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS discount_amount NUMERIC(14,2) DEFAULT 0;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_cash NUMERIC(14,2) DEFAULT 0;",
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS paid_card NUMERIC(14,2) DEFAULT 0;",
        # ── Kategoriya is_deleted ──
        "ALTER TABLE categories ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN DEFAULT FALSE;",
        "CREATE INDEX IF NOT EXISTS ix_categories_is_deleted ON categories (is_deleted);",
        # ── Payme integratsiya ──
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS payme_merchant_id VARCHAR(50);",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS payme_secret_key VARCHAR(128);",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS payme_is_test BOOLEAN DEFAULT TRUE;",
        """CREATE TABLE IF NOT EXISTS payme_transactions (
            id               SERIAL PRIMARY KEY,
            company_id       INTEGER NOT NULL REFERENCES companies(id),
            payme_id         VARCHAR(25) UNIQUE NOT NULL,
            amount           BIGINT NOT NULL,
            state            INTEGER NOT NULL DEFAULT 1,
            reason           INTEGER,
            create_time      BIGINT,
            perform_time     BIGINT,
            cancel_time      BIGINT,
            account_org_code VARCHAR(20),
            log_id           INTEGER REFERENCES balance_logs(id),
            created_at       TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_payme_txn_company ON payme_transactions (company_id);",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_payme_txn_payme_id ON payme_transactions (payme_id);",
        # ── Uzum Bank integratsiya ──
        """CREATE TABLE IF NOT EXISTS uzum_transactions (
            id                 SERIAL PRIMARY KEY,
            company_id         INTEGER REFERENCES companies(id),
            trans_id           VARCHAR(64) UNIQUE NOT NULL,
            service_id         BIGINT NOT NULL,
            amount             BIGINT NOT NULL,
            status             VARCHAR(20) NOT NULL DEFAULT 'CREATED',
            account_identifier VARCHAR(100),
            payment_source     VARCHAR(50),
            tariff             VARCHAR(50),
            processing_ref     VARCHAR(100),
            phone              VARCHAR(50),
            card_type          INTEGER,
            trans_time         BIGINT,
            confirm_time       BIGINT,
            reverse_time       BIGINT,
            log_id             INTEGER REFERENCES balance_logs(id),
            raw_params         JSONB,
            created_at         TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_uzum_txn_company ON uzum_transactions (company_id);",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_uzum_txn_trans_id ON uzum_transactions (trans_id);",
        "CREATE INDEX IF NOT EXISTS ix_uzum_txn_status ON uzum_transactions (status);",
        """CREATE TABLE IF NOT EXISTS sale_payments (
            id SERIAL PRIMARY KEY,
            sale_id INTEGER NOT NULL REFERENCES sales(id) ON DELETE CASCADE,
            payment_type VARCHAR(50) NOT NULL,
            amount NUMERIC(14, 2) NOT NULL
        );""",
        """CREATE TABLE IF NOT EXISTS wallet_balances (
            id SERIAL PRIMARY KEY,
            wallet_id INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
            payment_type VARCHAR(50) NOT NULL,
            balance NUMERIC(14, 2) DEFAULT 0,
            UNIQUE(wallet_id, payment_type)
        );""",
        # ── Kassa yangi ustunlar ──
        "ALTER TABLE wallets ADD COLUMN IF NOT EXISTS is_open BOOLEAN DEFAULT TRUE;",
        "ALTER TABLE wallets ADD COLUMN IF NOT EXISTS opening_balance NUMERIC(14,2) DEFAULT 0;",
        "ALTER TABLE wallets ADD COLUMN IF NOT EXISTS opened_by INTEGER;",
        "ALTER TABLE wallets ADD COLUMN IF NOT EXISTS closed_by INTEGER;",
        "ALTER TABLE wallets ADD COLUMN IF NOT EXISTS opened_at TIMESTAMP;",
        "ALTER TABLE wallets ADD COLUMN IF NOT EXISTS closed_at TIMESTAMP;",
        # ── Kassa sessiyalari ──
        """CREATE TABLE IF NOT EXISTS kassa_sessions (
            id              SERIAL PRIMARY KEY,
            wallet_id       INTEGER NOT NULL REFERENCES wallets(id) ON DELETE CASCADE,
            company_id      INTEGER NOT NULL REFERENCES companies(id),
            opened_by       INTEGER REFERENCES users(id),
            closed_by       INTEGER REFERENCES users(id),
            opened_at       TIMESTAMP DEFAULT NOW(),
            closed_at       TIMESTAMP,
            opening_balance NUMERIC(14,2) DEFAULT 0,
            closing_summary JSONB,
            note            TEXT,
            status          VARCHAR(20) DEFAULT 'open'
        );""",
        "CREATE INDEX IF NOT EXISTS ix_kassa_sessions_company ON kassa_sessions(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_kassa_sessions_wallet ON kassa_sessions(wallet_id);",
# ── Kassa harakatlari ──
        """CREATE TABLE IF NOT EXISTS kassa_movements (
            id             SERIAL PRIMARY KEY,
            wallet_id      INTEGER REFERENCES wallets(id),
            company_id     INTEGER NOT NULL REFERENCES companies(id),
            session_id     INTEGER REFERENCES kassa_sessions(id),
            direction      VARCHAR(10) NOT NULL,
            payment_type   VARCHAR(30) NOT NULL DEFAULT 'cash',
            amount         NUMERIC(14,2) NOT NULL,
            reference_type VARCHAR(50),
            reference_id   INTEGER,
            description    TEXT,
            created_by     INTEGER REFERENCES users(id),
            created_at     TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_kassa_movements_company ON kassa_movements(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_kassa_movements_wallet ON kassa_movements(wallet_id);",
        "CREATE INDEX IF NOT EXISTS ix_kassa_movements_created ON kassa_movements(created_at);",
        # NOTE: user_wallets va sales.wallet_id — alembic migration orqali boshqariladi
        # ── Suppliers new columns/dependencies ──
        "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS debt_currency VARCHAR(10) NOT NULL DEFAULT 'UZS';",
        "ALTER TABLE suppliers ADD COLUMN IF NOT EXISTS debt_balances JSON NOT NULL DEFAULT '{}';",
        # ── CompanyBot bot_type ──
        """CREATE TABLE IF NOT EXISTS company_bots (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) UNIQUE,
            bot_token VARCHAR(100) NOT NULL UNIQUE,
            bot_username VARCHAR(100),
            bot_type VARCHAR(20) NOT NULL DEFAULT 'company',
            is_active BOOLEAN DEFAULT TRUE,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_company_bots_company_id ON company_bots(company_id);",
        "ALTER TABLE products ADD COLUMN IF NOT EXISTS expiry_date DATE;",
        # ── Sales multi-currency debt tracking ──
        "ALTER TABLE sales ADD COLUMN IF NOT EXISTS debt_amounts JSON DEFAULT '{}'::json;",
        # ── Telegram OTP Phone-Chat mapping ──
        """CREATE TABLE IF NOT EXISTS tg_phone_chats (
            id          SERIAL PRIMARY KEY,
            phone       VARCHAR(30) NOT NULL UNIQUE,
            chat_id     VARCHAR(50) NOT NULL,
            created_at  TIMESTAMP DEFAULT NOW(),
            updated_at  TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_tg_phone_chats_phone ON tg_phone_chats(phone);",
        # ── AI Chat Tarix ──
        """CREATE TABLE IF NOT EXISTS ai_chat_history (
            id         SERIAL PRIMARY KEY,
            user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            role       VARCHAR(10) NOT NULL,
            message    TEXT NOT NULL,
            intent     VARCHAR(50),
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_chat_history_user_company ON ai_chat_history(user_id, company_id);",
        "CREATE INDEX IF NOT EXISTS ix_chat_history_created ON ai_chat_history(created_at);",
        # ── FCM and Notifications ──
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS fcm_token VARCHAR(255);",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS daily_report_time VARCHAR(10) DEFAULT '17:30';",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS low_stock_alert BOOLEAN DEFAULT TRUE;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS expiration_alert BOOLEAN DEFAULT TRUE;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS debt_deadline_alert BOOLEAN DEFAULT TRUE;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS daily_report_enabled BOOLEAN DEFAULT TRUE;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS daily_report_recipients VARCHAR(50) DEFAULT 'owners_and_admins';",
        # ── Custom Roles ──
        """CREATE TABLE IF NOT EXISTS custom_roles (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            name VARCHAR(100) NOT NULL,
            permissions JSONB DEFAULT '{}'::jsonb
        );""",
        "CREATE INDEX IF NOT EXISTS ix_custom_roles_company_id ON custom_roles(company_id);",
        # ── Bildirish Nomalar ──
        """CREATE TABLE IF NOT EXISTS announcements (
            id         SERIAL PRIMARY KEY,
            title      VARCHAR(200) NOT NULL,
            message    TEXT NOT NULL,
            company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE,
            is_active  BOOLEAN DEFAULT TRUE,
            expires_at TIMESTAMP,
            created_by INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_announcements_company ON announcements(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_announcements_active ON announcements(is_active);",
        # ── AI vositalari audit jurnali (app/models/ai_audit.py) ──
        # Jadval yo'qligida har bir AI Copilot vosita chaqiruvi xato berardi.
        """CREATE TABLE IF NOT EXISTS ai_audit_logs (
            id                    SERIAL PRIMARY KEY,
            request_id            VARCHAR(50),
            conversation_id       VARCHAR(50),
            company_id            INTEGER NOT NULL REFERENCES companies(id),
            user_id               INTEGER NOT NULL REFERENCES users(id),
            prompt                TEXT,
            tool_name             VARCHAR(100),
            tool_arguments        JSON,
            permission            VARCHAR(100),
            risk_level            VARCHAR(20),
            status                VARCHAR(20) NOT NULL,
            confirmation_required BOOLEAN DEFAULT FALSE,
            confirmation_id       VARCHAR(50),
            result_summary        TEXT,
            error                 TEXT,
            execution_time_ms     DOUBLE PRECISION,
            created_at            TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_request_id ON ai_audit_logs(request_id);",
        "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_conversation_id ON ai_audit_logs(conversation_id);",
        "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_company_id ON ai_audit_logs(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_user_id ON ai_audit_logs(user_id);",
        "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_tool_name ON ai_audit_logs(tool_name);",
        "CREATE INDEX IF NOT EXISTS ix_ai_audit_logs_confirmation_id ON ai_audit_logs(confirmation_id);",
        # ── AI kutilayotgan amallar (app/models/pending_action.py) ──
        """CREATE TABLE IF NOT EXISTS pending_actions (
            id                    VARCHAR(50) PRIMARY KEY,
            company_id            INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            user_id               INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            tool_name             VARCHAR(100) NOT NULL,
            tool_arguments        JSON NOT NULL,
            description           TEXT,
            status                VARCHAR(20) NOT NULL DEFAULT 'pending',
            created_at            TIMESTAMP DEFAULT NOW(),
            expires_at            TIMESTAMP NOT NULL,
            executed_at           TIMESTAMP,
            result_summary        TEXT
        );""",
        "CREATE INDEX IF NOT EXISTS ix_pending_actions_id ON pending_actions(id);",
        "CREATE INDEX IF NOT EXISTS ix_pending_actions_company_id ON pending_actions(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_pending_actions_user_id ON pending_actions(user_id);",
        "CREATE INDEX IF NOT EXISTS ix_pending_actions_tool_name ON pending_actions(tool_name);",
        "CREATE INDEX IF NOT EXISTS ix_pending_actions_status ON pending_actions(status);",
        "CREATE INDEX IF NOT EXISTS ix_pending_actions_expires_at ON pending_actions(expires_at);",
        # ── Xarid va ta'minotchi qarzi (app/services/supplier_ledger.py) ──
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS exchange_rate NUMERIC(14,4);",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_debt NUMERIC(18,4);",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_debt_currency VARCHAR(10);",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_debt_extra JSON;",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS exchange_rates JSON;",
        "ALTER TABLE po_items ADD COLUMN IF NOT EXISTS new_sale_price NUMERIC(16,4);",
        "ALTER TABLE po_items ADD COLUMN IF NOT EXISTS new_wholesale_price NUMERIC(16,4);",
        "ALTER TABLE transactions ADD COLUMN IF NOT EXISTS meta JSON;",
        # ── Marketplace agentlari modullari ──
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS marketplace_agents_enabled BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS subscription_ends_at TIMESTAMP;",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS is_trial BOOLEAN DEFAULT FALSE;",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS paid_amount NUMERIC(18, 2) DEFAULT 0;",
        """CREATE TABLE IF NOT EXISTS marketplace_agent_categories (
            id SERIAL PRIMARY KEY,
            user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            category_id INTEGER NOT NULL,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_marketplace_agent_categories_user ON marketplace_agent_categories(user_id);",
        "CREATE INDEX IF NOT EXISTS ix_marketplace_agent_categories_cat ON marketplace_agent_categories(category_id);",
        """CREATE TABLE IF NOT EXISTS marketplace_products (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            name VARCHAR(255) NOT NULL,
            description TEXT,
            price NUMERIC(18, 2) NOT NULL DEFAULT 0,
            qty NUMERIC(18, 2) NOT NULL DEFAULT 0,
            category_id INTEGER NOT NULL,
            barcode VARCHAR(100),
            sku VARCHAR(100),
            images JSON DEFAULT '[]'::json,
            status VARCHAR(50) DEFAULT 'draft',
            reject_reason TEXT,
            purchase_order_id INTEGER,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_mp_prod_company ON marketplace_products(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_mp_prod_agent ON marketplace_products(agent_id);",
        "CREATE INDEX IF NOT EXISTS ix_mp_prod_cat ON marketplace_products(category_id);",
        "CREATE INDEX IF NOT EXISTS ix_mp_prod_status ON marketplace_products(status);",
        """CREATE TABLE IF NOT EXISTS marketplace_agent_transactions (
            id SERIAL PRIMARY KEY,
            agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            order_id INTEGER,
            transaction_type VARCHAR(50) NOT NULL,
            amount NUMERIC(18, 2) NOT NULL,
            note TEXT,
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_mp_txn_agent ON marketplace_agent_transactions(agent_id);",
        """CREATE TABLE IF NOT EXISTS marketplace_agent_notifications (
            id SERIAL PRIMARY KEY,
            agent_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            title VARCHAR(255) NOT NULL,
            body VARCHAR(1000) NOT NULL,
            notif_type VARCHAR(50) DEFAULT 'general',
            data JSON DEFAULT '{}'::json,
            is_read BOOLEAN DEFAULT FALSE,
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_mp_notif_agent ON marketplace_agent_notifications(agent_id);",
        # ── T0.21: bin_locations ni korxona va omborga bog'lash ──
        "ALTER TABLE bin_locations ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id);",
        "ALTER TABLE bin_locations ADD COLUMN IF NOT EXISTS warehouse_id INTEGER REFERENCES warehouses(id);",
        "CREATE INDEX IF NOT EXISTS ix_bin_locations_company_id ON bin_locations(company_id);",
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_indexes WHERE indexname='ix_bin_locations_code' AND indexdef ILIKE 'CREATE UNIQUE%') THEN DROP INDEX ix_bin_locations_code; CREATE INDEX ix_bin_locations_code ON bin_locations(code); END IF; END $$;",
        # Backfill: eski global qatorni uni ishlatayotgan har bir korxonaga alohida nusxalash
        "INSERT INTO bin_locations (code, label, is_active, created_at, company_id) SELECT DISTINCT bl.code, bl.label, bl.is_active, bl.created_at, p.company_id FROM bin_locations bl JOIN products p ON p.bin_location = bl.code AND p.company_id IS NOT NULL WHERE bl.company_id IS NULL AND NOT EXISTS (SELECT 1 FROM bin_locations x WHERE x.company_id = p.company_id AND x.code = bl.code AND x.warehouse_id IS NULL);",
        "DELETE FROM bin_locations bl WHERE bl.company_id IS NULL AND EXISTS (SELECT 1 FROM products p WHERE p.bin_location = bl.code AND p.company_id IS NOT NULL);",
        "UPDATE bin_locations SET company_id = (SELECT id FROM companies LIMIT 1) WHERE company_id IS NULL AND (SELECT count(*) FROM companies) = 1;",
        "UPDATE bin_locations SET is_active = FALSE WHERE company_id IS NULL AND is_active IS NOT FALSE;",
        "CREATE UNIQUE INDEX IF NOT EXISTS uq_bin_locations_company_wh_code ON bin_locations (company_id, COALESCE(warehouse_id, 0), code);",
        # ── T0.23: BOM sarf me'yori faqat musbat (NOT VALID: eski noto'g'ri qatorlarga tegmaydi) ──
        "DO $$ BEGIN IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='ck_bom_items_qty_positive') THEN ALTER TABLE bom_items ADD CONSTRAINT ck_bom_items_qty_positive CHECK (quantity_per_unit > 0) NOT VALID; END IF; END $$;",
        # ── T0.22: API kalitlarini korxonaga bog'lash (egasiz eski kalitlar nofaol qilinadi, o'chirilmaydi) ──
        "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS company_id INTEGER REFERENCES companies(id) ON DELETE CASCADE;",
        "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS created_by INTEGER REFERENCES users(id) ON DELETE SET NULL;",
        "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS key_prefix VARCHAR(12);",
        "ALTER TABLE api_keys ADD COLUMN IF NOT EXISTS last_used_at TIMESTAMP;",
        "CREATE INDEX IF NOT EXISTS ix_api_keys_company_id ON api_keys(company_id);",
        "UPDATE api_keys SET is_active = FALSE WHERE company_id IS NULL AND is_active IS DISTINCT FROM FALSE;",
        # ── Dala xodimlari reja va tashriflar ──
        "ALTER TABLE agent_visits ADD COLUMN IF NOT EXISTS planned_date DATE;",
        "ALTER TABLE agent_visits ADD COLUMN IF NOT EXISTS status VARCHAR(20) DEFAULT 'visited';",
        "ALTER TABLE agent_visits ALTER COLUMN check_in_at DROP NOT NULL;",
        "CREATE INDEX IF NOT EXISTS ix_agent_visits_planned_date ON agent_visits(planned_date);",
        "CREATE INDEX IF NOT EXISTS ix_agent_visits_status ON agent_visits(status);",
        # ── Hippo ERP Distribyutsiya va Yetkazma boshqaruvi ──
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS stock_deduct_stage VARCHAR(30) DEFAULT 'order_confirmed';",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS agent_order_geo_radius_check BOOLEAN DEFAULT TRUE;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS default_delivery_radius_m INTEGER DEFAULT 250;",
        "ALTER TABLE sale_deliveries ADD COLUMN IF NOT EXISTS loaded_at TIMESTAMP;",
        "ALTER TABLE sale_deliveries ADD COLUMN IF NOT EXISTS loaded_by INTEGER;",
        "ALTER TABLE sale_deliveries ADD COLUMN IF NOT EXISTS delivery_radius_m INTEGER;",
        "ALTER TABLE sale_deliveries ADD COLUMN IF NOT EXISTS stock_deducted BOOLEAN DEFAULT FALSE;",
        # ── Pullik paketlar (modullar) va BHM ──
        """CREATE TABLE IF NOT EXISTS feature_packages (
            id SERIAL PRIMARY KEY,
            code VARCHAR(50) UNIQUE NOT NULL,
            name VARCHAR(100) NOT NULL,
            description TEXT,
            bhm_percent DOUBLE PRECISION,
            price_per_month NUMERIC(12, 2) DEFAULT 0,
            is_active BOOLEAN DEFAULT TRUE,
            sort_order INTEGER DEFAULT 0,
            created_at TIMESTAMP DEFAULT NOW(),
            updated_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_feature_packages_code ON feature_packages(code);",
        """CREATE TABLE IF NOT EXISTS company_packages (
            id SERIAL PRIMARY KEY,
            company_id INTEGER NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
            package_code VARCHAR(50) NOT NULL,
            starts_at TIMESTAMP,
            ends_at TIMESTAMP,
            is_active BOOLEAN DEFAULT TRUE,
            is_trial BOOLEAN DEFAULT FALSE,
            purchased_at TIMESTAMP DEFAULT NOW(),
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_company_packages_company ON company_packages(company_id);",
        "CREATE INDEX IF NOT EXISTS ix_company_packages_code ON company_packages(package_code);",
        "ALTER TABLE company_packages ADD COLUMN IF NOT EXISTS auto_renew BOOLEAN NOT NULL DEFAULT FALSE;",
        "UPDATE company_packages SET auto_renew = TRUE WHERE package_code = 'pharmacy' AND company_id IN (SELECT id FROM companies WHERE org_code = '58189629' OR name ILIKE '%MUHAYYO%' OR pharmacy_enabled = TRUE);",
        "ALTER TABLE customers ADD COLUMN IF NOT EXISTS receipt_format VARCHAR(20) DEFAULT NULL;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS receipt_format VARCHAR(20) DEFAULT 'text';",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS tg_protect_content BOOLEAN DEFAULT FALSE;",
        # D1.1: Dorixona moduli
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS pharmacy_enabled BOOLEAN NOT NULL DEFAULT FALSE;",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS pharmacy_settings JSON;",
        # R0.2: biznes turi va restoran sozlamalari (alembic r0_1 bilan bir xil)
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS business_type VARCHAR(20) NOT NULL DEFAULT 'retail';",
        "ALTER TABLE companies ADD COLUMN IF NOT EXISTS restaurant_settings JSON;",
        "ALTER TABLE tariffs ADD COLUMN IF NOT EXISTS business_type VARCHAR(20) NOT NULL DEFAULT 'retail';",
        # R1: restoran menyusi (alembic r1_1 bilan bir xil; FK va CHECK alembic'da)
        "ALTER TABLE products ADD COLUMN IF NOT EXISTS item_kind VARCHAR(20) NOT NULL DEFAULT 'goods';",
        "ALTER TABLE products ADD COLUMN IF NOT EXISTS station_id INTEGER;",
        "ALTER TABLE categories ADD COLUMN IF NOT EXISTS station_id INTEGER;",
        "ALTER TABLE boms ADD COLUMN IF NOT EXISTS created_by INTEGER;",
        "ALTER TABLE boms ADD COLUMN IF NOT EXISTS output_qty NUMERIC(14, 3);",
        "ALTER TABLE boms ADD COLUMN IF NOT EXISTS output_weight_g NUMERIC(10, 1);",
        "ALTER TABLE boms ADD COLUMN IF NOT EXISTS cooking_time_min INTEGER;",
        "ALTER TABLE boms ADD COLUMN IF NOT EXISTS instructions TEXT;",
        "ALTER TABLE boms ADD COLUMN IF NOT EXISTS version INTEGER NOT NULL DEFAULT 1;",
        "ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS gross_qty NUMERIC(14, 4);",
        "ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS net_qty NUMERIC(14, 4);",
        "ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS loss_cold_pct NUMERIC(5, 2);",
        "ALTER TABLE bom_items ADD COLUMN IF NOT EXISTS loss_hot_pct NUMERIC(5, 2);",
        # R3: xodim PIN kodi (users jadvali har so'rovda o'qiladi — alembic'siz ham ustun bo'lsin)
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS pin_hash VARCHAR(200);",
        # POS MSR bank kartasi bilan kirish (faqat HMAC-SHA256 xesh + oxirgi 4 raqam)
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS card_hash VARCHAR(64);",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS card_last4 VARCHAR(4);",
        "ALTER TABLE users ADD COLUMN IF NOT EXISTS card_pin_hash VARCHAR(200);",
        "CREATE UNIQUE INDEX IF NOT EXISTS ix_users_card_hash ON users(card_hash) WHERE card_hash IS NOT NULL;",
        # Dorixona moduli: alembic (d1_3, d3_3) bilan bir xil, server alembic'siz ishga tushsa ham ustunlar bo'lsin
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_invoice_number VARCHAR(100);",
        "ALTER TABLE purchase_orders ADD COLUMN IF NOT EXISTS supplier_invoice_date DATE;",
        "ALTER TABLE po_items ADD COLUMN IF NOT EXISTS lot_number VARCHAR(100);",
        "ALTER TABLE po_items ADD COLUMN IF NOT EXISTS manufacture_date TIMESTAMP;",
        "ALTER TABLE categories ADD COLUMN IF NOT EXISTS markup_pct NUMERIC(6, 2);",
        "ALTER TABLE batches ADD COLUMN IF NOT EXISTS status VARCHAR(20);",
        "ALTER TABLE batches ADD COLUMN IF NOT EXISTS status_reason VARCHAR(500);",
        "ALTER TABLE batches ADD COLUMN IF NOT EXISTS status_changed_at TIMESTAMP;",
        "ALTER TABLE batches ADD COLUMN IF NOT EXISTS status_changed_by INTEGER REFERENCES users(id);",
        "UPDATE customers SET receipt_format = NULL WHERE receipt_format = 'text';",
        # Hamkor agentlar bonus tizimi
        "ALTER TABLE agents ADD COLUMN IF NOT EXISTS commission_percent NUMERIC(5, 2) NOT NULL DEFAULT 10;",
        "ALTER TABLE agents ADD COLUMN IF NOT EXISTS commission_mode VARCHAR(20) NOT NULL DEFAULT 'all';",
        "ALTER TABLE agents ADD COLUMN IF NOT EXISTS bonus_balance NUMERIC(18, 2) NOT NULL DEFAULT 0;",
        "ALTER TABLE agents ADD COLUMN IF NOT EXISTS total_earned_bonus NUMERIC(18, 2) NOT NULL DEFAULT 0;",
        "ALTER TABLE agents ADD COLUMN IF NOT EXISTS total_paid_bonus NUMERIC(18, 2) NOT NULL DEFAULT 0;",
        """CREATE TABLE IF NOT EXISTS agent_bonus_logs (
            id SERIAL PRIMARY KEY,
            agent_id INTEGER NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
            company_id INTEGER REFERENCES companies(id) ON DELETE SET NULL,
            balance_log_id INTEGER REFERENCES balance_logs(id) ON DELETE SET NULL,
            log_type VARCHAR(30) NOT NULL,
            base_amount NUMERIC(18, 2) NOT NULL DEFAULT 0,
            rate_percent NUMERIC(5, 2) NOT NULL DEFAULT 0,
            amount NUMERIC(18, 2) NOT NULL,
            note VARCHAR(255),
            created_by_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
            created_at TIMESTAMP DEFAULT NOW()
        );""",
        "CREATE INDEX IF NOT EXISTS ix_agent_bonus_logs_agent_id ON agent_bonus_logs(agent_id);",
        "CREATE INDEX IF NOT EXISTS ix_agent_bonus_logs_company_id ON agent_bonus_logs(company_id);",
    ]
    _sa_text = __import__('sqlalchemy').text
    pg = engine.dialect.name == "postgresql"
    done = _auto_migration_catalog(engine) if pg else None
    skipped = 0
    for sql in migrations:
        # "ADD COLUMN IF NOT EXISTS" ustun bor bo'lsa ham jadvalga ACCESS EXCLUSIVE qulf so'raydi: uzoq tranzaksiya
        # ortida navbatda turib, shu jadvalga keladigan BARCHA so'rovlarni to'xtatadi (har worker qayta tug'ilganda
        # 2-5 s muzlash). Shuning uchun bajarilganlari katalog bo'yicha o'tkazib yuboriladi.
        if done is not None and _auto_migration_done(sql, done):
            skipped += 1
            continue
        try:
            with engine.connect() as conn:
                if pg:  # kerakli DDL ham qulfni uzoq kutmasin: kutolmasa keyingi ishga tushishda qayta urinadi
                    conn.execute(_sa_text("SET lock_timeout = '2s'"))
                conn.execute(_sa_text(sql))
                conn.commit()
        except Exception as e:
            print(f"[AUTO-MIGRATION] skip: {e}")
    if done is not None:
        print(f"[AUTO-MIGRATION] {len(migrations) - skipped} ta bajarildi, {skipped} ta allaqachon bor (o'tkazildi)")


_AM_ADD_COL = re.compile(r"^\s*ALTER TABLE\s+(\w+)\s+ADD COLUMN IF NOT EXISTS\s+(\w+)", re.I)
_AM_DROP_NN = re.compile(r"^\s*ALTER TABLE\s+(\w+)\s+ALTER COLUMN\s+(\w+)\s+DROP NOT NULL", re.I)
_AM_INDEX = re.compile(r"^\s*CREATE (?:UNIQUE )?INDEX IF NOT EXISTS\s+(\w+)", re.I)
_AM_TABLE = re.compile(r"^\s*CREATE TABLE IF NOT EXISTS\s+(\w+)", re.I)


def _auto_migration_catalog(engine):
    """Joriy sxemadagi ustunlar (nullable bilan), jadvallar va indekslar; o'qilmasa None (hammasi bajariladi)."""
    from sqlalchemy import text as _t
    try:
        with engine.connect() as conn:
            cols = {(t, c): n == "YES" for t, c, n in conn.execute(_t(
                "SELECT table_name, column_name, is_nullable FROM information_schema.columns "
                "WHERE table_schema = current_schema()"))}
            rels = {r for (r,) in conn.execute(_t(
                "SELECT c.relname FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace "
                "WHERE n.nspname = current_schema() AND c.relkind IN ('r', 'p', 'i')"))}
        return {"cols": cols, "rels": rels}
    except Exception as e:
        print(f"[AUTO-MIGRATION] katalog o'qilmadi: {e}")
        return None


def _auto_migration_done(sql, cat):
    m = _AM_ADD_COL.match(sql)
    if m:
        return (m.group(1).lower(), m.group(2).lower()) in cat["cols"]
    m = _AM_DROP_NN.match(sql)
    if m:
        return cat["cols"].get((m.group(1).lower(), m.group(2).lower())) is True
    m = _AM_INDEX.match(sql) or _AM_TABLE.match(sql)
    if m:
        return m.group(1).lower() in cat["rels"]
    return False


def _create_missing_tables(engine):
    """Modelda bor, lekin bazada yo'q jadvallarni yaratadi (mavjud jadvallarga tegmaydi).
    Masalan, platform_settings alembic df9132535f4b migratsiyasida xato bilan o'chirilgan edi —
    Super Admin sozlamalari 500 berar, to'lov sahifasida namunaviy karta ma'lumoti chiqardi."""
    from sqlalchemy import inspect
    from app.database import Base
    try:
        existing = set(inspect(engine).get_table_names())
    except Exception as e:
        print(f"[AUTO-MIGRATION] jadvallar ro'yxati olinmadi: {e}")
        return
    for table in Base.metadata.sorted_tables:
        if table.name in existing:
            continue
        try:
            table.create(bind=engine, checkfirst=True)
            print(f"[AUTO-MIGRATION] jadval yaratildi: {table.name}")
        except Exception as e:  # parallel ishga tushgan worker allaqachon yaratgan bo'lishi mumkin
            print(f"[AUTO-MIGRATION] skip {table.name}: {e}")


# T2.6: mijoz qarzi jurnali (customer_debt_log) — mavjud qarzlar uchun bir martalik `opening` qatorlari.
# Idempotent: jurnalida qatori bor mijozga tegmaydi. Alembic `t2_6_customer_debt_log` bilan bir xil SQL.
CUSTOMER_DEBT_LOG_BACKFILL_SQL = [
    # debt_balances JSON dagi har bir musbat chelak uchun
    """INSERT INTO customer_debt_log (company_id, customer_id, branch_id, kind, currency, delta, delta_uzs, rate, reason, created_at)
       SELECT c.company_id, c.id, c.branch_id, 'opening', upper(left(e.key, 3)), e.value::numeric,
              e.value::numeric * COALESCE((SELECT cu.rate FROM currencies cu
                   WHERE upper(cu.code) = upper(e.key) AND (cu.company_id = c.company_id OR cu.company_id IS NULL)
                   ORDER BY (cu.company_id IS NULL), cu.id LIMIT 1), 1),
              COALESCE((SELECT cu.rate FROM currencies cu
                   WHERE upper(cu.code) = upper(e.key) AND (cu.company_id = c.company_id OR cu.company_id IS NULL)
                   ORDER BY (cu.company_id IS NULL), cu.id LIMIT 1), 1),
              'Boshlang''ich qarz (jurnal ochilganda ko''chirildi)', NOW()
       FROM customers c, json_each_text(CASE WHEN json_typeof(c.debt_balances::json) = 'object' THEN c.debt_balances::json ELSE '{}'::json END) e
       WHERE c.company_id IS NOT NULL AND c.debt_balances IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM customer_debt_log l WHERE l.customer_id = c.id)
         AND (CASE WHEN e.value ~ '^[0-9]+([.][0-9]+)?([eE][-+]?[0-9]+)?$' THEN e.value::numeric ELSE 0 END) > 0.005""",
    # debt_balances bo'sh, lekin eski debt_balance musbat bo'lsa (UZS)
    """INSERT INTO customer_debt_log (company_id, customer_id, branch_id, kind, currency, delta, delta_uzs, rate, reason, created_at)
       SELECT c.company_id, c.id, c.branch_id, 'opening', 'UZS', c.debt_balance, c.debt_balance, 1,
              'Boshlang''ich qarz (jurnal ochilganda ko''chirildi)', NOW()
       FROM customers c
       WHERE c.company_id IS NOT NULL AND c.debt_balance > 0.005
         AND NOT EXISTS (SELECT 1 FROM customer_debt_log l WHERE l.customer_id = c.id)""",
]


def _backfill_customer_debt_log(engine):
    """Jadval `_create_missing_tables` bilan yaratilgach, mavjud qarzlarni jurnalga ko'chiradi (bir marta)."""
    _sa_text = __import__('sqlalchemy').text
    for sql in CUSTOMER_DEBT_LOG_BACKFILL_SQL:
        try:
            with engine.connect() as conn:
                conn.execute(_sa_text(sql))
                conn.commit()
        except Exception as e:
            print(f"[AUTO-MIGRATION] customer_debt_log backfill skip: {e}")


def _seed_default_feature_packages():
    """Bazada pullik paketlar (modullar) bo'lmasa standart paketlarni kiritadi."""
    try:
        from app.database import SessionLocal
        from app.models.billing import FeaturePackage
        db = SessionLocal()
        pkgs = [
            {
                'code': 'manufacturing',
                'name': 'Ishlab chiqarish',
                'description': 'Retseptura, ishlab chiqarish buyurtmalari, tannarx va xom ashyo nazorati',
                'bhm_percent': 25.0,
                'price_per_month': 110000,
                'sort_order': 1
            },
            {
                'code': 'distribution',
                'name': 'Distribyutorlar va logistika',
                'description': 'Distribyutorlar, marshrutlar, transport, dala xodimlari, mobil ilovalar',
                'bhm_percent': 25.0,
                'price_per_month': 110000,
                'sort_order': 2
            },
            {
                'code': 'delivery_automation',
                'name': 'Yetkazib berish avtomatikasi',
                'description': 'Buyurtma yetkazilganda sotuv avtomatik yaratiladi',
                'bhm_percent': 10.0,
                'price_per_month': 44000,
                'sort_order': 3
            },
            {
                'code': 'pharmacy',
                'name': 'Dorixona',
                'description': "Seriya va yaroqlilik muddati nazorati, muddati o'tgan dorini bloklash, "
                               "ta'sir etuvchi modda va analoglar, retseptli sotuv, dorixona hisobotlari",
                'bhm_percent': 25.0,
                'price_per_month': 110000,
                'sort_order': 4
            },
            {
                'code': 'uzum_market',
                'name': 'Uzum Market integratsiyasi',
                'description': "Katalog bog'lash, real vaqtda qoldiq va narx sinxronizatsiyasi, "
                               "stiker/nakladnoy qadoqlash, vozvratlar va sof foyda (P&L) hisobotlari",
                'bhm_percent': 25.0,
                'price_per_month': 110000,
                'sort_order': 5
            }
        ]
        for p in pkgs:
            exists = db.query(FeaturePackage).filter(FeaturePackage.code == p['code']).first()
            if not exists:
                db.add(FeaturePackage(**p))
        db.commit()
        db.close()
    except Exception as e:
        print(f"[SEED] feature_packages skip: {e}")


def _check_database_role_security(engine):
    """
    Tekshiradi: Ilova DB ulanishi superuser yoki BYPASSRLS huquqiga ega emasligini.
    Serverda ilova faqat superuser bo'lmagan, BYPASSRLS bo'lmagan rol (masalan, ecode_app)
    bilan ulanishi shart, aks holda Row Level Security (RLS) chetlab o'tiladi.
    """
    import logging
    _log = logging.getLogger(__name__)
    try:
        from sqlalchemy import text
        with engine.connect() as conn:
            row = conn.execute(text("SELECT current_user, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user;")).fetchone()
            if row:
                user, is_super, is_bypass = row[0], bool(row[1]), bool(row[2])
                if is_super or is_bypass:
                    msg = (
                        f"[SECURITY WARNING] Ilova bazaga yuqori imtiyozli rol bilan ulangan: "
                        f"user='{user}', rolsuper={is_super}, rolbypassrls={is_bypass}. "
                        "Production rejimida ilova faqat superuser bo'lmagan va BYPASSRLS bo'lmagan rol (masalan, ecode_app) "
                        "bilan ulanishi shart, aks holda Row Level Security (RLS) chetlab o'tiladi!"
                    )
                    _log.warning(msg)
                    is_prod = os.environ.get("ENV", "production").lower() in ("production", "prod")
                    strict = os.environ.get("STRICT_RLS_CHECK", "0").lower() in ("1", "true")
                    if is_prod and strict:
                        raise RuntimeError(f"Ishga tushirish to'xtatildi (STRICT_RLS_CHECK=1): {msg}")
    except RuntimeError:
        raise
    except Exception as e:
        _log.warning("[SECURITY] DB rol tekshiruvi xatosi: %s", e)


@asynccontextmanager
async def lifespan(app: FastAPI):
    from app.admin_tg_bot.bot_manager import main as run_admin_bot_polling
    from app.database import engine
    from app.models.bot_session import BotSession
    from app.models.tg_phone_chat import TgPhoneChat
    from app.models.ai_chat_history import AiChatHistory

    # 0. DB roli va RLS xavfsizligi tekshiruvi
    _check_database_role_security(engine)

    BotSession.__table__.create(bind=engine, checkfirst=True)
    TgPhoneChat.__table__.create(bind=engine, checkfirst=True)
    AiChatHistory.__table__.create(bind=engine, checkfirst=True)

    # 1. Alembic migratsiyalar
    # _run_alembic_upgrade()
    # 2. Qo'shimcha SQL migratsiyalar (Payme va boshqalar)
    _run_auto_migrations(engine)
    # 3. Modelda bor, bazada yo'q jadvallar
    _create_missing_tables(engine)
    _backfill_customer_debt_log(engine)
    # 4. Standart paketlar
    _seed_default_feature_packages()
    _pharmacy_catalog.seed_pharma_substances()  # D2.1: umumiy dori moddalari (idempotent)
    from app.services.uzum_market_service import register_uzum_stock_sync_hooks
    register_uzum_stock_sync_hooks()
    # T3.15: scheduler va admin bot polling ko'p worker'da faqat bitta "rahbar" jarayonda ishlaydi
    # (background_leases ijarasi). RUN_BACKGROUND_JOBS=0 — web jarayon ularni ishga tushirmaydi
    # (alohida `python -m app.worker` jarayoni bajaradi).
    scheduler_task = admin_bot_task = tg_dev_poller_task = None
    # ENABLE_SCHEDULER / ENABLE_ADMIN_BOT (=0) alohida o'chirish uchun saqlangan (jamoa sozlamasi)
    if background_jobs_enabled():
        if env_flag("ENABLE_SCHEDULER") == "1":
            scheduler_task = asyncio.create_task(run_as_leader("scheduler", start_scheduler))
        if env_flag("ENABLE_ADMIN_BOT") == "1":
            admin_bot_task = asyncio.create_task(run_as_leader("admin_bot", run_admin_bot_polling))
    from app.config import settings as _app_settings
    if getattr(_app_settings, "TG_CUSTOMER_POLLING", False) and (getattr(_app_settings, "ENV", "") or "").lower() == "development":
        from app.services.tg_dev_poller import run_customer_bot_polling
        tg_dev_poller_task = asyncio.create_task(run_customer_bot_polling())
    # Qotishlarga qarshi: ishga tushishdagi ~700 ming obyekt (modullar, mapperlar, sxemalar) GC'dan chiqariladi.
    # Aks holda to'liq (gen2) GC har safar ularni aylanib ~0.3-0.7 s butun jarayonni (barcha so'rovlarni) to'xtatadi.
    import gc
    gc.collect()
    gc.freeze()
    gc.set_threshold(10000, 20, 20)   # yosh obyektlar uchun kamroq, qisqa yig'ishlar
    # birinchi so'rovlarda yuklangan (lazy) modullar ham 2 daqiqadan keyin muzlatiladi
    asyncio.get_running_loop().call_later(120, gc.freeze)
    yield
    # Clean shutdown
    for task in [scheduler_task, admin_bot_task, tg_dev_poller_task]:
        if task is None:
            continue
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass

_enable_docs = (
    os.environ.get("ENABLE_DOCS", "1").lower() in ("1", "true", "yes")
    or os.environ.get("ENV", "production").lower() == "development"
)

_cors_origins_env = os.environ.get("CORS_ORIGINS", "")
if _cors_origins_env:
    _cors_origins = [o.strip() for o in _cors_origins_env.split(",") if o.strip()]
else:
    import logging as _logging
    _logging.getLogger(__name__).warning(
        "CORS_ORIGINS sozlanmagan — barcha domenga ochiq (*). "
        "Production uchun .env faylida CORS_ORIGINS=https://sizning-domen.uz ni belgilang."
    )
    _cors_origins = ["*"]

app = FastAPI(
    title="ERP/POS Tizimi",
    description="Ombor va Savdo Boshqaruv Tizimi",
    version="1.0.0",
    docs_url="/api/docs" if _enable_docs else None,
    redoc_url="/api/redoc" if _enable_docs else None,
    openapi_url="/api/openapi.json" if _enable_docs else None,
    lifespan=lifespan,
)

if _enable_docs:
    from fastapi.responses import RedirectResponse  # type: ignore

    @app.get("/docs", include_in_schema=False)
    async def _redirect_docs():
        return RedirectResponse(url="/api/docs")

    @app.get("/redoc", include_in_schema=False)
    async def _redirect_redoc():
        return RedirectResponse(url="/api/redoc")

    @app.get("/openapi.json", include_in_schema=False)
    async def _redirect_openapi():
        return RedirectResponse(url="/api/openapi.json")

# Rate limiting
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)  # type: ignore[arg-type]


# T0.9: mavjud bo'lmagan/begona yozuvga havola (FK) va boshqa yaxlitlik xatolari umumiy 500 o'rniga 409.
# Sessiya `get_db` da yopiladi, shuning uchun bu yerda rollback qilinmaydi; xato to'liq logga yoziladi.
from sqlalchemy.exc import IntegrityError as _IntegrityError  # type: ignore
from fastapi.responses import JSONResponse as _JSONResponse  # type: ignore


@app.exception_handler(_IntegrityError)
async def _integrity_error_handler(request, exc):
    __import__("logging").getLogger(__name__).error(
        "IntegrityError %s %s: %s", request.method, request.url.path, exc, exc_info=exc
    )
    return _JSONResponse(
        status_code=409,
        content={"detail": "Ma'lumot bog'lanishi buzildi (mavjud bo'lmagan yoki begona yozuvga havola)"},
    )

# T3.5: tarif limiti — 403 + {code: "TARIFF_LIMIT", limit, current}. `detail` satr bo'lib qoladi
# (eski mijozlar toast.error(detail) bilan ishlashda davom etadi).
from app.utils.tariff_check import TariffLimitError as _TariffLimitError  # noqa: E402


@app.exception_handler(_TariffLimitError)
async def _tariff_limit_handler(request, exc):
    return _JSONResponse(
        status_code=403,
        content={"detail": exc.detail, "code": exc.code, "limit": exc.limit, "current": exc.current},
        headers=getattr(exc, "headers", None),
    )

# T1.13: ustun uzunligidan oshgan qiymat (masalan uzun telefon) 500 o'rniga 422.
# Sessiya `get_db` da yopiladi, shuning uchun bu yerda rollback qilinmaydi.
from sqlalchemy.exc import DataError as _DataError  # type: ignore


@app.exception_handler(_DataError)
async def _data_error_handler(request, exc):
    __import__("logging").getLogger(__name__).warning(
        "DataError %s %s: %s", request.method, request.url.path, exc
    )
    return _JSONResponse(
        status_code=422,
        content={"detail": "Kiritilgan qiymat maydon uzunligidan oshib ketdi"},
    )

from starlette.middleware.base import BaseHTTPMiddleware # type: ignore
class ForceHTTPSMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        # Nginx ba'zan HTTPS ni bildirmaydi, shuning uchun manual https qilamiz (agar savdo.e-code.uz bo'lsa)
        host = request.headers.get("host", "").lower()
        if "savdo.e-code.uz" in host or "e-code.uz" in host:
            request.scope["scheme"] = "https"
        return await call_next(request)

app.add_middleware(ForceHTTPSMiddleware)
app.add_middleware(GZipMiddleware, minimum_size=500)
# Sekin so'rovlar jurnali (logs/slow.log): sekin API, sekin SQL va har 10 daqiqalik so'rovlar statistikasi
from app.core.perf_log import SlowRequestMiddleware, install_sql_timing  # noqa: E402
from app.database import engine as _perf_engine  # noqa: E402
install_sql_timing(_perf_engine)
app.add_middleware(SlowRequestMiddleware)
# "/api/sales" <-> "/api/sales/" kabi farqlarda 307 qayta yo'naltirish (ikki marta so'rov) va 405 bo'lmasin
from app.core.slash_alias import SlashAliasMiddleware  # noqa: E402
app.add_middleware(SlashAliasMiddleware, routes_app=app)
app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["X-Total-Count"],  # C4.1: /fiscal/unfiscalized va ro'yxat endpointlari uchun
)

API_PREFIX = "/api"

from app.routers import hippo as hippo_router  # type: ignore
from app.admin_tg_bot.bot_routers import admin_router
from app.routers import ai_analytics, ai_products, ai_reports
from app.routers import ai_assistant as ai_assistant_router  # E-code AI yordamchi (Claude)
app.include_router(auth.router, prefix=API_PREFIX)
app.include_router(roles.router, prefix=API_PREFIX)
app.include_router(users.router, prefix=API_PREFIX)
app.include_router(roles.router, prefix=API_PREFIX + "/roles")
app.include_router(categories.router, prefix=API_PREFIX)
app.include_router(product_search.router, prefix=API_PREFIX)
app.include_router(product_import.router, prefix=API_PREFIX)
app.include_router(products.router, prefix=API_PREFIX)
app.include_router(inventory.router, prefix=API_PREFIX)
app.include_router(sales.router, prefix=API_PREFIX)
app.include_router(reports.router, prefix=API_PREFIX)
app.include_router(sales_report.router, prefix=API_PREFIX)
app.include_router(finance_report.router, prefix=API_PREFIX)
app.include_router(branch_reports.router, prefix=API_PREFIX)
app.include_router(suppliers.router, prefix=API_PREFIX)
app.include_router(purchase_orders.router, prefix=API_PREFIX)
app.include_router(transfers.router, prefix=API_PREFIX)
app.include_router(audit_logs_router.router, prefix=API_PREFIX)
app.include_router(inventory_counts.router, prefix=API_PREFIX)
app.include_router(finance.router, prefix=API_PREFIX)
app.include_router(customers.router, prefix=API_PREFIX)
app.include_router(loyalty_router.router, prefix=API_PREFIX)
app.include_router(customer_profile.router, prefix=API_PREFIX)
app.include_router(shifts.router, prefix=API_PREFIX)
app.include_router(dashboard_mobile.router, prefix=API_PREFIX)
app.include_router(currencies.router, prefix=API_PREFIX)
app.include_router(api_keys.router, prefix=API_PREFIX)
app.include_router(warehouses.router, prefix=API_PREFIX)
app.include_router(branches.router, prefix=API_PREFIX)
app.include_router(companies.router, prefix=API_PREFIX)
app.include_router(super_admin.router, prefix=API_PREFIX)
app.include_router(bin_locations.router, prefix=API_PREFIX)
app.include_router(label_templates_router.router, prefix=API_PREFIX)  # T3.7
app.include_router(uploads.router, prefix=API_PREFIX)
app.include_router(agents.router, prefix=API_PREFIX)
app.include_router(telegram.router, prefix=API_PREFIX)
app.include_router(dashboard.router, prefix=API_PREFIX)
app.include_router(billing.router, prefix=API_PREFIX)
app.include_router(lead.router, prefix=API_PREFIX)
app.include_router(payme_router.router, prefix=API_PREFIX)
app.include_router(uzum_router.router, prefix=API_PREFIX)
app.include_router(uzum_router.router)  # /uzum/* to'g'ridan-to'g'ri webhooklar uchun
app.include_router(kassa.router, prefix=API_PREFIX)
app.include_router(mxik_router.router, prefix=API_PREFIX)
app.include_router(sms_router.router, prefix=API_PREFIX)
# T3.18: /hippo/* HIPPO_SERVER_ENABLED=false bo'lsa so'rov paytida 404 beradi (router ichidagi dependency);
# yoqilganda rol (POS rollari) va fiscal_devices bo'yicha korxona/filial tekshiruvi ishlaydi.
app.include_router(hippo_router.router, prefix=API_PREFIX)
from app.routers import fiscal_devices as _fiscal_devices_router  # noqa: E402  # T3.18
from app.routers import payment_terminals as _payment_terminals_router  # noqa: E402  # T3.18
from app.routers import payment_reconciliation as _payment_reconciliation_router  # noqa: E402  # T3.18
app.include_router(_fiscal_devices_router.router, prefix=API_PREFIX)
from app.routers import fiscal as _fiscal_router  # noqa: E402  # T4.2: fiskal qamrov hisoboti
app.include_router(_fiscal_router.router, prefix=API_PREFIX)
app.include_router(_payment_terminals_router.router, prefix=API_PREFIX)
app.include_router(_payment_reconciliation_router.router, prefix=API_PREFIX)
app.include_router(admin_router, prefix=API_PREFIX)
app.include_router(ai_analytics.router, prefix=API_PREFIX)
app.include_router(ai_products.router, prefix=API_PREFIX)
app.include_router(ai_reports.router, prefix=API_PREFIX)
app.include_router(ai_assistant_router.router, prefix=API_PREFIX)
app.include_router(promotions.router, prefix=API_PREFIX)
app.include_router(branch_prices_router.router, prefix=API_PREFIX)  # T4.3
app.include_router(orders.router, prefix=API_PREFIX)
app.include_router(couriers.router, prefix=API_PREFIX)
app.include_router(production.router, prefix=API_PREFIX)
app.include_router(logistics.router, prefix=API_PREFIX)
app.include_router(field_staff.router, prefix=API_PREFIX)
from app.routers.mobile import routers as _mobile_routers  # noqa: E402
for _r in _mobile_routers:
    app.include_router(_r, prefix=API_PREFIX)
from app.routers import marketplace_admin as _marketplace_admin  # noqa: E402
app.include_router(_marketplace_admin.router, prefix=API_PREFIX)
app.include_router(courier_bot.router, prefix=API_PREFIX)
app.include_router(shop.router, prefix=API_PREFIX)
from app.routers import branch_plans as _branch_plans_router, staff_reports as _staff_reports_router  # noqa: E402  # T4.7
app.include_router(_branch_plans_router.router, prefix=API_PREFIX)  # T4.7: filial savdo rejasi
app.include_router(_staff_reports_router.router, prefix=API_PREFIX)  # T4.7: ish soati va komissiya hisobotlari
from app.routers import approvals as _approvals_router  # noqa: E402  # T4.6
app.include_router(_approvals_router.router, prefix=API_PREFIX)  # T4.6: tasdiqlash qoidalari va so'rovlari
from app.routers import pharmacy_catalog as _pharmacy_catalog  # noqa: E402  # D2.1
app.include_router(_pharmacy_catalog.router, prefix=API_PREFIX)  # D2.1: dori moddalari ma'lumotnomasi
from app.routers import pharmacy_defektura as _pharmacy_defektura_router  # noqa: E402  # D4.3
app.include_router(_pharmacy_defektura_router.router, prefix=API_PREFIX)  # D4.3: defektura va buyurtma tavsiyasi
from app.routers import pharmacy_reports as _pharmacy_reports_router  # noqa: E402  # D4.1
app.include_router(_pharmacy_reports_router.router, prefix=API_PREFIX)  # D4.1: muddat hisoboti va dalolatnoma
from app.routers import pharmacy_analytics as _pharmacy_analytics_router  # noqa: E402  # D4.5
app.include_router(_pharmacy_analytics_router.router, prefix=API_PREFIX)  # D4.5: modda/ishlab chiqaruvchi/ustama tahlili
from app.routers import pharmacy_batches as _pharmacy_batches_router  # noqa: E402  # D3.3
app.include_router(_pharmacy_batches_router.router, prefix=API_PREFIX)  # D3.3: partiya holatlari (karantin/brak/qaytarib olingan)
from app.routers import pharmacy_marking as _pharmacy_marking_router  # noqa: E402  # D3.2
app.include_router(_pharmacy_marking_router.router, prefix=API_PREFIX)  # D3.2: markirovka kodlari (kirim, sotuv, qaytarish)
from app.routers import pharmacy_journals as _pharmacy_journals_router  # noqa: E402  # D4.4
app.include_router(_pharmacy_journals_router.router, prefix=API_PREFIX)  # D4.4: nazoratdagi dorilar va retsept jurnallari
from app.routers import pharmacy_recall as _pharmacy_recall_router  # noqa: E402  # D4.2
app.include_router(_pharmacy_recall_router.router, prefix=API_PREFIX)  # D4.2: seriya kuzatuvi va qaytarib olish
from app.routers import pharmacy_units as _pharmacy_units_router  # noqa: E402  # D2.4
app.include_router(_pharmacy_units_router.router, prefix=API_PREFIX)  # D2.4: quti/blister/dona birliklari
from app.routers import restaurant as _restaurant_router  # noqa: E402  # R0
app.include_router(_restaurant_router.router, prefix=API_PREFIX)  # R0: restoran rejimi (sozlamalar, sexlar, zal va stollar)
from app.routers import restaurant_menu as _restaurant_menu_router  # noqa: E402  # R1
app.include_router(_restaurant_menu_router.router, prefix=API_PREFIX)  # R1: restoran menyusi, tex kartalar, sexlar
from app.routers import restaurant_floor as _restaurant_floor_router  # noqa: E402  # R2
app.include_router(_restaurant_floor_router.router, prefix=API_PREFIX)  # R2: zallar, stollar va zal sxemasi
from app.routers import restaurant_orders as _restaurant_orders_router  # noqa: E402  # R3
app.include_router(_restaurant_orders_router.router, prefix=API_PREFIX)  # R3: restoran cheklari, oshxona tiketlari, PIN
from app.routers import restaurant_reports as _restaurant_reports_router  # noqa: E402  # 12-bo'lim
app.include_router(_restaurant_reports_router.router, prefix=API_PREFIX)  # Restoran hisobotlari
from app.routers import restaurant_kds as _restaurant_kds_router  # noqa: E402  # R4.2
app.include_router(_restaurant_kds_router.router, prefix=API_PREFIX)  # R4.2: oshxona ekrani (KDS)
from app.routers import restaurant_print as _restaurant_print_router  # noqa: E402  # R4.1
app.include_router(_restaurant_print_router.router, prefix=API_PREFIX)  # R4.1: oshxona tiketlari chop etish navbati
from app.routers import restaurant_stops as _restaurant_stops_router  # noqa: E402  # R1.5
app.include_router(_restaurant_stops_router.router, prefix=API_PREFIX)  # R1.5: stop-list va porsiya hisoblagichi
from app.routers import restaurant_terminal as _restaurant_terminal_router  # noqa: E402  # R6.1
app.include_router(_restaurant_terminal_router.router, prefix=API_PREFIX)  # R6.1: ofitsiant planshetlari (boshqaruv)
app.include_router(_restaurant_terminal_router.public, prefix=API_PREFIX)  # R6.1: planshetda PIN bilan kirish
from app.routers import restaurant_production as _restaurant_production_router  # noqa: E402  # R7.2
app.include_router(_restaurant_production_router.router, prefix=API_PREFIX)  # R7.2: yarim tayyor mahsulot tayyorlash
from app.routers import restaurant_reservations as _restaurant_reservations_router  # noqa: E402  # R8.1
app.include_router(_restaurant_reservations_router.router, prefix=API_PREFIX)  # R8.1: stol bron qilish
from app.routers import restaurant_offline as _restaurant_offline_router  # noqa: E402  # R5.0
app.include_router(_restaurant_offline_router.router, prefix=API_PREFIX)  # R5.0: E-Code POS Restoran oflayn sinxronlash
from app.routers import restaurant_delivery as _restaurant_delivery_router  # noqa: E402  # R8.2
app.include_router(_restaurant_delivery_router.router, prefix=API_PREFIX)  # R8.2: yetkazish va olib ketish paneli
from app.routers import restaurant_qr as _restaurant_qr_router  # noqa: E402  # R8.3
app.include_router(_restaurant_qr_router.public, prefix=API_PREFIX)  # R8.3: stol QR menyusi (ochiq)
app.include_router(_restaurant_qr_router.router, prefix=API_PREFIX)  # R8.3: QR kodlar va chaqiruvlar
from app.routers import restaurant_customers as _restaurant_customers_router  # noqa: E402  # R8.4
app.include_router(_restaurant_customers_router.router, prefix=API_PREFIX)  # R8.4: mijozlar va sodiqlik
from app.routers import restaurant_menu_periods as _restaurant_menu_periods_router  # noqa: E402  # R1.6
app.include_router(_restaurant_menu_periods_router.router, prefix=API_PREFIX)  # R1.6: vaqtga bog'liq menyu va narx
from app.routers import restaurant_kiosk as _restaurant_kiosk_router  # noqa: E402  # fast-food
app.include_router(_restaurant_kiosk_router.public, prefix=API_PREFIX)  # fast-food: kiosk va raqam ekrani (qurilma)
app.include_router(_restaurant_kiosk_router.router, prefix=API_PREFIX)  # fast-food: raqam ekrani (xodim)
from app.routers import uzum_market as _uzum_market_router  # noqa: E402  # Uzum Market Seller OpenAPI
app.include_router(_uzum_market_router.router, prefix=API_PREFIX)
from app.routers import tg_marketing as _tg_marketing_router  # noqa: E402  # Telegram AI savdo va reklama kampaniyalari
app.include_router(_tg_marketing_router.router, prefix=API_PREFIX)

# Serve uploaded static files
import os
os.makedirs("static/uploads/products", exist_ok=True)
app.mount("/static", StaticFiles(directory="static"), name="static")


@app.get("/", tags=["Root"])
def root():
    return {
        "app": "ERP/POS Tizimi",
        "version": "1.0.0",
        "docs": "/docs",
        "status": "running",
    }


@app.get("/health", tags=["Root"])
def health():
    return {"status": "ok"}


@app.get("/api/health", tags=["Root"])
def api_health():
    return {"status": "ok"}
