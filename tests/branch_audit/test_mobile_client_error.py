"""Telefon ilovasi xato hisoboti (POST /mobile/client-error) audit jurnaliga yoziladi.

Ishga tushirish (repo ildizidan):
    python -m pytest tests/branch_audit/test_mobile_client_error.py -q -p no:cacheprovider
"""
from app.models.audit_log import AuditLog
from app.models.user import UserRole


def test_client_error_logged_per_company(db, mk, client):
    c, b, wh, admin = mk.tenant(UserRole.admin)
    cashier = mk.user(c, role=UserRole.cashier, branch=b)
    r = client.login(cashier).post('/api/mobile/client-error', json={
        'app': 'dokon', 'version': '1.4.20', 'message': 'Null check operator', 'stack': '#0 main', 'device': 'android 14'})
    assert r.status_code == 200, r.text
    log = db.query(AuditLog).filter(AuditLog.action == 'mobile.error', AuditLog.company_id == c.id).one()
    assert log.user_id == cashier.id
    assert log.new_values['message'] == 'Null check operator' and log.new_values['version'] == '1.4.20'
    assert client.login(cashier).post('/api/mobile/client-error', json={'message': 'x' * 3000}).status_code == 422
