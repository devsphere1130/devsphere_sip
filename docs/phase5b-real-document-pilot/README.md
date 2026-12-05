# Real-document pilot procedure

This pilot has not been run against real provider documents. Keep the original PDFs and completed ground-truth file in an approved restricted location outside the repository. Use only authorized, appropriately anonymized samples; remove names, addresses, PANs, phone numbers, account numbers, QR codes, and barcodes unless a tokenized identifier is needed for matching. Record authorization outside the repository and put only its internal reference in the manifest.

## Prepare the corpus

1. Select representative digital, scanned, multipage, and mixed PDFs for the provider categories listed in `manifest.template.json`. Add more than one provider per category where authorized.
2. Assign pseudonymous IDs and provider aliases. Add the original filename only to the private manifest, compute each PDF's SHA-256, and keep the PDF itself outside Git.
3. Have a second reviewer independently annotate `ground_truth.template.json`: document type, every record and identifier, expected field values, source pages/evidence fields, fields absent from the statement, conflict/duplicate status, and whether human review is required. Ground truth must reflect the PDF, including OCR ambiguity; do not correct expected identifiers to match parser output.
4. Set `anonymization_confirmed` only after the responsible reviewer has verified the copies. Store reviewer aliases and approval references, never reviewer names or customer details, in the pilot files.

## Execute

1. From `frontend`, run `npm run dev -- --host 127.0.0.1`.
2. Open `http://127.0.0.1:5173/devtools/real-document-pilot.html` in a modern browser over localhost.
3. Select the completed private manifest, ground-truth JSON, and all listed PDFs. The runner checks each file hash and category coverage before parsing.
4. Run the pilot. PDF.js text extraction and the app's local browser OCR path are used; no PDF is sent to the Django API. Save the redacted aggregate report beside the private corpus, not in Git.
5. Review every mismatch against the PDF and independently checked ground truth. Keep ambiguous OCR identifiers flagged for review; do not auto-correct or count a reviewer correction as extraction accuracy.

The report omits filenames, extracted text, identifiers, and monetary values. Keep the manifest and ground truth access-controlled because they contain field-level financial expectations. Delete temporary copies according to the approved retention schedule after review.

The starter manifest covers two CAS providers plus Life, Health, General/Motor, FD, PPF, KVP, NSC, ULIP, and Bonds. Add provider and layout variation before treating any result as representative. The browser runner requires all listed categories and a SHA-256-bound human-reviewed ground truth file.
