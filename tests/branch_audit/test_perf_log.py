"""Sekin so'rovlar jurnali (app/core/perf_log.py): sekin API va SQL yoziladi, yo'ldagi id'lar {id} bo'ladi,
so'rov parametrlarining qiymatlari va SQL parametrlari jurnalga tushmaydi, 10 daqiqalik statistika chiqadi.

    python -m pytest tests/branch_audit/test_perf_log.py -q -p no:cacheprovider
"""
import logging

import pytest
from sqlalchemy import create_engine, text

from app.core import perf_log


class _Cap(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines = []

    def emit(self, record):
        self.lines.append(record.getMessage())


@pytest.fixture
def cap(monkeypatch):
    h = _Cap()
    perf_log._log.addHandler(h)
    perf_log._log.setLevel(logging.INFO)
    yield h
    perf_log._log.removeHandler(h)


def test_slow_request_logged_without_values(client, mk, cap, monkeypatch):
    monkeypatch.setattr(perf_log, "SLOW_REQ_MS", 0)
    c = mk.company()
    u = mk.user(c)
    client.login(u).get("/api/products/123456?search=maxfiy-qiymat&page=2")
    req = [x for x in cap.lines if x.startswith("REQ")]
    assert req, cap.lines
    line = next(x for x in req if "/api/products/" in x)
    assert "GET /api/products/{id}" in line and "?page,search" in line
    assert "maxfiy" not in line and "123456" not in line


def test_slow_sql_logged_without_parameters(cap, monkeypatch):
    monkeypatch.setattr(perf_log, "SLOW_SQL_MS", 0)
    eng = create_engine("sqlite://")
    perf_log.install_sql_timing(eng)
    with eng.connect() as conn:
        conn.execute(text("select :v as x"), {"v": "maxfiy-qiymat"})
    sql = [x for x in cap.lines if x.startswith("SQL")]
    assert sql and "select ? as x" in sql[-1] and "maxfiy" not in sql[-1]


def test_periodic_stat(cap, monkeypatch):
    monkeypatch.setattr(perf_log, "_stats", {})                   # boshqa testlar so'rovlari aralashmasin
    monkeypatch.setattr(perf_log, "_stats_since", 0)
    perf_log._record("GET /api/restaurant/offline/bootstrap", 40)
    stat = [x for x in cap.lines if x.startswith("STAT")]
    assert any("/api/restaurant/offline/bootstrap" in x for x in stat)


def test_products_list_without_trailing_slash_no_redirect(client, mk):
    c = mk.company()
    u = mk.user(c)
    res = client.login(u).get("/api/products?limit=5", follow_redirects=False)
    assert res.status_code == 200, res.status_code
