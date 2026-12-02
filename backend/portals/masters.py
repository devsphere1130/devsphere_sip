from django.db import IntegrityError, transaction
from django.db.models import Count
from django.db.models.deletion import ProtectedError
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import serializers, status
from rest_framework.exceptions import ValidationError
from rest_framework.response import Response

from .models import Category
from .serializers import CategorySerializer
from .views import PortalView


BACKUP_TYPE = 'MNS_FUND_ANALYSER_MASTERS'


def categories():
    return Category.objects.annotate(
        usage=Count('record', distinct=True) + Count('document', distinct=True),
    )


class CategoryView(PortalView):
    def get(self, request):
        rows = categories()
        preview_id = request.query_params.get('preview')
        if preview_id:
            self.require_admin()
            if not preview_id.isdecimal():
                raise ValidationError('Choose a client account.')
            self.require_module(self.account(preview_id), 'investment')
            rows = Category.objects.filter(active=True)
        elif not self.is_admin():
            self.require_module(request.user, 'investment')
            rows = Category.objects.filter(active=True)
        return Response(CategorySerializer(rows, many=True).data)

    @transaction.atomic
    def post(self, request, category_id=None):
        self.require_admin()
        category = get_object_or_404(Category.objects.select_for_update(), pk=category_id) if category_id else None
        serializer = CategorySerializer(category, data=request.data, partial=bool(category))
        serializer.is_valid(raise_exception=True)
        try:
            saved = serializer.save()
        except IntegrityError as error:
            raise ValidationError('A category with this name already exists.') from error
        return Response(CategorySerializer(categories().get(pk=saved.pk)).data,
                        status.HTTP_200_OK if category else status.HTTP_201_CREATED)

    @transaction.atomic
    def delete(self, request, category_id):
        self.require_admin()
        category = get_object_or_404(Category.objects.select_for_update(), pk=category_id)
        if category.system:
            raise ValidationError('Built-in categories cannot be deleted.')
        try:
            category.delete()
        except ProtectedError as error:
            raise ValidationError('This category is in use. Deactivate it to retain existing records.') from error
        return Response(status=status.HTTP_204_NO_CONTENT)


class BackupRow(serializers.Serializer):
    name = serializers.CharField(max_length=70)
    description = serializers.CharField(max_length=250, allow_blank=True, default='')
    active = serializers.BooleanField()


class BackupPayload(serializers.Serializer):
    type = serializers.ChoiceField((BACKUP_TYPE,))
    version = serializers.ChoiceField((1,))
    goalCategories = BackupRow(many=True, max_length=200)
    investmentCategories = BackupRow(many=True, max_length=200)


class CategoryBackup(PortalView):
    def get(self, request):
        self.require_admin()
        result = {'type': BACKUP_TYPE, 'version': 1, 'exportedAt': timezone.now()}
        for kind in Category.Kind.values:
            result[f'{kind}Categories'] = list(Category.objects.filter(kind=kind).values(
                'id', 'name', 'description', 'active', 'system',
            ))
        return Response(result)

    @transaction.atomic
    def post(self, request):
        self.require_admin()
        payload = BackupPayload(data=request.data)
        payload.is_valid(raise_exception=True)
        for kind in Category.Kind.values:
            seen = set()
            for row in payload.validated_data[f'{kind}Categories']:
                name = ' '.join(row['name'].split())
                normalized = name.casefold()
                if normalized in seen:
                    raise ValidationError(f'The backup contains duplicate category names in {kind} categories.')
                seen.add(normalized)
                category, created = Category.objects.select_for_update().get_or_create(
                    kind=kind, normalized_name=normalized, defaults={**row, 'name': name},
                )
                if not created and not category.system:
                    category.description = row['description']
                    category.active = row['active']
                    category.save()
        return Response({'detail': 'Masters imported.'})
