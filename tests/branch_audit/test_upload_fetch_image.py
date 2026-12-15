"""Google rasmlardan sudralgan rasm: server URL dan yuklab beradi (/uploads/fetch-image).
Server ichki tarmog'i va fayl/ftp manzillari so'ralmasligi kerak (SSRF)."""
import pytest
from fastapi import HTTPException

from app.routers import uploads as u


@pytest.mark.parametrize("url", [
    "http://127.0.0.1/x.png", "http://localhost:8000/", "http://169.254.169.254/latest/meta-data",
    "http://10.0.0.5/a.jpg", "http://192.168.1.1/a.jpg", "http://[::1]/a", "file:///etc/passwd", "ftp://example.com/a.png",
])
def test_internal_and_non_http_urls_refused(url):
    with pytest.raises(HTTPException) as e:
        u._download_image(url)
    assert e.value.status_code == 400


def test_redirect_to_internal_refused(monkeypatch):
    class Resp:
        is_redirect, status_code, headers = True, 302, {"location": "http://127.0.0.1/secret.png"}
        def __enter__(self): return self
        def __exit__(self, *a): return False
    monkeypatch.setattr(u, "_public_host", lambda h: h != "127.0.0.1")
    monkeypatch.setattr(u.httpx, "stream", lambda *a, **k: Resp())
    with pytest.raises(HTTPException):
        u._download_image("https://images.example.com/a.png")


def test_endpoint_returns_image_bytes(client, mk, monkeypatch):
    _, _, _, user = mk.tenant()
    monkeypatch.setattr(u, "_download_image", lambda url: (b"\x89PNG fake", "image/png"))
    r = client.login(user).post("/api/uploads/fetch-image", json={"url": "https://example.com/a.png"})
    assert r.status_code == 200 and r.headers["content-type"] == "image/png" and r.content == b"\x89PNG fake"
