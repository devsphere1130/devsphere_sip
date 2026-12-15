"""Mutual fund transactions: manual entries and lines read from a CAS.

The investment's CAS closing units (details "Units" on the "Statement date") are the starting balance. Transactions
dated on or before that date are already counted in it; only later transactions move units and the invested amount.
An investment without a statement balance is valued from its transactions alone, starting from zero units."""
from decimal import Decimal

from django.utils import timezone
from rest_framework import serializers
from rest_framework.exceptions import ValidationError

from .financial_valuation import day_value, decimal_value
from .models import InvestmentTransaction

MUTUAL_FUNDS = 'Mutual Funds'
UNIT_TOLERANCE = Decimal('0.0005')
MAX_CAS_TRANSACTIONS = 500


class TransactionPayload(serializers.Serializer):
    date = serializers.DateField()
    type = serializers.ChoiceField(InvestmentTransaction.Type.choices)
    amount = serializers.DecimalField(max_digits=18, decimal_places=2, min_value=Decimal('0.01'))
    units = serializers.DecimalField(max_digits=20, decimal_places=4, min_value=Decimal('0.0001'))
    nav = serializers.DecimalField(max_digits=18, decimal_places=4, min_value=Decimal('0.0001'))
    description = serializers.CharField(max_length=120, required=False, allow_blank=True, default='')

    def validate_date(self, value):
        if value > timezone.localdate():
            raise serializers.ValidationError('Enter a date that is not in the future.')
        return value

    def validate(self, attrs):
        # Stamp duty and rounding make the amount differ slightly from units x NAV; more than 1% is a typing error.
        expected = attrs['units'] * attrs['nav']
        if abs(attrs['amount'] - expected) > max(Decimal('1'), attrs['amount'] / 100):
            raise serializers.ValidationError('The amount should equal units × NAV. Check the three values.')
        return attrs


def is_mutual_fund(record):
    return record.category is not None and record.category.name == MUTUAL_FUNDS


def statement_baseline(record):
    details = record.data.get('details') or {}
    units = decimal_value(details.get('Units'))
    reported = day_value(details.get('Statement date'))
    if units is None or reported is None:
        return None, None
    return units, reported


def ledger(record, rows):
    """Units and invested amount after every transaction later than the statement; the lowest running balance."""
    base_units, as_of = statement_baseline(record)
    units = base_units if base_units is not None else Decimal('0')
    invested = decimal_value(record.data.get('invested')) if as_of else Decimal('0')
    lowest = units
    later = 0
    for row in sorted(rows, key=lambda item: (item.date, item.id or 0)):
        if as_of and row.date <= as_of:
            continue
        later += 1
        units += row.direction * row.units
        if invested is not None:
            invested += row.direction * row.amount
        lowest = min(lowest, units)
    return {
        'statement_units': base_units, 'statement_date': as_of, 'units': units,
        'invested': invested, 'later_count': later, 'lowest_units': lowest,
    }


def transaction_data(row):
    return {
        'id': row.id, 'date': row.date, 'type': row.type, 'type_label': row.get_type_display(),
        'amount': row.amount, 'units': row.units, 'nav': row.nav, 'description': row.description,
        'source': row.source, 'source_label': row.get_source_display(), 'direction': row.direction,
    }


def ledger_response(record, rows):
    summary = ledger(record, rows)
    summary.pop('lowest_units')
    return {'transactions': [transaction_data(row) for row in reversed(rows)], 'summary': summary}


def require_units(record, rows):
    if ledger(record, rows)['lowest_units'] < -UNIT_TOLERANCE:
        raise ValidationError('This leaves fewer than zero units on a later date. Check the redemption units and dates.')


def transaction_key(date, kind, amount, units):
    return date, kind, Decimal(amount).quantize(Decimal('0.01')), Decimal(units).quantize(Decimal('0.0001'))


def store_cas_transactions(record, items, document):
    """Saves the CAS lines that are not already recorded (by date, type, amount and units). Returns (saved, skipped)."""
    if not items or not is_mutual_fund(record):
        return 0, 0
    known = {transaction_key(row.date, row.type, row.amount, row.units) for row in record.transactions.all()}
    new, skipped = [], 0
    for item in items[:MAX_CAS_TRANSACTIONS]:
        payload = TransactionPayload(data=item if isinstance(item, dict) else {})
        if not payload.is_valid():
            skipped += 1
            continue
        values = payload.validated_data
        key = transaction_key(values['date'], values['type'], values['amount'], values['units'])
        if key in known:
            continue
        known.add(key)
        new.append(InvestmentTransaction(investment=record, source=InvestmentTransaction.Source.CAS, document=document,
                                         **values))
    InvestmentTransaction.objects.bulk_create(new)
    return len(new), skipped + max(0, len(items) - MAX_CAS_TRANSACTIONS)

