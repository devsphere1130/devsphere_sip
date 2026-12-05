// Financial checks on parsed CAS holdings (schema cas-holdings-v2). Reports problems; never changes or drops rows.
// `errors` are values the server would refuse; `warnings` need a human look.
import { isIsinFormat, isValidIsin } from './financialValues.js';

const MAX_UNITS = 1e9;
const label = (row, index) => `Row ${index + 1} (${row.name || row.isin || 'unnamed scheme'}${row.folio ? `, folio ${row.folio}` : ''})`;

export function validateHoldings(rows, diagnostics = null) {
  const errors = [];
  const warnings = [];
  rows.forEach((row, index) => {
    const name = label(row, index);
    if (!Number.isFinite(row.units) || row.units <= 0) errors.push(`${name}: closing units are not a positive number.`);
    else if (row.units > MAX_UNITS) errors.push(`${name}: closing units exceed ${MAX_UNITS.toLocaleString('en-IN')}.`);
    if (!row.isin) warnings.push(`${name}: no ISIN found; the scheme was matched by name only.`);
    else if (!isIsinFormat(row.isin)) warnings.push(`${name}: ISIN ${row.isin} is not in a valid format.`);
    else if (!isValidIsin(row.isin)) warnings.push(`${name}: ISIN ${row.isin} fails its check digit; it may be misread.`);
    if (row.statement_nav != null && !(Number.isFinite(row.statement_nav) && row.statement_nav > 0)) {
      errors.push(`${name}: statement NAV is not a positive number.`);
    }
    if (row.statement_nav == null) warnings.push(`${name}: no statement NAV in the PDF.`);
    if (row.status === 'NEEDS_REVIEW') warnings.push(`${name}: needs review. ${(row.issues ?? []).join(' ')}`.trim());
    else if (row.status !== undefined && !row.folio) warnings.push(`${name}: folio not found.`);
  });
  if (diagnostics?.repeatedSections) warnings.push(`${diagnostics.repeatedSections} repeated detail section(s) were counted once.`);
  if (diagnostics?.repeatedSummaryRows) warnings.push(`${diagnostics.repeatedSummaryRows} repeated summary row(s) were counted once.`);
  if (diagnostics?.unmatchedClosingLines) {
    warnings.push(`${diagnostics.unmatchedClosingLines} closing balance line(s) had no scheme heading or ISIN and were skipped.`);
  }
  if (diagnostics?.dematIsins?.length) {
    warnings.push(`Mutual fund units held in a demat account were found and not imported (${diagnostics.dematIsins.join(', ')}). Add them manually after checking the statement.`);
  }
  return { errors, warnings };
}
