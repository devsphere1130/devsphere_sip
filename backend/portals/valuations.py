from datetime import datetime
from decimal import Decimal, localcontext
from math import isfinite

from django.utils import timezone
from rest_framework import serializers
from rest_framework.response import Response

from fund_analyzer.providers import ProviderError, fetch_amfi_latest

from .financial_valuation import money, value_record
from .models import Record
from .views import PortalView


def nav_date(value):
    for pattern in ('%Y-%m-%d', '%d-%b-%Y', '%d-%m-%Y'):
        try:
            return datetime.strptime(str(value).strip(), pattern).date()
        except ValueError:
            continue
    return None


def matched_schemes(records):
    codes_by_isin = {}
    latest_by_code = {}
    for row in records:
        code = str(row['scheme_code'])
        for isin in (row.get('isin'), row.get('isin_reinvest')):
            if isin:
                codes_by_isin.setdefault(isin.strip().upper(), set()).add(code)
        reported = nav_date(row.get('date'))
        value = row.get('nav')
        if reported and isinstance(value, (int, float)) and isfinite(value) and value > 0:
            if code not in latest_by_code or reported > latest_by_code[code][0]:
                latest_by_code[code] = (reported, row)
    return {
        isin: latest_by_code[code]
        for isin, codes in codes_by_isin.items() if len(codes) == 1
        for code in codes if code in latest_by_code
    }


class ValuationOptions(serializers.Serializer):
    member = serializers.IntegerField(required=False, allow_null=True, min_value=1)


class HoldingValuations(PortalView):
    def post(self, request, account_id=None):
        if self.is_admin() and account_id is None and request.query_params.get('preview') != '1':
            options = ValuationOptions(data=request.data)
            options.is_valid(raise_exception=True)
            holdings = Record.objects.filter(kind=Record.Kind.HOLDING).select_related('document', 'category')
        else:
            account = self.account(account_id, preview=request.query_params.get('preview') == '1')
            if not self.is_admin() or request.query_params.get('preview') == '1':
                self.require_module(account, 'mutual')
            options = ValuationOptions(data=request.data)
            options.is_valid(raise_exception=True)
            member = self.member(account, options.validated_data.get('member'))
            holdings = Record.objects.filter(account=account, kind=Record.Kind.HOLDING).select_related('document', 'category')
            if member:
                holdings = holdings.filter(member=member)
        holdings = list(holdings)
        today = timezone.localdate()
        notice = None
        if not any(row.data.get('isin') for row in holdings):
            schemes = {}
        else:
            try:
                schemes = matched_schemes(fetch_amfi_latest())
            except (ProviderError, ValueError, TypeError, KeyError):
                schemes = {}
                notice = 'AMFI NAV is temporarily unavailable. Try refreshing NAV again later.'

        calculated = {
            row.pk: value_record(row, today, amfi_quote=schemes.get((row.data.get('isin') or '').strip().upper()))
            for row in holdings
        }
        valuations = {}
        totals = {}
        member_totals = {}
        known_value = Decimal('0')
        valued_count = 0
        with localcontext() as precision:
            precision.prec = 64
            for row in holdings:
                account_totals = totals.setdefault(row.account_id, {
                    'holding_count': 0, 'valued_count': 0, 'pending_count': 0, 'known_value': Decimal('0'),
                })
                account_totals['holding_count'] += 1
                member_summary = None
                if row.member_id is not None:
                    member_summary = member_totals.setdefault(row.member_id, {
                        'holding_count': 0, 'valued_count': 0, 'pending_count': 0, 'known_value': Decimal('0'),
                    })
                    member_summary['holding_count'] += 1
                selected = schemes.get((row.data.get('isin') or '').strip().upper())
                if not selected:
                    account_totals['pending_count'] += 1
                    if member_summary is not None:
                        member_summary['pending_count'] += 1
                    continue
                reported, scheme = selected
                if reported > today:
                    account_totals['pending_count'] += 1
                    if member_summary is not None:
                        member_summary['pending_count'] += 1
                    continue
                value = calculated[row.pk]['current_value']
                valuations[row.id] = {
                    'latest_nav': scheme['nav'], 'latest_value': value,
                    'nav_date': reported, 'latest_nav_source': 'AMFI',
                }
                if value is None:
                    account_totals['pending_count'] += 1
                    if member_summary is not None:
                        member_summary['pending_count'] += 1
                    continue
                amount = Decimal(value)
                account_totals['valued_count'] += 1
                account_totals['known_value'] += amount
                if member_summary is not None:
                    member_summary['valued_count'] += 1
                    member_summary['known_value'] += amount
                valued_count += 1
                known_value += amount

        def summary_row(item):
            count, pending = item['holding_count'], item['pending_count']
            with localcontext() as precision:
                precision.prec = 64
                known = money(item['known_value']) if item['valued_count'] or count == 0 else None
            return {
                'holding_count': count, 'valued_count': item['valued_count'], 'pending_count': pending,
                'known_value': known, 'total_value': known if pending == 0 else None,
            }

        summary = summary_row({
            'holding_count': len(holdings), 'valued_count': valued_count,
            'pending_count': len(holdings) - valued_count, 'known_value': known_value,
        })
        summary['accounts'] = {account_id: summary_row(item) for account_id, item in totals.items()}
        summary['members'] = {member_id: summary_row(item) for member_id, item in member_totals.items()}
        response = {'valuations': valuations, 'results': calculated, 'summary': summary}
        if notice:
            response['notice'] = notice
        return Response(response)
