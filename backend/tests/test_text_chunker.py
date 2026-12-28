from services.pdf_processor import ExtractedPage
from services.text_chunker import TextChunker


def test_short_text_creates_one_chunk():
    chunks = TextChunker(chunk_size=1000, overlap=200).chunk_pages(
        (ExtractedPage(page_number=3, text="Short text"),)
    )

    assert len(chunks) == 1
    assert chunks[0].content == "Short text"
    assert chunks[0].page_number == 3
    assert chunks[0].chunk_index == 0


def test_chunking_config_is_respected():
    chunks = TextChunker(chunk_size=10, overlap=3).chunk_pages(
        (ExtractedPage(page_number=1, text="abcdefghijklm"),)
    )

    assert len(chunks) == 2
    assert chunks[0].content == "abcdefghij"
    assert chunks[1].content == "hijklm"
