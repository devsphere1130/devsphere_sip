// Number and identifier normalisation shared by the statement parsers. Pure functions.

// "1,23,456.789" -> 123456.789 (Indian or Western grouping). '' -> null. Anything else that is not a number -> NaN,
// exactly as the CAS parser has always treated it.
export const parsePlainNumber = (value) => value === '' ? null : Number(value.replaceAll(',', ''));

export const normalizeIsin = (value) => String(value ?? '').trim().toUpperCase();

// Format only: 2 letters, 9 letters or digits, 1 check digit.
export const isIsinFormat = (value) => /^[A-Z]{2}[A-Z0-9]{9}\d$/.test(normalizeIsin(value));

// ISO 6166 check digit: letters become 10-35, then the Luhn rule over the digits from the right.
export function isValidIsin(value) {
  const isin = normalizeIsin(value);
  if (!isIsinFormat(isin)) return false;
  const digits = [...isin.slice(0, 11)].map((char) => (/\d/.test(char) ? char : String(char.charCodeAt(0) - 55))).join('');
  let sum = 0;
  for (let index = 0; index < digits.length; index++) {
    let digit = Number(digits[digits.length - 1 - index]);
    if (index % 2 === 0) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return (10 - (sum % 10)) % 10 === Number(isin[11]);
}
