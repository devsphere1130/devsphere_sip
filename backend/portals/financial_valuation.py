"""Read-only valuations from recorded evidence and explicitly supported product rules."""
import calendar
import json
import re
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP, localcontext
from urllib.parse import urlsplit

from django.conf import settings

from .small_savings import KVP_RULE, NSC_RULE, PPF_RULE, published_terms


PAISE = Decimal('0.01')
FREQUENCIES = {'monthly': 12, 'quarterly': 4, 'half-yearly': 2, 'yearly': 1}
FD = 'Fixed Deposit (FD)'
PPF = 'Public Provident Fund (PPF)'
KVP = 'Kisan Vikas Patra (KVP)'
NSC = 'National Savings Certificate (NSC)'
BONDS = 'Bonds'
MUTUAL_FUNDS = 'Mutual Funds'


def decimal_value(value):
    if value is None or isinstance(value, bool):
        return None
    text = format(Decimal(str(value)), 'f') if isinstance(value, float) else str(value).strip()
    text = text.removeprefix('₹').removesuffix('%').strip()
    if ',' in text:
        if not re.fullmatch(r'(?:\d{1,3}(?:,\d{3})+|\d{1,2}(?:,\d{2})*,\d{3})(?:\.\d+)?', text):
            return None
        text = text.replace(',', '')
    if not re.fullmatch(r'\d{1,16}(?:\.\d{1,16})?', text):
        return None
    try:
        return Decimal(text)
    except InvalidOperation:
        return None


def day_value(value):
    try:
        return date.fromisoformat(value) if isinstance(value, str) and len(value) == 10 else None
    except ValueError:
        return None


def money(value):
    return format(value.quantize(PAISE, rounding=ROUND_HALF_UP), 'f') if value is not None else None


def months_after(start, months):
    year, offset = divmod(start.year * 12 + start.month - 1 + months, 12)
    month = offset + 1
    return date(year, month, min(start.day, calendar.monthrange(year, month)[1]))


def present(value):
    return value is not None and value != ''


class Valuation:
    def __init__(self, record, today, category):
        self.today = today
        self.data = record.data
        self.details = self.data.get('details') or {}
        self.result = {
            'record_id': record.pk, 'product_category': category,
            'source_document': {'id': record.document_id, 'name': record.document.name} if record.document_id else None,
            'statement_value': None, 'statement_date': None, 'current_value': None, 'display_value': None, 'valuation_date': None,
            'method': None, 'rate_source': None, 'inputs': {}, 'status': 'UNAVAILABLE',
            'warnings': [], 'missing_requirements': [], 'comparison': None, 'invested_difference': None, 'maturity': None,
        }

    def require(self, *fields):
        for field in fields:
            if field not in self.result['missing_requirements']:
                self.result['missing_requirements'].append(field)

    def warn(self, message):
        self.result['warnings'].append(message)

    def conflict(self, message):
        self.warn(message)
        self.result.update(status='NEEDS_REVIEW', current_value=None, valuation_date=None, comparison=None)

    def amount(self, value, label):
        parsed = decimal_value(value)
        if present(value) and parsed is None:
            self.conflict(f'{label} is invalid.')
        return parsed

    def day(self, value, label):
        parsed = day_value(value)
        if present(value) and parsed is None:
            self.conflict(f'{label} is invalid.')
        return parsed

    def input(self, **values):
        self.result['inputs'].update({key: str(value) for key, value in values.items() if value is not None})

    def source(self, name, url=None):
        self.result['rate_source'] = {'name': name, 'url': url}

    def statement(self, amount, reported):
        self.result.update(statement_value=money(amount), statement_date=reported)
        if reported and reported > self.today:
            self.conflict('The statement or document date is in the future.')
        elif amount is not None and self.result['status'] != 'NEEDS_REVIEW':
            self.result.update(method='Recorded statement value', status='STALE' if reported and reported < self.today else 'UNAVAILABLE')
            if not reported:
                self.require('Statement date')

    def current(self, amount, dated, method, status='ESTIMATED', comparable=True, require_statement_date=True):
        if self.result['status'] == 'NEEDS_REVIEW':
            return
        self.result.update(current_value=money(amount), valuation_date=dated, method=method, status=status)
        stated = self.result['statement_value']
        statement_day = self.result['statement_date']
        dates_match = dated >= statement_day if statement_day else not require_statement_date
        if comparable and stated is not None and dates_match:
            self.result['comparison'] = money(Decimal(self.result['current_value']) - Decimal(stated))

    def maturity(self, stated, calculated, dated, status):
        self.result['maturity'] = {
            'stated_value': money(stated), 'calculated_value': money(calculated), 'date': dated, 'status': status,
        }


