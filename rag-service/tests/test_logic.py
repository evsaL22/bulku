"""Uji logika layanan dengan artefak sintetis (tanpa mengunduh model). Jalankan: python tests/test_logic.py"""
import json, os, sys, tempfile
from pathlib import Path
import numpy as np

tmp = Path(tempfile.mkdtemp())
rows = [
    {"id": 0, "source": "lokal", "species": "kucing", "question": "Kucing muntah bola bulu", "text": "Sisir bulu rutin."},
    {"id": 1, "source": "lokal", "species": "anjing", "question": "Anjing diare", "text": "Pastikan minum."},
    {"id": 2, "source": "publik", "species": "kucing", "question": "Why is my cat vomiting", "text": "English text."},
    {"id": 3, "source": "lokal", "species": "umum", "question": "Kulit gatal", "text": "Cegah menggaruk."},
]
E = np.eye(4, dtype="float32")
np.save(tmp / "embeddings.npy", E)
(tmp / "chunks.jsonl").write_text("\n".join(json.dumps(r) for r in rows), encoding="utf-8")
(tmp / "config.json").write_text(json.dumps({"embed_model": "x"}))
os.environ.update(RAG_ARTIFACTS=str(tmp), RAG_INTERNAL_KEY="k" * 20, RAG_MIN_SCORE="0.86")
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import app as A
from fastapi.testclient import TestClient

vec = {"cat": 0, "dog": 1, "eng": 2, "skin": 3, "none": None}
def fake(q):
    i = vec[q]
    v = np.zeros(4, dtype="float32")
    if i is None:
        v[:] = 0.1
    else:
        v[i] = 1.0
    return v
A.embed_query = fake
H = {"x-internal-key": "k" * 20}
with TestClient(A.app) as c:
    assert c.get("/health").json()["chunks"] == 4
    assert c.post("/query", json={"question": "cat"}).status_code == 401, "tanpa kunci harus 401"
    assert c.post("/query", json={"question": "cat"}, headers={"x-internal-key": "salah"}).status_code == 401
    r = c.post("/query", json={"question": "cat", "species": "kucing"}, headers=H).json()
    assert r["mode"] == "answer" and "Sisir" in r["answer"], r
    r = c.post("/query", json={"question": "eng", "species": "kucing"}, headers=H).json()
    assert r["mode"] == "out_of_scope", "entri Inggris tidak boleh ditampilkan: " + str(r)
    r = c.post("/query", json={"question": "dog", "species": "kucing"}, headers=H).json()
    assert r["mode"] == "out_of_scope", "filter spesies harus mencegah jawaban anjing untuk kucing: " + str(r)
    r = c.post("/query", json={"question": "skin", "species": "kucing"}, headers=H).json()
    assert r["mode"] == "answer" and "menggaruk" in r["answer"], "entri 'umum' berlaku untuk semua"
    r = c.post("/query", json={"question": "none", "species": "kucing"}, headers=H).json()
    assert r["mode"] == "out_of_scope", r
    assert c.post("/query", json={"question": ""}, headers=H).status_code == 422
    assert c.get("/docs").status_code == 404
print("semua uji logika RAG lulus")
