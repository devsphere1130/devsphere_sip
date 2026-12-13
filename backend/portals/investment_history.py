"""Effective-dated goal allocations and historical statement values."""
from collections import defaultdict
from datetime import date, timedelta
from decimal import Decimal

from django.utils import timezone

from .financial_valuation import day_value, decimal_value, money, months_after
from .models import InvestmentGoalAssignment, InvestmentStatementValue


def statement_values(data):
    details = data.get('details') or {}
    reported = day_value(details.get('Statement date'))
    balance = decimal_value(details.get('Statement balance', details.get('Current balance')))
    value = decimal_value(data.get('value'))
    if balance is not None and value is not None and abs(value - balance) > Decimal('0.01'):
        return reported, None, None
    return reported, balance if balance is not None else value, decimal_value(data.get('invested'))


def store_statement(investment, data):
    reported, value, invested = statement_values(data)
    if reported and reported <= timezone.localdate() and value is not None:
        InvestmentStatementValue.objects.update_or_create(
            investment=investment, statement_date=reported, defaults={'value': money(value), 'invested': money(invested)},
        )


def monthly_goal_history(goal, today):
    assignments = list(InvestmentGoalAssignment.objects.filter(goal=goal, starts_on__lte=today)
                       .select_related('investment'))
    if not assignments:
        return []
    month = max(min(item.starts_on for item in assignments).replace(day=1), months_after(today.replace(day=1), -23))
    values = defaultdict(dict)
    for investment_id, reported, value, invested in InvestmentStatementValue.objects.filter(
        investment_id__in={item.investment_id for item in assignments}, statement_date__lte=today,
    ).values_list('investment_id', 'statement_date', 'value', 'invested'):
        values[investment_id][reported] = (value, invested)
    # Existing statement history predates the permanent observations table.
    for assignment in assignments:
        data = assignment.investment.data
        observations = [data, *(item['data'] for item in data.get('history', []) if isinstance(item.get('data'), dict))]
        for observation in observations:
            reported, value, invested = statement_values(observation)
            if reported and reported <= today and value is not None:
                values[assignment.investment_id].setdefault(reported, (value, invested))

    history = []
    while month <= today:
        next_month = months_after(month, 1)
        as_of = min(today, next_month - timedelta(days=1))
        active = [
            item for item in assignments if item.starts_on <= as_of and (item.ends_on is None or as_of < item.ends_on)
        ]
        if active:
            # A month without a new statement keeps the latest earlier statement value (counted as carried).
            recorded = []
            carried = 0
            for assignment in active:
                observations = values[assignment.investment_id]
                last = max((day for day in observations if day <= as_of), default=None)
                if last:
                    recorded.append(observations[last])
                    carried += last < month
            complete = len(recorded) == len(active)
            history.append({
                'month': month.isoformat(), 'as_of': as_of.isoformat(), 'investment_count': len(active),
                'missing_count': len(active) - len(recorded), 'carried_count': carried,
                'statement_value': money(sum((value for value, _ in recorded), Decimal('0'))) if recorded else None,
                'invested': money(sum((invested for _, invested in recorded), Decimal('0')))
                if complete and all(invested is not None for _, invested in recorded) else None,
            })
        month = next_month
    return list(reversed(history))