def investment_statement(ctx):
    data, details = ctx.data, ctx.details
    reported = ctx.day(details.get('Statement date'), 'Statement date')
    saved = ctx.amount(data.get('value'), 'Recorded value')
    balance = ctx.amount(details.get('Statement balance', details.get('Current balance')), 'Statement balance')
    if saved is not None and balance is not None and abs(saved - balance) > PAISE:
        ctx.conflict('The recorded value and statement balance disagree.')
    ctx.statement(balance if balance is not None else saved, reported)
    if reported and (balance is not None or saved is not None):
        ctx.warn('The last recorded balance is shown with its statement date.')
    return reported


def term_dates(ctx):
    start = ctx.day(ctx.data.get('investment_date'), 'Issue or deposit date')
    end = ctx.day(ctx.data.get('maturity_date'), 'Maturity date')
    if start and end and start >= end:
        ctx.conflict('Maturity must follow the issue or deposit date.')
    if start and start > ctx.today:
        ctx.conflict('The issue or deposit date is in the future.')
    stated = ctx.result['statement_date']
    if start and stated and stated < start:
        ctx.conflict('The statement date precedes the issue or deposit date.')
    return start, end


def fd_valuation(ctx):
    details = ctx.details
    start, end = term_dates(ctx)
    principal = ctx.amount(ctx.data.get('invested'), 'Principal')
    stated_principal = ctx.amount(details.get('Principal amount'), 'Contract principal')
    if stated_principal is not None and principal is not None and abs(stated_principal - principal) > PAISE:
        ctx.conflict('The invested amount and stated principal disagree.')
    principal = principal if principal is not None else stated_principal
    rate = ctx.amount(details.get('Interest rate (%)'), 'Interest rate')
    stated = ctx.amount(details.get('Maturity amount'), 'Contractual maturity amount')
    source = details.get('Issuer terms reference')
    method = (details.get('Interest method') or '').lower()
    payout = (details.get('Interest payout frequency') or '').lower()
    compound = FREQUENCIES.get((details.get('Compounding frequency') or '').lower())
    convention = details.get('Day count convention')
    if stated is not None:
        ctx.maturity(stated, None, end, 'NEEDS_REVIEW' if ctx.result['status'] == 'NEEDS_REVIEW' else 'UNAVAILABLE')
    ctx.input(principal=principal, annual_rate_percent=rate, deposit_date=start, maturity_date=end,
              interest_method=method or None, payout=payout or None, compound_periods_per_year=compound,
              day_count=convention)
    if not source:
        ctx.require('Issuer terms reference')
    for value, label in ((principal and principal > 0, 'Positive principal'), (rate is not None and rate <= 100, 'Contract interest rate'),
                         (start, 'Deposit date'), (end, 'Maturity date'), (method in ('simple', 'compound'), 'Interest method'),
                         (payout == 'cumulative' or payout in FREQUENCIES, 'Payout frequency'),
                         (convention == 'Actual/365 Fixed', 'Actual/365 Fixed day count')):
        if not value:
            ctx.require(label)
    if method == 'compound' and not compound:
        ctx.require('Compounding frequency')
    if payout in FREQUENCIES and method == 'compound':
        ctx.require('Supported periodic payout calculation terms')
        ctx.warn('Compound deposits with periodic payouts need the issuer’s payout calculation.')
    if start and end and (end - start).days > 30 * 366:
        ctx.require('Deposit terms within the supported 30-year range')
    missing_terms = any(field != 'Statement date' for field in ctx.result['missing_requirements'])
    if missing_terms or ctx.result['status'] == 'NEEDS_REVIEW':
        return

    rate /= 100
    ctx.source(source)

    def accumulated(day):
        if method == 'simple':
            return principal * (1 + rate * Decimal((day - start).days) / 365)
        step = 12 // compound
        elapsed_months = (day.year - start.year) * 12 + day.month - start.month
        periods = elapsed_months // step
        if months_after(start, periods * step) > day:
            periods -= 1
        last = months_after(start, periods * step)
        return principal * (1 + rate / compound) ** periods * (1 + rate * Decimal((day - last).days) / 365)

    calculated = principal if payout in FREQUENCIES else accumulated(end)
    if payout in FREQUENCIES:
        ctx.input(contract_interest_over_term=money(accumulated(end) - principal))
        ctx.warn('Periodic payouts are separate cash flows. The valuation shows deposit principal before maturity.')
    mismatch = stated is not None and abs(stated - calculated) > Decimal('1')
    ctx.maturity(stated, calculated, end, 'NEEDS_REVIEW' if mismatch else 'ESTIMATED')
    if mismatch:
        ctx.conflict('The contractual maturity amount differs from the supported calculation by more than ₹1.')
    elif ctx.today < end:
        value = principal if payout in FREQUENCIES else accumulated(ctx.today)
        ctx.current(value, ctx.today, 'Periodic payout principal' if payout in FREQUENCIES else
                    f'FD {method} interest, gross accrued', comparable=payout == 'cumulative')
    else:
        ctx.require('Post-maturity statement or renewal confirmation')
        ctx.warn('The maturity date has passed. Settlement or renewal needs separate evidence.')


