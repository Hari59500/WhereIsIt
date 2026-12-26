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


# Create the table on first run
with connect() as conn:
    conn.execute("""
        CREATE TABLE IF NOT EXISTS pages (
            id SERIAL PRIMARY KEY,
            file_name TEXT NOT NULL,
            page_number INTEGER NOT NULL,
            content TEXT NOT NULL
        )
    """)
    conn.execute("""
        CREATE INDEX IF NOT EXISTS pages_search_idx
        ON pages USING GIN (to_tsvector('english', content))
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
        # Uploading the same file name again replaces the old copy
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

    # Treat %, _ and \ as normal characters in ILIKE
    escaped = q.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")

    with connect() as conn:
        # Full-text match (e.g. "router" finds "routers") OR part-of-word match
        rows = conn.execute(
            """
            SELECT file_name, page_number, content,
                   ts_headline('english', content, query,
                               'StartSel="", StopSel="", MaxWords=25, MinWords=10')
            FROM pages, websearch_to_tsquery('english', %s) AS query
            WHERE to_tsvector('english', content) @@ query
               OR content ILIKE %s
            ORDER BY ts_rank(to_tsvector('english', content), query) DESC,
                     file_name, page_number
            LIMIT 50
            """,
            (q, f"%{escaped}%"),
        ).fetchall()

    results = []
    for name, page, content, headline in rows:
        position = content.lower().find(q.lower())
        if position >= 0:
            # Show the text around the match
            headline = content[max(position - 60, 0) : position + len(q) + 60]
        results.append(
            {"file_name": name, "page": page, "snippet": " ".join(headline.split())}
        )
    return results
