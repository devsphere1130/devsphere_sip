"""Deletes stored originals whose retention date has passed. Run on a schedule, for example daily.

    python manage.py purge_expired_documents [--dry-run]
"""
from django.core.management.base import BaseCommand
from django.utils import timezone

from portals.models import AuditEvent, StoredFile
from portals.storage import get_storage


class Command(BaseCommand):
    help = 'Delete stored original documents past their retention date.'

    def add_arguments(self, parser):
        parser.add_argument('--dry-run', action='store_true', help='List what would be deleted without deleting it.')

    def handle(self, *args, dry_run=False, **options):
        expired = StoredFile.objects.filter(deleted_at__isnull=True, retention_until__lt=timezone.localdate())
        if dry_run:
            self.stdout.write(f'{expired.count()} stored document(s) are past retention.')
            return
        storage = get_storage()
        count = 0
        for stored in expired:
            storage.delete(stored.storage_key)
            stored.deleted_at = timezone.now()
            stored.save(update_fields=['deleted_at'])
            AuditEvent.objects.create(account=stored.account, stored_file=stored, action='retention_purge', actor='system:retention')
            count += 1
        self.stdout.write(f'Deleted {count} stored document(s) past retention.')