def certificate_valuation(ctx, product):
    start, end = term_dates(ctx)
    details = ctx.details
    stated = ctx.amount(details.get('Maturity amount'), 'Contractual maturity amount')
    principal = ctx.amount(ctx.data.get('invested'), 'Principal')
    denomination = ctx.amount(details.get('Certificate denomination'), 'Certificate denomination')
    stated_rate = ctx.amount(details.get('Interest rate (%)'), 'Certificate interest rate')
    ctx.input(principal=principal, issue_date=start, denomination=denomination, printed_rate_percent=stated_rate)
    ctx.maturity(stated, None, end, 'UNAVAILABLE')
    if start is None or principal is None or principal <= 0:
        ctx.require('Issue date and positive certificate principal')
        return
    terms = published_terms(product, start)
    if terms is None:
        ctx.require('Verified scheme terms for this issue date')
        return
    rate, months, bulletin = terms
    due = months_after(start, months)
    ctx.source(f'Government of India {product} issue-period terms', bulletin)
    ctx.input(annual_rate_percent=rate, maturity_months=months, scheme_rule=KVP_RULE if product == 'KVP' else NSC_RULE)
    if (end and end != due) or (stated_rate is not None and stated_rate != rate):
        ctx.conflict('The printed maturity date or interest rate disagrees with the published issue-period terms.')
    if principal < 1000 or principal % 100 or (denomination is not None and (denomination <= 0 or principal % denomination)):
        ctx.conflict('The principal or denomination is inconsistent with the supported certificate terms.')
    factor = None
    if product == 'KVP':
        calculated = principal * 2
    else:
        # The 2019 rule gives scaled maturity factors for these two issue windows.
        if start < date(2020, 4, 1):
            factor = Decimal('1.46254')
        elif rate == Decimal('6.8'):
            factor = Decimal('1.38949')
        calculated = (principal * (factor if factor is not None else (1 + rate / 100) ** 5)).quantize(
            Decimal('1'), rounding=ROUND_HALF_UP,
        )
    if stated is not None and abs(stated - calculated) > Decimal('1'):
        ctx.conflict('The stated maturity amount and the issue-period calculation disagree.')
    review = ctx.result['status'] == 'NEEDS_REVIEW'
    verified_rule = product == 'KVP' or factor is not None
    ctx.maturity(stated, None if review else calculated, due,
                 'NEEDS_REVIEW' if review else 'VERIFIED' if verified_rule else 'ESTIMATED')
    if ctx.result['method'] is None:
        ctx.result['method'] = f'{product} contractual maturity calculation'
    ctx.require('Dated balance or encashment evidence for current value')


