from dataclasses import dataclass

import fitz


class PDFProcessingError(ValueError):
    """Raised when a PDF cannot be parsed safely."""


@dataclass(frozen=True)
class ExtractedPage:
    page_number: int
    text: str


@dataclass(frozen=True)
class PDFExtractionResult:
    total_pages: int
    pages: tuple[ExtractedPage, ...]
    total_extracted_characters: int
    ocr_required: bool


def extract_pdf_text(data: bytes) -> PDFExtractionResult:
    try:
        document = fitz.open(stream=data, filetype="pdf")
    except Exception as exc:
        raise PDFProcessingError("The PDF is corrupted or could not be parsed.") from exc

    try:
        extracted_pages: list[ExtractedPage] = []
        total_characters = 0

        for page_index in range(document.page_count):
            text = document.load_page(page_index).get_text("text").strip()
            extracted_pages.append(
                ExtractedPage(page_number=page_index + 1, text=text)
            )
            total_characters += len(text)

        return PDFExtractionResult(
            total_pages=document.page_count,
            pages=tuple(extracted_pages),
            total_extracted_characters=total_characters,
            ocr_required=total_characters == 0,
        )
    finally:
        document.close()
