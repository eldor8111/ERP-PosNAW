import os
import time

# Set default timezone to Asia/Tashkent for the Python process
if hasattr(time, "tzset"):
    os.environ['TZ'] = 'Asia/Tashkent'
    time.tzset()
else:
    # Windows C runtime IANA nomini ("Asia/Tashkent") tushunmaydi va uni UTC
    # deb oladi — date.today()/datetime.now() 5 soat orqada qolardi. POSIX
    # ko'rinishi: UTC+5, yozgi vaqt yo'q (Toshkent).
    os.environ['TZ'] = 'UZT-5'

from sqlalchemy import create_engine, event
from sqlalchemy.orm import declarative_base, sessionmaker

from app.config import settings

from sqlalchemy.engine import make_url as _make_url

# Ko'p qatorli UPDATE/DELETE (masalan revizyada minglab qator) bitta-bitta emas, 100 talik paketda yuboriladi.
# Faqat psycopg2 drayverida bor (serverda); psycopg (v3) o'zi paketlaydi.
_batch_kw = (
    {"executemany_mode": "values_plus_batch"}
    if _make_url(settings.DATABASE_URL).get_dialect().driver == "psycopg2" else {}
)

engine = create_engine(
    settings.DATABASE_URL,
    # har jarayonga 10+10: 6 worker + fon jarayoni ham Postgres max_connections (100) ichida qoladi
    pool_size=10,
    max_overflow=10,       # Ortiqcha ulanishlar
    pool_pre_ping=True,    # Ulanish tirikligini tekshiradi
    pool_recycle=900,      # 15 daqiqada yangilash (Supabase idle timeout oldini olish)
    pool_timeout=20,       # 20 soniya kutadi
    connect_args={
        "sslmode": "prefer",
        "connect_timeout": 10,          # Ulanish 10 soniyada bajarilsin
        "options": "-c statement_timeout=15000",  # 15 soniyadan uzun query xato qaytarsin
    },
    execution_options={"no_parameters": False},
    **_batch_kw,
)

@event.listens_for(engine, "connect")
def set_timezone(dbapi_connection, connection_record):
    cursor = dbapi_connection.cursor()
    try:
        cursor.execute("SET TIME ZONE 'Asia/Tashkent';")
        dbapi_connection.commit()
    except Exception:
        try:
            dbapi_connection.rollback()
        except Exception:
            pass
    finally:
        cursor.close()

SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)

Base = declarative_base()


def get_db():
    db = SessionLocal()
    try:
        yield db
    finally:
        db.close()

