import hashlib
import json
import math
import re
import uuid
from collections import Counter
from datetime import timedelta
from decimal import Decimal, localcontext

from django.conf import settings
from django.db import IntegrityError, transaction
from django.db.models import prefetch_related_objects
from django.http import HttpResponse
from django.utils import timezone
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.parsers import MultiPartParser
from rest_framework.response import Response
from rest_framework.views import APIView

from .authentication import PortalAuthentication
from .documents import DocumentRejected, inspect_pdf
from .amfi import ProviderError, fetch_amfi_latest, matched_schemes
from .financial_valuation import money, mutual_fund_isin, trusted_quotes, value_record
from .investment_history import monthly_goal_history, statement_values, store_statement
from .models import (
    AuditEvent, Category, Document, ExtractionAttempt, InvestmentGoalAssignment, InvestmentTransaction, MODULES,
    PortalAccount, PortalMember, Record, StoredFile,
)
from .serializers import AccountSerializer, CategorySerializer, MemberSerializer, validate_record_data
from .transactions import TransactionPayload, is_mutual_fund, ledger, ledger_response, require_units, store_cas_transactions
from .storage import StorageUnavailable, get_storage, retention_days, storage_available


RECORD_MODULES = {
    'holding': 'mutual', 'policy': 'insurance', 'investment': 'investment',
    'goal': 'investment', 'coverage': 'insurance',
}
# Pages inside Investment Portfolio that the admin can enable per account; editing a record needs its page.
RECORD_PAGES = {'investment': 'investment_management', 'goal': 'investment_goals'}
ADMIN_WRITABLE = ('holding', 'policy', 'goal', 'investment')
IMPORT_KINDS = ('holding', 'policy', 'investment')


class PortalView(APIView):
    authentication_classes = (PortalAuthentication,)
    permission_classes = ()

    def is_admin(self):
        return self.request.auth['role'] == 'admin'

    def require_admin(self):
        if not self.is_admin():
            raise PermissionDenied('Administrator access is required.')

    def account(self, account_id=None, lock=False, preview=False):
        if self.is_admin():
            live = PortalAccount.objects.filter(deleted_at__isnull=True)
            accounts = live.select_for_update() if lock else live
            return get_object_or_404(accounts, pk=account_id)
        if account_id is not None or preview:
            raise PermissionDenied('You can access only your own portal account.')
        if lock:
            return get_object_or_404(PortalAccount.objects.select_for_update(), pk=self.request.user.pk, active=True, deleted_at__isnull=True)
        return self.request.user

    def require_module(self, account, module):
        if module not in account.permissions:
            raise PermissionDenied('This portal account does not have access to that module.')

    def member(self, account, member_id, required=False):
        if account.role == 'family':
            if member_id:
                return get_object_or_404(PortalMember, pk=member_id, account=account)
            if required:
                raise ValidationError({'member': 'Select a family member.'})
        elif member_id:
            raise ValidationError({'member': 'An individual account has no family members.'})
        return None


def record_data(row, assignments, today=None, quotes=(), amfi_quote=None):
    result = {
        'id': row.id, 'kind': row.kind, 'account': row.account_id, 'member': row.member_id,
        'category': row.category_id, 'category_name': row.category.name if row.category else '',
        'document': row.document_id, 'document_name': row.document.name if row.document else '',
        'investments': assignments.get(row.id, []), 'assigned_goal': row.assigned_goal_id,
        'updated_at': row.updated_at, 'data': row.data,
    }
    if today and row.kind in ('holding', 'policy', 'investment'):
        fund_ledger = ledger(row, list(row.transactions.all())) if row.kind == 'investment' and is_mutual_fund(row) else None
        result['valuation'] = value_record(row, today, quotes=quotes, amfi_quote=amfi_quote, ledger=fund_ledger)
    return result


def workspace_data(accounts, kinds, member=None):
    rows = Record.objects.filter(account__in=accounts, kind__in=kinds).select_related('category', 'document')
    docs = Document.objects.filter(account__in=accounts, kind__in=kinds)
    if member:
        rows = rows.filter(member=member)
        docs = docs.filter(member=member)
    rows = list(rows)
    # Only investments have a ledger, so other pages skip this database query.
    prefetch_related_objects([row for row in rows if row.kind == 'investment'], 'transactions')
    assignments = {}
    for row in rows:
        if row.assigned_goal_id:
            assignments.setdefault(row.assigned_goal_id, []).append(row.id)
    today, quotes = timezone.localdate(), trusted_quotes()
    fund_isins = {row.pk: isin for row in rows if (isin := mutual_fund_isin(row))}
    schemes = {}
    if fund_isins:
        try:
            schemes = matched_schemes(fetch_amfi_latest())
        except (ProviderError, ValueError, TypeError, KeyError):
            pass  # Retain statement values when AMFI is unavailable.
    records = [record_data(row, assignments, today, quotes, schemes.get(fund_isins.get(row.pk))) for row in rows]
    investments = [row for row in records if row['kind'] == 'investment']

    def summarize(items):
        count = len(items)
        current_count = sum(item['valuation']['current_value'] is not None for item in items)
        statement_count = sum(
            item['valuation']['display_value'] is not None and item['valuation']['current_value'] is None
            for item in items
        )
        values = [item['valuation']['display_value'] for item in items if item['valuation']['display_value'] is not None]
        missing = count - len(values)
        with localcontext() as precision:
            precision.prec = 64
            total = sum((Decimal(value) for value in values), Decimal('0'))
            known = money(total) if values or count == 0 else None
        return {
            'investment_count': count, 'current_value_count': current_count,
            'statement_value_count': statement_count, 'missing_count': missing,
            'known_value': known, 'total_value': known if missing == 0 else None,
        }

    def summarize_allocations(items):
        result = summarize(items)
        assigned = [item for item in items if item['assigned_goal'] is not None]
        by_goal = {}
        by_category = {}
        for item in assigned:
            by_goal.setdefault(item['assigned_goal'], []).append(item)
        for item in items:
            by_category.setdefault(item['category_name'] or 'Uncategorized', []).append(item)
        result['allocated_value'] = summarize(assigned)
        result['goal_allocations'] = {goal_id: summarize(goal_items) for goal_id, goal_items in by_goal.items()}
        result['category_values'] = {category: summarize(category_items) for category, category_items in by_category.items()}
        return result

    accounts = {}
    members = {}
    for item in investments:
        accounts.setdefault(item['account'], []).append(item)
        if item['member'] is not None:
            members.setdefault(item['member'], []).append(item)
    investment_summary = summarize_allocations(investments)
    investment_summary['accounts'] = {account_id: summarize_allocations(items) for account_id, items in accounts.items()}
    investment_summary['members'] = {member_id: summarize_allocations(items) for member_id, items in members.items()}
    return {
        'records': records,
        'investment_summary': investment_summary,
        'documents': list(docs.values('id', 'account_id', 'member_id', 'name', 'kind', 'count', 'created_at', 'stored_file_id', 'extraction_status')),
    }


