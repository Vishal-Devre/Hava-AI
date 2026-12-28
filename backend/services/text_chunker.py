from dataclasses import dataclass

from services.pdf_processor import ExtractedPage


@dataclass(frozen=True)
class TextChunk:
    content: str
    page_number: int
    chunk_index: int


class TextChunker:
    def __init__(self, chunk_size: int = 1000, overlap: int = 200) -> None:
        if chunk_size <= 0:
            raise ValueError("chunk_size must be greater than zero.")
        if overlap < 0 or overlap >= chunk_size:
            raise ValueError("overlap must be non-negative and smaller than chunk_size.")
        self.chunk_size = chunk_size
        self.overlap = overlap

    def chunk_pages(self, pages: tuple[ExtractedPage, ...] | list[ExtractedPage]) -> list[TextChunk]:
        chunks: list[TextChunk] = []

        for page in pages:
            text = page.text.strip()
            if not text:
                continue

            start = 0
            while start < len(text):
                end = min(start + self.chunk_size, len(text))
                content = text[start:end].strip()
                if content:
                    chunks.append(
                        TextChunk(
                            content=content,
                            page_number=page.page_number,
                            chunk_index=len(chunks),
                        )
                    )

                if end == len(text):
                    break
                start = end - self.overlap

        return chunks
