import hashlib
import math
from collections import Counter

from django.db import IntegrityError, transaction
from django.shortcuts import get_object_or_404
from rest_framework import serializers, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from .authentication import PortalAuthentication
from .models import Category, Document, MODULES, PortalAccount, PortalMember, Record
from .serializers import AccountSerializer, CategorySerializer, MemberSerializer, validate_record_data


RECORD_MODULES = {
    'holding': 'mutual', 'policy': 'insurance', 'investment': 'investment',
    'goal': 'investment', 'coverage': 'insurance',
}
# Pages inside Investment Portfolio that the admin can enable per account; editing a record needs its page.
RECORD_PAGES = {'investment': 'investment_management', 'goal': 'investment_goals'}
ADMIN_WRITABLE = ('holding', 'policy', 'goal')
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
            accounts = PortalAccount.objects.select_for_update() if lock else PortalAccount.objects.all()
            return get_object_or_404(accounts, pk=account_id)
        if account_id is not None or preview:
            raise PermissionDenied('You can access only your own portal account.')
        if lock:
            return get_object_or_404(PortalAccount.objects.select_for_update(), pk=self.request.user.pk, active=True)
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


def record_data(row, assignments):
    return {
        'id': row.id, 'kind': row.kind, 'account': row.account_id, 'member': row.member_id,
        'category': row.category_id, 'category_name': row.category.name if row.category else '',
        'document': row.document_id, 'document_name': row.document.name if row.document else '',
        'investments': assignments.get(row.id, []), 'assigned_goal': row.assigned_goal_id,
        'updated_at': row.updated_at, 'data': row.data,
    }


def workspace_data(accounts, kinds, member=None):
    rows = Record.objects.filter(account__in=accounts, kind__in=kinds).select_related('category', 'document')
    docs = Document.objects.filter(account__in=accounts, kind__in=kinds)
    if member:
        rows = rows.filter(member=member)
        docs = docs.filter(member=member)
    rows = list(rows)
    assignments = {}
    for row in rows:
        if row.assigned_goal_id:
            assignments.setdefault(row.assigned_goal_id, []).append(row.id)
    return {
        'records': [record_data(row, assignments) for row in rows],
        'documents': list(docs.values('id', 'account_id', 'member_id', 'name', 'kind', 'count', 'created_at')),
    }


class SessionView(PortalView):
    def get(self, request):
        if self.is_admin():
            return Response({
                'role': 'admin', 'name': request.user.get_full_name() or 'Administrator',
                'email': request.user.email, 'permissions': MODULES,
            })
        return Response(AccountSerializer(request.user).data)


class AccountList(PortalView):
    def get(self, request):
        self.require_admin()
        return Response(AccountSerializer(PortalAccount.objects.prefetch_related('members'), many=True).data)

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
            accounts = PortalAccount.objects.all()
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
    Record.objects.filter(assigned_goal=goal).exclude(pk__in=ids).update(assigned_goal=None)
    Record.objects.filter(pk__in=ids).update(assigned_goal=goal)


class RecordView(PortalView):
    def get_account(self, kind, account_id, *, creating=False):
        if kind not in RECORD_MODULES:
            raise ValidationError('Unknown record type.')
        account = self.account(account_id, lock=True)
        if not self.is_admin():
            self.require_module(account, RECORD_MODULES[kind])
            if kind in RECORD_PAGES:
                self.require_module(account, RECORD_PAGES[kind])
        elif kind not in ADMIN_WRITABLE and not (creating and kind == 'investment'):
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
        if row is None:
            row = Record(account=account, member=member, kind=kind)
        row.category = category
        row.data = data
        row.save()
        ids = payload.get('investments', [])
        if kind == 'goal':
            assign_investments(account, row, ids)
        return Response(record_data(row, {row.id: ids}), status.HTTP_200_OK if record_id else status.HTTP_201_CREATED)

    @transaction.atomic
    def delete(self, request, kind, record_id, account_id=None):
        account = self.get_account(kind, account_id)
        if kind not in ('goal', 'investment', 'policy'):
            raise PermissionDenied('This record type cannot be deleted.')
        row = get_object_or_404(Record, pk=record_id, account=account, kind=kind)
        row.delete()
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
        return Response(status=status.HTTP_204_NO_CONTENT)


class ImportPayload(serializers.Serializer):
    member = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    category = serializers.IntegerField(required=False, allow_null=True, min_value=1)
    name = serializers.CharField(max_length=255)
    fingerprint = serializers.RegexField(r'^[0-9a-f]{64}$')
    rows = serializers.ListField(child=serializers.DictField(), min_length=1, max_length=500)


def import_keys(kind, data):
    if kind == 'holding':
        keys = [('name', data['name'].strip().casefold())]
        if data.get('isin'):
            keys.append(('isin', data['isin'].upper()))
        return keys
    if kind == 'policy':
        return [(data['insurer'].strip().casefold(), data['number'].strip().casefold())]
    return [('name', data['name'].strip().casefold())]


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
        fingerprint = hashlib.sha256(f'{getattr(member, "pk", "")}:{payload["fingerprint"]}'.encode()).hexdigest()
        document = Document.objects.filter(account=account, member=member, kind=kind, fingerprint=fingerprint).first()
        if document:
            if kind == 'holding':
                updated = fill_missing_statement_nav(document, data)
                if updated:
                    return Response({'id': document.id, 'count': updated, 'updated': True})
            raise ValidationError('This document was already imported for the selected owner.')
        existing = Record.objects.filter(account=account, member=member, kind=kind, category=category)
        keys = {key for row in existing for key in import_keys(kind, row.data)}
        for item in data:
            row_keys = import_keys(kind, item)
            if any(key in keys for key in row_keys):
                raise ValidationError(f'A possible duplicate was found for {item["name"]}. No rows were imported.')
            keys.update(row_keys)
        document = Document.objects.create(
            account=account, member=member, category=category, kind=kind, name=payload['name'],
            fingerprint=fingerprint, count=len(data),
        )
        Record.objects.bulk_create([
            Record(account=account, member=member, category=category, kind=kind, document=document, data=item)
            for item in data
        ])
        return Response({'id': document.id, 'count': document.count}, status.HTTP_201_CREATED)