def ppf_ledger(ctx, opening, start, end):
    """Transaction lines in statement order: ISO date, contribution/withdrawal/interest, amount."""
    balance = opening
    eligible_interest = Decimal(0)
    months = defaultdict(list)
    previous = start
    for line in (ctx.data.get('ppf_transactions') or '').splitlines():
        if not line.strip():
            continue
        fields = [value.strip() for value in line.split(',')]
        if len(fields) != 3:
            raise ValueError('PPF transactions must have a date, type, and amount.')
        day, kind, raw = fields
        dated, amount = day_value(day), decimal_value(raw)
        if (dated is None or not previous <= dated <= end or amount is None or amount <= 0
                or kind not in ('contribution', 'withdrawal', 'interest')):
            raise ValueError('PPF transaction dates, types or amounts are invalid or out of order.')
        if kind == 'interest' and (dated.month, dated.day) != (3, 31):
            raise ValueError('PPF annual interest credits must be recorded on 31 March.')
        months[(dated.year, dated.month)].append((dated.day, kind, amount))
        previous = dated

    period = start
    rates = {}
    while period <= end:
        terms = published_terms('PPF', period)
        if terms is None:
            raise LookupError('Official PPF rates for every ledger month')
        rate, _, bulletin = terms
        rates[str(rate)] = bulletin
        transactions = months[(period.year, period.month)]
        daily = defaultdict(Decimal)
        interest_credits = []
        for day, kind, amount in transactions:
            if kind == 'interest':
                interest_credits.append(amount)
            else:
                daily[day] += amount if kind == 'contribution' else -amount
        balance += sum((amount for day, amount in daily.items() if day <= 5), Decimal(0))
        lowest = balance
        for day in sorted(day for day in daily if day > 5):
            balance += daily[day]
            lowest = min(lowest, balance)
        if lowest < 0:
            raise ValueError('PPF transactions produce a negative balance.')
        eligible_interest += lowest * rate / 1200
        if period.month == 3:
            if eligible_interest > 0 and not interest_credits:
                raise LookupError('Statement interest credits for completed financial years')
            credited = sum(interest_credits, Decimal(0))
            if abs(credited - eligible_interest) > Decimal('1'):
                raise ValueError('The annual PPF interest credit disagrees with the reconstructed ledger.')
            balance += credited
            eligible_interest = Decimal(0)
        if (period.year, period.month) == (end.year, end.month):
            break
        period = months_after(period, 1)
    return balance, eligible_interest, rates


def ppf_valuation(ctx, reported):
    details = ctx.details
    opening = ctx.amount(details.get('Opening balance'), 'Opening balance')
    start = ctx.day(details.get('Opening balance date'), 'Opening balance date')
    stated = ctx.result['statement_value']
    if (opening is None or start is None or stated is None or reported is None
            or details.get('Complete PPF ledger') != 'Yes'):
        ctx.require('Opening balance and date, complete statement ledger, and dated closing balance')
        return
    if ctx.result['status'] == 'NEEDS_REVIEW':
        return
    if start > reported or start.day != 1 or (start.month != 4 and opening != 0):
        ctx.conflict('Start the ledger on 1 April or on the first month of a new, zero-balance account.')
        return
    if reported.day != calendar.monthrange(reported.year, reported.month)[1] or reported.year - start.year > 35:
        ctx.require('A complete month-end statement within a supported ledger range')
        return
    try:
        closing, interest, rates = ppf_ledger(ctx, opening, start, reported)
    except LookupError as exc:
        ctx.require(str(exc))
        return
    except ValueError as exc:
        ctx.conflict(str(exc))
        return
    if abs(closing - Decimal(stated)) > PAISE:
        ctx.conflict('The reconstructed PPF ledger does not reconcile with the statement closing balance.')
        return
    ctx.source('Government of India PPF historical rates', PPF_RULE)
    ctx.input(opening_balance=opening, opening_date=start, eligible_uncredited_interest=money(interest))
    ctx.result['inputs']['published_rates'] = rates
    ctx.warn('The estimate ends at the statement date and includes eligible interest not yet credited.')
    ctx.current(closing + interest, reported, 'PPF month-end balance plus uncredited interest',
                'STALE' if reported < ctx.today else 'ESTIMATED')


def trusted_quotes():
    """Operator-maintained snapshots from authorised sources. No client quote fields or network requests."""
    configured = getattr(settings, 'PORTAL_VALUATION_QUOTES', '')
    try:
        quotes = json.loads(configured) if isinstance(configured, str) and configured else configured
    except ValueError:
        return ()
    return quotes if isinstance(quotes, (list, tuple)) else ()


