"""Cosine-similarity search. PostgreSQL uses pgvector's `<=>` (HNSW-indexable); other dialects fall back to Python."""
import math
from dataclasses import dataclass

from sqlalchemy import Float, select

from app.db.models.gimi import GimiKnowledgeChunk
from app.gimi.rag.embeddings import EmbeddingProvider, _tokens, get_default_provider

# Accent-folded filler words that carry no topic; they must not make an unrelated chunk look relevant.
_STOPWORDS = frozenset(
    "al algo ante cada como con cual cuales cuando cuanto cuanta cuantos cuantas del donde dime ella ellos entre esa "
    "ese eso esta estan este esto estoy favor fue gracias hay hola las les los mas mis muy nos para pero por porque "
    "puede pueden puedo que quien quiero saber sea ser sin sobre son sus tambien tengo tiene tienen tus una uno unos "
    "usted gimnasio gym evogym".split()
)


def keywords(text: str) -> set[str]:
    """Topic words of a text: no fillers, naive singular so 'toallas' matches 'toalla'."""
    return {t[:-1] if t.endswith("s") and len(t) > 3 else t
            for t in _tokens(text) if len(t) > 2 and t not in _STOPWORDS}


@dataclass(frozen=True)
class KnowledgeHit:
    source_kind: str
    source_ref: str
    title: str
    content: str
    score: float  # cosine similarity, 1.0 = identical direction


def _cosine(a: list[float], b: list[float]) -> float:
    na, nb = math.sqrt(sum(x * x for x in a)), math.sqrt(sum(x * x for x in b))
    return 0.0 if na == 0 or nb == 0 else sum(x * y for x, y in zip(a, b)) / (na * nb)


def search(session, query: str, provider: EmbeddingProvider | None = None, *, limit: int = 3,
           source_kind: str | None = None) -> list[KnowledgeHit]:
    if not isinstance(query, str) or not query.strip():
        return []
    query_words = keywords(query)
    if not query_words:
        return []
    limit = max(1, min(int(limit), 10))
    provider = provider or get_default_provider()
    vector = provider.embed([query])[0]
    C = GimiKnowledgeChunk
    filters = [C.embedding_model == provider.model_name]
    if source_kind:
        filters.append(C.source_kind == source_kind)
    if session.get_bind().dialect.name == "postgresql":
        distance = C.embedding.op("<=>", return_type=Float)(vector)
        # Over-fetch so the relevance gate below still leaves `limit` hits when nearest neighbours are noise.
        rows = session.execute(select(C, distance.label("d")).where(*filters).order_by(distance).limit(limit * 5)).all()
        scored = [(1.0 - float(d), c) for c, d in rows]
    else:
        scored = [(_cosine(vector, c.embedding), c) for c in session.scalars(select(C).where(*filters))]
        scored.sort(key=lambda s: (-s[0], s[1].source_kind, s[1].source_ref))
    # Relevance gate: a chunk must share at least one topic word with the question, or it is not an answer.
    relevant = [(s, c) for s, c in scored if query_words & keywords(f"{c.title} {c.content}")]
    return [KnowledgeHit(c.source_kind, c.source_ref, c.title, c.content, s) for s, c in relevant[:limit]]
