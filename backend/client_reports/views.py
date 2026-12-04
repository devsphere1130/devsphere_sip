import re

from django.db import transaction
from django.shortcuts import get_object_or_404
from django.utils import timezone
from rest_framework import generics, status
from rest_framework.exceptions import PermissionDenied, ValidationError
from rest_framework.response import Response
from rest_framework.views import APIView

from portals.models import PortalAccount, PortalMember

from .models import Client, ClientProfile
from .serializers import ClientSerializer, PlanSerializer, ReportOwnerSerializer, plan_data, save_plan


class ClientListCreateView(generics.ListCreateAPIView):
    serializer_class = ClientSerializer

    def get_queryset(self):
        return Client.objects.filter(advisor=self.request.user).select_related('portal_account')

    def perform_create(self, serializer):
        serializer.save(advisor=self.request.user)


class ReportFromAccountView(APIView):
    @transaction.atomic
    def post(self, request):
        if not request.user.is_superuser:
            raise PermissionDenied('Administrator access is required to use portal accounts.')

        serializer = ReportOwnerSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        account = get_object_or_404(PortalAccount, pk=serializer.validated_data['account_id'])
        member_id = serializer.validated_data.get('member_id')
        member = None
        if account.role == PortalAccount.Role.FAMILY:
            if member_id is None:
                raise ValidationError({'member_id': 'Select a member of the family account.'})
            member = PortalMember.objects.filter(account=account, pk=member_id).first()
            if member is None:
                raise ValidationError({'member_id': 'Select a member of the selected family account.'})
        elif member_id is not None:
            raise ValidationError({'member_id': 'An individual account does not have a family member.'})

        owner = member or account
        phone = re.sub(r'[^0-9]', '', member.phone) if member else ''
        if len(phone) == 12 and phone.startswith('91'):
            phone = phone[2:]
        mobile = phone if len(phone) == 10 else ''
        report, created = Client.objects.get_or_create(
            advisor=request.user, portal_account=account, portal_member=member,
            defaults={
                'title': '', 'full_name': owner.name, 'plan_name': f'{owner.name} Financial Report',
                'email': owner.email, 'mobile': mobile,
            },
        )
        if created:
            ClientProfile.objects.create(
                client=report, client_name=owner.name, phone=mobile, email=owner.email, plan_date=timezone.localdate(),
            )
        return Response(ClientSerializer(report).data, status.HTTP_201_CREATED if created else status.HTTP_200_OK)


class ClientPlanView(APIView):
    """GET loads a client's saved plan; PUT saves all plan tabs into their tables."""

    def get_client(self, request, pk):
        return get_object_or_404(Client, pk=pk, advisor=request.user)

    def get(self, request, pk):
        return Response(plan_data(self.get_client(request, pk)))

    def put(self, request, pk):
        client = self.get_client(request, pk)
        serializer = PlanSerializer(data=request.data)
        serializer.is_valid(raise_exception=True)
        save_plan(client, serializer.validated_data)
        return Response(plan_data(client))