def quote_for(quotes, today, kind, identifier, issuer=None):
    if not identifier or (kind == 'ulip' and not issuer):
        return None
    candidates = []
    for row in quotes:
        if not isinstance(row, dict) or row.get('kind') != kind or row.get('identifier') != identifier:
            continue
        if kind == 'ulip' and str(row.get('issuer', '')).strip().casefold() != issuer:
            continue
        dated, price = day_value(row.get('date')), decimal_value(row.get('price'))
        source, url = row.get('source'), row.get('url')
        if not (dated and dated <= today and price and isinstance(source, str) and source.strip()
                and isinstance(url, str) and row.get('currency') == 'INR'
                and row.get('basis') in ({'nav'} if kind == 'ulip' else {'clean', 'dirty'})):
            continue
        try:
            parsed = urlsplit(url)
            if parsed.scheme != 'https' or not parsed.hostname or parsed.username or parsed.password:
                continue
        except ValueError:
            continue
        candidates.append((dated, price, source, url, row['basis']))
    if not candidates:
        return None
    latest = max(row[0] for row in candidates)
    selected = [row for row in candidates if row[0] == latest]
    if len({(row[1], row[4]) for row in selected}) != 1:
        raise ValueError('Authorised quotes for the same instrument and date disagree.')
    return selected[0]


def market_quote(ctx, quotes, kind, identifier, issuer=None):
    try:
        quote = quote_for(quotes, ctx.today, kind, identifier, issuer)
    except ValueError as exc:
        ctx.conflict(str(exc))
        return None
    if not quote:
        ctx.require('Authorised insurer NAV for this SFIN' if kind == 'ulip' else 'Reliable INR market price for this ISIN')
    return quote


def price_value(ctx, quantity, quantity_date, quote, method, comparable=True):
    if not quote or quantity is None or quantity_date is None:
        return
    dated, price, source, url, basis = quote
    if dated < quantity_date:
        ctx.require('A quote at or after the holdings date')
        return
    stale = dated > quantity_date or (ctx.today - dated).days > 7
    ctx.source(source, url)
    ctx.input(quote_price=price, price_basis=basis, quantity_date=quantity_date)
    if stale:
        ctx.warn('The price or quantity is dated. Subsequent transactions may change the valuation.')
    ctx.current(quantity * price, dated, method, 'STALE' if stale else 'ESTIMATED', comparable=comparable)


def bonds_valuation(ctx, reported, quotes):
    details = ctx.details
    start, end = term_dates(ctx)
    face = ctx.amount(details.get('Face value'), 'Face value per bond')
    quantity = ctx.amount(details.get('Quantity'), 'Quantity')
    coupon = ctx.amount(details.get('Coupon rate (%)'), 'Coupon rate')
    maturity = ctx.amount(details.get('Maturity amount'), 'Contractual maturity amount')
    isin = (details.get('ISIN') or ctx.data.get('reference') or '').strip().upper()
    isin = isin if re.fullmatch(r'[A-Z]{2}[A-Z0-9]{9}\d', isin) else None
    last = ctx.day(details.get('Last coupon date'), 'Last coupon date')
    upcoming = ctx.day(details.get('Next coupon date'), 'Next coupon date')
    frequency = FREQUENCIES.get((details.get('Coupon frequency') or '').lower())
    ctx.input(isin=isin, quantity=quantity, face_value_per_bond=face, coupon_rate_percent=coupon,
              coupon_payments_per_year=frequency, last_coupon_date=last, next_coupon_date=upcoming)
    if maturity is not None:
        ctx.maturity(maturity, None, end, 'UNAVAILABLE')
    if (last and upcoming and last >= upcoming) or (start and last and last < start) or (end and upcoming and upcoming > end):
        ctx.conflict('The coupon dates do not fit the bond’s contract period.')
    if coupon is not None and coupon > 100:
        ctx.conflict('The coupon rate exceeds the supported range.')
    if (face and quantity and coupon is not None and frequency and last and upcoming and last <= ctx.today < upcoming
            and details.get('Coupon day count') == 'Actual/Actual (regular coupon)'
            and details.get('Issuer terms reference')):
        if (upcoming.year - last.year) * 12 + upcoming.month - last.month != 12 // frequency:
            ctx.conflict('The coupon dates disagree with the stated payment frequency.')
        else:
            coupon_payment = face * quantity * coupon / (100 * frequency)
            accrued = coupon_payment * Decimal((ctx.today - last).days) / (upcoming - last).days
            ctx.result['coupon'] = {'payment': money(coupon_payment), 'accrued_interest': money(accrued),
                                    'date': ctx.today, 'source': details['Issuer terms reference']}
    elif coupon:
        ctx.require('Regular coupon dates, frequency, day count and issuer terms for accrual')
    if not isin or not quantity or reported is None:
        ctx.require('Bond ISIN, positive quantity and quantity statement date')
        return
    if not end or ctx.today >= end:
        ctx.require('Evidence of an outstanding bond and its maturity date')
        return
    quote = market_quote(ctx, quotes, 'bond', isin)
    if quote:
        basis = quote[4]
        price_value(ctx, quantity, reported, quote, f'Bond {basis} market price × quantity',
                    comparable=details.get('Statement price basis') == basis)


