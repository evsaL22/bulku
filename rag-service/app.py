"""
Layanan RAG internal BulKu. Dipanggil HANYA oleh backend NestJS (jaringan internal), tidak oleh Flutter.

Memuat artefak hasil notebook (rag_artifacts/): embeddings.npy, chunks.jsonl, config.json.
Logika pencarian disalin dari notebook (e5-small, cosine, bonus entri lokal, maks 2 potongan per sumber).
Aturan keselamatan (darurat / tolak obat) TIDAK ada di sini: dikelola backend lewat tabel safety_rules.

Mode jawaban:
  answer          -> ada potongan berbahasa Indonesia (source "lokal") yang cukup mirip
  out_of_scope    -> skor tertinggi di bawah RAG_MIN_SCORE, atau tidak ada entri Indonesia yang cocok
Potongan berbahasa Inggris dari dataset publik TIDAK ditampilkan ke pengguna (hanya entri lokal).
"""
import hmac
import json
import os
from pathlib import Path

import numpy as np
from fastapi import FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

ART_DIR = Path(os.environ.get("RAG_ARTIFACTS", "rag_artifacts"))
INTERNAL_KEY = os.environ.get("RAG_INTERNAL_KEY", "")
MIN_SCORE = float(os.environ.get("RAG_MIN_SCORE", "0.86"))  # notebook memakai 0.82; lihat README (uji dengan data negatif Anda)
TOP_K = int(os.environ.get("RAG_TOP_K", "4"))
MAX_PER_QUESTION = 2
LOCAL_BONUS = 0.03
MAX_ANSWER_CHARS = 1200

STATE: dict = {}


def load() -> None:
    cfg = json.loads((ART_DIR / "config.json").read_text())
    emb = np.load(ART_DIR / "embeddings.npy").astype("float32")
    rows = [json.loads(line) for line in (ART_DIR / "chunks.jsonl").read_text(encoding="utf-8").splitlines() if line.strip()]
    if emb.shape[0] != len(rows):
        raise RuntimeError(f"embeddings ({emb.shape[0]}) dan chunks ({len(rows)}) tidak sama jumlahnya")
    STATE.update(
        cfg=cfg, emb=emb, rows=rows,
        is_local=np.array([r["source"] == "lokal" for r in rows]),
        species=np.array([r["species"] for r in rows]),
        source=np.array([r["source"] for r in rows]),
        question=np.array([r["question"] for r in rows]),
        model=None,
    )


def embed_query(q: str) -> np.ndarray:
    """e5 butuh awalan 'query: '. Model dimuat sekali, saat dipakai pertama."""
    if STATE.get("model") is None:
        from sentence_transformers import SentenceTransformer
        m = SentenceTransformer(STATE["cfg"]["embed_model"], device="cpu")
        m.max_seq_length = 256
        STATE["model"] = m
    return STATE["model"].encode(["query: " + q], normalize_embeddings=True, convert_to_numpy=True)[0]


def retrieve(q: str, species: str | None, k: int = TOP_K):
    raw = STATE["emb"] @ embed_query(q)
    final = raw + LOCAL_BONUS * STATE["is_local"]
    if species:
        allowed = (STATE["species"] == species) | (STATE["species"] == "umum")
        final = np.where(allowed, final, -np.inf)
    out, counted = [], {}
    for i in np.argsort(-final):
        if len(out) >= k or not np.isfinite(final[i]):
            break
        key = (STATE["source"][i], STATE["question"][i])
        if counted.get(key, 0) >= MAX_PER_QUESTION:
            continue
        counted[key] = counted.get(key, 0) + 1
        out.append((float(final[i]), float(raw[i]), STATE["rows"][i]))
    return out


app = FastAPI(title="BulKu RAG", docs_url=None, redoc_url=None, openapi_url=None)


class Query(BaseModel):
    question: str = Field(min_length=1, max_length=1000)
    species: str | None = Field(default=None, max_length=30)


@app.on_event("startup")
def _startup() -> None:
    if not INTERNAL_KEY or len(INTERNAL_KEY) < 16:
        raise RuntimeError("RAG_INTERNAL_KEY wajib diisi (minimal 16 karakter)")
    load()


@app.get("/health")
def health():
    return {"ok": True, "chunks": len(STATE["rows"]), "embed_model": STATE["cfg"]["embed_model"], "min_score": MIN_SCORE}


@app.post("/query")
def query(body: Query, x_internal_key: str = Header(default="")):
    if not hmac.compare_digest(x_internal_key.encode(), INTERNAL_KEY.encode()):
        raise HTTPException(status_code=401, detail="unauthorized")
    species = (body.species or "").strip().lower() or None
    hits = retrieve(body.question, species)
    if not hits:
        return {"mode": "out_of_scope", "answer": None, "top_score": None, "sources": []}
    top_final, top_raw, _ = hits[0]
    # Hanya entri lokal (Indonesia) yang ditampilkan, dalam selisih skor kecil dari yang teratas.
    shown = [h for h in hits if h[2]["source"] == "lokal" and h[0] >= top_final - 0.02]
    if top_final < MIN_SCORE or not shown:
        return {"mode": "out_of_scope", "answer": None, "top_score": round(top_final, 3), "sources": []}
    text, seen = [], set()
    for _, _, r in shown:
        if r["text"] in seen:
            continue
        seen.add(r["text"])
        text.append(r["text"])
    answer = "\n\n".join(text)[:MAX_ANSWER_CHARS]
    return {
        "mode": "answer", "answer": answer, "top_score": round(top_final, 3),
        "sources": [{"source": r["source"], "topic": r["question"], "species": r["species"], "score": round(s, 3)} for s, _, r in shown],
    }
