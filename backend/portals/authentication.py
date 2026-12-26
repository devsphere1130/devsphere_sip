from collections.abc import Mapping

from django.conf import settings
from django.contrib.auth import get_user_model
from django.contrib.auth.hashers import check_password, make_password
from django.core.cache import cache
from django.db.models import Q
from django.utils.crypto import constant_time_compare, salted_hmac
from rest_framework.authentication import BaseAuthentication, get_authorization_header
from rest_framework.exceptions import AuthenticationFailed, PermissionDenied, Throttled, ValidationError
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView
from rest_framework_simplejwt.authentication import JWTAuthentication
from rest_framework_simplejwt.exceptions import InvalidToken, TokenError
from rest_framework_simplejwt.tokens import RefreshToken, Token

from api.client_ip import client_ip

from .models import PortalAccount


class PortalToken(Token):
    token_type = 'portal'
    lifetime = settings.SIMPLE_JWT['ACCESS_TOKEN_LIFETIME']


class PortalRefreshToken(PortalToken):
    token_type = 'portal_refresh'
    lifetime = settings.SIMPLE_JWT['REFRESH_TOKEN_LIFETIME']


def credential_signature(actor):
    version = getattr(actor, 'session_version', 0)
    return salted_hmac('mns.portal.credentials', f'{version}:{actor.password}', algorithm='sha256').hexdigest()


def principal(token):
    if token.get('role') == 'admin':
        actor = get_user_model().objects.filter(
            pk=token.get('sub_id'), is_active=True, is_superuser=True,
        ).first()
    else:
        actor = PortalAccount.objects.filter(
            pk=token.get('sub_id'), role=token.get('role'), active=True, deleted_at__isnull=True,
        ).first()
    if actor is None or not constant_time_compare(token.get('credentials', ''), credential_signature(actor)):
        raise AuthenticationFailed('Please sign in to the portal again.')
    return actor


def token_for(actor, role, token_class):
    token = token_class()
    token['sub_id'] = actor.pk
    token['role'] = role
    token['credentials'] = credential_signature(actor)
    return str(token)


class PortalAuthentication(BaseAuthentication):
    def authenticate_header(self, request):
        return 'Bearer'

    def authenticate(self, request):
        header = get_authorization_header(request).split()
        if len(header) != 2 or header[0].lower() != b'bearer':
            raise AuthenticationFailed('Sign in to access the portal.')
        try:
            token = PortalToken(header[1].decode('ascii'))
        except UnicodeDecodeError as error:
            raise AuthenticationFailed('Please sign in to the portal again.') from error
        except TokenError:
            jwt = JWTAuthentication()
            try:
                actor = jwt.get_user(jwt.get_validated_token(header[1]))
            except InvalidToken as error:
                raise AuthenticationFailed('Please sign in to the portal again.') from error
            if not actor.is_superuser:
                raise PermissionDenied('Administrator access is required.')
            return actor, {'role': 'admin'}
        return principal(token), token


class PortalLogin(APIView):
    authentication_classes = ()
    permission_classes = (AllowAny,)

    def post(self, request):
        if not isinstance(request.data, Mapping):
            raise ValidationError('Enter valid sign-in details.')
        role = request.data.get('role')
        identifier = str(request.data.get('identifier', '')).strip().lower()
        password = request.data.get('password')
        if (role is not None and role not in ('admin', 'client', 'family')) or not identifier or len(identifier) > 254:
            raise ValidationError('Enter a valid sign-in identifier.')
        if not isinstance(password, str) or not 1 <= len(password) <= 128:
            raise ValidationError('Enter a valid password.')

        ip = client_ip(request)
        key = 'portal-login:' + salted_hmac('mns.portal.login', f'{ip}:{identifier}').hexdigest()
        if cache.get(key, 0) >= settings.LOGIN_MAX_ATTEMPTS:
            raise Throttled(wait=settings.LOGIN_LOCK_SECONDS)
        candidates = []
        if role in (None, 'admin'):
            admin = get_user_model().objects.filter(email=identifier, is_superuser=True, is_active=True).first()
            if admin:
                candidates.append(('admin', admin))
        if role in (None, 'client', 'family'):
            accounts = PortalAccount.objects.filter(Q(email=identifier) | Q(username=identifier), active=True, deleted_at__isnull=True)
            if role is not None:
                accounts = accounts.filter(role=role)
            candidates.extend((account.role, account) for account in accounts)

        matches = [(candidate_role, actor) for candidate_role, actor in candidates
                   if check_password(password, actor.password)]
        if not candidates:
            make_password(password)
        if len(matches) != 1:
            cache.add(key, 0, settings.LOGIN_LOCK_SECONDS)
            try:
                cache.incr(key)
            except ValueError:
                cache.add(key, 1, settings.LOGIN_LOCK_SECONDS)
            raise AuthenticationFailed('The sign-in details do not match one authorised account.')

        role, actor = matches[0]
        cache.delete(key)
        if role == 'admin':
            refresh = RefreshToken.for_user(actor)
            return Response({
                'access': str(refresh.access_token),
                'refresh': str(refresh),
                'user': {'email': actor.email},
                'role': role,
            })
        return Response({
            'access': token_for(actor, role, PortalToken),
            'refresh': token_for(actor, role, PortalRefreshToken),
            'role': role,
        })

    def get_authenticate_header(self, request):
        return 'Bearer'


class PortalRefresh(PortalLogin):
    def post(self, request):
        raw = request.data.get('refresh') if isinstance(request.data, Mapping) else None
        if not isinstance(raw, str) or not raw:
            raise AuthenticationFailed('Please sign in to the portal again.')
        try:
            token = PortalRefreshToken(raw)
        except TokenError as error:
            try:
                access = RefreshToken(raw).access_token
            except TokenError:
                raise AuthenticationFailed('Please sign in to the portal again.') from error
            actor = JWTAuthentication().get_user(access)
            if not actor.is_superuser:
                raise PermissionDenied('Administrator access is required.')
            return Response({'access': str(access)})
        return Response({'access': token_for(principal(token), token['role'], PortalToken)})