def policy_comparison(ctx):
    data, details = ctx.data, ctx.details
    reported = ctx.day(details.get('Policy document date'), 'Policy document date')
    start = ctx.day(data.get('start_date'), 'Policy start date')
    end = ctx.day(data.get('maturity_date'), 'Expiry or maturity date')
    renewal = ctx.day(data.get('renewal'), 'Renewal date')
    cover = ctx.amount(data.get('cover'), 'Coverage')
    premium = ctx.amount(data.get('premium'), 'Premium')
    frequency = data.get('frequency') or ''
    recurring_payments = FREQUENCIES.get(frequency.lower())
    if start and end and end < start:
        ctx.conflict('Policy expiry or maturity is before the start date.')
    if reported and reported > ctx.today:
        ctx.conflict('The policy document date is in the future.')
    stated_status = details.get('Policy status on document')
    status = 'Status unconfirmed'
    if ctx.result['status'] != 'NEEDS_REVIEW':
        if end and end < ctx.today:
            status = 'Past stated maturity / expiry'
        elif start and start > ctx.today:
            status = 'Before stated start'
        elif stated_status and reported:
            status = f'{stated_status} (reported {reported})'
    ctx.result['policy'] = {
        'cover': money(cover), 'premium': money(premium), 'frequency': frequency,
        'annual_premium': money(premium * recurring_payments) if premium is not None and recurring_payments else None,
        'start_date': start, 'end_date': end, 'renewal_date': renewal,
        'document_date': reported, 'status': status,
    }
    if reported is None:
        ctx.require('Policy document date')
    if data.get('policy_type') != 'ULIP':
        ctx.result.update(statement_date=reported, method='Policy schedule comparison')


def ulip_valuation(ctx, quotes):
    details = ctx.details
    units = ctx.amount(details.get('Fund units'), 'Fund units')
    nav = ctx.amount(details.get('Current NAV (₹)'), 'Statement fund NAV')
    value = ctx.amount(details.get('Fund value (₹)'), 'Statement fund value')
    reported = ctx.day(details.get('NAV date'), 'Fund valuation date')
    identifier = (details.get('Fund identifier (SFIN)') or '').strip().upper()
    ctx.input(fund_name=details.get('ULIP fund name'), sfin=identifier or None, units=units, statement_nav=nav)
    derived = units * nav if units is not None and nav else None
    if value is not None and derived is not None and abs(value - derived) > Decimal('1'):
        ctx.conflict('The printed ULIP fund value disagrees with statement units × NAV by more than ₹1.')
    ctx.statement(value if value is not None else derived, reported)
    if derived is not None and value is None and ctx.result['status'] != 'NEEDS_REVIEW':
        ctx.result['method'] = 'Statement ULIP units × NAV'
    if not identifier or not units or reported is None or not details.get('ULIP fund name'):
        ctx.require('ULIP fund name, exact SFIN, positive fund units and statement valuation date')
        return
    insurer = (ctx.data.get('insurer') or '').strip().casefold()
    price_value(ctx, units, reported, market_quote(ctx, quotes, 'ulip', identifier, insurer), 'Insurer NAV × statement units')


def holding_valuation(ctx, quote):
    data = ctx.data
    units = ctx.amount(data.get('units'), 'Closing units')
    nav = ctx.amount(data.get('statement_nav'), 'Statement NAV')
    reported = ctx.day(data.get('statement_date'), 'CAS statement date')
    ctx.input(isin=data.get('isin'), folio=data.get('folio'), units=units, statement_nav=nav)
    ctx.statement(units * nav if units and nav else None, reported)
    if not nav:
        ctx.require('Statement NAV')
    if not quote or not units:
        ctx.require('Latest AMFI NAV matched to the holding ISIN')
        return
    dated, scheme = quote
    price = decimal_value(scheme['nav'])
    if not price or not isinstance(dated, date) or dated > ctx.today or (reported and dated < reported):
        ctx.require('AMFI NAV dated at or after the statement and no later than today')
        return
    ctx.source('AMFI')
    ctx.input(latest_nav=price, scheme_code=scheme['scheme_code'])
    stale = (reported is not None and reported < dated) or (ctx.today - dated).days > 7
    if stale or reported is None:
        ctx.warn('Portfolio value uses CAS closing units. Later transactions may change the valuation.')
    if reported is None:
        ctx.require('CAS statement date')
    ctx.current(units * price, dated, 'AMFI NAV × CAS closing units', 'STALE' if stale else 'ESTIMATED',
                require_statement_date=False)


