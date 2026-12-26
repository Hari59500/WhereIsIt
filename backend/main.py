import os

import psycopg
import pymupdf
from fastapi import FastAPI, File, HTTPException, UploadFile

DB = {
    "host": "localhost",
    "port": 5432,
    "dbname": "whereisit",
    "user": "postgres",
    "password": os.environ.get("DB_PASSWORD", ""),
}


def connect():
    return psycopg.connect(**DB)


with connect() as conn:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS pages (
            id SERIAL PRIMARY KEY,
            file_name TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            content TEXT NOT NULL
        )
    """)

app = FastAPI(title="WhereIsIt")


@app.post("/upload")
def upload(file: UploadFile = File(...)):
    try:
        with pymupdf.open(stream=file.file.read(), filetype="pdf") as doc:
            texts = [page.get_text().replace("\x00", "") for page in doc]
    except Exception:
        raise HTTPException(400, "Could not read this PDF")

    with connect() as conn:
        conn.execute("DELETE FROM pages WHERE file_name = %s", (file.filename,))
        for number, text in enumerate(texts, start=1):
            conn.execute(
                "INSERT INTO pages (file_name, page_number, content) VALUES (%s, %s, %s)",
                (file.filename, number, text),
            )

    return {"file_name": file.filename, "pages": len(texts)}


@app.get("/search")
def search(q: str):
    q = q.strip()
    if not q:
        return []

    with connect() as conn:
        rows = conn.execute(
            """
            SELECT file_name, page_number, content
            FROM pages
            WHERE strpos(lower(content), lower(%s)) > 0
            ORDER BY file_name, page_number
            LIMIT 50
            """,
            (q,),
        ).fetchall()

    results = []
    for name, page, content in rows:
        start = max(content.lower().find(q.lower()) - 60, 0)
        snippet = " ".join(content[start : start + len(q) + 120].split())
        results.append({"file_name": name, "page": page, "snippet": snippet})
    return results