class SessionView(PortalView):
    def get(self, request):
        if self.is_admin():
            return Response({
                'role': 'admin', 'name': request.user.get_full_name() or 'Administrator',
                'email': request.user.email, 'permissions': MODULES, 'document_storage': storage_available(),
                'document_retention_days': retention_days() if storage_available() else None,
            })
        return Response({**AccountSerializer(request.user).data, 'document_storage': storage_available(),
                         'document_retention_days': retention_days() if storage_available() else None})


class AccountList(PortalView):
    def get(self, request):
        self.require_admin()
        return Response(AccountSerializer(PortalAccount.objects.filter(deleted_at__isnull=True).prefetch_related('members'), many=True).data)

    @transaction.atomic
    def post(self, request):
        self.require_admin()
        serializer = AccountSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        try:
            serializer.save()
        except IntegrityError as error:
            raise ValidationError('The email or username already exists.') from error
        return Response(serializer.data, status.HTTP_201_CREATED)


class AccountDetail(PortalView):
    @transaction.atomic
    def patch(self, request, account_id):
        self.require_admin()
        serializer = AccountSerializer(self.account(account_id, lock=True), data=request.data, partial=True)
        serializer.is_valid(raise_exception=True)
        try:
            serializer.save()
        except IntegrityError as error:
            raise ValidationError('The email or username already exists.') from error
        return Response(serializer.data)

    @transaction.atomic
    def delete(self, request, account_id):
        """Soft delete: hide the account and end its sessions; its records and files are kept."""
        self.require_admin()
        account = self.account(account_id, lock=True)
        account.deleted_at = timezone.now()
        account.active = False
        account.session_version += 1
        account.save(update_fields=['deleted_at', 'active', 'session_version'])
        return Response(status=status.HTTP_204_NO_CONTENT)


class MemberView(PortalView):
    @transaction.atomic
    def post(self, request, account_id, member_id=None):
        self.require_admin()
        account = self.account(account_id, lock=True)
        if account.role != 'family':
            raise ValidationError('Only family accounts have member profiles.')
        serializer = MemberSerializer(self.member(account, member_id), data=request.data, partial=bool(member_id))
        serializer.is_valid(raise_exception=True)
        serializer.save(account=account)
        return Response(serializer.data, status.HTTP_200_OK if member_id else status.HTTP_201_CREATED)


class WorkspaceView(PortalView):
    def get(self, request, account_id=None):
        preview = request.query_params.get('preview') == '1'
        if self.is_admin() and account_id is None and not preview:
            accounts = PortalAccount.objects.filter(deleted_at__isnull=True)
            return Response(workspace_data(accounts, RECORD_MODULES))
        account = self.account(account_id, preview=preview)
        module = request.query_params.get('module', 'dashboard')
        if module not in set(RECORD_MODULES.values()) | {'dashboard', 'reports', 'members'}:
            raise ValidationError('Unknown portal module.')
        if not self.is_admin() or preview:
            if module == 'members' and account.role != 'family':
                raise PermissionDenied('Family Portal access is required.')
            if module != 'members':
                self.require_module(account, module)
            if module in ('dashboard', 'reports', 'members'):
                kinds = [kind for kind, permission in RECORD_MODULES.items() if permission in account.permissions]
                if module in ('dashboard', 'members'):
                    kinds = [kind for kind in kinds if kind in ('policy', 'holding')]
            else:
                kinds = [kind for kind, permission in RECORD_MODULES.items() if permission == module]
        else:
            kinds = RECORD_MODULES
        raw_member = request.query_params.get('member')
        if raw_member and not raw_member.isdecimal():
            raise ValidationError('Select a valid family member.')
        member = self.member(account, raw_member)
        result = workspace_data([account], kinds, member)
        result['account'] = AccountSerializer(account).data
        return Response(result)


class RecordPayload(serializers.Serializer):
    member = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    category = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    data = serializers.DictField()
    investments = serializers.ListField(child=serializers.IntegerField(min_value=1), required=False, max_length=200)


def selected_category(kind, category_id, existing=None, lock=False):
    if kind not in ('investment', 'goal'):
        if category_id:
            raise ValidationError({'category': 'This record does not use a category master.'})
        return None
    categories = Category.objects.select_for_update() if lock else Category.objects.all()
    category = categories.filter(pk=category_id, kind=kind).first()
    if not category or (not category.active and category.id != existing):
        raise ValidationError({'category': 'Select an active category.'})
    return category


def assign_investments(account, goal, ids):
    if len(ids) != len(set(ids)):
        raise ValidationError({'investments': 'Select each investment only once.'})
    selected = list(Record.objects.filter(account=account, kind='investment', pk__in=ids))
    if len(selected) != len(ids) or any(row.member_id != goal.member_id for row in selected):
        raise ValidationError({'investments': 'Every investment must belong to this goal’s account and member.'})
    if any(row.assigned_goal_id not in (None, goal.id) for row in selected):
        raise ValidationError({'investments': 'An investment is already assigned to a different goal.'})
    today = timezone.localdate()
    removed = Record.objects.filter(assigned_goal=goal).exclude(pk__in=ids)
    InvestmentGoalAssignment.objects.filter(goal=goal, investment__in=removed, ends_on__isnull=True).update(ends_on=today)
    removed.update(assigned_goal=None)
    new_links = [
        InvestmentGoalAssignment(investment=row, goal=goal, starts_on=today)
        for row in selected if row.assigned_goal_id is None
    ]
    InvestmentGoalAssignment.objects.bulk_create(new_links)
    Record.objects.filter(pk__in=[link.investment_id for link in new_links]).update(assigned_goal=goal)