def mutual_fund_isin(record):
    if record.kind != 'investment' or not record.category_id or record.category.name != MUTUAL_FUNDS:
        return None
    details = record.data.get('details') or {}
    isin = str(details.get('ISIN') or '').strip().upper()
    return isin if re.fullmatch(r'INF[A-Z0-9]{8}[0-9]', isin) else None


def mutual_fund_valuation(ctx, isin, quote, reported, ledger=None):
    units = ctx.amount(ctx.details.get('Units'), 'Statement units')
    statement_nav = decimal_value(ctx.details.get('Statement NAV'))
    ctx.input(isin=isin, units=units, statement_nav=statement_nav if statement_nav else None)
    if ctx.result['statement_value'] is None and units and statement_nav:
        ctx.statement(units * statement_nav, reported)
    if not isin or not units:
        ctx.require('ISIN and positive statement units')
        return
    if not quote:
        ctx.require('Latest AMFI NAV matched by ISIN')
        return
    dated, scheme = quote
    price = decimal_value(scheme['nav'])
    if not price or not isinstance(dated, date) or dated > ctx.today or (reported and dated < reported):
        ctx.require('AMFI NAV dated at or after the statement and no later than today')
        return
    ctx.source('AMFI')
    ctx.input(latest_nav=price, scheme_code=scheme['scheme_code'])
    stale = (ctx.today - dated).days > 7
    later = bool(ledger and ledger['later_count'])
    if not later and (reported is None or reported < dated):
        ctx.warn('The estimate uses recorded statement units. Later transactions may change the value.')
    if reported is None:
        ctx.require('Statement date')
    if later:
        # Transactions after the statement date move the unit balance: value those units, not the statement units.
        ctx.input(units_after_transactions=ledger['units'])
        ctx.current(max(ledger['units'], Decimal('0')) * price, dated, 'AMFI NAV × units after later transactions',
                    'STALE' if stale else 'ESTIMATED', comparable=False, require_statement_date=False)
        return
    ctx.current(units * price, dated, 'AMFI NAV × statement units', 'STALE' if stale else 'ESTIMATED',
                require_statement_date=False)


def value_record(record, today, *, amfi_quote=None, quotes=(), ledger=None):
    category = record.category.name if record.category_id else record.data.get('policy_type', 'Mutual Funds')
    ctx = Valuation(record, today, category)
    with localcontext() as precision:
        precision.prec = 48
        if record.kind == 'holding':
            holding_valuation(ctx, amfi_quote)
        elif record.kind == 'policy':
            policy_comparison(ctx)
            if category == 'ULIP':
                ulip_valuation(ctx, quotes)
        elif record.kind == 'investment':
            reported = investment_statement(ctx)
            if category == MUTUAL_FUNDS:
                mutual_fund_valuation(ctx, mutual_fund_isin(record), amfi_quote, reported, ledger)
            elif category == FD:
                fd_valuation(ctx)
            elif category == PPF:
                ppf_valuation(ctx, reported)
            elif category in (KVP, NSC):
                certificate_valuation(ctx, 'KVP' if category == KVP else 'NSC')
            elif category == BONDS:
                bonds_valuation(ctx, reported, quotes)
            base_value = ctx.result['current_value']
            if base_value is None:
                base_value = ctx.result['statement_value']
            ctx.result['display_value'] = base_value
            base_amount = decimal_value(base_value)
            invested = decimal_value(record.data.get('invested'))
            if ledger and ledger['later_count'] and ledger['invested'] is not None:
                # Statement cost plus later purchases less redemptions, as shown on the fund page.
                invested = ledger['invested']
                ctx.result['net_invested'] = money(invested)
            if base_amount is not None and invested is not None:
                ctx.result['invested_difference'] = money(base_amount - invested)
    return ctx.result
