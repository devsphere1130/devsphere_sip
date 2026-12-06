from datetime import datetime
from math import isfinite

from django.utils import timezone
from rest_framework import serializers
from rest_framework.response import Response

from fund_analyzer.providers import ProviderError, fetch_amfi_latest

from .financial_valuation import value_record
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
        account = self.account(account_id)
        if not self.is_admin() or request.query_params.get('preview') == '1':
            self.require_module(account, 'mutual')
        options = ValuationOptions(data=request.data)
        options.is_valid(raise_exception=True)
        member = self.member(account, options.validated_data.get('member'))
        holdings = Record.objects.filter(account=account, kind=Record.Kind.HOLDING).select_related('document')
        if member:
            holdings = holdings.filter(member=member)
        holdings = list(holdings)
        today = timezone.localdate()
        def results(schemes):
            return {row.pk: value_record(row, today, amfi_quote=schemes.get((row.data.get('isin') or '').strip().upper()))
                    for row in holdings}

        if not any(row.data.get('isin') for row in holdings):
            return Response({'valuations': {}, 'results': results({})})
        try:
            schemes = matched_schemes(fetch_amfi_latest())
        except (ProviderError, ValueError, TypeError, KeyError):
            return Response({'valuations': {}, 'results': results({}),
                             'notice': 'AMFI NAV is temporarily unavailable. Try refreshing NAV again later.'})
        valuations = {}
        for row in holdings:
            selected = schemes.get((row.data.get('isin') or '').strip().upper())
            if not selected:
                continue
            reported, scheme = selected
            if reported <= today:
                valuations[row.id] = {'latest_nav': scheme['nav'], 'nav_date': reported, 'latest_nav_source': 'AMFI'}
        return Response({'valuations': valuations, 'results': results(schemes)})
