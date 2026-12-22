FROM python:3.12-slim
WORKDIR /srv
ENV HF_HOME=/srv/.hf PYTHONUNBUFFERED=1
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt
COPY app.py .
# Unduh model sekali saat build agar start tidak butuh internet.
RUN python -c "from sentence_transformers import SentenceTransformer; SentenceTransformer('intfloat/multilingual-e5-small')"
RUN useradd -r -u 10001 rag && chown -R rag /srv
USER rag
# rag_artifacts/ dipasang sebagai volume read-only (lihat docker-compose.yml)
EXPOSE 8000
CMD ["uvicorn", "app:app", "--host", "0.0.0.0", "--port", "8000"]
