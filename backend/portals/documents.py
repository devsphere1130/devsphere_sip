"""Checks applied to an uploaded PDF before it is stored.

There is no antivirus engine in this deployment. Instead, files must be real PDFs (signature, end marker, MIME
type, extension), within the size and page limits, and free of active content that a financial statement has no
reason to carry (JavaScript, launch actions, embedded files, rich media). Anything else is refused.
"""
import re

from django.conf import settings

ACTIVE_CONTENT = re.compile(rb'/(?:JavaScript|JS|Launch|EmbeddedFiles?|RichMedia|XFA)\b')
PAGE_OBJECT = re.compile(rb'/Type\s*/Page(?![A-Za-z])')
ALLOWED_TYPES = ('application/pdf', 'application/x-pdf')


class DocumentRejected(Exception):
    pass


def inspect_pdf(name: str, content_type: str, data: bytes) -> dict:
    max_bytes = settings.DOCUMENT_MAX_BYTES
    if not data:
        raise DocumentRejected('The file is empty.')
    if len(data) > max_bytes:
        raise DocumentRejected(f'The file is larger than {max_bytes // (1024 * 1024)} MB.')
    if not name.lower().endswith('.pdf'):
        raise DocumentRejected('Only .pdf files can be uploaded.')
    if (content_type or '').split(';')[0].strip().lower() not in ALLOWED_TYPES:
        raise DocumentRejected('The file type must be application/pdf.')
    if b'%PDF-' not in data[:1024]:
        raise DocumentRejected('The file is not a PDF (missing PDF signature).')
    if b'%%EOF' not in data[-2048:]:
        raise DocumentRejected('The PDF is incomplete (missing end-of-file marker).')
    if ACTIVE_CONTENT.search(data):
        raise DocumentRejected('The PDF contains active content (scripts, launch actions or embedded files) and was refused.')
    pages = len(PAGE_OBJECT.findall(data)) or None
    if pages and pages > settings.DOCUMENT_MAX_PAGES:
        raise DocumentRejected(f'The PDF has more than {settings.DOCUMENT_MAX_PAGES} pages.')
    return {'page_count': pages, 'scan_status': 'heuristic_clean', 'encrypted_pdf': b'/Encrypt' in data}