class RecordView(PortalView):
    def get_account(self, kind, account_id, *, creating=False):
        if kind not in RECORD_MODULES:
            raise ValidationError('Unknown record type.')
        account = self.account(account_id, lock=True)
        if not self.is_admin():
            self.require_module(account, RECORD_MODULES[kind])
            if kind in RECORD_PAGES:
                self.require_module(account, RECORD_PAGES[kind])
        elif kind not in ADMIN_WRITABLE:
            raise PermissionDenied('This administration view is read-only.')
        return account

    @transaction.atomic
    def post(self, request, kind, account_id=None, record_id=None):
        account = self.get_account(kind, account_id, creating=record_id is None)
        if kind == 'holding':
            raise PermissionDenied('Mutual fund holdings are added through CAS import.')
        serializer = RecordPayload(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = serializer.validated_data
        member = self.member(account, payload.get('member'), required=True)
        if record_id:
            row = get_object_or_404(Record, pk=record_id, account=account, kind=kind)
        elif kind == 'coverage':
            row = Record.objects.filter(account=account, member=member, kind=kind).first()
        else:
            row = None
        if row and row.member_id != getattr(member, 'pk', None):
            raise ValidationError({'member': 'An existing record keeps its assigned owner.'})
        category = selected_category(kind, payload.get('category'), getattr(row, 'category_id', None), lock=True)
        data = validate_record_data(kind, payload['data'])
        if row is not None and kind == 'investment':
            store_statement(row, row.data)
        if row is not None and row.data.get('history'):
            data['history'] = row.data['history']  # statement history is kept through manual edits
        if row is None:
            row = Record(account=account, member=member, kind=kind)
        row.category = category
        row.data = data
        row.save()
        ids = payload.get('investments', [])
        if kind == 'goal':
            if record_id and 'investments' not in payload:
                ids = list(Record.objects.filter(assigned_goal=row).values_list('pk', flat=True))
            assign_investments(account, row, ids)
        if kind == 'investment':
            store_statement(row, data)
        return Response(record_data(row, {row.id: ids}), status.HTTP_200_OK if record_id else status.HTTP_201_CREATED)

    @transaction.atomic
    def delete(self, request, kind, record_id, account_id=None):
        account = self.get_account(kind, account_id)
        if kind not in ('goal', 'investment', 'policy'):
            raise PermissionDenied('This record type cannot be deleted.')
        row = get_object_or_404(Record, pk=record_id, account=account, kind=kind)
        row.delete()
        return Response(status=status.HTTP_204_NO_CONTENT)


class GoalInvestmentsPayload(serializers.Serializer):
    investments = serializers.ListField(child=serializers.IntegerField(min_value=1), allow_empty=False, max_length=200)


class GoalInvestmentsView(PortalView):
    def goal(self, account_id, record_id, lock=False):
        account = self.account(account_id, lock=lock)
        if not self.is_admin():
            self.require_module(account, 'investment')
            self.require_module(account, 'investment_goals')
        return account, get_object_or_404(Record, pk=record_id, account=account, kind='goal')

    def get(self, request, record_id, account_id=None):
        _, goal = self.goal(account_id, record_id)
        return Response(monthly_goal_history(goal, timezone.localdate()))

    @transaction.atomic
    def post(self, request, record_id, account_id=None):
        account, goal = self.goal(account_id, record_id, lock=True)
        serializer = GoalInvestmentsPayload(data=request.data)
        serializer.is_valid(raise_exception=True)
        ids = serializer.validated_data['investments']
        if len(ids) != len(set(ids)):
            raise ValidationError({'investments': 'Select each investment only once.'})
        current = Record.objects.filter(assigned_goal=goal).values_list('pk', flat=True)
        assign_investments(account, goal, list(dict.fromkeys([*current, *ids])))
        return Response(status=status.HTTP_204_NO_CONTENT)


class GoalAssignmentView(PortalView):
    @transaction.atomic
    def delete(self, request, record_id, investment_id, account_id=None):
        account = self.account(account_id, lock=True)
        if not self.is_admin():
            self.require_module(account, 'investment')
            self.require_module(account, 'investment_goals')
        goal = get_object_or_404(Record, pk=record_id, account=account, kind='goal')
        updated = Record.objects.filter(
            pk=investment_id, account=account, member=goal.member, kind='investment', assigned_goal=goal,
        ).update(assigned_goal=None)
        if not updated:
            raise ValidationError('This investment is no longer assigned to the goal.')
        InvestmentGoalAssignment.objects.filter(
            goal=goal, investment_id=investment_id, ends_on__isnull=True,
        ).update(ends_on=timezone.localdate())
        return Response(status=status.HTTP_204_NO_CONTENT)


class InvestmentTransactionsView(PortalView):
    """A mutual fund investment's transactions. Reading needs the Investment module; changes need Investment Management."""

    def investment(self, account_id, record_id, write=False):
        account = self.account(account_id, lock=write)
        if not self.is_admin():
            self.require_module(account, 'investment')
            if write:
                self.require_module(account, 'investment_management')
        records = Record.objects.select_for_update(of=('self',)) if write else Record.objects.all()
        record = get_object_or_404(records.select_related('category'), pk=record_id, account=account, kind='investment')
        if not is_mutual_fund(record):
            raise ValidationError('Transactions are kept for mutual fund investments only.')
        return record

    def get(self, request, record_id, account_id=None):
        record = self.investment(account_id, record_id)
        return Response(ledger_response(record, list(record.transactions.all())))

    @transaction.atomic
    def post(self, request, record_id, account_id=None):
        record = self.investment(account_id, record_id, write=True)
        payload = TransactionPayload(data=request.data)
        payload.is_valid(raise_exception=True)
        row = InvestmentTransaction(investment=record, source=InvestmentTransaction.Source.MANUAL, **payload.validated_data)
        rows = list(record.transactions.all())
        require_units(record, [*rows, row])
        row.save()
        return Response(ledger_response(record, [*rows, row]), status.HTTP_201_CREATED)

    def manual(self, record, transaction_id, action):
        row = get_object_or_404(InvestmentTransaction, pk=transaction_id, investment=record)
        if row.source != InvestmentTransaction.Source.MANUAL:
            raise ValidationError(f'Transactions read from a CAS cannot be {action}. Upload a corrected statement instead.')
        return row

    @transaction.atomic
    def put(self, request, record_id, transaction_id, account_id=None):
        record = self.investment(account_id, record_id, write=True)
        row = self.manual(record, transaction_id, 'edited')
        payload = TransactionPayload(data=request.data)
        payload.is_valid(raise_exception=True)
        for name, value in payload.validated_data.items():
            setattr(row, name, value)
        rows = [row if item.pk == row.pk else item for item in record.transactions.all()]
        require_units(record, rows)
        row.save()
        return Response(ledger_response(record, sorted(rows, key=lambda item: (item.date, item.id))))

    @transaction.atomic
    def delete(self, request, record_id, transaction_id, account_id=None):
        record = self.investment(account_id, record_id, write=True)
        row = self.manual(record, transaction_id, 'deleted')
        rows = [item for item in record.transactions.all() if item.pk != row.pk]
        require_units(record, rows)
        row.delete()
        return Response(ledger_response(record, rows))


DOCUMENT_TYPES = ('MF_CAS', 'LIFE', 'HEALTH', 'GENERAL', 'ULIP', 'PPF', 'KVP', 'FD', 'NSC', 'BONDS', 'PENSION', 'UNKNOWN')
EXTRACTION_STATUSES = ('extracted', 'extracted_with_warnings', 'extracted_with_errors', 'no_records')


class ExtractionMeta(serializers.Serializer):
    """How the browser extracted the rows. Optional, so older clients keep working; reported, not verified."""
    suggested_type = serializers.ChoiceField(DOCUMENT_TYPES, required=False)
    suggestion_status = serializers.ChoiceField(('SUGGESTED', 'NEEDS_REVIEW', 'UNKNOWN'), required=False)
    suggestion_confidence = serializers.FloatField(min_value=0, max_value=1, required=False)
    method = serializers.ChoiceField(('text', 'ocr', 'mixed', 'none'), required=False)
    extractor_version = serializers.RegexField(r'^[\w.+-]{1,40}$', required=False)
    processed_at = serializers.DateTimeField(required=False)
    pages_total = serializers.IntegerField(min_value=0, max_value=10000, required=False)
    pages_read = serializers.IntegerField(min_value=0, max_value=10000, required=False)
    pages_ocr = serializers.IntegerField(min_value=0, max_value=10000, required=False)
    record_count = serializers.IntegerField(min_value=0, max_value=10000, required=False)
    status = serializers.ChoiceField(EXTRACTION_STATUSES, required=False)
    validation_errors = serializers.ListField(child=serializers.CharField(max_length=500), max_length=50, required=False)
    warnings = serializers.ListField(child=serializers.CharField(max_length=500), max_length=50, required=False)
    source_evidence = serializers.ChoiceField(('unavailable', 'page-level'), required=False)

    def validate_processed_at(self, value):
        if value > timezone.now() + timedelta(minutes=10):
            raise serializers.ValidationError('Processing time cannot be in the future.')
        return value

    def validate(self, attrs):
        read, ocr, total = attrs.get('pages_read'), attrs.get('pages_ocr'), attrs.get('pages_total')
        if read is not None and total is not None and read > total:
            raise serializers.ValidationError('Pages read cannot exceed the page count.')
        if ocr is not None and read is not None and ocr > read:
            raise serializers.ValidationError('OCR pages cannot exceed pages read.')
        return attrs


def extraction_fields(meta):
    """Maps validated extraction metadata onto Document fields."""
    if not meta:
        return {}
    names = {
        'suggested_type': 'suggested_type', 'suggestion_status': 'suggestion_status',
        'suggestion_confidence': 'suggestion_confidence', 'method': 'extraction_method',
        'extractor_version': 'extractor_version', 'status': 'extraction_status', 'processed_at': 'processed_at',
        'record_count': 'extracted_count', 'pages_total': 'pages_total', 'pages_read': 'pages_read',
        'pages_ocr': 'pages_ocr', 'validation_errors': 'validation_errors', 'warnings': 'warnings',
        'source_evidence': 'source_evidence',
    }
    return {field: meta[key] for key, field in names.items() if key in meta}


class ImportPayload(serializers.Serializer):
    member = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    category = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    name = serializers.CharField(max_length=255)
    fingerprint = serializers.RegexField(r'^[0-9a-f]{64}$')
    rows = serializers.ListField(child=serializers.DictField(), min_length=1, max_length=500)
    extraction = ExtractionMeta(required=False)
    attempt = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    stored_file = serializers.IntegerField(required=False, allow_null=True, min_value=1)


def import_keys(kind, data):
    if kind == 'holding':
        keys = [('name', data['name'].strip().casefold())]
        if data.get('isin'):
            keys.append(('isin', data['isin'].upper()))
        return keys
    return [record_identity(kind, data)]


def record_identity(kind, data, category_id=None):
    """A policy is its policy number; an investment its category and account or certificate number (else its name)."""
    if kind == 'policy':
        return ('policy', re.sub(r'[^0-9A-Za-z]', '', data['number']).upper())
    reference = re.sub(r'[^0-9A-Za-z]', '', data.get('reference') or '').upper()
    if reference:
        return ('investment', category_id, reference)
    return ('investment-name', category_id, data['name'].strip().casefold())


def holding_identity(data):
    return (data.get('isin') or '').strip().upper(), ''.join((data.get('folio') or '').split()).upper(), data['name'].strip().casefold()


def mutual_fund_investment_identity(data):
    details = data.get('details') or {}
    return holding_identity({
        'isin': details.get('ISIN'),
        'folio': data.get('reference') or details.get('Folio number') or details.get('Folio'),
        'name': data['name'],
    })


def holding_identities_clash(first, second):
    isin_a, folio_a, name_a = first
    isin_b, folio_b, name_b = second
    same_scheme = isin_a == isin_b if isin_a and isin_b else name_a == name_b
    return same_scheme and (not folio_a or not folio_b or folio_a == folio_b)


def holdings_clash(first, second):
    """Same holding: same scheme (ISIN, or name when either has no ISIN) and the same folio, or a folio missing
    on either side (an earlier import without folios cannot be told apart from a folio-level row)."""
    return holding_identities_clash(holding_identity(first), holding_identity(second))


def check_holding_duplicates(existing, data):
    for index, item in enumerate(data):
        for earlier in existing:
            if holdings_clash(earlier, item):
                folio = '' if earlier.get('folio') else ' An earlier import of this scheme has no folio; review or remove it first.'
                raise ValidationError(f'A possible duplicate was found for {item["name"]}.{folio} No rows were imported.')
        for other in data[:index]:
            if holdings_clash(other, item):
                raise ValidationError(f'{item["name"]} appears twice for the same folio. No rows were imported.')


def linked_attempt(account, member, kind, category, attempt_id):
    if not attempt_id:
        return None
    attempt = ExtractionAttempt.objects.select_for_update().filter(
        pk=attempt_id, account=account, member=member, kind=kind,
    ).first()
    if attempt is None:
        raise ValidationError({'attempt': 'The extraction record does not belong to this owner.'})
    if attempt.category_id != getattr(category, 'pk', None):
        raise ValidationError({'attempt': 'The extraction record belongs to a different category.'})
    if attempt.status == ExtractionAttempt.Status.APPROVED:
        raise ValidationError({'attempt': 'This extraction was already approved.'})
    return attempt


def linked_file(account, member, kind, category, file_id):
    if not file_id:
        return None
    stored = StoredFile.objects.filter(pk=file_id, account=account, member=member, deleted_at__isnull=True).first()
    if stored is None:
        raise ValidationError({'stored_file': 'The stored document does not belong to this owner.'})
    if stored.kind != kind or stored.category_id != getattr(category, 'pk', None):
        raise ValidationError({'stored_file': 'The stored document belongs to a different type or category.'})
    return stored


def _differs(extracted, approved):
    if isinstance(extracted, (int, float)) and isinstance(approved, (int, float)):
        return not math.isclose(extracted, approved, rel_tol=0, abs_tol=1e-9)
    return (extracted if extracted is not None else '') != (approved if approved is not None else '')


def candidate_indexes(attempt, rows):
    """Which extracted candidate each approved row came from, when the client sends `candidate_index`."""
    given = [row.get('candidate_index') for row in rows]
    if all(value is None for value in given):
        return None
    if attempt is None:
        raise ValidationError({'rows': 'candidate_index needs the extraction record (attempt).'})
    candidates = attempt.candidate.get('normalized') or []
    approved = attempt.candidate.get('review') or {}
    if any(not isinstance(value, int) or isinstance(value, bool) or not 0 <= value < len(candidates) for value in given):
        raise ValidationError({'rows': 'Each row must name one extracted record.'})
    if len(set(given)) != len(given):
        raise ValidationError({'rows': 'An extracted record can be approved only once.'})
    if any(approved.get(str(value)) == 'approved' for value in given):
        raise ValidationError({'rows': 'One of these records was already approved.'})
    return given


def review_corrections(attempt, data, indexes=None):
    """Compares approved rows with their extracted candidates; candidates flagged NEEDS_REVIEW must be confirmed."""
    candidates = attempt.candidate.get('normalized') or []
    if indexes is None:
        if len(candidates) != len(data):
            return [{'row': None, 'field': 'rows', 'extracted': len(candidates), 'approved': len(data)}]
        indexes = list(range(len(data)))
    corrections = []
    for index, approved in zip(indexes, data):
        candidate = candidates[index] if 0 <= index < len(candidates) else None
        if not isinstance(candidate, dict):
            continue
        if candidate.get('status') == 'NEEDS_REVIEW' and approved.get('review_status') != 'confirmed':
            raise ValidationError(f'Record {index + 1} needs review. Check it against the statement and confirm it before importing.')
        extracted = candidate['values'] if isinstance(candidate.get('values'), dict) else candidate
        for field, value in approved.items():
            if field in ('review_status', 'details', 'source_pages', 'transactions'):
                continue
            if field in extracted and _differs(extracted[field], value):
                corrections.append({'row': index, 'field': field, 'extracted': extracted[field], 'approved': value})
            elif field not in extracted and 'values' in candidate and value not in (None, '', []):
                # A value the reviewer supplied for a field the extractor did not find.
                corrections.append({'row': index, 'field': field, 'extracted': None, 'approved': value})
        for name, value in (approved.get('details') or {}).items():
            before = (extracted.get('details') or {}).get(name)
            if _differs(before, value):
                corrections.append({'row': index, 'field': f'details.{name}', 'extracted': before, 'approved': value})
    return corrections


def actor_label(request):
    return f'{request.auth["role"]}:{request.user.pk}'


def audit(request, account, action, **links):
    detail = links.pop('detail', {})
    AuditEvent.objects.create(account=account, action=action, actor=actor_label(request), detail=detail, **links)


def fill_missing_statement_nav(document, data):
    isin_counts = Counter(item.get('isin', '').upper() for item in data)
    quotes = {
        item['isin'].upper(): item
        for item in data
        if item.get('isin') and isin_counts[item['isin'].upper()] == 1 and (item.get('statement_nav') or 0) > 0
    }
    updated = []
    for record in Record.objects.select_for_update().filter(
        document=document, account=document.account, member=document.member, kind='holding',
    ):
        quote = quotes.get(record.data.get('isin', '').upper())
        if quote and record.data.get('statement_nav') is None and math.isclose(
            record.data['units'], quote['units'], rel_tol=0, abs_tol=1e-8,
        ):
            record.data['statement_nav'] = quote['statement_nav']
            updated.append(record)
    Record.objects.bulk_update(updated, ['data'])
    return len(updated)


class ImportView(PortalView):
    @transaction.atomic
    def post(self, request, kind, account_id=None):
        if kind not in IMPORT_KINDS:
            raise ValidationError('Unknown import type.')
        account = self.account(account_id, lock=True)
        if not self.is_admin():
            self.require_module(account, RECORD_MODULES[kind])
            self.require_module(account, 'upload')
            if kind in RECORD_PAGES:
                self.require_module(account, RECORD_PAGES[kind])
        serializer = ImportPayload(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = serializer.validated_data
        member = self.member(account, payload.get('member'), required=True)
        category = selected_category(kind, payload.get('category'), lock=True)
        data = [validate_record_data(kind, item) for item in payload['rows']]
        # CAS transaction lines travel with each mutual fund row; they are kept in their own table, not in the record.
        cas_lines = {id(item): row.get('transactions') for row, item in zip(payload['rows'], data)
                     if kind == 'investment' and isinstance(row.get('transactions'), list)}
        fingerprint = hashlib.sha256(f'{getattr(member, "pk", "")}:{payload["fingerprint"]}'.encode()).hexdigest()
        attempt = linked_attempt(account, member, kind, category, payload.get('attempt'))
        indexes = candidate_indexes(attempt, payload['rows'])
        # A later batch of records from the same extraction joins the document created by the first batch.
        document = attempt.document if attempt and attempt.document_id else None
        if document is None and kind == 'holding':
            # CAS holdings have no stable per-row identity, so the same CAS is refused while its holdings remain.
            # Policies and investments are matched by policy/account number instead (plan_record_changes): the same
            # PDF uploaded again updates those records, and never duplicates them.
            duplicate = Document.objects.filter(account=account, member=member, kind=kind, fingerprint=fingerprint,
                                                record__isnull=False).distinct().first()
            if duplicate:
                if kind == 'holding':
                    updated = fill_missing_statement_nav(duplicate, data)
                    if updated:
                        return Response({'id': duplicate.id, 'count': updated, 'updated': True})
                raise ValidationError('This CAS was already imported for the selected owner and its holdings are still in the '
                                      'portfolio. Upload a newer CAS to update them, or delete those holdings first to '
                                      'import this CAS again.')
        existing = list(Record.objects.filter(account=account, member=member, kind=kind, category=category))
        creates, updates = data, []
        if kind == 'holding':
            check_holding_duplicates([row.data for row in existing], data)
        else:
            creates, updates = plan_record_changes(kind, category, existing, payload['rows'], data)
        stored = linked_file(account, member, kind, category, payload.get('stored_file'))
        corrections = review_corrections(attempt, data, indexes) if attempt else []
        if document is None:
            fields = dict(member=member, category=category, name=payload['name'], count=len(data), stored_file=stored,
                          **extraction_fields(payload.get('extraction')))
            # The same PDF imported again after all its records were deleted: reuse the old document row (the
            # fingerprint is unique per account), so its audit trail stays attached.
            stale = Document.objects.select_for_update().filter(account=account, kind=kind, fingerprint=fingerprint).first()
            if stale:
                fields['stored_file'] = stored or stale.stored_file
                ExtractionAttempt.objects.filter(document=stale).exclude(pk=getattr(attempt, 'pk', None)).update(document=None)
                for name, value in fields.items():
                    setattr(stale, name, value)
                stale.save()
                document = stale
            else:
                document = Document.objects.create(account=account, kind=kind, fingerprint=fingerprint, **fields)
        else:
            document.count += len(data)
            document.save(update_fields=['count'])
        created = Record.objects.bulk_create([
            Record(account=account, member=member, category=category, kind=kind, document=document, data=item)
            for item in creates
        ])
        if kind == 'investment':
            for record in created:
                store_statement(record, record.data)
        for record, item in updates:
            previous = {key: value for key, value in record.data.items() if key != 'history'}
            if kind == 'investment':
                store_statement(record, previous)
                store_statement(record, item)
                old_date = statement_values(previous)[0]
                new_date = statement_values(item)[0]
                if old_date and new_date and new_date < old_date:
                    continue  # Historical statements add observations without replacing the current balance.
            if previous == item:
                continue  # the same statement again: nothing changed, so no history entry
            # The earlier statement's values stay with the record as history; nothing is silently overwritten.
            entry = {'replaced_at': timezone.now().isoformat(), 'document': record.document_id, 'data': previous}
            record.data = {**item, 'history': (record.data.get('history') or [])[-19:] + [entry]}
            record.document = document
            record.save(update_fields=['data', 'document', 'updated_at'])
        saved_lines = skipped_lines = 0
        if kind == 'investment' and cas_lines:
            for record, item in [*zip(created, creates), *updates]:
                saved, skipped = store_cas_transactions(record, cas_lines.get(id(item)), document)
                saved_lines += saved
                skipped_lines += skipped
        if attempt:
            candidates = attempt.candidate.get('normalized') or []
            review = attempt.candidate.setdefault('review', {})
            for index in indexes if indexes is not None else range(len(candidates)):
                review[str(index)] = 'approved'
            done = len(review) >= len(candidates)
            attempt.status = ExtractionAttempt.Status.APPROVED if done else ExtractionAttempt.Status.NEEDS_REVIEW
            attempt.document = document
            attempt.corrections = list(attempt.corrections or []) + corrections
            attempt.stored_file = attempt.stored_file or stored
            attempt.save(update_fields=['status', 'document', 'corrections', 'stored_file', 'candidate', 'updated_at'])
        audit(request, account, 'approve', document=document, attempt=attempt, stored_file=stored,
              detail={'created': len(creates), 'updated': len(updates), 'corrections': len(corrections),
                      'transactions': saved_lines})
        return Response({'id': document.id, 'count': document.count, 'created': len(creates), 'updated': len(updates),
                         'transactions': saved_lines, 'transactions_skipped': skipped_lines}, status.HTTP_201_CREATED)


def plan_record_changes(kind, category, existing, rows, data):
    """Splits approved rows into new records and updates of records already in the portfolio.

    A row matching an existing policy or account updates it only when the client asked (`update_existing`);
    otherwise the import stops, so a duplicate is never created and a value is never replaced without consent."""
    category_id = category.pk if category else None
    mutual_funds = kind == 'investment' and category is not None and category.name == 'Mutual Funds'
    known = {} if mutual_funds else {record_identity(kind, record.data, record.category_id): record for record in existing}
    known_funds = [(mutual_fund_investment_identity(record.data), record) for record in existing] if mutual_funds else []
    creates, updates, seen, seen_funds = [], [], set(), []
    for row, item in zip(rows, data):
        if mutual_funds:
            identity = mutual_fund_investment_identity(item)
            if any(holding_identities_clash(identity, other) for other in seen_funds):
                raise ValidationError(f'{item["name"]} has a duplicate or missing folio in this import. Check the folio on each row. No rows were imported.')
            seen_funds.append(identity)
            matches = [(other, record) for other, record in known_funds if holding_identities_clash(identity, other)]
            if len(matches) > 1 or any(other[1] != identity[1] for other, _ in matches):
                raise ValidationError(f'{item["name"]} could match an existing investment. Check the folio on the saved investment and this import. No rows were imported.')
            match = matches[0][1] if matches else None
        else:
            key = record_identity(kind, item, category_id)
            if key in seen:
                raise ValidationError(f'{item["name"]} appears twice in this import. No rows were imported.')
            seen.add(key)
            match = known.get(key)
        if match is None:
            creates.append(item)
        elif row.get('update_existing') is True:
            updates.append((match, item))
        else:
            raise ValidationError(f'{item["name"]} is already in the portfolio. Choose to update it with this statement, or remove it from the import.')
    return creates, updates


def require_upload_access(view, account, kind):
    """Client access to documents of a kind: the kind's module, PDF uploads, and the Investment page if needed."""
    if kind not in IMPORT_KINDS:
        raise ValidationError({'kind': 'Choose holding, policy or investment.'})
    if not view.is_admin():
        view.require_module(account, RECORD_MODULES[kind])
        view.require_module(account, 'upload')
        if kind in RECORD_PAGES:
            view.require_module(account, RECORD_PAGES[kind])


def file_data(stored):
    return {
        'id': stored.id, 'account': stored.account_id, 'member': stored.member_id, 'category': stored.category_id,
        'kind': stored.kind, 'original_name': stored.original_name, 'size': stored.size, 'sha256': stored.sha256,
        'page_count': stored.page_count, 'scan_status': stored.scan_status, 'encrypted': stored.encrypted,
        'uploaded_at': stored.uploaded_at, 'retention_until': stored.retention_until,
    }


class FileUpload(serializers.Serializer):
    kind = serializers.ChoiceField(IMPORT_KINDS)
    member = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    category = serializers.IntegerField(required=False, allow_null=True, min_value=1)


class FileView(PortalView):
    """Upload an original PDF to private encrypted storage, or list an owner's stored files."""
    parser_classes = (MultiPartParser,)

    def get(self, request, account_id=None):
        account = self.account(account_id)
        files = StoredFile.objects.filter(account=account, deleted_at__isnull=True)
        if not self.is_admin():
            allowed = [kind for kind in IMPORT_KINDS if RECORD_MODULES[kind] in account.permissions]
            files = files.filter(kind__in=allowed)
        return Response([file_data(stored) for stored in files])

    @transaction.atomic
    def post(self, request, account_id=None):
        try:
            storage = get_storage()
        except StorageUnavailable as error:
            return Response({'detail': str(error)}, status.HTTP_503_SERVICE_UNAVAILABLE)
        account = self.account(account_id, lock=True)
        options = FileUpload(data=request.data)
        options.is_valid(raise_exception=True)
        kind = options.validated_data['kind']
        require_upload_access(self, account, kind)
        member = self.member(account, options.validated_data.get('member'), required=True)
        category = selected_category(kind, options.validated_data.get('category'))
        uploaded = request.FILES.get('file')
        if uploaded is None:
            raise ValidationError({'file': 'Choose a PDF file.'})
        if uploaded.size > settings.DOCUMENT_MAX_BYTES:
            raise ValidationError({'file': f'The file is larger than {settings.DOCUMENT_MAX_BYTES // (1024 * 1024)} MB.'})
        data = uploaded.read()
        try:
            facts = inspect_pdf(uploaded.name, uploaded.content_type, data)
        except DocumentRejected as error:
            # Returned, not raised, so the transaction keeps the audit entry for the refused file.
            audit(request, account, 'upload_rejected', detail={'name': uploaded.name[:255], 'reason': str(error)})
            return Response({'file': [str(error)]}, status.HTTP_400_BAD_REQUEST)
        digest = hashlib.sha256(data).hexdigest()
        existing = StoredFile.objects.filter(
            account=account, member=member, kind=kind, category=category, sha256=digest, deleted_at__isnull=True,
        ).first()
        if existing:
            audit(request, account, 'upload_duplicate', stored_file=existing)
            return Response({**file_data(existing), 'duplicate': True})
        key = f'{account.pk}/{uuid.uuid4().hex}.bin'
        storage.save(key, data)
        try:
            stored = StoredFile.objects.create(
                account=account, member=member, category=category, kind=kind, original_name=uploaded.name[:255],
                size=len(data), sha256=digest, page_count=facts['page_count'], storage_backend=storage.name,
                storage_key=key, encrypted=True, scan_status=facts['scan_status'], uploaded_by=actor_label(request),
                retention_until=timezone.localdate() + timedelta(days=retention_days()),
            )
            audit(request, account, 'upload', stored_file=stored, detail={'size': stored.size, 'password_protected': facts['encrypted_pdf']})
        except BaseException:
            # The encrypted bytes are outside the database transaction; remove them if metadata/audit creation fails.
            storage.delete(key)
            raise
        return Response({**file_data(stored), 'duplicate': False}, status.HTTP_201_CREATED)


class FileItemView(PortalView):
    """Download (decrypted, owner only) or delete one stored original."""

    def stored(self, account_id, file_id, lock=False):
        account = self.account(account_id, lock=lock)
        stored = get_object_or_404(StoredFile, pk=file_id, account=account, deleted_at__isnull=True)
        require_upload_access(self, account, stored.kind)
        return account, stored

    def get(self, request, file_id, account_id=None):
        account, stored = self.stored(account_id, file_id)
        try:
            data = get_storage().read(stored.storage_key)
        except StorageUnavailable as error:
            return Response({'detail': str(error)}, status.HTTP_503_SERVICE_UNAVAILABLE)
        audit(request, account, 'download', stored_file=stored)
        safe_name = re.sub(r'[^A-Za-z0-9._ -]', '_', stored.original_name) or 'document.pdf'
        response = HttpResponse(data, content_type='application/pdf')
        response['Content-Disposition'] = f'attachment; filename="{safe_name}"'
        response['Cache-Control'] = 'no-store'
        response['X-Content-Type-Options'] = 'nosniff'
        return response

    @transaction.atomic
    def delete(self, request, file_id, account_id=None):
        account, stored = self.stored(account_id, file_id, lock=True)
        try:
            get_storage().delete(stored.storage_key)
        except StorageUnavailable as error:
            return Response({'detail': str(error)}, status.HTTP_503_SERVICE_UNAVAILABLE)
        stored.deleted_at = timezone.now()
        stored.save(update_fields=['deleted_at'])
        audit(request, account, 'delete', stored_file=stored)
        return Response(status=status.HTTP_204_NO_CONTENT)


class AttemptPayload(serializers.Serializer):
    kind = serializers.ChoiceField(IMPORT_KINDS)
    status = serializers.ChoiceField([value for value in ExtractionAttempt.Status.values if value != 'approved'])
    member = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    category = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    file_name = serializers.CharField(max_length=255)
    fingerprint = serializers.RegexField(r'^[0-9a-f]{64}$', required=False, allow_blank=True)
    stored_file = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    extraction = ExtractionMeta(required=False)
    schema_version = serializers.RegexField(r'^[\w.+-]{1,40}$', required=False)
    candidate = serializers.DictField(required=False)
    errors = serializers.ListField(child=serializers.CharField(max_length=500), max_length=50, required=False)
    failure_reason = serializers.CharField(max_length=300, required=False, allow_blank=True)

    def validate_candidate(self, value):
        if len(json.dumps(value, default=str)) > 2_000_000:
            raise serializers.ValidationError('The extraction candidate is too large.')
        return value


class ExtractionView(PortalView):
    """Records each extraction attempt, including failures. Approval happens only through an import."""

    def get(self, request, account_id=None):
        account = self.account(account_id)
        attempts = ExtractionAttempt.objects.filter(account=account)[:200]
        return Response([{
            'id': row.id, 'kind': row.kind, 'status': row.status, 'member': row.member_id, 'file_name': row.file_name,
            'record_count': row.record_count, 'failure_reason': row.failure_reason, 'document': row.document_id,
            'stored_file': row.stored_file_id, 'created_at': row.created_at,
        } for row in attempts])

    @transaction.atomic
    def post(self, request, account_id=None):
        account = self.account(account_id, lock=True)
        serializer = AttemptPayload(data=request.data)
        serializer.is_valid(raise_exception=True)
        payload = serializer.validated_data
        require_upload_access(self, account, payload['kind'])
        member = self.member(account, payload.get('member'), required=True)
        category = selected_category(payload['kind'], payload.get('category'))
        stored = linked_file(account, member, payload['kind'], category, payload.get('stored_file'))
        meta = payload.get('extraction') or {}
        candidate = payload.get('candidate') or {}
        attempt = ExtractionAttempt.objects.create(
            account=account, member=member, category=category, kind=payload['kind'], status=payload['status'],
            file_name=payload['file_name'],
            fingerprint=hashlib.sha256(f'{getattr(member, "pk", "")}:{payload["fingerprint"]}'.encode()).hexdigest()
            if payload.get('fingerprint') else '',
            stored_file=stored, extractor_version=meta.get('extractor_version', ''),
            schema_version=payload.get('schema_version', ''), suggested_type=meta.get('suggested_type', ''),
            extraction_method=meta.get('method', ''), pages_total=meta.get('pages_total'),
            pages_read=meta.get('pages_read'), pages_ocr=meta.get('pages_ocr'),
            record_count=len(candidate.get('normalized') or []), candidate=candidate,
            errors=payload.get('errors', []) + meta.get('validation_errors', []), warnings=meta.get('warnings', []),
            failure_reason=payload.get('failure_reason', ''), created_by=actor_label(request),
        )
        audit(request, account, 'extraction', attempt=attempt, stored_file=stored, detail={'status': attempt.status})
        return Response({'id': attempt.id, 'status': attempt.status}, status.HTTP_201_CREATED)


class ExtractionQualityView(PortalView):
    """Aggregate extraction outcomes for administrators; never returns account or document identifiers."""

    def get(self, request):
        self.require_admin()
        attempts = ExtractionAttempt.objects.values(
            'kind', 'category__name', 'status', 'suggested_type', 'extraction_method', 'pages_ocr',
            'errors', 'warnings', 'candidate',
        ).iterator(chunk_size=200)
        categories = {}
        total = successful = review = failed = 0
        unknown = validation_failures = duplicate_detections = ai_usage = 0
        ocr_documents = ocr_pages = 0
        for row in attempts:
            total += 1
            successful += row['status'] in ('extracted', 'approved')
            review += row['status'] == 'needs_review'
            failed += row['status'] in ('failed', 'password_required', 'unsupported')
            label = row['category__name'] or row['kind'].replace('_', ' ').title()
            group = categories.setdefault(label, {'category': label, 'total': 0, 'successful': 0, 'needs_review': 0, 'failed': 0})
            group['total'] += 1
            status_value = row['status']
            group['successful'] += status_value in ('extracted', 'approved')
            group['needs_review'] += status_value == 'needs_review'
            group['failed'] += status_value in ('failed', 'password_required', 'unsupported')
            candidate = row['candidate'] if isinstance(row['candidate'], dict) else {}
            diagnostics = candidate.get('diagnostics') if isinstance(candidate.get('diagnostics'), dict) else {}
            extracted_records = candidate.get('normalized')
            if not isinstance(extracted_records, list):
                extracted_records = []
            unknown += row['suggested_type'] == 'UNKNOWN' or bool(
                diagnostics.get('unknown') or diagnostics.get('unknownProviderLayout')
            )
            has_validation_issue = bool(row['errors'])
            has_duplicate = bool(diagnostics.get('repeatedSections') or diagnostics.get('repeatedSummaryRows'))
            for record in extracted_records:
                if not isinstance(record, dict):
                    continue
                issues = record.get('issues') if isinstance(record.get('issues'), list) else []
                has_validation_issue |= record.get('status') == 'NEEDS_REVIEW' or any(
                    isinstance(issue, dict) and issue.get('review') for issue in issues
                )
                has_duplicate |= any(isinstance(issue, dict) and issue.get('code') == 'DUPLICATE_RECORD' for issue in issues)
            validation_failures += has_validation_issue
            duplicate_detections += has_duplicate
            fallback = candidate.get('ai_fallback') if isinstance(candidate.get('ai_fallback'), dict) else {}
            ai_usage += bool(fallback.get('used'))
            pages = row['pages_ocr'] or 0
            if pages:
                ocr_documents += 1
                ocr_pages += pages
        return Response({
            'total_pdf_imports': total,
            'successfully_extracted': successful,
            'requiring_review': review,
            'failed_extractions': failed,
            'category_processing': sorted(categories.values(), key=lambda item: item['category'].casefold()),
            'ocr_documents': ocr_documents,
            'ocr_pages': ocr_pages,
            'unknown_formats': unknown,
            'validation_failures': validation_failures,
            'duplicate_detections': duplicate_detections,
            'ai_fallback_usage': ai_usage,
        })
