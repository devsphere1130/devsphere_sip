from collections.abc import Mapping
from math import isfinite

from django.contrib.auth.hashers import make_password
from django.contrib.auth.password_validation import validate_password
from django.core.exceptions import ValidationError as DjangoValidationError
from rest_framework import serializers

from .models import Category, MODULES, PortalAccount, PortalMember, Record


RELATIONSHIPS = ('Head', 'Spouse', 'Son', 'Daughter', 'Parent', 'Sibling', 'Other')
POLICY_TYPES = ('Life', 'Health', 'Motor', 'ULIP', 'Personal Accident', 'Travel', 'Other')


class MemberSerializer(serializers.ModelSerializer):
    relationship = serializers.ChoiceField(choices=RELATIONSHIPS)

    class Meta:
        model = PortalMember
        fields = ('id', 'name', 'relationship', 'birth_date', 'email', 'phone', 'active')


class AccountSerializer(serializers.ModelSerializer):
    members = MemberSerializer(many=True, required=False)
    permissions = serializers.ListField(child=serializers.ChoiceField(MODULES), default=list)
    password = serializers.CharField(write_only=True, required=False, max_length=128, trim_whitespace=False)

    class Meta:
        model = PortalAccount
        fields = ('id', 'name', 'username', 'email', 'password', 'role', 'active', 'permissions', 'members')

    def to_internal_value(self, data):
        if not isinstance(data, Mapping):
            return super().to_internal_value(data)
        data = data.copy()
        for field in ('email', 'username'):
            if isinstance(data.get(field), str):
                data[field] = data[field].strip().lower()
        return super().to_internal_value(data)

    def validate_permissions(self, value):
        return list(dict.fromkeys(value))

    def validate(self, attrs):
        if self.instance:
            if attrs.get('role', self.instance.role) != self.instance.role or 'members' in attrs:
                raise serializers.ValidationError('Edit members from the family member directory.')
        else:
            if 'password' not in attrs:
                raise serializers.ValidationError({'password': 'Enter an initial password.'})
            if (attrs['role'] == PortalAccount.Role.FAMILY) != bool(attrs.get('members')):
                raise serializers.ValidationError({'members': 'Family accounts require at least one member.'})
        if 'password' in attrs:
            try:
                validate_password(attrs['password'])
            except DjangoValidationError as error:
                raise serializers.ValidationError({'password': error.messages}) from error
            attrs['password'] = make_password(attrs['password'])
        return attrs

    def create(self, validated_data):
        members = validated_data.pop('members', [])
        account = super().create(validated_data)
        PortalMember.objects.bulk_create([PortalMember(account=account, **member) for member in members])
        return account

    def update(self, instance, validated_data):
        if instance.active and validated_data.get('active') is False:
            validated_data['session_version'] = instance.session_version + 1
        return super().update(instance, validated_data)


class CategorySerializer(serializers.ModelSerializer):
    usage = serializers.SerializerMethodField()

    class Meta:
        model = Category
        fields = ('id', 'kind', 'name', 'description', 'active', 'system', 'usage')
        read_only_fields = ('system',)

    def get_usage(self, obj):
        return getattr(obj, 'usage', 0)

    def validate(self, attrs):
        name = ' '.join(attrs.get('name', getattr(self.instance, 'name', '')).split())
        if not name:
            raise serializers.ValidationError({'name': 'Enter a category name.'})
        if self.instance and (attrs.get('kind', self.instance.kind) != self.instance.kind or
                              (self.instance.system and name != self.instance.name)):
            raise serializers.ValidationError('The category type and built-in names are fixed.')
        kind = attrs.get('kind', getattr(self.instance, 'kind', None))
        if Category.objects.filter(kind=kind, normalized_name=name.casefold()).exclude(
            pk=getattr(self.instance, 'pk', None),
        ).exists():
            raise serializers.ValidationError({'name': 'A category with this name already exists.'})
        attrs['name'] = name
        return attrs


def text(required=False, length=250):
    return serializers.CharField(required=required, allow_blank=not required, max_length=length)


def amount(required=False):
    return serializers.FloatField(required=required, allow_null=not required, min_value=0, max_value=1e15)


def date():
    return serializers.DateField(required=False, allow_null=True)


class HoldingData(serializers.Serializer):
    name = text(True)
    isin = text(length=12)
    code = text(length=30)
    units = amount(True)
    statement_nav = amount()
    # Folio-level identity and statement details (Phase 1b). All optional, so earlier records stay valid.
    folio = text(length=40)
    amc = text(length=120)
    plan = text(length=20)
    option = text(length=20)
    statement_date = date()
    cost = amount()
    source_page = serializers.IntegerField(required=False, allow_null=True, min_value=1, max_value=10000)
    # 'confirmed' = a person checked a row the parser marked NEEDS_REVIEW.
    review_status = serializers.ChoiceField(('', 'confirmed'), required=False)

    def validate_folio(self, value):
        return ''.join(value.split()).upper()

    def validate_units(self, value):
        if value <= 0:
            raise serializers.ValidationError('Closing units must be positive.')
        return value


class PolicyData(serializers.Serializer):
    name = text(True)
    insurer = text(True)
    number = text(True, 100)
    policy_type = serializers.ChoiceField(POLICY_TYPES)
    plan_type = text()
    cover = amount(True)
    premium = amount(True)
    frequency = serializers.ChoiceField(('Monthly', 'Quarterly', 'Half-yearly', 'Yearly', 'Single'))
    start_date = date()
    maturity_date = date()
    renewal = date()
    notes = text(length=2000)
    details = serializers.DictField(child=text(length=500), required=False)
    review_status = serializers.ChoiceField(('', 'confirmed'), required=False)
    source_pages = serializers.ListField(child=serializers.IntegerField(min_value=1, max_value=10000), max_length=50, required=False)


class InvestmentData(serializers.Serializer):
    name = text(True)
    institution = text()
    reference = text()
    investment_date = date()
    maturity_date = date()
    invested = amount()
    value = amount()
    notes = text(length=2000)
    details = serializers.DictField(child=text(length=500), required=False)
    ppf_transactions = text(length=40000)
    review_status = serializers.ChoiceField(('', 'confirmed'), required=False)
    source_pages = serializers.ListField(child=serializers.IntegerField(min_value=1, max_value=10000), max_length=50, required=False)


class GoalData(serializers.Serializer):
    name = text(True)
    target = serializers.FloatField(min_value=0.01, max_value=1e15)
    target_date = date()
    status = serializers.ChoiceField(('Not Started', 'In Progress', 'Completed'))
    notes = text(length=2000)


class CoverageData(serializers.Serializer):
    income = amount(True)
    years = serializers.IntegerField(min_value=0, max_value=100)
    loans = amount(True)
    assets = amount(True)


DATA_SERIALIZERS = {
    Record.Kind.HOLDING: HoldingData,
    Record.Kind.POLICY: PolicyData,
    Record.Kind.INVESTMENT: InvestmentData,
    Record.Kind.GOAL: GoalData,
    Record.Kind.COVERAGE: CoverageData,
}


def validate_record_data(kind, data):
    serializer = DATA_SERIALIZERS[kind](data=data)
    serializer.is_valid(raise_exception=True)
    if any(len(value) > 30 for value in serializer.validated_data.values() if isinstance(value, dict)):
        raise serializers.ValidationError('A record can contain up to 30 additional fields.')
    if any(not isfinite(value) for value in serializer.validated_data.values() if isinstance(value, float)):
        raise serializers.ValidationError('Enter finite numeric values.')
    return serializer.data
