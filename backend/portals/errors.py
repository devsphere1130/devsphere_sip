"""API error handling: a database that is behind the code gets a short JSON message, not a crash page."""
from django.db.utils import OperationalError, ProgrammingError
from rest_framework import status
from rest_framework.response import Response
from rest_framework.views import exception_handler


def portal_exception_handler(exc, context):
    response = exception_handler(exc, context)
    if response is None and isinstance(exc, (ProgrammingError, OperationalError)):
        # Typically a migration that has not been applied yet (a missing column or table).
        return Response(
            {'detail': 'The database is being updated or is out of date. Please try again shortly. '
                       'If this continues, ask the administrator to run the latest database migrations.'},
            status=status.HTTP_503_SERVICE_UNAVAILABLE,
        )
    return response
